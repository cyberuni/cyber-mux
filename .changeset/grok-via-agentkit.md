---
"cyber-mux": patch
---

`list` on herdr now asks cyber-agentkit's `installedHarnesses()` whether a pane herdr names `cursor` runs Grok Build, instead of running `grok --version`. A separate Cursor `cursor-agent` install now keeps the pane `cursor`; a `cursor-agent` that is Grok's installer alias for `grok`, or none at all, still reports `grok` with `harnessAlias: "cursor"`. cyber-agentkit is bumped to ^2.27.0.
