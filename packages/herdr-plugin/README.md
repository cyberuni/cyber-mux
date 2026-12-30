# cyber-mux herdr plugin

A [herdr](https://herdr.dev) plugin that runs [cyber-mux](../cyber-mux) actions from herdr keys.
It is private and not published to npm: herdr installs it from GitHub.

## Actions

| Action          | Runs                                        | Effect                                                   |
| --------------- | ------------------------------------------- | -------------------------------------------------------- |
| `focus-back`    | `cyber-mux focus --back`                    | Return to the pane the current pane was jumped into from |
| `template-save` | `cyber-mux template save <name> --from <pane> --to user` | Ask for a name in a popup, then save the layout around the focused pane as a user template |
| `template-open` | `cyber-mux template open` | Pick a saved template in a popup and open it beside the focused pane |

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
`npx -y --prefix=<plugin folder> cyber-mux@<pinned>`.

## Bind a key

A plugin cannot bind keys itself. Paste this into `~/.config/herdr/config.toml`, and pick your own key:

```toml
[[keys.command]]
key = "prefix+b"
type = "plugin_action"
command = "cyber-mux.focus-back"
description = "cyber-mux: focus back"
```

```toml
[[keys.command]]
key = "prefix+s"
type = "plugin_action"
command = "cyber-mux.template-save"
description = "cyber-mux: save layout as template"
```

```toml
[[keys.command]]
key = "prefix+o"
type = "plugin_action"
command = "cyber-mux.template-open"
description = "cyber-mux: open a template"
```

Test one without a key:

```bash
herdr plugin action invoke focus-back --plugin cyber-mux
herdr plugin action invoke template-save --plugin cyber-mux
herdr plugin action invoke template-open --plugin cyber-mux
```

`template-save` opens a popup that asks for a name. Enter saves, and the result stays on screen until
a key is pressed. An empty name, Esc, or Ctrl-C saves nothing. The template is written to your user
templates directory (`--to user`), so `cyber-mux template list` shows it from any folder, and
`cyber-mux template show <name>` describes the layout around the pane that was focused.

`template-open` opens a popup that lists your saved templates. Pick one by number, path, or name and
it opens beside the pane that was focused. Esc, Ctrl-D, Ctrl-C, or no templates opens nothing. The
popup runs the picker on a pseudo-terminal through `script` so a bare Esc can cancel it.

## Jump recorder

Moves made with herdr's own keys never pass through cyber-mux, so the plugin records them: each
`pane.focused` runs `cyber-mux focus <new> --record-only --from <previous>`, and `focus-back` then
returns across them. It needs no setup and no key.

- One detached subscriber (`launcher/recorder.mjs`) reads herdr's `pane.focused` events in order and
  records one move at a time. A per-event hook cannot do this: hooks run concurrently and out of
  order, so the previous pane comes out wrong.
- It starts from the `[[startup]]` command, and from a cheap `pane.focused` hook that only makes sure
  it runs, because startup commands run only at server start or handoff, not after a first install
  or an enable. A pidfile in the plugin's state directory keeps it to one copy.
- It seeds the previous pane from the focused pane at start, and again after `events_lost`.
- Events within 150 ms count as one move, so the workspace-then-tab pair herdr can emit for one jump
  records only the target.
- A move made by `cyber-mux focus` or `focus --back` is recorded once: it leaves a one-shot marker
  that the recorded echo consumes.
- It exits within 15 seconds of the plugin being disabled or unlinked, or when the server is gone.

**Known limit:** `pane.focused` does not say which client moved focus. With several clients attached
to one herdr server, their moves mix into one history.

## How it works

- `launcher/launcher.mjs` resolves the pane under the action: `HERDR_PANE_ID`, or for a popup (which
  gets none) the `focused_pane_id` in `HERDR_PLUGIN_CONTEXT_JSON`. It runs cyber-mux with that pane as
  `CYBER_MUX_PANE` and `CYBER_MUX=herdr`.
- It runs the copy the build step installed, else `cyber-mux` on `PATH`, else
  `npx -y --prefix=<plugin folder> cyber-mux@<pinned>`.
- The pinned version always equals `packages/cyber-mux/package.json`. `launcher/pin.test.mjs` fails
  `pnpm verify` when the plugin's `package.json`, the manifest `version`, or the manifest build step
  differ, and `pnpm version` runs `scripts/sync-herdr-plugin-pin.mjs` so the Version Packages PR
  bumps them together.
