---
"cyber-mux": minor
---

Applying a template from the repository's `.cyber-mux/templates/` now needs `--allow-repo-commands` when it sets a pane `command` or `env`. Without the flag, `open --template`, `worktree add --template` and `template open <name>` fail with `repo-template-not-allowed` before anything is opened; the `template open` picker asks instead. User templates are unaffected. Update scripts that apply a repository template to pass the flag.

On tmux, pane and tab names and start directories are now passed literally, so `#` sequences in them are no longer expanded as tmux formats.
