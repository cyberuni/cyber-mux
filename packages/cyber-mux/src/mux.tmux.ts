import type { Exec } from './exec.ts'
import { withReason } from './exec.ts'
import { withJumpHistory } from './jump-history.ts'
import type { LivePane, MuxAdapter, MuxReadOptions, MuxTarget, OpenedPane, RegionPane, WorkspaceTab } from './mux.ts'
import { assertRatioInRange } from './ratio.ts'
import { isReadTruncated } from './read-window.ts'
import { type EnclosingSplit, enclosingSplit } from './region-tree.ts'
import { pollForOutput } from './wait-output.ts'

/**
 * The tmux window user option `MuxOpenOptions.workspaceGroup` is stored in. A user option (the
 * `@` prefix) is tmux's own mechanism for a value it stores but never interprets, so tmux carries
 * the tag without cyber-mux teaching it anything: it survives a window rename, and `list-windows`
 * both reads it back (`#{@cm_ws}`) and filters on it server-side (`-f '#{==:#{@cm_ws},<id>}'`).
 *
 * Named here rather than spelled at each use so the write side and every read side cannot drift.
 * Server-lifetime, like every window: it dies with the tmux server, along with the windows it tags.
 */
export const TMUX_WORKSPACE_GROUP_OPTION = '@cm_ws'

/**
 * The tmux window user option a grouped window's OWN name is stored in — the name the caller gave the
 * tab, beside the group id, because tmux's single `window_name` field no longer holds it.
 *
 * tmux has ONE name field per space. A caller that composes a display name out of a tab's name
 * (`pool - editor`) has destroyed `editor`, and there is no sound way back: splitting on the separator
 * is ambiguous (`acme - beta - main` reads two legal ways), and reading the display name verbatim
 * re-prefixes it on every round trip (`pool - pool - editor`). So the original is stored here and read
 * back from here — the same rule the group id follows, one tier down. The display name is a human's to
 * read; this is what a machine reads.
 *
 * A user option (the `@` prefix) for `TMUX_WORKSPACE_GROUP_OPTION`'s reasons exactly: tmux stores it
 * without interpreting it, it survives a window rename, and `list-windows` reads it back
 * (`#{@cm_tab}`). Named here rather than spelled at each use so the write side and every read side
 * cannot drift.
 */
export const TMUX_TAB_NAME_OPTION = '@cm_tab'

/**
 * Make a value tmux would format-expand mean only itself. `-c`, `new-window -n`, `rename-window` and
 * `select-pane -T` are expanded as formats, so `#(…)` in any of them runs a shell command (verified on
 * 3.7c with a client attached; without one the job may not start, which hides it). A template supplies
 * these through `dir` and `label`. Doubling `#` is the format language's escape; a `#[` style run is
 * left alone, since it runs nothing and tmux keeps both halves of a doubled one.
 */
function literal(value: string): string {
	return value.replace(/#+(?![#[])/g, (run) => run + run)
}

/**
 * `-u`, led on EVERY tmux invocation this adapter makes.
 *
 * tmux(1): "-u  Write UTF-8 output to the terminal even if the first environment variable of LC_ALL,
 * LC_CTYPE, or LANG that is set does not contain \"UTF-8\" or \"UTF8\"." Without it — and a substring
 * test on those three variables is the whole of tmux's decision — the command client is not UTF-8, and
 * tmux SANITIZES what it prints: every byte outside printable ASCII becomes a literal `_`.
 *
 * That is not a cosmetic loss, it is this adapter's parser. The listing formats separate their fields
 * with a TAB, and a tab is 0x09. Measured on 3.7c, one binary, one isolated `-L` socket, only the
 * environment differing:
 *
 *     env -i PATH=… HOME=… tmux -L p list-panes -a -F '#{pane_id}<TAB>#{window_id}' | cat -A  ->  %0_@0
 *     env -i PATH=… HOME=… LANG=C.UTF-8 tmux …                                      | cat -A  ->  %0^I@0
 *     env -i PATH=… HOME=… tmux -u -L p list-panes …                                | cat -A  ->  %0^I@0
 *
 * So a caller with no locale — a systemd unit, a cron job, a container entrypoint, a non-interactive
 * ssh session — got N panes collapsed into ONE record whose id was the whole line. Not a throw and not
 * an empty result: a plausible wrong answer, which anything culling or reconciling on the listing then
 * acted on (#177).
 *
 * Uniform rather than scoped to the `-F` calls, for two reasons. The mangling is a whole CLASS, not
 * one separator: measured, EVERY byte below 0x20, plus 0x7f, plus every non-ASCII byte, comes back as
 * `_` — so `#{pane_title}` and `#{pane_current_path}` lose their non-ASCII content too, and a fix that
 * only re-picked the separator would leave that half of the bug standing. And a flag that is on some
 * invocations and not others is a flag someone eventually forgets; one choke point cannot be bypassed
 * by adding a call site.
 *
 * Chosen over pinning a locale on the child environment, which was the other candidate. `LC_ALL=C`
 * does NOT fix it (measured: still `_` — tmux wants the string "UTF-8", not any valid locale), so a
 * pin has to name a UTF-8 locale that the host actually has, and `C.UTF-8` is a glibc spelling that
 * macOS does not ship. It would also mean widening `Exec` to carry an environment, which it does not
 * do today. `-u` is tmux's own answer to exactly this question and needs neither.
 *
 * rmux was measured too and is NOT affected — it emits a real tab under `env -i` — so `mux.rmux.ts` is
 * deliberately left alone. See the `177-locale-safe-tmux-output` ADR.
 */
function runTmux(exec: Exec, args: string[]): string | null {
	return exec('tmux', ['-u', ...args])
}

/** tmux backend — detected via `$TMUX`. */
export const tmuxMuxAdapter: MuxAdapter = withJumpHistory({
	name: 'tmux',

	// `split-window -l N%` sizes a split; see `toTmuxSize` for the inversion it needs.
	canSizeSplits: true,

	/**
	 * `new-pane` opens a floating pane — tmux 3.7's own new command ("Add floating panes. These are
	 * panes which sit above the layout ('tiled panes') like popups but unlike popups are not modal and
	 * behave like panes", CHANGES 3.6b → 3.7), bound to `*` by default.
	 *
	 * Declared UNCONDITIONALLY rather than probed off `tmux -V`, and that is deliberate: this adapter
	 * takes no version reading anywhere (its `-l`, `-e` and `@`-option paths are all declared the same
	 * way), and a version probe would cost an exec on every resolution to pre-empt a failure tmux
	 * already reports precisely. On tmux ≤ 3.6 the command does not exist and `new-pane` fails with
	 * tmux's own `unknown command` — surfaced by the `withReason` throw in `open`, which names the
	 * command that failed. A silent wrong-pane is the failure mode worth engineering against, and this
	 * has none: there is nothing for an absent `new-pane` to be mistaken for.
	 *
	 * Both sides of this placement are now pinned against a real 3.7c binary — the read side by
	 * `#{pane_floating_flag}`, the create side by the `new-pane` rows in `mux.tmux.integration.test.ts`.
	 * The branch below was originally written off tmux's CHANGES file, because the tmux installed when
	 * it landed was 3.6b and had no `new-pane` to run it against.
	 */
	canFloatPanes: true,

	/**
	 * `true` — `resize-pane -Z`, and it is one of the oldest things tmux does. Verified live on 3.7c:
	 * `list-commands` reports `resize-pane (resizep) [-DLMRTUZ] …`, and driving `-Z` against a
	 * three-pane window flipped `#{window_zoomed_flag}` and grew `#{pane_width}` from 40 to 80.
	 *
	 * Declared even though the verb is a TOGGLE and the seam's is absolute: what this flag answers is
	 * whether the backend can be made to honor `setPaneZoom` at all, and tmux can, because it also
	 * reports the state the toggle has to be guarded by (`isPaneZoomed`). A backend with the toggle and
	 * no read would have to omit this — that is otty's position, not tmux's.
	 */
	canZoomPanes: true,

	/**
	 * `true` for both, against two commands tmux has had for as long as it has had windows. Verified
	 * live on 3.7c in a throwaway server: `move-pane -d -h -s %2 -t %1` carried %2 out of window @0
	 * and left it at `l=101` in @1 — to the RIGHT of %1, which is what makes `-h` the `'right'` side —
	 * and `break-pane -d -s %1 -P -F` answered `@2 %1` with %1 gone from @0.
	 *
	 * Neither verb has the ACTIVE-pane trap `setPaneZoom` had to work around: `-s` is honored as
	 * given. Measured, not assumed — with %0 active, `move-pane -s %1` moved %1 and left %0 where it
	 * was, and `break-pane -s %1` broke out %1 rather than the active pane.
	 */
	canMovePanes: true,
	canBreakPanes: true,

	/**
	 * Every route passes `-d`, so no open moves the attached client. tmux is the backend where this
	 * cost the most to make true: `-d` was already on `new-window`, but `split-window` and `new-pane`
	 * were issuing it nowhere, and both ACTIVATE what they create. Measured on 3.7c rather than read
	 * off the man page — a bare `split-window` in a session focused on %0 left %1 active, and a bare
	 * `new-pane` did the same for the float; with `-d` each left focus on %0 and still printed the new
	 * id through `-P -F`. So the flag costs the id report nothing, which is what makes it free to add.
	 *
	 * There is no focus move to undo on top of that, unlike zellij: `-t` targets the pane to split
	 * directly, so tmux never has to VISIT a pane to choose it.
	 */
	focusOnOpen: 'preserved',

	open(exec, opts) {
		// tmux has fewer tiers than herdr: no Workspace level, and "window" is its name for the Tab
		// concept. So both 'workspace' (own visible space) and 'tab' collapse to a new WINDOW — the
		// finest "own visible space" unit tmux offers, visible in the status bar and reachable by
		// `select-window` (which cross-window beaming/focus relies on). `-d` opens it in the
		// background without stealing the caller's focus. A pane is never placed in a detached
		// (`new-session -d`) session — that is invisible to the attached client and unreachable by
		// beaming; a truly-detached session would be a separate explicit intent.
		const at = opts.at ?? 'tab'
		const window = at === 'workspace' || at === 'tab'
		// `-e` is on BOTH `split-window` and `new-window` (tmux(1): `new-window [-abdkPS] [-c
		// start-directory] [-e environment] ...`), so env is native at EVERY tier — which it must be:
		// a template's root pane is the region's own pane, born by the window open rather than by any
		// split, so scoping this to the split path would silently drop that pane's env.
		const env = opts.env ? Object.entries(opts.env).flatMap(([k, v]) => ['-e', `${k}=${v}`]) : []
		// A group id tags the WINDOW this open created. It no longer drives the FORMAT — `#{window_id}`
		// is now asked for unconditionally, because `OpenedPane.tab` is required and tmux's Tab is its
		// Window, so every open owes the window it landed in. This deliberately gives up the property
		// that an ungrouped open emitted byte-identical argv to before: tmux only reports what `-F`
		// asks for, and deriving the window from the pane afterwards would be the extra call the field
		// is specified to cost nothing. An honest, uniformly-present field beats identical argv.
		//
		// `group` still gates the tagging itself: a caller that did not ask is not grouped, and a split
		// creates no window of its own to tag (tagging the caller's would group a space the caller
		// never opened).
		const group = window && opts.workspaceGroup != null
		// A tab and a real \t: the pane id and window id are both `%`/`@`-prefixed and contain no
		// whitespace, so a tab separates them unambiguously.
		const format = '#{pane_id}\t#{window_id}'
		// `from` and `size` are declared INSIDE the split branch, and that placement is the whole
		// defense — not a guard. Both are pane concepts: `-t` targets the pane to split, `-l` sizes the
		// split against it, and a window is neither placed nor sized relative to a pane. Scoping them
		// here is what makes the leak unwritable: the window branch cannot spread a value that is not
		// in its scope, so wiring one in is a compile error rather than a wrong flag. A `!window` guard
		// at function scope would be strictly weaker — it leaves the value reachable and merely empties
		// it, so the same mistake compiles and goes quiet. herdr scopes these identically; this is the
		// one adapter that had not caught up.
		let args: string[]
		if (at === 'pane:float') {
			// tmux 3.7's `new-pane` — a pane above the tiled layout, taking no share of the region and so
			// resizing none of its panes. `-t` anchors it the same way it targets a split: without it tmux
			// resolves the ACTIVE pane's window, which is the user's and only coincidentally the caller's.
			// `-e`, `-c`, `-P` and `-F` are all on `new-pane` exactly as they are on `split-window`, so the
			// env, the cwd and the id report need no second spelling here.
			//
			// `ratio` is dropped, and the reason is worth stating precisely because the obvious one is
			// wrong. It is NOT that `new-pane` has no sizing flag: `-l size` and `-p percentage` are both
			// in its synopsis, identical to `split-window`, and it ACCEPTS them and SILENTLY IGNORES them
			// (verified on 3.7c: `-l 30%` and `-p 30` each produced the same default pane as no flag at
			// all). Only `-x`/`-y` size a float, and they take COLUMNS and LINES — absolute cells, not a
			// fraction of a split that never happened. So the flag does not exist to be dropped; it lies,
			// and passing one would be a size the caller believes in and tmux never applied. `ratio` is
			// dropped here per `MuxOpenOptions.ratio`, on the one backend that CAN size a split. (The
			// default is half the window's width by a quarter its height — 40x6 in an 80x24 window,
			// pinned live in the integration suite.)
			//
			// No `-T` either: it names a floating pane's title only from 3.8, while the pane itself lands
			// in 3.7, so the label rides the same post-birth `select-pane -T` rename every other pane
			// placement already takes below — one spelling, and one that works on 3.7.
			//
			// `-d` suppresses the float's own activation, which a bare `new-pane` performs: it makes the
			// float the ACTIVE pane of the window it landed in (measured on 3.7c). That activation used to
			// stand, and it bought one accidental safety property worth naming as it goes — tmux refuses
			// to split a float ("size or position can't split a floating pane"), so a target-less
			// `split-window` issued right after one FAILED rather than landing somewhere unintended.
			//
			// Losing it costs nothing, because `-d` removes the thing that made the target-less split
			// land on the float in the first place. Focus is now exactly where it was before the open, so
			// a later split with no `from` resolves to the pane it would have resolved to had the float
			// never happened — the backend default the seam documents, rather than a pane the open moved
			// the user onto. A loud failure was only ever the better of two wrong answers; not moving
			// focus is the right one. The integration suite pins the new property in the old row's place.
			const anchor = opts.from ? ['-t', opts.from.id] : []
			args = ['new-pane', '-d', ...anchor, ...env, '-c', literal(opts.cwd), '-P', '-F', format]
		} else if (window) {
			// `-d` keeps focus on the caller (opens the window in the background) — without it tmux
			// switches the attached client to the new window, stealing the caller's focus. The returned
			// pane id and subsequent `send-keys -t` still target the new pane. This was the adapter's
			// only `-d` for a long time; it is now on all three routes, which is what lets this backend
			// declare `focusOnOpen`.
			args = ['new-window', '-d', ...env, '-c', literal(opts.cwd), '-P', '-F', format]
		} else {
			// `-t` whenever the caller names a pane. Without it tmux does NOT split the calling pane — it
			// splits the session's ACTIVE pane, ignoring `$TMUX_PANE` outright (verified on tmux 3.7c: a
			// `split-window` run inside pane %1, with `$TMUX_PANE` correctly reading %1, split the active
			// %0 instead). The two coincide while a human types, which is why the default reads as
			// harmless and is not; a program driving a pane it is not focused on gets the wrong one.
			const from = opts.from ? ['-t', opts.from.id] : []
			// Empty unless the caller asks, so a split that names no ratio emits no `-l` and tmux applies
			// its own even default.
			const size = opts.ratio != null ? ['-l', toTmuxSize(opts.ratio)] : []
			const direction = at === 'pane:down' ? '-v' : '-h'
			// `-d` for `new-window`'s reason one tier down: a bare `split-window` makes the NEW pane the
			// session's active one (measured on 3.7c — splitting a session focused on %0 left %1 active),
			// which is the same focus theft `-d` has always suppressed on the window route. `-P -F` still
			// reports the new pane's id with it, so nothing downstream changes.
			args = ['split-window', '-d', direction, ...from, ...size, ...env, '-c', literal(opts.cwd), '-P', '-F', format]
		}
		// A window takes its name at birth — `-n` also turns tmux's `automatic-rename` off for it, so
		// the name survives whatever the pane goes on to run. A pane has no such flag; its title is
		// set after the split.
		if (window && opts.label) args.splice(1, 0, '-n', literal(opts.label))
		const out = runTmux(exec, args)
		if (!out) throw new Error(withReason(exec, `tmux ${args[0]} failed`))
		const [pane, windowId] = splitOpenReport(out, args[0]!)
		// The window this pane landed in IS its tab — tmux's Tab is its Window. For a new window that
		// is the window just opened; for a split it is the caller's own window, which the split landed
		// in without opening a tab of its own. Both are exactly what tmux reports here.
		//
		// No `workspace`: tmux has no workspace tier — `workspace` and `tab` both collapse to a Window —
		// so it has nothing to report, which is not the same as reporting that nothing is there. Absent
		// is the seam's own convention for a fact a backend cannot answer (`OpenedPane.workspace`,
		// `isPaneFocused`'s `undefined`); reporting a null here would assert a "none" tmux never said.
		// `tab` is the opposite case and is never absent: every multiplexer has the Tab level.
		const target: OpenedPane = { id: pane, tab: windowId }
		// Through `group`, not a second `set-option` spelled here: grouping a space this open just
		// created and grouping one that was already open are the same act, so one spelling per backend
		// is the only way the two cannot drift. It costs no call — tmux has no `new-window` flag to set
		// an option at birth, so this was ALREADY a second call after the window exists — and it still
		// runs before any `--launch` submit, so the window is grouped before anything runs in it.
		//
		// No name: `open` knows only the DISPLAY name it just wrote with `-n`, which is exactly the
		// composed name that must never be stored as the space's own. A caller that composed one knows
		// the original and calls `group` itself with it; one that did not compose has nothing to store,
		// its display name already being its own name.
		if (group && windowId) tmuxMuxAdapter.group(exec, { id: windowId }, opts.workspaceGroup!)
		// Through `rename`, not a second `select-pane -T` spelled here: post-birth pane naming and the
		// seam's rename are the same act, so one spelling per backend is the only way the two cannot
		// drift. A window took its name at birth via `-n` above and needs nothing here.
		if (!window && opts.label) tmuxMuxAdapter.rename(exec, target, 'pane', opts.label)
		// `submit`, not `sendText` — a launch command has to actually run, and `submit` is the only
		// verb that supplies the Enter.
		if (opts.launch) tmuxMuxAdapter.submit(exec, target, opts.launch)
		return target
	},

	rename(exec, target, tier, name) {
		// tmux's two tiers are two different verbs, and the pane one is not `rename-pane` (no such
		// command exists) — a pane's name IS its title, set through `select-pane -T`.
		if (tier === 'tab') {
			// `rename-window`, because a tab is a Window on tmux — the same collapse `open` makes, where
			// both 'workspace' and 'tab' become a window. This also pins the name against tmux's
			// `automatic-rename`, exactly as `new-window -n` does at birth.
			runTmux(exec, ['rename-window', '-t', target.id, literal(name)])
			return
		}
		// `-T` makes `select-pane` a pure title write: tmux returns as soon as it has set the title and
		// never reaches the code that would make the pane active (verified on 3.7c), so this moves no
		// focus despite the verb's name. That is what lets it serve a rename's read-only side effects.
		runTmux(exec, ['select-pane', '-t', target.id, '-T', literal(name)])
	},

	group(exec, target, group, name) {
		// A window user option — tmux's own mechanism for a value it stores but never interprets. It
		// survives a window rename (unlike a name-encoded grouping), and tmux filters on it server-side
		// (`list-windows -f '#{==:#{@cm_ws},<id>}'`). Set verbatim: opaque means this adapter never
		// parses, splits, or derives the value, and never reads it off the label.
		runTmux(exec, ['set-option', '-w', '-t', target.id, TMUX_WORKSPACE_GROUP_OPTION, group])
		// The space's own name, beside the group, because tmux's single `window_name` may now hold a
		// display name composed out of it — see TMUX_TAB_NAME_OPTION. Only when the caller has one:
		// nothing to store is not the same as an empty name, and no adapter invents one.
		if (name !== undefined) runTmux(exec, ['set-option', '-w', '-t', target.id, TMUX_TAB_NAME_OPTION, name])
	},

	sendText(exec, target, text) {
		// `-l` is mandatory, not a nicety: without it tmux resolves each argument as a key name first
		// and only falls back to characters ("if the string is not recognised as a key, it is sent as
		// a series of characters"), so a bare `send-keys -t <p> Up` would press the arrow instead of
		// typing the word. `-l` disables that lookup outright.
		runTmux(exec, ['send-keys', '-t', target.id, '-l', text])
	},

	sendKeys(exec, target, keys) {
		runTmux(exec, ['send-keys', '-t', target.id, ...keys.map(toTmuxKey)])
	},

	submit(exec, target, text) {
		// No `-l` here: a bare Enter must resolve as the KEY, which is exactly what the key lookup is
		// for. `''` is the bare-flush case too — `send-keys -l ''` would be a no-op typing nothing,
		// leaving the staged buffer unsent.
		if (!text) {
			runTmux(exec, ['send-keys', '-t', target.id, 'Enter'])
			return
		}
		// Two calls, unavoidably: tmux has no atomic literal-text-plus-Enter primitive. `-l` applies to
		// the whole argument list, so `send-keys -l <text> Enter` would type a literal "Enter" after the
		// text rather than pressing it. The composed path is what `submit`'s outcome-not-command
		// contract exists to permit.
		tmuxMuxAdapter.sendText(exec, target, text)
		runTmux(exec, ['send-keys', '-t', target.id, 'Enter'])
	},

	read(exec, target, opts?: MuxReadOptions | undefined) {
		const text = capturePane(exec, target, opts?.lines)
		if (!opts?.truncation) return { text }
		// An unbounded window omitted nothing by construction — the answer costs no probe at the one end
		// where it is already known.
		if (opts.lines === 'all') return { text, truncated: false }
		// One row deeper, in tmux's own units: `-S -N` starts the capture N rows INTO the history above
		// the visible screen, so `-S -(N+1)` is exactly this window plus one older row — and a bare read
		// (no `lines`) is the screen alone, whose one-deeper form is `-S -1`. tmux clamps a start line
		// past the top of the history rather than failing, so on a pane with nothing above the window the
		// deeper capture comes back the same length and the answer is `false` without a special case.
		//
		// So the answer is about rows above what was RETURNED, not above `lines`: tmux's `-S -N` is a
		// start OFFSET into the history and the capture still runs to the bottom of the screen, so a
		// `lines: 3` read hands back the viewport plus 3 — and a pane whose output has not yet overflowed
		// its viewport is honestly `false` at any window, because nothing was omitted. Verified against a
		// real tmux binary (`mux.tmux.integration.test.ts`), which is the only place that claim can hold.
		const deeper = capturePane(exec, target, (opts.lines ?? 0) + 1)
		return { text, truncated: isReadTruncated(text, deeper) }
	},

	// tmux has no wait-for-output primitive — `wait-for` synchronizes on a channel some other tmux
	// command signals, which says nothing about what a pane PRINTED. So the wait is the shared poll over
	// this adapter's own `capture-pane` read; see `pollForOutput` for the cadence and liveness rules.
	waitForOutput(exec, target, opts) {
		return pollForOutput(tmuxMuxAdapter, exec, target, opts)
	},

	focus(exec, target) {
		// A bare `select-pane` only moves focus within the caller's OWN attached session/window — a
		// peer's pane can live in a different tmux session and window entirely, so that alone would
		// silently no-op on the attached client. Resolve the pane's session + window from
		// `list-panes -a` first and drive the beam in order: switch-client (session), then
		// select-window, then select-pane. Resolution happens BEFORE any switch is issued, so an
		// unresolvable pane throws instead of a partial or false-success beam.
		const out = runTmux(exec, ['list-panes', '-a', '-F', '#{pane_id} #{session_name} #{window_id}'])
		const { sessionName, windowId } = parsePaneLocation(out, target.id)
		runTmux(exec, ['switch-client', '-t', sessionName])
		runTmux(exec, ['select-window', '-t', windowId])
		runTmux(exec, ['select-pane', '-t', target.id])
	},

	teardown(exec, target) {
		runTmux(exec, ['kill-pane', '-t', target.id])
	},

	paneExists(exec, target) {
		// `has-session` hits when the pane id happens to name a session; otherwise scan every pane
		// server-wide for the id (pane ids are globally unique across sessions).
		if (runTmux(exec, ['has-session', '-t', target.id]) !== null) return true
		return (runTmux(exec, ['list-panes', '-a', '-F', '#{pane_id}']) ?? '').split('\n').includes(target.id)
	},

	isPaneFocused(exec, target) {
		// `list-panes -a` server-wide, one line per pane: pane_id, whether it's the active pane of its
		// window, whether its window is the current one of its session, and the session's attached
		// client count. Focused iff all three hold; unresolvable (line missing) or no output → unknown,
		// never a false `false` — a caller can't tell "not focused" from "couldn't find the pane" here.
		const out = runTmux(exec, [
			'list-panes',
			'-a',
			'-F',
			'#{pane_id} #{pane_active} #{window_active} #{session_attached}',
		])
		if (!out) return undefined
		const line = out.split('\n').find((l) => l.split(' ')[0] === target.id)
		if (!line) return undefined
		const [, paneActive, windowActive, sessionAttached] = line.split(' ')
		// EVERY field checked for presence before any of them is read, not just the last one. A line
		// that came back SHORT — one format token unexpanded, one field empty — used to leave
		// `paneActive`/`windowActive` `undefined`, and `undefined === '1'` is `false`, so a listing this
		// code could not actually parse answered "not focused" with full confidence. That is the plain
		// wrong answer this member's whole tri-state exists to avoid; an unparseable line is a query
		// that could not be answered.
		if (paneActive === undefined || windowActive === undefined || sessionAttached === undefined) return undefined
		return paneActive === '1' && windowActive === '1' && sessionAttached !== '0'
	},

	/**
	 * `resize-pane -Z`, which is a TOGGLE — the seam's member is absolute, so the state is read first
	 * and the toggle issued only when it differs (`isPaneZoomed` below). All of it verified live on
	 * tmux 3.7c.
	 *
	 * **`select-pane` before `-Z`, and it is not redundant.** `resize-pane -Z -t <pane>` on a window
	 * that is ALREADY zoomed on a DIFFERENT pane does not transfer the zoom — it just unzooms, leaving
	 * the other pane active and nothing zoomed (measured: with %1 zoomed, `-Z -t %2` left `z=0` on
	 * every pane and %1 still active). Naming the pane is not enough on tmux; the zoom follows the
	 * ACTIVE pane. `select-pane -t <pane>` fixes both halves at once — it unzooms the window as a side
	 * effect of moving the active pane, and it makes the target the pane `-Z` will zoom.
	 *
	 * That `select-pane` is also why zooming MOVES FOCUS here, which `MuxAdapter.setPaneZoom`
	 * declares rather than compensates. It is not a cost this adapter chose: a bare `-Z -t <pane>` on
	 * an unfocused pane already makes that pane active on tmux, so there is no focus-preserving
	 * spelling to prefer.
	 *
	 * Unzooming needs no `select-pane`: the guard has already established that THIS pane is the zoomed
	 * one, so it is already the active pane and a bare `-Z` restores it in place, moving nothing.
	 */
	setPaneZoom(exec, target, zoomed) {
		if (tmuxMuxAdapter.isPaneZoomed(exec, target) === zoomed) return
		if (zoomed && runTmux(exec, ['select-pane', '-t', target.id]) === null) {
			throw new Error(withReason(exec, `tmux could not select pane ${target.id}`))
		}
		if (runTmux(exec, ['resize-pane', '-Z', '-t', target.id]) === null) {
			throw new Error(withReason(exec, `tmux could not ${zoomed ? 'zoom' : 'unzoom'} pane ${target.id}`))
		}
	},

	/**
	 * `#{window_zoomed_flag}` AND `#{pane_active}`, because tmux's flag is per WINDOW: it reads `1` on
	 * every pane of a zoomed window, including the small ones behind the zoomed one (verified live on
	 * 3.7c — with %1 zoomed, all three panes reported `z=1`). The pane that is actually big is the
	 * window's ACTIVE pane, so the per-pane answer the seam promises is the conjunction.
	 *
	 * Read out of `list-panes -a`, the same server-wide listing `isPaneFocused` uses, rather than
	 * `display-message -p -t <pane>`: display-message answers a pane that no longer exists with a blank
	 * line and exit code 0 (measured on 3.7c), which is indistinguishable from a real answer whose
	 * fields did not expand. A missing LINE is unambiguous, and `undefined` is then the honest report
	 * rather than a false `false`.
	 *
	 * `#{session_attached}` is deliberately NOT part of this, unlike `isPaneFocused`'s answer: a pane
	 * is zoomed in its window whether or not any client is looking, and a detached session's zoom is
	 * still there when a client attaches.
	 */
	isPaneZoomed(exec, target) {
		const out = runTmux(exec, ['list-panes', '-a', '-F', '#{pane_id} #{window_zoomed_flag} #{pane_active}'])
		if (!out) return undefined
		const line = out.split('\n').find((l) => l.split(' ')[0] === target.id)
		if (!line) return undefined
		const [, zoomedFlag, paneActive] = line.split(' ')
		return zoomedFlag === '1' && paneActive === '1'
	},

	/**
	 * `move-pane -s <src> -t <dst>`, with `-h`/`-v` choosing the side. Measured on 3.7c: `-h` lands the
	 * moved pane to the RIGHT of the destination (`l=101` beside a destination at `l=0 w=100`) and
	 * `-v` lands it BELOW, which is the mapping this member's `'right'`/`'down'` takes.
	 *
	 * `-d` is not decoration: without it tmux SELECTS the destination window and makes the moved pane
	 * active, dragging an attached client to a window the caller never asked to look at (measured —
	 * a bare `move-pane` left the client on @1 with %1 active there). With it the client stays put and
	 * the destination's own active pane is untouched.
	 *
	 * The re-read afterwards is what turns tmux's `void` command into the seam's `OpenedPane`.
	 * `move-pane` has no `-P`/`-F` at all — unlike `break-pane` below — so the window the pane landed
	 * in has to be asked for, and asking doubles as the confirmation that the pane survived the move.
	 * No `workspace`: tmux has no such tier, and `open` reports none either.
	 */
	movePane(exec, target, destination, side) {
		if (
			runTmux(exec, ['move-pane', '-d', side === 'down' ? '-v' : '-h', '-s', target.id, '-t', destination.id]) === null
		) {
			throw new Error(withReason(exec, `tmux could not move pane ${target.id} to ${destination.id}`))
		}
		return tmuxPaneLocation(exec, target.id, 'move')
	},

	/**
	 * `break-pane -s <src> -P -F`, which reports the pane and its NEW window in the same call — so
	 * unlike `movePane` this needs no second read. Driven on 3.7c: with %0 active, `break-pane -d -s
	 * %1` answered `@2 %1` and left %0 alone in @0.
	 *
	 * `at` is ignored, and that is the tier collapse `open` already makes rather than a member
	 * ignoring its argument: tmux has no workspace tier, so `'tab'` and `'workspace'` are both a new
	 * Window here, exactly as `MuxPlacement`'s two space placements both are. The returned
	 * `OpenedPane` carries no `workspace`, which is how a caller sees the collapse rather than being
	 * told a false one.
	 *
	 * `-d` for `movePane`'s reason. Breaking out a pane that is already alone in its window is a
	 * no-op that reports its existing window (measured on 3.7c) — the seam declares that rather than
	 * spending a read to normalize it.
	 */
	breakPane(exec, target, _at) {
		const out = runTmux(exec, ['break-pane', '-d', '-s', target.id, '-P', '-F', '#{pane_id} #{window_id}'])
		if (!out) throw new Error(withReason(exec, `tmux could not break out pane ${target.id}`))
		const [pane, window] = out.trim().split(' ')
		if (!pane || !window) throw new Error(`tmux break-pane did not report the pane and window of ${target.id}`)
		return { id: pane, tab: window }
	},

	/**
	 * Tab-separated, not space — the same rule `describeTmuxRegion` follows, and for the same reason:
	 * `pane_current_path` and `pane_title` can both contain spaces. The old space-separated format
	 * recovered the cwd by rejoining everything after the command, which works only while the cwd is
	 * the LAST field. A label is a human's and may hold anything, so appending one to that format would
	 * make both fields unrecoverable — `my worker` and `/repo/my dir` cannot be told apart by a space.
	 * A tab can appear in neither id nor command, and the two free-text fields are separated by one.
	 */
	listPanes(exec): LivePane[] {
		const out = runTmux(exec, [
			'list-panes',
			'-a',
			'-F',
			// `#{pane_floating_flag}` rides the format this call ALREADY sends, so reporting a float
			// costs no second exec — tmux 3.7's flag, `1` for a `new-pane` float and `0` for a tiled
			// pane (verified live on 3.7c). On tmux <= 3.6 the variable does not exist and tmux expands
			// it to the empty string, which reads as `false` — the only answer available on a tmux that
			// cannot open a float in the first place, and the true one.
			'#{pane_id}\t#{pane_current_command}\t#{pane_current_path}\t#{pane_title}\t#{host}\t#{pane_floating_flag}',
		])
		if (!out) return []
		return out
			.split('\n')
			.filter(Boolean)
			.map((line) => {
				const [id, , cwd, title, host, floating] = line.split('\t')
				const pane: LivePane = { id: id ?? '', mux: 'tmux' as const, floating: floating === '1' }
				if (cwd) pane.cwd = cwd
				const label = paneLabel(title, host)
				if (label) pane.label = label
				return pane
			})
			.filter((p) => p.id !== '')
	},

	regions: {
		describeRegion(exec, target) {
			return describeTmuxRegion(exec, target.id)
		},

		/**
		 * `resize-pane -x/-y` in CELLS, never `-x <percent>`, and the difference is not cosmetic: tmux
		 * takes a percentage of the WINDOW, while the seam's `ratio` is a fraction of the pane's own
		 * SPLIT REGION. Those are the same number only in a two-pane window, so a nested layout would be
		 * sized against the wrong denominator — silently, and only for the users with more than one
		 * split. Cells computed from the rects tmux just reported are exact at every depth.
		 *
		 * Verified against a live tmux 3.7c (`mux.tmux.integration.test.ts`): `-x` sizes the target pane
		 * and its sibling absorbs the difference, `-y` does the same on a stacked split, and a resize
		 * inside a nested region leaves the outer divider where it was.
		 */
		resizePane(exec, target, ratio) {
			const panes = describeTmuxRegion(exec, target.id)
			const split = enclosingSplit(panes, target.id)
			if (!split) throw new Error(`tmux pane ${target.id} is the only pane in its region — there is no split to resize`)
			const flag = split.direction === 'right' ? '-x' : '-y'
			const cells = toTmuxResizeCells(split, ratio)
			if (runTmux(exec, ['resize-pane', '-t', target.id, flag, String(cells)]) === null) {
				throw new Error(withReason(exec, `tmux could not resize pane ${target.id}`))
			}
		},

		/**
		 * tmux has NO workspace tier — `workspace` and `tab` both collapse onto a Window — so a workspace
		 * is not a fact this backend holds. What it holds is the grouping TAG the walk wrote
		 * (`MuxOpenOptions.workspaceGroup`, stored in a window user option), so the read here is
		 * literally *"which windows carry this group id"*.
		 *
		 * The tag, never the label. `list-windows -a` spans SESSIONS, so a bare name match would
		 * over-collect a same-named window from another session, and taking the workspace off a
		 * `<workspace> - <tab>` label is unsound in the first place (`acme - beta - main` splits two ways,
		 * both legal). `-f '#{==:#{@cm_ws},<id>}'` keys on what actually identifies the group, filtered
		 * server-side — the tag survives a window rename, which a name-encoded grouping does not.
		 *
		 * A window with NO tag is a workspace of ONE: the honest answer for a window nobody grouped, and
		 * it costs no further call — the caller's own window is the whole workspace.
		 */
		describeWorkspace(exec, target) {
			// One call for both facts: the caller's window and that window's tag. `display-message -p`
			// resolves the pane target and prints the format, so nothing has to be matched out of a
			// server-wide listing. Tab-separated — an id and a tag cannot contain one; a window NAME can,
			// but it is last, so a name with a tab in it cannot displace anything.
			const out = runTmux(exec, [
				'display-message',
				'-p',
				'-t',
				target.id,
				`#{window_id}\t#{${TMUX_WORKSPACE_GROUP_OPTION}}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`,
			])
			if (!out) throw new Error(withReason(exec, `tmux could not resolve the workspace around pane ${target.id}`))
			const [windowId, group, ownName, ...nameParts] = out.split('\n')[0]!.split('\t')
			if (!windowId) throw new Error(`tmux did not report the window around pane ${target.id}`)
			// Untagged: this window is a workspace of one. Not an error and not an empty list — nobody
			// grouped it, and one window is exactly what that means.
			if (!group) return [tmuxTab(exec, windowId, ownName, nameParts.join('\t'))]
			const listed = runTmux(exec, [
				'list-windows',
				'-a',
				'-F',
				`#{window_id}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`,
				'-f',
				`#{==:#{${TMUX_WORKSPACE_GROUP_OPTION}},${group}}`,
			])
			if (!listed) throw new Error(withReason(exec, `tmux could not enumerate the windows grouped as ${group}`))
			const tabs = listed
				.split('\n')
				.filter(Boolean)
				.map((line) => line.split('\t'))
				.filter(([id]) => Boolean(id))
				// `window_name` is LAST and absorbs any tab it contains, which is why it is rejoined rather
				// than destructured: a window name is a human's and may hold anything.
				.map(([id, own, ...rest]) => tmuxTab(exec, id!, own, rest.join('\t')))
			if (tabs.length === 0) throw new Error(`tmux reported no windows grouped as ${group}`)
			return tabs
		},
	},
})

/**
 * One window, read as a tab: its id, the tab's OWN name, and its region's geometry.
 *
 * `ownName` is what `group` stored (`TMUX_TAB_NAME_OPTION`) and it WINS, because `windowName` is the
 * display name — on a grouped window that is the composed `pool - editor`, whose `editor` tmux's
 * single name field no longer holds. Reporting the display name instead would compound the prefix on
 * every capture/apply round trip (`pool - pool - editor`), and splitting it back apart is the unsound
 * parse the option exists to refuse.
 *
 * The window name is the FALLBACK, not a second guess: a window carrying no stored name is one nobody
 * composed a display name for, so its name already IS its own name. That covers the untagged window —
 * a workspace of one — and any window a caller grouped without naming.
 */
function tmuxTab(
	exec: Exec,
	windowId: string,
	ownName: string | undefined,
	windowName: string | undefined,
): WorkspaceTab {
	const tab: WorkspaceTab = { id: windowId, panes: describeTmuxRegion(exec, windowId) }
	const label = ownName || windowName
	if (label) tab.label = label
	return tab
}

/**
 * Every pane of the region `id` names, with its rectangle. `id` is a pane id (that pane's own window)
 * or a window id (that window) — `list-panes -t` resolves both, which is what lets the region read and
 * the workspace read share one query instead of two that could drift apart.
 *
 * `-t` scopes `list-panes` to ONE window — the region tier, which is what capture captures. Without
 * `-a`, so this never reaches the panes of some other window.
 *
 * `#{pane_left}`/`#{pane_top}` are window-relative, and the widths exclude the divider column tmux
 * draws between panes (a 200-wide window split side by side reports 119 + 80, not 200) — both are
 * exactly what `RegionPane.rect` documents, so nothing is adjusted here.
 *
 * Tab-separated, not space: `pane_current_path` and `pane_title` can both contain spaces, and
 * splitting a path on spaces is how a directory with one in it silently becomes the wrong pane.
 */
function describeTmuxRegion(exec: Exec, id: string): RegionPane[] {
	const out = runTmux(exec, [
		'list-panes',
		'-t',
		id,
		'-F',
		'#{pane_id}\t#{pane_left}\t#{pane_top}\t#{pane_width}\t#{pane_height}\t#{pane_current_path}\t#{pane_title}\t#{host}',
	])
	if (!out) throw new Error(withReason(exec, `tmux could not describe the region around pane ${id}`))
	const panes: RegionPane[] = []
	for (const line of out.split('\n').filter(Boolean)) {
		const [paneId, left, top, width, height, cwd, title, host] = line.split('\t')
		if (!paneId) continue
		const pane: RegionPane = {
			id: paneId,
			rect: { x: Number(left), y: Number(top), width: Number(width), height: Number(height) },
		}
		if (cwd) pane.cwd = cwd
		const label = paneLabel(title, host)
		if (label) pane.label = label
		panes.push(pane)
	}
	if (panes.length === 0) throw new Error(`tmux reported no panes in the region around pane ${id}`)
	return panes
}

/**
 * A tmux pane's label — its title, unless that title is the hostname tmux handed it.
 *
 * **tmux has no "unset title"**: it defaults `pane_title` to the hostname, so a pane nobody ever named
 * reports a name nobody chose, and every pane in an untouched session reports the SAME one. Exporting
 * that would label them all `zeta`, and `zeta` would then resolve to every pane in the session —
 * ambiguity manufactured out of nothing. A title that differs from the host is one someone set
 * (cyber-mux's own `select-pane -T` among them), so it is the author's and survives.
 *
 * One home for the rule, called by BOTH reads — `listPanes` (which a name resolves against) and
 * `describeTmuxRegion` (which a capture exports). Two spellings of a heuristic this load-bearing is
 * how the listing and the capture come to disagree about which panes are named.
 *
 * The comparison is the workaround, not the shape of the thing: herdr has the honest primitive and
 * omits the key outright until a pane is renamed, so it needs no rule at all.
 */
function paneLabel(title: string | undefined, host: string | undefined): string | undefined {
	return title && title !== host ? title : undefined
}

/**
 * The `-P -F '#{pane_id}\t#{window_id}'` report EVERY open asks for, split back into its two ids.
 * Tab-separated because neither id can contain a tab.
 *
 * A report that does not carry both throws rather than returning half an answer: the window is the
 * pane's tab, which `OpenedPane.tab` promises is always present, and it is also what a grouping open
 * tags. Guessing either would be worse than failing — a caller would name or group nothing and never
 * learn it.
 */
function splitOpenReport(out: string, command: string): [string, string] {
	const [pane, windowId] = out.split('\t')
	if (!pane || !windowId) throw new Error(`tmux ${command} did not report the new pane's id and window id`)
	return [pane, windowId]
}

/**
 * Where a pane lives NOW, as the `OpenedPane` a relocation has to answer with — the read `move-pane`
 * cannot give, because it has no `-P`/`-F` to report through.
 *
 * Server-wide `list-panes -a` rather than `display-message -p -t <pane>`, for `isPaneZoomed`'s
 * reason: display-message answers a pane that no longer exists with a blank line and exit code 0, so
 * a move that silently lost its pane would read as a successful one. A missing LINE is unambiguous,
 * and here it means the relocation did not land — which throws rather than reporting a false success.
 *
 * No `workspace` on the result: tmux has no such tier, so a relocation reports none exactly as an
 * `open` does.
 */
function tmuxPaneLocation(exec: Exec, id: string, verb: string): OpenedPane {
	const out = runTmux(exec, ['list-panes', '-a', '-F', '#{pane_id} #{window_id}'])
	const line = (out ?? '').split('\n').find((l) => l.split(' ')[0] === id)
	if (!line) throw new Error(`tmux could not resolve pane ${id} after the ${verb}`)
	const [, windowId] = line.split(' ')
	if (!windowId) throw new Error(`tmux did not report a window for pane ${id} after the ${verb}`)
	return { id, tab: windowId }
}

/**
 * The seam's `ratio` as the CELL count `resize-pane -x/-y` wants for the target pane.
 *
 * Computed through the SECOND side rather than the target directly, because that is the definition
 * `ratioOf` (`region-tree.ts`) reads a live split back with, and a write that used the other formula
 * would not round-trip: tmux eats a column for the divider, so `first / (first + second)` and
 * `1 - second / total` disagree by exactly that column. Going through the second side means a region
 * described at 0.6 and resized to 0.6 is a no-op, which is the property a caller restoring a drifted
 * layout depends on.
 *
 * The divider is MEASURED (`extent - targetExtent - otherExtent`) rather than assumed to be one
 * column: it is the same arithmetic on a backend that draws no divider, so nothing here is tmux-shaped
 * beyond the flag it renders into.
 */
function toTmuxResizeCells(split: EnclosingSplit, ratio: number): number {
	assertRatioInRange(ratio)
	const second = Math.round((split.targetIsFirst ? 1 - ratio : ratio) * split.extent)
	if (!split.targetIsFirst) return second
	const divider = split.extent - split.targetExtent - split.otherExtent
	return split.extent - divider - second
}

/**
 * `ratio` is the fraction kept by the ORIGINAL pane; tmux's `-l` sizes the NEW one. So this INVERTS
 * — `1 - ratio` — where herdr's `--ratio` passes the same number through untouched. The two backends
 * genuinely convert in opposite directions, and applying the inversion to both (or to neither) is
 * the way this gets silently backwards: a 0.333 template would size the original pane at 67%.
 *
 * Percent rather than cells: tmux takes `-l` as either, and a percentage is the only form that means
 * the same thing without first querying the region's size.
 */
function toTmuxSize(ratio: number): string {
	assertRatioInRange(ratio)
	return `${Math.round((1 - ratio) * 100)}%`
}

/**
 * The core vocabulary's tmux spelling. Exactly one member differs — probed, not read off tmux(1):
 * tmux has no `Backspace` key name, so it would *type* the word (its unrecognized-token fallback);
 * its name for that key is `BSpace` (tmux(1): "the following special key names are accepted: Up,
 * Down, Left, Right, BSpace, BTab, DC ..."). Every other core key — `Up` `Down` `Left` `Right`
 * `Enter` `Escape` `Tab` `Space` `C-c` `F1`-`F12` — is already tmux's own name for it.
 *
 * Deliberately a rename table, NOT a validation table: a token outside the core is forwarded
 * verbatim (the contract), so this must not reject what it does not recognize. Keeping a full tmux
 * key list here would make the passthrough a second vocabulary to maintain.
 */
const TMUX_KEY_RENAMES: Readonly<Record<string, string>> = { Backspace: 'BSpace' }

/**
 * One spelling of the capture, taken by `read` for the snapshot AND for the one-row-deeper truncation
 * probe — so the two differ in exactly the number they disagree about and nothing else. `lines`
 * omitted is tmux's own default window: the visible screen, with no `-S` at all.
 */
function capturePane(exec: Exec, target: MuxTarget, lines: number | 'all' | undefined): string {
	const args = ['capture-pane', '-p', '-t', target.id]
	// `-S -` is tmux's own spelling for "the start of the history" — exact, no stand-in number needed.
	// Verified against a real binary: a 24-row viewport read back 65 rows with it (`-S -`), 24 without.
	if (lines === 'all') args.push('-S', '-')
	else if (lines != null) args.push('-S', `-${lines}`)
	return runTmux(exec, args) ?? ''
}

function toTmuxKey(key: string): string {
	return TMUX_KEY_RENAMES[key] ?? key
}

/**
 * `tmux list-panes -a -F '#{pane_id} #{session_name} #{window_id}'` lists every pane server-wide.
 * Resolving fails — no line's pane id matches `id` — when the pane no longer exists in the backend,
 * and that must throw so `focus` never issues a switch-client/select-window against a pane it
 * couldn't actually resolve.
 */
function parsePaneLocation(out: string | null, id: string): { sessionName: string; windowId: string } {
	const line = (out ?? '').split('\n').find((l) => l.split(' ')[0] === id)
	// No `withReason` here, deliberately: this is a pure parser, not a command runner. Its failure is
	// "no line matched", not "a command failed", so the runner's most recent reason belongs to some
	// other command entirely and attributing it here would be a confident lie.
	if (!line) throw new Error(`peer's pane ${id} could not be resolved to beam to`)
	const [, sessionName, windowId] = line.split(' ')
	return { sessionName: sessionName!, windowId: windowId! }
}
