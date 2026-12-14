import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { claimPidfile, createRecorder, ensure, focusedPane, pluginEnabled, releasePidfile } from './recorder.mjs'

function fakeTimers() {
	let task
	return {
		setTimer: (fn) => {
			task = fn
			return 1
		},
		clearTimer: () => {
			task = undefined
		},
		fire: () => task?.(),
	}
}

describe('createRecorder', () => {
	it('records each move from the previous pane, in order', async () => {
		const calls = []
		const t = fakeTimers()
		const r = createRecorder({ record: (to, from) => void calls.push([to, from]), ...t })
		r.seed('A')
		r.focused('B')
		t.fire()
		r.focused('C')
		t.fire()
		await r.idle()
		expect(calls).toEqual([
			['B', 'A'],
			['C', 'B'],
		])
	})

	it('settles a burst to its last pane, so an intermediate workspace event records nothing', async () => {
		const calls = []
		const t = fakeTimers()
		const r = createRecorder({ record: (to, from) => void calls.push([to, from]), ...t })
		r.seed('A')
		r.focused('W2:first') // the workspace's own active pane
		r.focused('W2:target')
		t.fire()
		await r.idle()
		expect(calls).toEqual([['W2:target', 'A']])
	})

	it('records nothing without a seed, and nothing for the pane already focused', async () => {
		const calls = []
		const t = fakeTimers()
		const r = createRecorder({ record: (to, from) => void calls.push([to, from]), ...t })
		r.focused('A')
		t.fire()
		r.focused('A')
		t.fire()
		await r.idle()
		expect(calls).toEqual([])
		expect(r.last).toBe('A')
	})

	it('re-seeding drops a pending move', async () => {
		const calls = []
		const t = fakeTimers()
		const r = createRecorder({ record: (to, from) => void calls.push([to, from]), ...t })
		r.seed('A')
		r.focused('B')
		r.seed('C')
		t.fire()
		await r.idle()
		expect(calls).toEqual([])
		expect(r.last).toBe('C')
	})

	it('keeps going after a record call throws', async () => {
		const calls = []
		const t = fakeTimers()
		const r = createRecorder({
			record: (to) => {
				calls.push(to)
				if (to === 'B') throw new Error('boom')
			},
			...t,
		})
		r.seed('A')
		r.focused('B')
		t.fire()
		r.focused('C')
		t.fire()
		await r.idle()
		expect(calls).toEqual(['B', 'C'])
	})
})

describe('pidfile', () => {
	it('is taken once, and a dead holder is replaced', () => {
		const file = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recorder.pid')
		expect(claimPidfile(file, 10, () => true)).toBe(true)
		expect(claimPidfile(file, 11, () => true)).toBe(false)
		expect(claimPidfile(file, 11, () => false)).toBe(true)
		expect(readFileSync(file, 'utf8')).toBe('11')
	})

	it('is released only by its owner', () => {
		const file = join(mkdtempSync(join(tmpdir(), 'rec-')), 'recorder.pid')
		writeFileSync(file, '10')
		releasePidfile(file, 11)
		expect(readFileSync(file, 'utf8')).toBe('10')
		releasePidfile(file, 10)
		expect(() => readFileSync(file)).toThrow()
	})
})

describe('ensure', () => {
	const stateDir = () => mkdtempSync(join(tmpdir(), 'rec-'))

	it('starts a detached subscriber when none runs', () => {
		const child = { unref: vi.fn() }
		const spawn = vi.fn(() => child)
		expect(ensure({ HERDR_PLUGIN_STATE_DIR: stateDir() }, { spawn })).toBe(0)
		expect(spawn).toHaveBeenCalledOnce()
		expect(spawn.mock.calls[0][2]).toMatchObject({ detached: true, stdio: 'ignore' })
		expect(child.unref).toHaveBeenCalled()
	})

	it('starts nothing when a live subscriber holds the pidfile', () => {
		const dir = stateDir()
		writeFileSync(join(dir, 'recorder.pid'), '42')
		const spawn = vi.fn()
		expect(ensure({ HERDR_PLUGIN_STATE_DIR: dir }, { spawn, alive: () => true })).toBe(0)
		expect(spawn).not.toHaveBeenCalled()
	})

	it('replaces a stale pidfile', () => {
		const dir = stateDir()
		writeFileSync(join(dir, 'recorder.pid'), '42')
		const spawn = vi.fn(() => ({ unref() {} }))
		ensure({ HERDR_PLUGIN_STATE_DIR: dir }, { spawn, alive: () => false })
		expect(spawn).toHaveBeenCalledOnce()
	})
})

describe('herdr answers', () => {
	it('focusedPane picks the focused pane', () => {
		const response = {
			result: {
				panes: [
					{ pane_id: 'w1:p1', focused: false },
					{ pane_id: 'w2:p1', focused: true },
				],
			},
		}
		expect(focusedPane(response)).toBe('w2:p1')
		expect(focusedPane({})).toBeUndefined()
	})

	it('pluginEnabled is false once the plugin is disabled or gone', () => {
		const list = (p) => ({ result: { plugins: p } })
		expect(pluginEnabled(list([{ plugin_id: 'cyber-mux', enabled: true }]), 'cyber-mux')).toBe(true)
		expect(pluginEnabled(list([{ plugin_id: 'cyber-mux', enabled: false }]), 'cyber-mux')).toBe(false)
		expect(pluginEnabled(list([]), 'cyber-mux')).toBe(false)
		expect(pluginEnabled(undefined, 'cyber-mux')).toBe(true)
	})
})
