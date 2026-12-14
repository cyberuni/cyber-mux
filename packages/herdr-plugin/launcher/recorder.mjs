#!/usr/bin/env node

// The jump recorder. Moves made with herdr's own keys never pass through cyber-mux, so this feeds
// them to its jump history: for each `pane.focused` it runs
// `cyber-mux focus <new> --record-only --from <previous>` through the launcher.
//
//   recorder.mjs ensure   start the subscriber unless one runs (the `[[startup]]` and `[[events]]` command)
//   recorder.mjs          the subscriber itself (what `ensure` starts detached)
//
// One subscriber reads the event stream in order and records one move at a time. A per-event hook
// cannot do this: hooks run concurrently and out of order, so "previous pane" comes out wrong.

import { spawn as spawnChild, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './launcher.mjs'

/** Events closer together than this are one move. herdr can emit the workspace's own pane first, then the target (F6). */
export const SETTLE_MS = 150
/** How often a running subscriber checks that the plugin is still enabled and the server still answers. */
export const WATCH_MS = 15_000

/** True when a process with this pid is alive. */
export function isAlive(pid) {
	try {
		process.kill(pid, 0)
		return true
	} catch (err) {
		return err?.code === 'EPERM'
	}
}

/**
 * Take the pidfile for `pid`. Returns false when another live process holds it.
 * @param {string} file
 * @param {number} pid
 */
export function claimPidfile(file, pid, alive = isAlive) {
	mkdirSync(dirname(file), { recursive: true })
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			writeFileSync(file, String(pid), { flag: 'wx' })
			return true
		} catch (err) {
			if (err?.code !== 'EEXIST') throw err
			const holder = Number.parseInt(readText(file) ?? '', 10)
			if (holder === pid) return true
			if (Number.isInteger(holder) && alive(holder)) return false
			try {
				unlinkSync(file)
			} catch {}
		}
	}
	return false
}

function readText(file) {
	try {
		return readFileSync(file, 'utf8')
	} catch {
		return undefined
	}
}

/** Remove the pidfile if it is still ours. */
export function releasePidfile(file, pid) {
	if (readText(file) === String(pid)) {
		try {
			unlinkSync(file)
		} catch {}
	}
}

/**
 * Pick the pane with `focused: true` from a `pane list` result.
 * @param {unknown} response
 * @returns {string | undefined}
 */
export function focusedPane(response) {
	const panes = response?.result?.panes
	if (!Array.isArray(panes)) return undefined
	const pane = panes.find((p) => p?.focused === true)
	return typeof pane?.pane_id === 'string' ? pane.pane_id : undefined
}

/** True when the `plugin list --json` result lists this plugin as enabled. */
export function pluginEnabled(response, id) {
	const plugins = response?.result?.plugins
	if (!Array.isArray(plugins)) return true // cannot tell: keep running
	const plugin = plugins.find((p) => (p?.plugin_id ?? p?.id) === id)
	return plugin != null && plugin.enabled !== false
}

/**
 * Turns the `pane.focused` stream into record calls: it remembers the last pane, settles bursts to
 * the final pane, and records one move at a time, in order.
 * @param {{
 *   record: (to: string, from: string) => void | Promise<void>
 *   settleMs?: number
 *   setTimer?: typeof setTimeout
 *   clearTimer?: typeof clearTimeout
 * }} options
 */
export function createRecorder({ record, settleMs = SETTLE_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
	let last
	let pending
	let timer
	let chain = Promise.resolve()

	const flush = () => {
		timer = undefined
		const to = pending
		pending = undefined
		if (to == null) return
		const from = last
		last = to
		if (from == null || from === to) return
		chain = chain.then(() => record(to, from)).catch(() => {})
	}

	return {
		/** Set the pane the next move leaves from (at start and after `events_lost`). */
		seed(pane) {
			if (timer != null) {
				clearTimer(timer)
				timer = undefined
			}
			pending = undefined
			last = pane
		},
		/** A `pane.focused` for `pane`. */
		focused(pane) {
			pending = pane
			if (timer != null) clearTimer(timer)
			timer = setTimer(flush, settleMs)
		},
		/** Resolves when every call made so far has finished. */
		idle: () => chain,
		get last() {
			return last
		},
	}
}

/** Send one request on a new connection to herdr's socket; resolve the first response line. */
function request(socketPath, method, params = {}) {
	return new Promise((resolve, reject) => {
		const socket = connect(socketPath)
		let buffer = ''
		const timer = setTimeout(() => {
			socket.destroy()
			reject(new Error(`${method}: timed out`))
		}, 5000)
		socket.on('error', (err) => {
			clearTimeout(timer)
			reject(err)
		})
		socket.on('connect', () => socket.write(`${JSON.stringify({ id: `cyber-mux:${method}`, method, params })}\n`))
		socket.on('data', (chunk) => {
			buffer += chunk
			const i = buffer.indexOf('\n')
			if (i < 0) return
			clearTimeout(timer)
			socket.destroy()
			try {
				resolve(JSON.parse(buffer.slice(0, i)))
			} catch (err) {
				reject(err)
			}
		})
	})
}

/**
 * Open the `pane.focused` subscription. Calls `onEvent(paneId)` for each event, `onStarted` once the
 * subscription is live, and resolves `'lost'` on `events_lost` or `'closed'` when the stream ends.
 */
function subscribe(socketPath, { onEvent, onStarted }) {
	return new Promise((resolve, reject) => {
		const socket = connect(socketPath)
		let buffer = ''
		let started = false
		socket.on('error', reject)
		socket.on('close', () => resolve('closed'))
		socket.on('connect', () =>
			socket.write(
				`${JSON.stringify({ id: 'cyber-mux:recorder', method: 'events.subscribe', params: { subscriptions: [{ type: 'pane.focused' }] } })}\n`,
			),
		)
		socket.on('data', (chunk) => {
			buffer += chunk
			for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
				const line = buffer.slice(0, i)
				buffer = buffer.slice(i + 1)
				let message
				try {
					message = JSON.parse(line)
				} catch {
					continue
				}
				if (message?.error?.code === 'events_lost') {
					socket.destroy()
					resolve('lost')
					return
				}
				if (message?.error) {
					socket.destroy()
					reject(new Error(`${message.error.code}: ${message.error.message}`))
					return
				}
				if (!started) {
					started = true
					onStarted()
				}
				const pane = message?.event === 'pane_focused' ? message.data?.pane_id : undefined
				if (typeof pane === 'string') onEvent(pane)
			}
		})
	})
}

function herdrJson(env, args) {
	const result = spawnSync(env.HERDR_BIN_PATH || 'herdr', args, { env, encoding: 'utf8' })
	if (result.status !== 0) return undefined
	try {
		return JSON.parse(result.stdout)
	} catch {
		return undefined
	}
}

/**
 * Start the subscriber detached unless one is running.
 * @returns {number}
 */
export function ensure(env, deps = {}) {
	const stateDir = env.HERDR_PLUGIN_STATE_DIR
	if (!stateDir) {
		process.stderr.write('cyber-mux plugin: HERDR_PLUGIN_STATE_DIR is not set\n')
		return 1
	}
	const alive = deps.alive ?? isAlive
	const holder = Number.parseInt(readText(join(stateDir, 'recorder.pid')) ?? '', 10)
	if (Number.isInteger(holder) && alive(holder)) return 0
	const spawn = deps.spawn ?? spawnChild
	const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
		detached: true,
		stdio: 'ignore',
		env,
	})
	child.unref()
	return 0
}

/** The subscriber: runs until the plugin is disabled or unlinked, or the server is gone. */
export async function subscriber(env) {
	const stateDir = env.HERDR_PLUGIN_STATE_DIR
	const socketPath = env.HERDR_SOCKET_PATH
	if (!stateDir || !socketPath) return 1
	const pidfile = join(stateDir, 'recorder.pid')
	if (!claimPidfile(pidfile, process.pid)) return 0

	const pluginId = env.HERDR_PLUGIN_ID ?? 'cyber-mux'
	const recorder = createRecorder({
		record: (to, from) => {
			run(['focus', to, '--record-only', '--from', from], { ...env, HERDR_PANE_ID: to })
		},
	})
	let stop = false
	const finish = () => {
		stop = true
		releasePidfile(pidfile, process.pid)
		process.exit(0)
	}
	process.on('SIGTERM', finish)
	process.on('SIGINT', finish)

	const seed = async () => {
		const pane = focusedPane(await request(socketPath, 'pane.list'))
		if (pane != null) recorder.seed(pane)
	}
	const watch = setInterval(async () => {
		try {
			if (!pluginEnabled(herdrJson(env, ['plugin', 'list', '--json']), pluginId)) finish()
		} catch {}
	}, WATCH_MS)
	watch.unref?.()

	let failures = 0
	while (!stop) {
		try {
			let seeding = Promise.resolve()
			const outcome = await subscribe(socketPath, {
				// Subscribe first, then seed, so a move between the two is not missed.
				onStarted: () => {
					seeding = seed().catch(() => {})
				},
				onEvent: (pane) => {
					seeding.then(() => recorder.focused(pane))
				},
			})
			failures = outcome === 'lost' ? 0 : failures + 1
		} catch {
			failures += 1
		}
		if (failures >= 5) break // the server is gone
		await new Promise((r) => setTimeout(r, failures === 0 ? 0 : 1000))
	}
	releasePidfile(pidfile, process.pid)
	return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exit(process.argv[2] === 'ensure' ? ensure(process.env) : await subscriber(process.env))
}
