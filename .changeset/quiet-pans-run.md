---
"cyber-mux": patch
---

The `setup-tmux` back key no longer fails with `cyber-mux: not found` when it falls back to `npx`
from the root of a pnpm workspace that has `cyber-mux` as a nested dependency. Run `setup-tmux`
again to update an installed `~/.config/tmux/cyber-mux.sh`.
