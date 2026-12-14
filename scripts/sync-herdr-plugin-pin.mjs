#!/usr/bin/env node

// Rewrites the herdr plugin's pin to the cyber-mux package version: the plugin's package.json
// `cyberMuxVersion` (never its `version`, which changesets would then treat as a release), the manifest's `version`, and the `cyber-mux@<version>` in its build step. The release
// `version` script runs this after `changeset version`, so the Version Packages PR bumps all of them
// together; packages/herdr-plugin/launcher/pin.test.mjs fails when they differ.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = (path) => fileURLToPath(new URL(path, import.meta.url))
const { version } = JSON.parse(readFileSync(root('../packages/cyber-mux/package.json'), 'utf8'))

function rewrite(file, change) {
	const text = readFileSync(file, 'utf8')
	const next = change(text)
	if (next !== text) writeFileSync(file, next)
}

rewrite(root('../packages/herdr-plugin/package.json'), (text) =>
	text.replace(/("cyberMuxVersion"\s*:\s*)"[^"]*"/, `$1"${version}"`),
)
rewrite(root('../packages/herdr-plugin/herdr-plugin.toml'), (text) =>
	text
		.replace(/^(version\s*=\s*)"[^"]*"/m, `$1"${version}"`)
		.replace(/\bcyber-mux@\d+\.\d+\.\d+(?:-[\w.]+)?/g, `cyber-mux@${version}`),
)
