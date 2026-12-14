#!/usr/bin/env node

// Popup command for `template-save`: asks for a template name, runs
// `cyber-mux template save <name> --from <pane under the popup>` through the launcher, and keeps the
// result on screen until a key is pressed. An empty name, Esc, or Ctrl-C saves nothing.

import { fileURLToPath } from 'node:url'
import { resolvePane, run } from './launcher.mjs'

/**
 * Apply one chunk of terminal input to the name being typed.
 * @param {{ name: string }} state
 * @param {string} chunk
 * @returns {{ name: string; done?: 'submit' | 'cancel' }}
 */
export function feed(state, chunk) {
	let name = state.name
	for (const char of chunk) {
		if (char === '\r' || char === '\n') return { name, done: 'submit' }
		if (char === '\x1b' || char === '\x03' || char === '\x04') return { name, done: 'cancel' }
		if (char === '\x7f' || char === '\b') name = name.slice(0, -1)
		else if (char >= ' ') name += char
	}
	return { name }
}

/**
 * Read the name from raw-mode `input`, echoing to `output`. Resolves `undefined` when cancelled or empty.
 * @param {NodeJS.ReadStream} input
 * @param {{ write(text: string): unknown }} output
 * @returns {Promise<string | undefined>}
 */
export function readName(input, output) {
	return new Promise((resolve) => {
		let state = { name: '' }
		const finish = (value) => {
			input.off('data', onData)
			input.setRawMode?.(false)
			input.pause()
			resolve(value)
		}
		const onData = (data) => {
			const next = feed(state, data.toString('utf8'))
			state = { name: next.name }
			output.write(`\r\x1b[2KTemplate name (Enter saves, Esc cancels): ${state.name}`)
			if (next.done === 'cancel') return finish(undefined)
			if (next.done === 'submit') return finish(state.name.trim() || undefined)
		}
		input.setRawMode?.(true)
		input.resume()
		output.write('Template name (Enter saves, Esc cancels): ')
		input.on('data', onData)
	})
}

/** Wait for any key, so the result stays visible until the user is done reading it. */
function pressAnyKey(input, output) {
	return new Promise((resolve) => {
		output.write('\nPress any key to close.')
		input.setRawMode?.(true)
		input.resume()
		input.once('data', () => {
			input.setRawMode?.(false)
			input.pause()
			resolve()
		})
	})
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {{
 *   input?: NodeJS.ReadStream
 *   output?: { write(text: string): unknown }
 *   save?: (argv: string[], env: Record<string, string | undefined>) => number
 * }} [deps]
 * @returns {Promise<number>}
 */
export async function templateSave(env, deps = {}) {
	const input = deps.input ?? process.stdin
	const output = deps.output ?? process.stdout
	const save = deps.save ?? run
	const pane = resolvePane(env)
	if (!pane) {
		output.write('cyber-mux plugin: no pane under this popup\n')
		await pressAnyKey(input, output)
		return 1
	}
	const name = await readName(input, output)
	if (!name) {
		output.write('\nCancelled, nothing saved.\n')
		return 0
	}
	output.write('\n')
	// `--to user`: a popup runs in the plugin folder, so a repo-scoped template would land there.
	const status = save(['template', 'save', name, '--from', pane, '--to', 'user'], env)
	output.write(status === 0 ? `\nSaved template "${name}".` : `\nSave failed (exit ${status}).`)
	await pressAnyKey(input, output)
	return status
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exit(await templateSave(process.env))
}
