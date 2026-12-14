---
"cyber-mux": minor
---

**Breaking:** the CLI's default output format is now TOON (`--format agent`), not `text`. A command run without `--format` prints TOON fields such as `backend: tmux`, where it used to print the human fields and tables. Exit codes do not change. To keep the old output, add `--format text`: it prints exactly what a bare call printed before.

Scripts that read bare output need that flag:

- **`mode`** prints `backend: tmux` instead of `tmux`. Use `$(cyber-mux mode --format text)` to compare the name.
- **`exists`** prints `pane: %3` and `live: true` or `live: false` instead of `live` or `gone`. A script that only checks the exit status is not affected.
- **`read`** prints the capture as one escaped `text:` string beside `pane:` and `truncated:`, not as raw lines. `cyber-mux read <pane> | grep …` no longer matches lines **and fails with no error**. Use `cyber-mux read <pane> --format text | grep …`.
- **`doctor`** no longer prints the `export CYBER_MUX=… CYBER_MUX_PANE=…` pin line by default. Use `cyber-mux doctor --format text`.
- Tables (`list`, `worktree list`, `worktree prune`) become TOON rows, errors print `help[N]:` on one line, and `--help` is printed as TOON records.

`template edit --interactive` now refuses only `--format json`. It used to refuse every format other than `text`, so a bare call would have been refused under the new default. It still refuses when stdin is not a terminal.
