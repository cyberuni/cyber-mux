import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const cyberMux = JSON.parse(read('../../cyber-mux/package.json')).version
const plugin = JSON.parse(read('../package.json')).version
const manifest = read('../herdr-plugin.toml')

// The pin is the one cyber-mux version the plugin installs. It must always equal the published
// package's version; `scripts/sync-herdr-plugin-pin.mjs` (run by `pnpm version`) rewrites all three.
describe('pinned version', () => {
	it('plugin package.json version equals packages/cyber-mux', () => {
		expect(plugin).toBe(cyberMux)
	})
	it('manifest version equals packages/cyber-mux', () => {
		expect(manifest.match(/^version\s*=\s*"([^"]+)"/m)?.[1]).toBe(cyberMux)
	})
	it('every cyber-mux@ pin in the manifest build step equals packages/cyber-mux', () => {
		const pins = [...manifest.matchAll(/cyber-mux@([\w.-]+)/g)].map((match) => match[1])
		expect(pins.length).toBeGreaterThan(0)
		expect(new Set(pins)).toEqual(new Set([cyberMux]))
	})
})
