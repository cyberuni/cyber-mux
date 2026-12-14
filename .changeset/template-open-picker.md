---
"cyber-mux": minor
---

Add `cyber-mux template open`: with no name it lists every template (shadowed ones included, with source and path) and asks which to open by number, name, or path, then opens it as `open --template` does; with a name it opens that template without asking. Ctrl-D or Ctrl-C prints `Cancelled.` and opens nothing (exit 0, and 130 for Ctrl-C); with no templates it says how to save one (exit 0). Without a terminal it exits 2 and says to pass a name.
