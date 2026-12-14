---
"cyber-mux": minor
---

Add `cyber-mux template open`: with no name it lists every template (shadowed ones included, with source and path) and asks which to open by number, name, or path, then opens it as `open --template` does; with a name it opens that template without asking. It suggests a default (marked in the list; Enter takes it) from the pane label, the git branch, or the branch's last `/` segment when a template has that name. Ctrl-D or Ctrl-C prints `Cancelled.` and opens nothing (exit 0, and 130 for Ctrl-C); with no templates it says how to save one (exit 0). The conversation is on stderr, so `--format json` keeps stdout to one result document. Without a terminal it exits 2 and says to pass a name.
