---
'cyber-mux': patch
---

Regenerate the `mux` skill's CLI forwarder with universal-plugin 0.24.2, so its npx fallback runs with `--prefix` set to the forwarder's folder and no longer fails with `cyber-mux: not found` from the root of a pnpm workspace.
