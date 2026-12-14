#!/usr/bin/env node

// Popup command for `template-open`: runs the interactive picker (`cyber-mux template open`) through
// the launcher. The picker reads a line, so a bare Esc only types into it. This wrapper runs the
// picker on a pseudo-terminal (`script`) and turns a lone Esc keypress into Ctrl-D, which the picker
// already treats as "Cancelled." (exit 0, nothing opened). Every other byte, including Ctrl-C, goes
// through unchanged. Arrow keys arrive as one multi-byte chunk, so they are not mistaken for Esc.

import { spawn, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const launcher = join(dirname(fileURLToPath(import.meta.url)), 'launcher.mjs')

/**
 * Translate one chunk of keyboard input for the picker: a lone Esc becomes Ctrl-D.
 * @param {Buffer | string} chunk
 * @returns {Buffer | string}
 */
export function translateKeys(chunk) {
	return Buffer.from(chunk).equals(Buffer.from([0x1b])) ? '\x04' : chunk
}

/** Quote one word for `sh -c`. */
function quote(word) {
	return `'${word.replaceAll("'", `'\\''`)}'`
}

/**
 * The command that runs the picker on a pty. util-linux `script` takes the command with `-c`; the
 * BSD `script` (macOS) takes it as trailing arguments. `stty` gives the pty the popup's size, because
 * `script` cannot copy it from a piped stdin.
 * @param {string} platform
 * @param {{ rows?: number; columns?: number }} size
 * @param {string[]} argv the picker command
 * @returns {{ command: string; args: string[] }}
 */
export function ptyCommand(platform, size, argv) {
	const stty = size.rows && size.columns ? `stty rows ${size.rows} cols ${size.columns}; ` : ''
	const inner = `${stty}exec ${argv.map(quote).join(' ')}`
	if (platform === 'darwin') return { command: 'script', args: ['-q', '/dev/null', 'sh', '-c', inner] }
	return { command: 'script', args: ['-qec', inner, '/dev/null'] }
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {Promise<number>}
 */
export function templateOpen(env) {
	const picker = [process.execPath, launcher, 'template', 'open']
	// No terminal: let the picker report it (exit 2) instead of wrapping.
	if (!process.stdin.isTTY) {
		return Promise.resolve(spawnSync(picker[0], picker.slice(1), { stdio: 'inherit', env }).status ?? 1)
	}
	const { command, args } = ptyCommand(
		process.platform,
		{ rows: process.stdout.rows, columns: process.stdout.columns },
		picker,
	)
	return new Promise((resolve) => {
		const child = spawn(command, args, { stdio: ['pipe', 'inherit', 'inherit'], env })
		const onData = (chunk) => child.stdin.write(translateKeys(chunk))
		process.stdin.setRawMode(true)
		process.stdin.on('data', onData)
		const finish = (status) => {
			process.stdin.off('data', onData)
			process.stdin.setRawMode(false)
			process.stdin.pause()
			resolve(status)
		}
		child.stdin.on('error', () => {})
		child.on('error', (error) => {
			process.stderr.write(`cyber-mux plugin: could not run the picker: ${error.message}\n`)
			finish(1)
		})
		child.on('exit', (code) => finish(code ?? 1))
	})
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exit(await templateOpen(process.env))
}
