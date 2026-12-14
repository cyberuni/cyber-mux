---
'cyber-mux': patch
---

Fix `focus` on herdr landing on a tab's active pane instead of the target when the pane shares a tab with split siblings (or is in the current tab). It now focuses the exact pane by id through herdr's socket `pane.focus`, in one request, and falls back to the workspace/tab beam if the socket is unreachable.
