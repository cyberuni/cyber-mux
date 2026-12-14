---
"cyber-mux": minor
---

Add `cyber-mux focus <pane> --record-only [--from <pane>]`, which records a jump into the jump history without moving focus, for a hook that sees focus change. Every move cyber-mux makes (`focus` and `focus --back`) leaves a one-shot marker, written before the move, so the hook's recorded echo of that move is swallowed: a focus is recorded once and back records nothing, in either order.
