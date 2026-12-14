---
spec-type: behavioral
concept: [cyber-mux, pane-addressing]
---

# mux/lookup — resolving a pane, the focus probe, and the listing content

> The **CLI surface** over this seam — the `cyber-mux read` / `focus` / `close` / `list` / `exists`
> verbs, their stdout and exit codes, and the shared structured-error/usage contract every verb fails
> through — lives in [`cli/lookup/`](../../cli/lookup/README.md). This node owns the
> **surface-independent library contract** those verbs drive.

## What

How a caller's string resolves to the one pane it means, whether a pane is currently focused, and what
the live pane listing carries so a name can resolve from it. One resolution ladder — an id outranks a
name, exactly one match resolves, two or more is ambiguous — serves every pane-taking verb, and it
reads the live pane list, which answers ids and labels in one read.

### Non-goals

- **The CLI presentation of these outcomes** — what a verb writes to stdout, which exit code an
  ambiguity or a not-found rides, how the ambiguity report is rendered as a structured error, and the
  one `fail()` error/usage contract every `cyber-mux` verb routes through. Those are **surface**
  concerns and live in [`cli/lookup/`](../../cli/lookup/README.md). This node specifies the
  **decisions** (resolves / not-found / ambiguous; focused / not-focused / unknown; which labels the
  listing carries), never their rendering.
- **Moving focus** — the focus probe here is **read-only** and opens nothing; the focus *verb* (which
  drives the attached client's view) is [`cli/lookup/`](../../cli/lookup/README.md), and where a pane
  opens is [`placement/`](../placement/README.md).
- **What is *sent* to a resolved pane** — that belongs to [`driving/`](../driving/README.md).

## Use Cases

- **The backend reports whether a pane is currently focused** — a pane locator resolves to `focused`,
  `not-focused`, or `unknown`, so a caller can tell whether a human is actually viewing a pane before
  spending a turn on it. A pane is **focused** only when a live client is currently displaying it.
  Each backend answers with its own primitive: on **tmux**, the pane is the active pane of the
  current window in a session with an attached client (`pane_active` + `window_active` +
  `session_attached`) — any of those unset is **not-focused**; on **herdr**, the pane record's own
  `focused` flag (`pane get <id>`). A backend that has no primitive to report focus — or a query that
  errors or names a pane the backend can no longer resolve — answers **unknown** (a tri-state, not a
  boolean) so callers **fail open** — treat unknown as "go ahead" rather than as "absent" — never
  suppressing behavior on a mux that simply can't tell. **wezterm always answers unknown**: unlike
  tmux/herdr, where unknown is a per-query fallback, wezterm's `list --format json` carries no
  active/focused field for a pane, tab, or window at all — there is no primitive to ask, ever, so
  this is the whole backend's answer rather than an edge case of it. This is a **read-only** probe: it
  moves no focus and opens nothing (unlike the focus *verb*, which drives the attached client's view).

- **A pane is addressed by a name or an id, and an ambiguous name fails with its candidates** —
  every verb that takes a pane (`read`, `submit`, `exists`, `focus`, `close`, `send text`,
  `send keys`, and `template save --from`) accepts either. A template names its panes and the apply
  manifest reports `(label, pane)` per pane, so a caller wanting "the `worker` pane" would otherwise do
  the lookup itself — which is the surface [`template/`](../../template/README.md)'s manifest already
  promises it will not need.

  - **An id outranks a name, and the ladder is what keeps this additive.** A string is taken as an
    id when a live pane carries it, and only otherwise resolved as a name — so a caller that works
    today can never be made to mean something else by a person renaming an unrelated pane. A label
    is a human name, so nothing stops one from *being* `%3`; the pane whose id that is still wins.
    Ambiguity is a **fuzzy-tier condition only** — the same shape git resolves a refname by (a
    documented six-step ladder), Docker a container by (full id → exact name → prefix), and tmux its
    own targets by (id → exact → prefix → glob). Two matches at *different* tiers are not peers and
    need no report.
  - **An id is recognized by matching a live pane, never by the shape of the string.** Docker sniffs
    (`sg-` → treat as an id), and it is the cheaper rule; it is refused here because encoding a
    backend's id format in the resolution is exactly the backend leak this seam exists to prevent —
    a new backend would owe a new syntax rule. Resolution reads the live pane list, which answers
    ids and labels in one read.
  - **The resolution decision: exactly one match resolves; zero is not-found (distinct from
    ambiguous); two or more is ambiguous and acts on none.** On two or more, resolution yields the
    matching entries — id, label, and working directory: the three that discriminate (a report
    listing `worker, worker` helps nobody) — so the caller can choose between them. Zero matches is
    the not-found path, **not** an ambiguity. The *rendering* of these outcomes — the exit codes, the
    `ambiguous-pane` structured error on stdout, the `--format` handling — is the CLI surface in
    [`cli/lookup/`](../../cli/lookup/README.md).

  **Uniqueness was considered and refused.** tmux and Docker both enforce unique names at creation,
  which is precisely why ambiguity is unrepresentable for them and their lookups stay binary. That
  door is deliberately closed here: a label reaches a live pane because a person set it, herdr labels
  every new workspace's root tab `1`, and nothing keys on a name — so refusing a duplicate made the
  capture verb *drop* labels a user had chosen. Removing that rule relocated the ambiguity rather
  than deleting it; this is where it lands, and lookup is where the candidates are known and the
  caller is present.

- **The live pane listing carries the label a person set, never a backend's default** — the listing
  reports every live pane (agent-bearing or not) with the label a name resolves from, and the label
  it reports is the one a person set. tmux has no unset title: it defaults `pane_title` to the
  hostname, so an untouched pane reports a name nobody chose. Reporting that would label every pane in
  a session identically and make the hostname resolve to all of them — ambiguity manufactured out of
  nothing. A title differing from the host is the author's and is reported; the listing already
  applies this rule for a region (`describeRegion`). herdr has the honest primitive and simply omits
  the key until `pane rename`. **wezterm never reports a label at all** — not a filtering rule like
  tmux's, but the honest consequence of there being no primitive to set one in the first place: its
  `title` field is always the ambient running-program name, never something an author chose, so
  exporting it would manufacture the same collision the hostname guard exists to prevent.

- **The live pane listing reports each pane's `agentStatus`, herdr-only (CR 94)** — herdr 0.7.5 added
  a per-pane agent-state feed (`AgentStatus = idle | working | blocked | done | unknown`), and the
  listing carries it per pane, filled from the backend's own `agent_status` field where it answers.
  tmux, wezterm, and zellij have no such feed, so `agentStatus` is **absent** for their panes — never
  a false `unknown` — the same absent-rather-than-false convention the existing herdr-only `harness`
  field already follows: a field that simply isn't there, not a refusal. The blocking wait built on
  top of this feed (`herdr agent wait`) is a separate capability, specified in
  [`agent/`](../../agent/README.md); this bullet owns only the snapshot the listing carries.

- **The live pane listing tells a float from a tiled pane, on every backend (CR 112)** —
  [`placement/`](../placement/README.md)'s `pane:float` can *create* a floating pane; this is the
  **read** side, so a caller can tell what it got back. `LivePane.floating` is **required and always
  answered**, deliberately unlike `agentStatus`: **tmux** and **zellij** read a real per-pane flag
  (`#{pane_floating_flag}`, `is_floating`), each free in the listing call the adapter already makes,
  and a backend with **no floating-pane concept at all** — herdr, wezterm, cmux, otty — answers
  `false` **by construction**, because every pane it can report really is tiled. There is no third
  state to model, so an optional field would only manufacture one and leave a caller guessing whether
  an absent value meant *not floating* or *cannot tell*. The **create** side splits the backends
  two-and-two and has to refuse by name; the **read** side does not split, which is why this rides
  `LivePane` directly rather than a capability object.

- **The live pane listing reports each pane's working directory, wherever the backend has one to
  report (CR 116, narrowed by CR 132)** — a caller filters a listing by cwd ("which pane is in this
  repo"), and cwd is one of the three fields an ambiguous name yields to choose a candidate by, so a
  backend that omits it answers both questions with nothing. Every backend that HAS the field reports
  it in the listing call the adapter already makes, so it costs no extra exec: tmux's
  `#{pane_current_path}`, herdr's and otty's own `cwd`, wezterm's `file://` URI reduced to a bare
  path, and zellij's `pane_cwd`. **cmux is the backend with none**: its surface listing carries
  `requested_working_directory` — the directory a surface was *created* with — and nothing that
  tracks where the shell is, so it answers no cwd rather than one that goes stale at the first `cd`.
  `LivePane.cwd` stays **optional** rather than required, unlike `floating` — a record can genuinely
  lack a directory to report (a zellij plugin pane omits the key entirely, having none; every cmux
  surface does), and an absent value there is the honest answer rather than a manufactured one.

- **A listed pane's id names exactly one pane (CR 116)** — resolution addresses a pane by id, so an
  id two panes share resolves the wrong record wherever ids are compared: the existence probe, the
  focus query, and the guard that catches an open reporting a pane it never created. A backend that
  numbers its panes in more than one space therefore owes the listing a QUALIFIED id, settled at the
  adapter: zellij numbers plugin panes and terminal panes separately, so a live session reports the
  number `0` for both its suppressed `zellij:link` plugin pane and its first terminal pane, and the
  listing reports them as `plugin_0` and `terminal_0`. This is not the seam encoding a backend's id
  syntax — the caller still holds an opaque string, and it still resolves by matching a live pane
  rather than by shape. It is the backend saying which of its panes it means, which a caller holding
  one opaque id cannot do for it.

## Control Flow

### Reporting whether a pane is focused, and what the listing carries

```mermaid
graph TD
  FQ["a focus query"] --> FB{"backend"}
  FB -->|"tmux"| FT2{"active pane and current window and attached client"}
  FT2 -->|"all three"| FOC["focused"]
  FT2 -->|"any unset"| NFOC["not-focused"]
  FB -->|"herdr"| FH{"pane record's focused flag"}
  FH -->|"set"| FOC
  FH -->|"unset"| NFOC
  FB -->|"wezterm or zellij"| FC{"the client listing names this pane"}
  FC -->|"yes"| FOC
  FC -->|"no, it names another"| NFOC
  FC -->|"no client attached"| UNK["unknown, so callers fail open"]
  FB -->|"no primitive, unresolvable pane, an erroring query, a row with no focus field, or a short line"| UNK
  LS["the live panes are listed"] --> LALL["every live pane is reported, agent-bearing or not"]
  LS --> AUTH{"is a pane's name one a person set"}
  AUTH -->|"yes"| KEEP["reported beside the pane id, read whole"]
  AUTH -->|"no, a backend default"| DROP["no label reported"]
  LS --> AGT{"AGT: does the backend feed agentStatus"}
  AGT -->|"AGT1: herdr"| AGTY["filled from the pane's agent-state feed"]
  AGT -->|"AGT2: tmux, wezterm, or zellij"| AGTN["omitted, absent rather than unknown"]
  LS --> FLT{"FLT: does the backend have a floating pane"}
  FLT -->|"FLT1: tmux or zellij"| FLTY["read from the pane's own floating flag, free in the same call"]
  FLT -->|"FLT2: herdr, wezterm, cmux, or otty"| FLTN["false by construction, never omitted"]
  LS --> CWD{"CWD: does the pane's record carry a working directory"}
  CWD -->|"CWD1: yes, on every backend"| CWDY["reported as the pane's cwd, free in the same call"]
  CWD -->|"CWD2: no directory to report"| CWDN["omitted, rather than an empty or invented one"]
```

### Resolving a pane locator

```mermaid
graph TD
  A["a pane locator"] --> ID{"a live pane carries it as an id"}
  ID -->|"yes"| IDW["that pane is addressed, no ambiguity"]
  ID -->|"no"| LBL{"how many live panes carry it as a label"}
  LBL -->|"exactly one"| ONE["resolves, the verb proceeds against it"]
  LBL -->|"zero"| ZERO["pane not found — distinct from ambiguous"]
  LBL -->|"two or more"| MANY["ambiguous: acts on none, yields the candidate entries (id, label, cwd)"]
```

## Scenario map

Every scenario in [`lookup.feature`](./lookup.feature), one row each, grouped by use case. The CLI
rendering of these outcomes — exit codes, the structured error, `--format` — is in
[`cli/lookup/`](../../cli/lookup/README.md).

### Reporting whether a pane is currently focused

| Edge | Path (Given) | Scenario |
|---|---|---|
| tmux: active pane, current window, attached client → focused | a tmux pane meeting all three | `tmux reports a pane focused when an attached client is currently viewing it` |
| tmux: any of the three unset → not-focused | a tmux pane failing one of the three | `tmux reports a pane not focused when <condition>` |
| herdr: pane record focused → focused | a herdr pane record reporting a viewing client | `herdr reports a pane focused when its pane record is focused` |
| herdr: pane record not focused → not-focused | a herdr pane record reporting no viewing client | `herdr reports a pane not focused when its pane record is not focused` |
| query cannot be answered → unknown | no primitive, an unresolvable pane, an erroring query, a row with no focus field, a short line, or no client attached | `a focus query that cannot be answered is unknown, not a boolean` |
| wezterm: the attached client, not the per-tab active flag | a wezterm session with a client and more than one tab | `wezterm answers from the attached client, not from the per-tab active flag` |
| a per-row focus flag is never the authority where a client listing exists | zellij's per-layer `is_focused`, wezterm's per-tab `is_active` | `a per-row focus flag is never the authority when the backend has a client listing` |

### The live pane listing carries the labels a name resolves from

| Edge | Path (Given) | Scenario |
|---|---|---|
| `list` → every live pane | a mix of agent-bearing and plain panes | `the live pane listing enumerates every live pane, including one running no agent/harness` |
| a name a person set → reported beside the pane id | a labeled tmux pane and a labeled herdr pane | `the live pane listing carries each pane's label, so a name resolves from it` |
| a backend default name → no label reported | a tmux pane whose title was never set | `a tmux pane nobody named carries no label, so the hostname addresses no pane` |
| a backend default name → no label reported | a herdr pane never renamed | `a herdr pane nobody named carries no label, with no comparison needed to tell` |
| a backend default name → no label reported | any wezterm pane, which has no titling primitive | `a wezterm pane never carries a label, because nothing can ever set one` |

### Resolving a pane locator — id, name, and the ambiguity decision

| Edge | Path (Given) | Scenario |
|---|---|---|
| exactly one label match → resolves and the verb acts | three panes, one labeled worker, per pane verb | `every pane verb addresses a pane by name as readily as by id` |
| zero matches → pane not found | a wezterm pane, which never carries a label | `a name never resolves a wezterm pane — only an id can` |
| two or more label matches → acts on none, uniformly across verbs | three panes all labeled worker, per pane verb | `an ambiguous name fails the same way on every pane verb, acting on none` |
| a live pane carries it as an id → that pane is addressed | one pane's id, another pane's label, the same string | `an id addresses the pane whose id it is, even when another pane is labeled with that id` |
| no live pane carries it as an id → resolved as a name | an id-shaped string carried only as a label | `an id is recognized by matching a live pane, never by the shape of the string` |
| exactly one label match → resolves and the verb acts | three panes, exactly one labeled worker | `a name matching exactly one live pane resolves to it and the command proceeds` |
| zero matches → not found, distinct from ambiguous | no pane labeled or ided worker | `a name matching no live pane is not found, rather than ambiguous` |
| two or more label matches → fail acting on none, yield candidates to choose from | three panes all labeled worker | `a name matching two or more live panes fails rather than guessing which was meant` |
| whole spaced label → taken as one locator | a tmux pane labeled `my worker` | `a label containing spaces resolves to its pane` |
| an id names exactly one pane → each kind keeps its own | a zellij plugin pane and terminal pane both numbered 0 | `a plugin pane and a terminal pane sharing a number are listed under different ids` |

### The live pane listing reports `agentStatus`, herdr-only (CR 94)

herdr 0.7.5's per-pane agent-state feed. `listPanes` fills `LivePane.agentStatus` where the backend
can answer and omits it where it cannot — the same absent-not-false convention the existing
herdr-only `harness` field already follows; no refusal either way. The blocking `herdr agent wait`
primitive built on top of this feed is its own capability, in [`agent/`](../../agent/README.md).

| Edge | Path (Given) | Scenario |
|---|---|---|
| AGT1 herdr feeds `agentStatus` → filled from `agent_status` | a herdr pane whose feed reports `working` | `herdr's live pane listing reports each pane's agentStatus` |
| AGT2 no feed → `agentStatus` omitted | a pane on each of tmux, wezterm, and zellij | `<backend>'s live pane listing omits agentStatus, because the backend has no agent-state feed` |

### The live pane listing reports Grok Build as `grok` ([cyber-mux#321](https://github.com/cyberuni/cyber-mux/issues/321))

Cursor CLI became Grok Build. herdr names a `grok` pane `grok`, but still names an `agent` or
`cursor-agent` pane `cursor`. Harness detection belongs to cyber-agentkit, so the adapter asks its
`installedHarnesses()`, which reports a `cursor-agent` only when it is a separate Cursor install: one
that is the same file as `grok` is Grok's installer alias (E-GROK-N1), and `agent` on `PATH` is not
accepted (E-GROK-N3). When `grok` is installed and no separate `cursor-agent` is, `listPanes` reports
`harness: 'grok'` for that pane and `harnessAlias: 'cursor'`, the deprecated name herdr detected. A
separate Cursor install, or no `grok` CLI, keeps the pane `cursor`. The adapter asks at most once per
listing, and only when a pane reports `cursor`; the probe is injectable, so tests never scan `PATH`.

| Edge | Path (Given) | Scenario |
|---|---|---|
| GRK1 `grok` installed, no separate `cursor-agent` → `grok` | a `grok`, `agent`, or `cursor-agent` pane | `a herdr pane running Grok Build lists harness grok when the grok CLI is installed` |
| GRK2 no `grok` CLI → `cursor` stays | a `cursor-agent` pane | `a herdr cursor-agent pane stays cursor when the grok CLI is not installed` |
| GRK4 separate Cursor `cursor-agent` → `cursor` stays | a `cursor-agent` pane, `grok` also installed | `a herdr cursor-agent pane stays cursor when Cursor's cursor-agent is a separate install` |
| GRK3 any other harness → unchanged | a `claude` pane and a `codex` pane | `a herdr pane running Claude or Codex keeps its harness` |

### The live pane listing tells a float from a tiled pane (CR 112)

The read side of `pane:float`. `LivePane.floating` is **required** — every backend can answer, so
absence is not one of its states — and it costs no extra exec anywhere: tmux and zellij read a flag
already in the listing they ask for, and the float-less backends answer `false` by construction.

| Edge | Path (Given) | Scenario |
|---|---|---|
| FLT1 backend has a float → read from its own flag | a float and a tiled pane on each of tmux and zellij | `<backend>'s live pane listing tells a floating pane from a tiled one` |
| FLT2 backend has no float → `false` by construction | a pane on each of herdr, wezterm, cmux, and otty | `<backend>'s live pane listing reports every pane not floating, by construction` |

### The live pane listing reports each pane's working directory (CR 116)

Filtering a listing by directory, and telling two same-named candidates apart, both read this field.
Every backend that has the field answers it in the listing call the adapter already makes. It stays
optional, because a record with no directory at all — a zellij plugin pane, or any cmux surface —
must be able to say so.

| Edge | Path (Given) | Scenario |
|---|---|---|
| CWD1 record carries a directory → reported as `cwd` | a pane in a known directory on each of tmux, herdr, wezterm, zellij, and otty | `<backend>'s live pane listing reports each pane's working directory` |
| CWD2 backend reports no live directory → `cwd` absent | a cmux surface in a known directory | `cmux's live pane listing carries no working directory` |
