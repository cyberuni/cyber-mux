---
"cyber-mux": minor
---

Add `cyber-mux template open`: with no name it lists the resolvable templates and asks which to open (a number or a name), then opens it as `open --template` does; with a name it opens that template without asking. Without a terminal, or when the prompt closes, it exits non-zero and says to pass a name.
