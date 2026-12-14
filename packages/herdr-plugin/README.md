# cyber-mux herdr plugin

A [herdr](https://herdr.dev) plugin that runs [cyber-mux](../cyber-mux) actions from herdr keys.
It is private and not published to npm: herdr installs it from GitHub.

## Actions

| Action       | Runs                   | Effect                                         |
| ------------ | ---------------------- | ---------------------------------------------- |
| `focus-back` | `cyber-mux focus --back` | Return to the pane the current pane was jumped into from |

## Install

```bash
herdr plugin install cyberuni/cyber-mux/packages/herdr-plugin
herdr plugin action list --plugin cyber-mux
```

The install runs the manifest's `[[build]]` step, which needs `npm` and installs the pinned
`cyber-mux` into the plugin's own folder (no global install).

For development, link the working copy instead:

```bash
herdr plugin link packages/herdr-plugin
```

`herdr plugin link` skips build steps, so the launcher falls back to `cyber-mux` on `PATH`, then to
`npx -y cyber-mux@<pinned>`.

## Bind a key

A plugin cannot bind keys itself. Paste this into `~/.config/herdr/config.toml`, and pick your own key:

```toml
[[keys.command]]
key = "prefix+b"
type = "plugin_action"
command = "cyber-mux.focus-back"
description = "cyber-mux: focus back"
```

Test it without a key:

```bash
herdr plugin action invoke focus-back --plugin cyber-mux
```

## How it works

- `launcher/launcher.mjs` resolves the pane under the action: `HERDR_PANE_ID`, or for a popup (which
  gets none) the `focused_pane_id` in `HERDR_PLUGIN_CONTEXT_JSON`. It runs cyber-mux with that pane as
  `CYBER_MUX_PANE` and `CYBER_MUX=herdr`.
- It runs the copy the build step installed, else `cyber-mux` on `PATH`, else
  `npx -y cyber-mux@<pinned>`.
- The pinned version always equals `packages/cyber-mux/package.json`. `launcher/pin.test.mjs` fails
  `pnpm verify` when the plugin's `package.json` `cyberMuxVersion`, the manifest `version`, or the manifest build step
  differ, and `pnpm version` runs `scripts/sync-herdr-plugin-pin.mjs` so the Version Packages PR
  bumps them together.
