import { describe, expect, it } from 'vitest'
import { ptyCommand, translateKeys } from './template-open-popup.mjs'

describe('translateKeys', () => {
	it('turns a lone Esc into Ctrl-D', () => {
		expect(translateKeys(Buffer.from([0x1b]))).toBe('\x04')
	})
	it('passes every other input through, including arrow keys and Ctrl-C', () => {
		for (const bytes of [[0x1b, 0x5b, 0x41], [0x03], [0x31], [0x0d]]) {
			const chunk = Buffer.from(bytes)
			expect(translateKeys(chunk)).toBe(chunk)
		}
	})
})

describe('ptyCommand', () => {
	it('uses -c on Linux and sizes the pty', () => {
		expect(ptyCommand('linux', { rows: 16, columns: 80 }, ['node', 'a b.mjs'])).toEqual({
			command: 'script',
			args: ['-qec', "stty rows 16 cols 80; exec 'node' 'a b.mjs'", '/dev/null'],
		})
	})
	it('uses trailing arguments on macOS and skips stty when the size is unknown', () => {
		expect(ptyCommand('darwin', {}, ['node', "it's"])).toEqual({
			command: 'script',
			args: ['-q', '/dev/null', 'sh', '-c', `exec 'node' 'it'\\''s'`],
		})
	})
})
