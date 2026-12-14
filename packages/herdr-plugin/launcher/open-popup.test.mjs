import { describe, expect, it } from 'vitest'
import { openPopup } from './open-popup.mjs'

describe('openPopup', () => {
	it('opens the plugin pane entrypoint through the invoking herdr', () => {
		const calls = []
		const status = openPopup(
			'template-save',
			{ HERDR_BIN_PATH: '/bin/herdr', HERDR_PLUGIN_ID: 'cyber-mux' },
			{ spawn: (command, args) => (calls.push({ command, args }), { status: 0 }) },
		)
		expect(status).toBe(0)
		expect(calls).toEqual([
			{
				command: '/bin/herdr',
				args: ['plugin', 'pane', 'open', '--plugin', 'cyber-mux', '--entrypoint', 'template-save'],
			},
		])
	})
	it('reports a spawn failure', () => {
		let message = ''
		const status = openPopup(
			'x',
			{},
			{ spawn: () => ({ error: new Error('ENOENT') }), stderr: { write: (t) => (message += t) } },
		)
		expect(status).toBe(1)
		expect(message).toContain('ENOENT')
	})
})
