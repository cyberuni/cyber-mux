import { constants } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePane, resolveRunner, run } from './launcher.mjs'

const context = (pane) => JSON.stringify({ workspace_id: 'w1', focused_pane_id: pane })

describe('resolvePane', () => {
	it('prefers HERDR_PANE_ID', () => {
		expect(resolvePane({ HERDR_PANE_ID: 'w1:p2', HERDR_PLUGIN_CONTEXT_JSON: context('w1:p9') })).toBe('w1:p2')
	})
	it('falls back to the focused pane in the context JSON (popup)', () => {
		expect(resolvePane({ HERDR_PLUGIN_CONTEXT_JSON: context('w1:p9') })).toBe('w1:p9')
	})
	it('returns undefined when nothing names a pane', () => {
		expect(resolvePane({})).toBeUndefined()
		expect(resolvePane({ HERDR_PLUGIN_CONTEXT_JSON: '{}' })).toBeUndefined()
		expect(resolvePane({ HERDR_PLUGIN_CONTEXT_JSON: 'not json' })).toBeUndefined()
		expect(resolvePane({ HERDR_PLUGIN_CONTEXT_JSON: JSON.stringify({ focused_pane_id: 3 }) })).toBeUndefined()
	})
})

describe('resolveRunner', () => {
	const pluginRoot = '/plugin'
	const installed = join(pluginRoot, 'node_modules', 'cyber-mux', 'bin', 'cyber-mux.mjs')
	const options = (files) => ({
		pluginRoot,
		pinned: '1.2.3',
		path: '/usr/bin:/opt/bin',
		exists: (file) => files.includes(file),
	})

	it('uses the installed copy first, even when cyber-mux is on PATH', () => {
		const runner = resolveRunner(options([installed, '/usr/bin/cyber-mux']))
		expect(runner).toEqual({ kind: 'installed', command: process.execPath, args: [installed] })
	})
	it('falls back to cyber-mux on PATH', () => {
		expect(resolveRunner(options(['/opt/bin/cyber-mux']))).toEqual({
			kind: 'path',
			command: 'cyber-mux',
			args: [],
		})
	})
	it('falls back to npx at the pinned version, with the plugin root as its prefix', () => {
		expect(resolveRunner(options([]))).toEqual({
			kind: 'npx',
			command: 'npx',
			args: ['-y', '--prefix=/plugin', 'cyber-mux@1.2.3'],
		})
	})
	it('checks the installed file is readable and PATH entries executable', () => {
		const modes = []
		resolveRunner({ ...options([]), exists: (_file, mode) => (modes.push(mode), false) })
		expect(modes).toEqual([constants.R_OK, constants.X_OK, constants.X_OK])
	})
})

describe('run', () => {
	const base = (spawn, extra = {}) => ({
		pluginRoot: '/plugin',
		pinned: '1.2.3',
		exists: () => false,
		spawn,
		stderr: { write: () => {} },
		...extra,
	})

	it('runs cyber-mux with the pane as its own, tagged herdr, args passed through', () => {
		const calls = []
		const status = run(
			['focus', '--back'],
			{ PATH: '/usr/bin', CYBER_MUX_PANE: 'stale', HERDR_PANE_ID: 'w1:p2' },
			base((command, args, options) => (calls.push({ command, args, options }), { status: 0 })),
		)
		expect(status).toBe(0)
		expect(calls).toHaveLength(1)
		expect(calls[0].command).toBe('npx')
		expect(calls[0].args).toEqual(['-y', '--prefix=/plugin', 'cyber-mux@1.2.3', 'focus', '--back'])
		expect(calls[0].options.env).toMatchObject({ CYBER_MUX: 'herdr', CYBER_MUX_PANE: 'w1:p2' })
		expect(calls[0].options.cwd).toBeUndefined()
	})
	it('uses the context JSON pane for a popup', () => {
		let env
		run(
			['focus', '--back'],
			{ HERDR_PLUGIN_CONTEXT_JSON: context('w1:p9') },
			base((_c, _a, options) => ((env = options.env), { status: 0 })),
		)
		expect(env.CYBER_MUX_PANE).toBe('w1:p9')
	})
	it("returns cyber-mux's exit status", () => {
		expect(
			run(
				['focus', '--back'],
				{ HERDR_PANE_ID: 'w1:p2' },
				base(() => ({ status: 3 })),
			),
		).toBe(3)
	})
	it('fails without spawning when no pane is known', () => {
		let spawned = false
		let message = ''
		const status = run(
			['focus', '--back'],
			{},
			base(() => ((spawned = true), { status: 0 }), { stderr: { write: (text) => (message += text) } }),
		)
		expect(status).toBe(1)
		expect(spawned).toBe(false)
		expect(message).toContain('no pane')
	})
	it('reports a spawn failure', () => {
		let message = ''
		const status = run(
			['focus', '--back'],
			{ HERDR_PANE_ID: 'w1:p2' },
			base(() => ({ error: new Error('ENOENT') }), { stderr: { write: (text) => (message += text) } }),
		)
		expect(status).toBe(1)
		expect(message).toContain('ENOENT')
	})
})
