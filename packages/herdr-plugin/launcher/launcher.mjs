#!/usr/bin/env node

// The plugin's launcher: resolves the pane under the action, then runs cyber-mux with that pane as
// its own (`CYBER_MUX_PANE`, tagged `CYBER_MUX=herdr`). Everything after the script name is passed to
// cyber-mux unchanged, e.g. `launcher.mjs focus --back`.

import { spawnSync } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The pane the action runs under. `HERDR_PANE_ID` when herdr sets it; a popup gets none, so fall
 * back to the focused pane in `HERDR_PLUGIN_CONTEXT_JSON` (the pane underneath the popup).
 * @param {Record<string, string | undefined>} env
 * @returns {string | undefined}
 */
export function resolvePane(env) {
	if (env.HERDR_PANE_ID) return env.HERDR_PANE_ID
	const raw = env.HERDR_PLUGIN_CONTEXT_JSON
	if (!raw) return undefined
	try {
		const pane = JSON.parse(raw)?.focused_pane_id
		return typeof pane === 'string' && pane !== '' ? pane : undefined
	} catch {
		return undefined
	}
}

/** True when `file` exists and is executable (or readable, for a script run through node). */
function isFile(file, mode) {
	try {
		accessSync(file, mode)
		return true
	} catch {
		return false
	}
}

/**
 * Choose how to run cyber-mux: the copy the build step installed into the plugin folder, else
 * `cyber-mux` on PATH, else `npx -y --prefix=<plugin root> cyber-mux@<pinned>`. Without `--prefix`,
 * npx in a pnpm workspace root that has cyber-mux as a nested dependency skips the download and
 * fails with `cyber-mux: not found`. The working directory is unchanged.
 * @param {{
 *   pluginRoot: string
 *   pinned: string
 *   path?: string | undefined
 *   exists?: (file: string, mode: number) => boolean
 * }} options
 * @returns {{ kind: 'installed' | 'path' | 'npx'; command: string; args: string[] }}
 */
export function resolveRunner({ pluginRoot, pinned, path, exists = isFile }) {
	const installed = join(pluginRoot, 'node_modules', 'cyber-mux', 'bin', 'cyber-mux.mjs')
	if (exists(installed, constants.R_OK)) return { kind: 'installed', command: process.execPath, args: [installed] }
	for (const dir of (path ?? '').split(delimiter)) {
		if (dir === '') continue
		if (exists(join(dir, 'cyber-mux'), constants.X_OK)) {
			return { kind: 'path', command: 'cyber-mux', args: [] }
		}
	}
	return { kind: 'npx', command: 'npx', args: ['-y', `--prefix=${pluginRoot}`, `cyber-mux@${pinned}`] }
}

/**
 * Run cyber-mux for the action. Returns the exit status.
 * @param {string[]} argv arguments for cyber-mux
 * @param {Record<string, string | undefined>} env
 * @param {{
 *   pluginRoot?: string
 *   pinned?: string
 *   exists?: (file: string, mode: number) => boolean
 *   spawn?: typeof spawnSync
 *   stderr?: { write(text: string): unknown }
 * }} [deps]
 * @returns {number}
 */
export function run(argv, env, deps = {}) {
	const pluginRoot = deps.pluginRoot ?? join(dirname(fileURLToPath(import.meta.url)), '..')
	const pinned = deps.pinned ?? JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8')).version
	const stderr = deps.stderr ?? process.stderr
	const spawn = deps.spawn ?? spawnSync

	const pane = resolvePane(env)
	if (!pane) {
		stderr.write('cyber-mux plugin: no pane under this action (HERDR_PANE_ID and the context JSON name none)\n')
		return 1
	}
	const runner = resolveRunner({
		pluginRoot,
		pinned,
		path: env.PATH,
		...(deps.exists ? { exists: deps.exists } : {}),
	})
	const result = spawn(runner.command, [...runner.args, ...argv], {
		stdio: 'inherit',
		env: { ...env, CYBER_MUX: 'herdr', CYBER_MUX_PANE: pane },
	})
	if (result.error) {
		stderr.write(`cyber-mux plugin: could not run ${runner.command}: ${result.error.message}\n`)
		return 1
	}
	return result.status ?? 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exit(run(process.argv.slice(2), process.env))
}
