#!/usr/bin/env node

// Action command for `template-save`: opens the plugin's popup entrypoint. An action command is not
// a pane, so it cannot prompt itself; the popup (`template-save-popup.mjs`) does that.

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * Open the plugin pane `entrypoint` through the herdr that invoked this action.
 * @param {string} entrypoint
 * @param {Record<string, string | undefined>} env
 * @param {{ spawn?: typeof spawnSync; stderr?: { write(text: string): unknown } }} [deps]
 * @returns {number}
 */
export function openPopup(entrypoint, env, deps = {}) {
	const spawn = deps.spawn ?? spawnSync
	const stderr = deps.stderr ?? process.stderr
	const plugin = env.HERDR_PLUGIN_ID ?? 'cyber-mux'
	const result = spawn(
		env.HERDR_BIN_PATH || 'herdr',
		['plugin', 'pane', 'open', '--plugin', plugin, '--entrypoint', entrypoint],
		{
			stdio: 'inherit',
			env,
		},
	)
	if (result.error) {
		stderr.write(`cyber-mux plugin: could not open the popup: ${result.error.message}\n`)
		return 1
	}
	return result.status ?? 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exit(openPopup(process.argv[2] ?? '', process.env))
}
