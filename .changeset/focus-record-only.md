---
"cyber-mux": minor
---

Add `cyber-mux focus <pane> --record-only [--from <pane>]`, which records a jump into the jump history without moving focus, for a hook that sees focus change. `focus --back` now leaves a one-shot marker, so the recorded echo of the move back made is swallowed and a second back does not toggle.
