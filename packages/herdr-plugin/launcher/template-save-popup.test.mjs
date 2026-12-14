import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { feed, templateSave } from './template-save-popup.mjs'

const context = (pane) => JSON.stringify({ focused_pane_id: pane })

/** A fake raw-mode terminal: delivers scripted chunks one at a time while a reader is listening. */
function terminal(chunks) {
	const input = new EventEmitter()
	input.setRawMode = () => {}
	const pump = () => {
		if (input.listenerCount('data') === 0 || chunks.length === 0) return
		input.emit('data', Buffer.from(chunks.shift()))
		setTimeout(pump, 0)
	}
	input.resume = () => setTimeout(pump, 0)
	input.pause = () => {}
	let text = ''
	return { input, output: { write: (value) => (text += value) }, text: () => text }
}

describe('feed', () => {
	it('collects typed characters and honors backspace', () => {
		expect(feed({ name: '' }, 'abc')).toEqual({ name: 'abc' })
		expect(feed({ name: 'abc' }, '\x7f')).toEqual({ name: 'ab' })
	})
	it('submits on Enter and cancels on Esc or Ctrl-C', () => {
		expect(feed({ name: 'a' }, 'b\r')).toEqual({ name: 'ab', done: 'submit' })
		expect(feed({ name: 'a' }, '\x1b')).toEqual({ name: 'a', done: 'cancel' })
		expect(feed({ name: 'a' }, '\x03')).toEqual({ name: 'a', done: 'cancel' })
	})
})

describe('templateSave', () => {
	it('saves the typed name around the pane under the popup, into the user directory', async () => {
		const calls = []
		const term = terminal(['my-layout', '\r', 'x'])
		const status = await templateSave(
			{ HERDR_PLUGIN_CONTEXT_JSON: context('w1:p3') },
			{ ...term, save: (argv) => (calls.push(argv), 0) },
		)
		expect(status).toBe(0)
		expect(calls).toEqual([['template', 'save', 'my-layout', '--from', 'w1:p3', '--to', 'user']])
		expect(term.text()).toContain('Saved template "my-layout"')
	})
	it.each([
		['empty name', ['\r']],
		['Esc', ['abc', '\x1b']],
	])('saves nothing on %s', async (_label, chunks) => {
		const calls = []
		const term = terminal(chunks)
		const status = await templateSave(
			{ HERDR_PLUGIN_CONTEXT_JSON: context('w1:p3') },
			{ ...term, save: (argv) => (calls.push(argv), 0) },
		)
		expect(status).toBe(0)
		expect(calls).toEqual([])
		expect(term.text()).toContain('nothing saved')
	})
	it('shows a failure and returns its status', async () => {
		const term = terminal(['n', '\r', 'x'])
		const status = await templateSave({ HERDR_PLUGIN_CONTEXT_JSON: context('w1:p3') }, { ...term, save: () => 2 })
		expect(status).toBe(2)
		expect(term.text()).toContain('Save failed (exit 2)')
	})
	it('does not prompt when no pane is known', async () => {
		const calls = []
		const term = terminal(['x'])
		const status = await templateSave({}, { ...term, save: (argv) => (calls.push(argv), 0) })
		expect(status).toBe(1)
		expect(calls).toEqual([])
		expect(term.text()).toContain('no pane')
	})
})
