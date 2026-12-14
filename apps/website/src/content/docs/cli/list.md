---
title: list
description: Enumerate every live pane the current backend can see.
---

## `cyber-mux list`

Enumerate every live pane the current backend can see. Table columns: `pane` (id), `label`,
`harness` (e.g. the tool running in it, when the backend reports one), `cwd`.

A pane running Grok Build reports harness `grok`. That covers the `grok` command, and the `agent` and
`cursor-agent` commands when the `grok` CLI is installed and `cursor-agent` is not a separate Cursor
install (it is absent, or Grok's installer alias for `grok`). For those two, the JSON output also
carries `harnessAlias: "cursor"`, the deprecated name the backend detected. Without the `grok` CLI,
or with a separate Cursor `cursor-agent` installed, a `cursor-agent` pane reports `cursor`.

**Usage**

```bash
cyber-mux list
```

### Examples

```bash
cyber-mux list
```

```bash
# Pane ids only, for piping into another command
cyber-mux list --format json | jq -r '.panes[].id'
```
