import { describe, expect, it } from 'vitest'
import type { Exec } from './exec.ts'
import { TMUX_TAB_NAME_OPTION, TMUX_WORKSPACE_GROUP_OPTION, tmuxMuxAdapter } from './mux.tmux.ts'
import type { MuxPlacement, MuxSpaceTier } from './mux.ts'

function fakeExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
	return (_cmd, args) => {
		// Every tmux invocation this adapter makes leads with `-u` — see `runTmux` in `mux.tmux.ts`, and
		// #177 for what tmux does to a TAB without it. Asserted HERE rather than spelled into each row's
		// expected argv: this pins the flag on EVERY recorded call, not just the rows that happen to
		// assert a full argv, and it leaves those rows about the command they are actually about.
		expect(args[0]).toBe('-u')
		const verb = args.slice(1)
		calls.push(verb)
		return responses[verb[0]!] ?? null
	}
}

describe('spec:cyber-mux/mux/placement', () => {
	it('placement-launch-command-submitted', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		const target = tmuxMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'pane:right' })
		expect(target).toEqual({ id: '%9', tab: '@1' })
		expect(calls[0]).toEqual(['split-window', '-d', '-h', '-c', '/unit', '-P', '-F', '#{pane_id}\t#{window_id}'])
		// --launch SUBMITS: typed literally, then Enter — so the command actually runs rather than
		// sitting staged. Two calls, since tmux has no atomic literal-text-plus-Enter primitive.
		expect(calls[1]).toEqual(['send-keys', '-t', '%9', '-l', 'claude'])
		expect(calls[2]).toEqual(['send-keys', '-t', '%9', 'Enter'])
	})

	// The outline is ONE key, so tmux's three Examples rows fold under this one static title. tmux's
	// Tab is its Window, so 'workspace' and 'tab' report the same KIND of thing (the window just
	// opened) even though they are the tier distinction tmux collapses — which is fine here, because
	// this outline is about the tab FIELD, not about that distinction.
	it.each<{ at: MuxPlacement; response: Record<string, string>; tab: string }>([
		{ at: 'tab', response: { 'new-window': '%2\t@2' }, tab: '@2' },
		{ at: 'workspace', response: { 'new-window': '%2\t@2' }, tab: '@2' },
		// A split opens no window of its own, so tmux reports the window it LANDED in — the caller's.
		{ at: 'pane:right', response: { 'split-window': '%9\t@1' }, tab: '@1' },
	])('placement-open-reports-tab', ({ at, response, tab }) => {
		const calls: string[][] = []
		const opened = tmuxMuxAdapter.open(fakeExec(calls, response), { cwd: '/unit', at })
		expect(opened.tab).toBe(tab)
		// Read from the output the pane id already comes from — the SAME `-F` on the SAME call, which
		// is what makes it cost nothing. One call, and that call asked for both ids together.
		expect(calls).toHaveLength(1)
		expect(calls[0]).toContain('#{pane_id}\t#{window_id}')
	})

	// The outline is ONE key, so both of tmux's Examples rows fold under this one static title.
	// tmux's two tiers are two DIFFERENT verbs rather than one verb with a noun (unlike herdr), so
	// the rows assert the whole argv each tier emits — that is the entire content of the claim.
	it.each<{ tier: MuxSpaceTier; id: string; expected: string[] }>([
		// A tab is a Window on tmux, so it is `rename-window` — not a "tab" verb tmux does not have.
		{ tier: 'tab', id: '@4', expected: ['rename-window', '-t', '@4', 'ledger'] },
		// A pane has no rename verb at all; its name IS its title.
		{ tier: 'pane', id: '%7', expected: ['select-pane', '-t', '%7', '-T', 'ledger'] },
	])('placement-rename-after-birth', ({ tier, id, expected }) => {
		const calls: string[][] = []
		tmuxMuxAdapter.rename(fakeExec(calls), { id }, tier, 'ledger')
		expect(calls).toEqual([expected])
	})

	// The read-only claim, asserted as the ABSENCE of any other call rather than as the presence of
	// the rename: a rename that also beamed the client would still emit the right rename argv, so
	// only the exact-call-list assertion can catch it. `select-window`/`switch-client` would move
	// focus and `new-window` would open a space — none may appear, and nothing else may either.
	it('placement-rename-no-focus-no-create', () => {
		const calls: string[][] = []
		// A window the caller is not in — the rename addresses it by id, never by visiting it.
		tmuxMuxAdapter.rename(fakeExec(calls), { id: '@9' }, 'tab', 'ledger')
		expect(calls).toEqual([['rename-window', '-t', '@9', 'ledger']])
	})

	// tmux carries env natively via `-e` at every tier, so the launch command it submits must be the
	// bare command — never `env KEY=VALUE claude` prefixed on top of the env it already set.
	it.each<{ at: MuxPlacement; response: Record<string, string> }>([
		{ at: 'pane:right', response: { 'split-window': '%9\t@1' } },
		{ at: 'tab', response: { 'new-window': '%2\t@2' } },
		{ at: 'workspace', response: { 'new-window': '%2\t@2' } },
	])('placement-native-env-no-double-prefix', ({ at, response }) => {
		const calls: string[][] = []
		tmuxMuxAdapter.open(fakeExec(calls, response), {
			cwd: '/unit',
			at,
			env: { ROLE: 'worker' },
			launch: 'claude',
		})
		const open = calls.find((c) => c[0] === 'split-window' || c[0] === 'new-window')!
		expect(open).toContain('-e')
		expect(open).toContain('ROLE=worker')
		// The command is typed literally — never as an `env ...` prefix.
		expect(calls.some((c) => c[0] === 'send-keys' && c.includes('-l') && c.includes('claude'))).toBe(true)
		expect(calls.every((c) => c.every((a) => !a.startsWith('env ')))).toBe(true)
	})

	// Extra: exact argv across three placements together; no single scenario id names this compound
	// assertion, and each placement's own claim is proven individually elsewhere in this file.
	it('open() defaults to tab and honors pane:right / pane:down / tab placement', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%1\t@1', 'new-window': '%2\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', launch: 'x', at: 'pane:right' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', launch: 'x', at: 'pane:down' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', launch: 'x', at: 'tab' })
		// Assert on the placement calls themselves rather than fixed offsets into `calls`: a
		// `--launch` now costs two send-keys calls (literal text, then Enter), so positional
		// indexing would break on a change that has nothing to do with placement.
		const placements = calls.filter((c) => c[0] === 'split-window' || c[0] === 'new-window')
		expect(placements).toEqual([
			['split-window', '-d', '-h', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
			['split-window', '-d', '-v', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
			['new-window', '-d', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
		])
	})

	// `from` is what makes `pane:*` mean the CALLING pane. Without `-t`, tmux splits the session's
	// ACTIVE pane and ignores $TMUX_PANE outright — verified against tmux 3.7c, where a
	// `split-window` run inside %1 (with $TMUX_PANE=%1) split the active %0 instead. These assert
	// the flag because that is the entire fix: the wrong-pane split is silent, so only the emitted
	// argv distinguishes a correct call from a broken one.
	it('placement-from-names-split-target', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', from: { id: '%3' } })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:down', from: { id: '%3' } })
		expect(calls.filter((c) => c[0] === 'split-window')).toEqual([
			['split-window', '-d', '-h', '-t', '%3', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
			['split-window', '-d', '-v', '-t', '%3', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
		])
	})

	it('placement-from-ignored-by-tab-workspace', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%2\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'tab', from: { id: '%3' } })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'workspace', from: { id: '%3' } })
		// No `-t`: a window is not placed relative to a pane, so leaking `from` here would target
		// the new window at an unrelated pane's session.
		expect(calls.filter((c) => c[0] === 'new-window')).toEqual([
			['new-window', '-d', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
			['new-window', '-d', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'],
		])
	})

	// `ratio` is the fraction kept by the ORIGINAL pane; tmux's `-l` sizes the NEW one, so this
	// adapter INVERTS where herdr's passes the same number straight through. Asserting the literal
	// flag is the cheapest guard against the inversion being applied twice, or to the wrong backend.
	it('placement-ratio-sign-convention', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', from: { id: '%3' }, ratio: 0.333 })
		expect(calls[0]).toEqual([
			'split-window',
			'-d',
			'-h',
			'-t',
			'%3',
			'-l',
			'67%',
			'-c',
			'/u',
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
		// 33% would be the un-inverted number — the exact shape of getting this backwards.
		expect(calls[0]).not.toContain('33%')
	})

	// Half is its own complement, so this is the one input the inversion cannot be seen through —
	// 50% either way. It earns its place for the opposite reason to the case above: an even split is
	// what anyone reaches for first by hand, so the value most likely to be used as a smoke test is
	// the one that proves least. Pin it so it at least cannot silently stop being 50%.
	// Extra: no dedicated scenario id for this rounding-boundary edge case beyond the sign convention.
	it('an even split converts to half regardless of the inversion', () => {
		const calls: string[][] = []
		tmuxMuxAdapter.open(fakeExec(calls, { 'split-window': '%9\t@1' }), {
			cwd: '/u',
			at: 'pane:right',
			from: { id: '%3' },
			ratio: 0.5,
		})
		expect(calls[0]).toContain('50%')
	})

	// tmux takes `-l` as a whole percent, so the conversion rounds — and a ratio landing exactly on
	// .5 is where a swap to floor/ceil or truncation would show. 0.125 inverts to 87.5%, which rounds
	// half-up to 88%; truncating would say 87%.
	// Extra: no dedicated scenario id for the rounding-boundary case.
	it('a ratio on the rounding boundary rounds half up', () => {
		const calls: string[][] = []
		tmuxMuxAdapter.open(fakeExec(calls, { 'split-window': '%9\t@1' }), {
			cwd: '/u',
			at: 'pane:right',
			from: { id: '%3' },
			ratio: 0.125,
		})
		expect(calls[0]).toContain('88%')
	})

	it('placement-ratio-omitted-even-default', () => {
		const calls: string[][] = []
		tmuxMuxAdapter.open(fakeExec(calls, { 'split-window': '%9\t@1' }), { cwd: '/u', at: 'pane:right' })
		expect(calls[0]).not.toContain('-l')
	})

	// A window is not sized against a pane, so `-l` must never reach `new-window`. Every other ratio
	// check uses a pane placement, so this is the only one covering the window tiers.
	//
	// What this catches is now narrow, and deliberately so: `size` is lexically scoped inside the
	// pane-split branch (as herdr's always was), so the window branch cannot spread a value it
	// cannot see — the ordinary way to break this does not compile. The wrong subject left is an
	// author who hoists `size` back out to function scope AND spreads it into the window branch,
	// which is exactly the compound move this rejects. It is a backstop against the structure being
	// dismantled, not against a flag being passed.
	it.each(['tab', 'workspace'] as const)('placement-ratio-not-for-tab-workspace', (at) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/unit', at, ratio: 0.3 })
		expect(calls[0]![0]).toBe('new-window')
		expect(calls[0]).not.toContain('-l')
		// neither the number as given nor its inversion — the two ways a leak would look.
		expect(calls[0]).not.toContain('30%')
		expect(calls[0]).not.toContain('70%')
	})

	// The seam refuses a ratio outside `0 < ratio < 1` rather than render `-l -50%` (above 1) or a
	// whole-region `-l 100%` (0). It throws BEFORE the split command reaches tmux, so no broken split
	// is created — the loud-over-quiet answer the boundary now takes.
	it.each([1.5, 0])('placement-ratio-out-of-range-rejected', (ratio) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		expect(() => tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', ratio })).toThrow(
			/ratio must be strictly between 0 and 1/,
		)
		expect(calls).toEqual([])
	})

	it('placement-env-each-var-own-flag', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', env: { ROLE: 'worker', TIER: 'gpu' } })
		expect(calls[0]).toEqual([
			'split-window',
			'-d',
			'-h',
			'-e',
			'ROLE=worker',
			'-e',
			'TIER=gpu',
			'-c',
			'/u',
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
	})

	it('placement-env-no-launch-blank-shell', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', env: { ROLE: 'worker' } })
		expect(calls[0]).toContain('ROLE=worker')
		expect(calls.some((c) => c[0] === 'send-keys')).toBe(false)
	})

	it('placement-backend-declares-can-size', () => {
		expect(tmuxMuxAdapter.canSizeSplits).toBe(true)
	})

	// ── the workspace group ──
	// The label here is deliberately one the group id could be mis-read OUT of: `oak - ridge - mill`
	// splits into group `oak` with tab `ridge - mill` exactly as well as group `oak - ridge` with tab
	// `mill`. So an adapter that derived the grouping from the label would emit one of those, and an
	// assertion on the exact value catches it. The group id itself carries the same separator, so
	// "forwarded verbatim" is distinguishable from "split on ' - ' and took a piece".
	it('placement-group-id-opaque', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%4\t@8' })
		tmuxMuxAdapter.open(exec, {
			cwd: '/quarry',
			at: 'tab',
			label: 'oak - ridge - mill',
			workspaceGroup: 'shift - a',
		})
		const set = calls.find((c) => c[0] === 'set-option')
		// Verbatim, separator and all — never a piece of it, and never anything the label could have
		// produced: the id reaches the backend as the opaque value the caller handed over.
		expect(set?.at(-1)).toBe('shift - a')
		expect(set).not.toContain('oak - ridge - mill')
		expect(set).not.toContain('oak')
		expect(set).not.toContain('shift')
	})

	// tmux has no Workspace tier, so the grouping has nowhere structural to live. A window USER
	// option (`@`-prefixed) is tmux's own mechanism for a value it stores but never interprets: it
	// survives `rename-window` (unlike a name-encoded grouping) and `list-windows` can filter on it
	// server-side via `#{@cm_ws}`. Asserting the whole argv is what pins "natively": a stash in
	// cyber-mux's own memory would satisfy any weaker check while leaving tmux unable to filter.
	it('placement-tmux-group-id-window-option', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%4\t@8' })
		tmuxMuxAdapter.open(exec, { cwd: '/quarry', at: 'tab', workspaceGroup: 'shift-a' })
		// `-w` scopes the option to the WINDOW, targeted by the window id the open itself reported —
		// so the tag lands on the window this call created and no other.
		expect(calls).toContainEqual(['set-option', '-w', '-t', '@8', TMUX_WORKSPACE_GROUP_OPTION, 'shift-a'])
		// The window id has to be asked for at birth, in the report the pane id already rides out on —
		// not bought with a second round trip.
		expect(calls[0]).toEqual(['new-window', '-d', '-c', '/quarry', '-P', '-F', '#{pane_id}\t#{window_id}'])
		// A user option, which is what makes it tmux's to filter on rather than an inert string.
		expect(TMUX_WORKSPACE_GROUP_OPTION.startsWith('@')).toBe(true)
		// The tag is written BEFORE anything the caller launches starts running in the window.
		const setAt = calls.findIndex((c) => c[0] === 'set-option')
		expect(setAt).toBe(1)
	})

	// `open` cannot be the only way in: a caller that did not open the space still has to group it,
	// and it holds that space's id the moment the open returns. The claim is not merely that the
	// verb works — it is that the verb and `open`'s option are ONE spelling, so they cannot drift.
	it('placement-group-existing-space', () => {
		const direct: string[][] = []
		// A window that already exists — nothing opens it here, which is the whole point.
		tmuxMuxAdapter.group(fakeExec(direct), { id: '@8' }, 'shift-a')
		// The backend stores the id ON THAT SPACE: `-w` scopes it to the window, targeted by id.
		expect(direct).toEqual([['set-option', '-w', '-t', '@8', TMUX_WORKSPACE_GROUP_OPTION, 'shift-a']])

		// The SAME command open itself issues to group a space it just created. Compared as argv
		// rather than asserted twice: two spellings that agree today are exactly what drifts, and a
		// second `set-option` hand-written inside `open` would pass a per-call check while being free
		// to diverge on the next edit.
		const viaOpen: string[][] = []
		tmuxMuxAdapter.open(fakeExec(viaOpen, { 'new-window': '%4\t@8' }), {
			cwd: '/quarry',
			at: 'tab',
			workspaceGroup: 'shift-a',
		})
		expect(viaOpen.filter((c) => c[0] === 'set-option')).toEqual(direct)
		// And routing costs NO call: tmux has no birth flag for a window option, so grouping was
		// already a second call after the window exists. An exact count — a verb that grouped by
		// re-querying and then setting would emit the right set-option and still be wrong.
		expect(viaOpen).toHaveLength(2)
	})

	// tmux has ONE name field per space. A caller that composes a display name out of the tab's name
	// has DESTROYED the original, and splitting it back out is unsound. So the own name is stored
	// beside the group — the same rule the group id follows, one tier down.
	it('placement-tmux-name-stored-separately-from-group', () => {
		const calls: string[][] = []
		tmuxMuxAdapter.group(fakeExec(calls), { id: '@8' }, 'shift-a', 'editor')
		// Stored as the space's own name, verbatim.
		expect(calls).toContainEqual(['set-option', '-w', '-t', '@8', TMUX_TAB_NAME_OPTION, 'editor'])
		// SEPARATELY from its display name: the display name is tmux's `window_name`, and this write
		// must not touch it. A verb that stored the own name by renaming the window would satisfy
		// "stores editor" while destroying the composed name the human reads.
		expect(calls.some((c) => c[0] === 'rename-window')).toBe(false)
		expect(calls.flat()).not.toContain('window_name')
		// Two distinct options, never one: the group and the name are different facts, and a reader
		// that had to split one value apart would be back to the ambiguous parse this refuses.
		expect(TMUX_TAB_NAME_OPTION).not.toBe(TMUX_WORKSPACE_GROUP_OPTION)
		// A user option, like the group — tmux stores it without interpreting it, and it survives the
		// rename that composed the display name in the first place.
		expect(TMUX_TAB_NAME_OPTION.startsWith('@')).toBe(true)
		expect(calls).toHaveLength(2)
	})

	it('placement-group-id-not-invented', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%4\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/quarry', at: 'tab', label: 'oak - ridge - mill' })
		// Not "no id derived from the label" — no window option AT ALL. A window nobody grouped stays
		// ungrouped, and reads back as a workspace of one.
		expect(calls.some((c) => c[0] === 'set-option')).toBe(false)
		expect(calls.flat()).not.toContain(TMUX_WORKSPACE_GROUP_OPTION)
		// And nothing is even asked for: the ungrouped open emits the argv it always did.
		expect(calls[0]).toEqual([
			'new-window',
			'-n',
			'oak - ridge - mill',
			'-d',
			'-c',
			'/quarry',
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
	})

	// The regression this exists to stop: a tag cyber-mux wrote is its own bookkeeping, not a tier
	// tmux gained, so surfacing it as `workspace` would be a confident lie about the backend's
	// shape. Absent rather than false — the same convention `isPaneFocused`'s `unknown` follows.
	it('placement-group-id-not-reported-as-workspace', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%4\t@8' })
		const opened = tmuxMuxAdapter.open(exec, { cwd: '/quarry', at: 'tab', workspaceGroup: 'shift-a' })
		// The tag WAS written — this is the grouped case, not a vacuous pass.
		expect(calls.some((c) => c[0] === 'set-option')).toBe(true)
		// Absent, and not merely `!== 'shift-a'`: no `workspace` key at all, so no consumer reading
		// the pane can find one to report.
		expect(opened).toEqual({ id: '%4', tab: '@8' })
		expect('workspace' in opened).toBe(false)
		expect(opened.workspace).toBeUndefined()
	})

	// `new-window` takes `-e` too (tmux(1): `new-window [-abdkPS] [-c start-directory] [-e
	// environment] ...`), so env is native at EVERY tier. That matters because a template's root pane
	// is born by the window open, never by a split — scoping env to the split path would drop it.
	// The title is static rather than interpolated so every tier folds into the one scenario key.
	it.each([
		[
			'pane:right' as const,
			[
				'split-window',
				'-d',
				'-h',
				'-e',
				'ROLE=planner',
				'-e',
				'TIER=cpu',
				'-c',
				'/unit',
				'-P',
				'-F',
				'#{pane_id}\t#{window_id}',
			],
		],
		[
			'tab' as const,
			[
				'new-window',
				'-d',
				'-e',
				'ROLE=planner',
				'-e',
				'TIER=cpu',
				'-c',
				'/unit',
				'-P',
				'-F',
				'#{pane_id}\t#{window_id}',
			],
		],
		[
			'workspace' as const,
			[
				'new-window',
				'-d',
				'-e',
				'ROLE=planner',
				'-e',
				'TIER=cpu',
				'-c',
				'/unit',
				'-P',
				'-F',
				'#{pane_id}\t#{window_id}',
			],
		],
	])('placement-env-native-at-birth', (at, expected) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%9\t@1', 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/unit', at, env: { ROLE: 'planner', TIER: 'cpu' } })
		expect(calls[0]).toEqual(expected)
	})

	// Extra: birth-naming combined with env in one call is not itself a dedicated scenario id.
	it('open({at:workspace, env, label}) names the window and sets its env together', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/unit', at: 'workspace', label: 'render-farm', env: { ROLE: 'planner' } })
		expect(calls[0]).toEqual([
			'new-window',
			'-n',
			'render-farm',
			'-d',
			'-e',
			'ROLE=planner',
			'-c',
			'/unit',
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
	})

	it('placement-from-omitted-tracks-focus', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right' })
		// The pre-`from` behavior, kept for a caller that cannot identify itself: tmux's active
		// pane is a guess, but it is a better outcome than refusing to open at all.
		expect(calls[0]).toEqual(['split-window', '-d', '-h', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'])
		expect(calls[0]).not.toContain('-t')
	})

	it('placement-omitted-defaults-to-tab', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%2\t@1' })
		const target = tmuxMuxAdapter.open(exec, { cwd: '/u', launch: 'x' })
		expect(target).toEqual({ id: '%2', tab: '@1' })
		expect(calls[0]).toEqual(['new-window', '-d', '-c', '/u', '-P', '-F', '#{pane_id}\t#{window_id}'])
	})

	// tmux has no workspace tier — `workspace` and `tab` both collapse to a Window — so it has
	// nothing to report here, which is NOT the same as reporting that nothing is there. The field is
	// absent, never a false "none": `toEqual` pins the exact shape, so a stray `workspace: null`
	// would fail this.
	it.each(['workspace', 'tab', 'pane:right', 'pane:down'] as const)('placement-tmux-no-workspace-tier', (at) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%20\t@1', 'split-window': '%20\t@1' })
		const target = tmuxMuxAdapter.open(exec, { cwd: '/unit', at })
		expect(target).toEqual({ id: '%20', tab: '@1' })
		expect('workspace' in target).toBe(false)
	})

	it('placement-tmux-workspace-visible-window', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%20\t@1' })
		const target = tmuxMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'workspace' })
		expect(target).toEqual({ id: '%20', tab: '@1' })
		// A window (visible in the status bar, select-window-able), not a new-session -d detached
		// session that the attached client can't see or beam to.
		expect(calls[0]).toEqual(['new-window', '-d', '-c', '/unit', '-P', '-F', '#{pane_id}\t#{window_id}'])
		expect(calls.some((c) => c[0] === 'new-session')).toBe(false)
		expect(calls[1]).toEqual(['send-keys', '-t', '%20', '-l', 'claude'])
		expect(calls[2]).toEqual(['send-keys', '-t', '%20', 'Enter'])
	})

	it('placement-open-no-launch-blank-pane', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		const target = tmuxMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right' })
		expect(target).toEqual({ id: '%9', tab: '@1' })
		expect(calls).toHaveLength(1)
		expect(calls.some((c) => c[0] === 'send-keys')).toBe(false)
	})

	// Extra: error-message shape for a null exec report is not itself a dedicated scenario id.
	it('open() throws when tmux reports no pane', () => {
		const exec: Exec = () => null
		expect(() => tmuxMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude' })).toThrow(/new-window/)
		// A runner that cannot say why yields the bare failure — no dangling em-dash, no guess.
		expect(() => tmuxMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude' })).toThrow(/^tmux new-window failed$/)
	})

	// Extra: error-message shape for a backend-supplied reason is not itself a dedicated scenario id.
	it('open() carries the backend’s own reason for refusing a split', () => {
		// The real case this exists for: a pool too large for the region. tmux says "no space for new
		// pane" on stderr and, before `lastError`, the seam dropped it — leaving the caller a bare
		// "tmux split-window failed" to act on.
		const exec: Exec = () => null
		exec.lastError = 'no space for new pane'
		expect(() => tmuxMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:down', from: { id: '%4' } })).toThrow(
			/^tmux split-window failed — no space for new pane$/,
		)
	})

	// Extra: tmux has no workspace binding to a worktree at all — nothing in placement/lookup/driving
	// specs it; kept as a smoke check that the field is simply absent on this adapter.
	it('binds no worktree to a workspace — tmux has no workspace tier to bind one to', () => {
		expect(tmuxMuxAdapter.worktree).toBeUndefined()
	})

	// Extra: birth-naming via --label is documented in placement.feature's header but has no
	// dedicated scenario id distinct from the rename-after-birth scenarios above.
	it.each(['workspace', 'tab'] as const)('open({at:%s}) names the window with --label', (at) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'new-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/unit', at, label: 'my-name' })
		// `-n` at birth also turns tmux's automatic-rename off, so the name survives what the pane runs.
		expect(calls[0]).toEqual([
			'new-window',
			'-n',
			'my-name',
			'-d',
			'-c',
			'/unit',
			'-P',
			'-F',
			'#{pane_id}\t#{window_id}',
		])
	})

	// Extra: birth-naming a pane via select-pane -T is not itself a dedicated scenario id.
	it('open({at:pane:right}) titles the pane after the split — tmux has no name flag there', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'split-window': '%9\t@1' })
		tmuxMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right', label: 'my-name' })
		expect(calls[0]).toEqual(['split-window', '-d', '-h', '-c', '/unit', '-P', '-F', '#{pane_id}\t#{window_id}'])
		expect(calls[1]).toEqual(['select-pane', '-t', '%9', '-T', 'my-name'])
	})

	// Extra: absence-of-naming is not itself a dedicated scenario id.
	it('open() names nothing when no label is given', () => {
		const calls: string[][] = []
		tmuxMuxAdapter.open(fakeExec(calls, { 'new-window': '%9\t@1' }), { cwd: '/unit', at: 'tab' })
		expect(calls[0]).not.toContain('-n')
		expect(calls.some((c) => c[0] === 'select-pane')).toBe(false)
	})

	/**
	 * `describeRegion` is OPTIONAL on the seam — a backend that cannot describe its own region omits
	 * it entirely. The tmux adapter must implement it, so bind it once here: if it ever goes missing
	 * these tests fail loudly on that fact rather than silently skipping every case below.
	 */
	const describeRegion = tmuxMuxAdapter.regions?.describeRegion
	if (!describeRegion) throw new Error('the tmux adapter must implement describeRegion')

	// Real capture from tmux 3.6b: a 200x50 window split into 3 panes (two stacked on the left,
	// one full-height on the right), queried from pane %0.
	const REGION_OUT = [
		'%0\t0\t0\t119\t34\t/repo\tzeta\tzeta',
		'%2\t0\t35\t119\t15\t/repo\tzeta\tzeta',
		'%1\t120\t0\t80\t50\t/repo\teditor\tzeta',
	].join('\n')

	// Extra: describeRegion has no matching scenario in mux/placement, mux/driving, mux/lookup, or
	// mux/detection — bound only by the module-scope guard above; left as a harmless extra per the
	// bridge convention.
	it('describeRegion() queries list-panes scoped to the pane’s own window, not -a', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': REGION_OUT })
		describeRegion(exec, { id: '%0' })
		expect(calls[0]).toEqual([
			'list-panes',
			'-t',
			'%0',
			'-F',
			'#{pane_id}\t#{pane_left}\t#{pane_top}\t#{pane_width}\t#{pane_height}\t#{pane_current_path}\t#{pane_title}\t#{host}',
		])
		// Scoped to the target's own window: -a would reach every window server-wide, which is
		// exactly what a region query must not do.
		expect(calls[0]).not.toContain('-a')
	})

	it('describeRegion() parses every pane’s rect from the real 3-pane capture', () => {
		const exec = fakeExec([], { 'list-panes': REGION_OUT })
		const panes = describeRegion(exec, { id: '%0' })
		expect(panes.map((p) => p.rect)).toEqual([
			{ x: 0, y: 0, width: 119, height: 34 },
			{ x: 0, y: 35, width: 119, height: 15 },
			{ x: 120, y: 0, width: 80, height: 50 },
		])
	})

	// tmux defaults pane_title to the hostname on an untouched pane — exporting THAT as a label
	// would tag every pane in the window "zeta". A title differing from the host is one someone
	// actually set (cyber-mux's own \`select-pane -T\` among them), and that one survives.
	it('describeRegion() drops a pane_title equal to the host, but keeps one that differs', () => {
		const exec = fakeExec([], { 'list-panes': REGION_OUT })
		const panes = describeRegion(exec, { id: '%0' })
		expect(panes.find((p) => p.id === '%0')?.label).toBeUndefined()
		expect(panes.find((p) => p.id === '%2')?.label).toBeUndefined()
		expect(panes.find((p) => p.id === '%1')?.label).toBe('editor')
	})

	it('describeRegion() parses cwd for every pane', () => {
		const exec = fakeExec([], { 'list-panes': REGION_OUT })
		const panes = describeRegion(exec, { id: '%0' })
		expect(panes.every((p) => p.cwd === '/repo')).toBe(true)
	})

	// Tab-separated, not space: pane_current_path (and pane_title) can contain a space, and
	// splitting on spaces is exactly how a directory with one in it becomes the wrong pane.
	it('describeRegion() survives a cwd containing a space, because the format is tab-separated', () => {
		const out = '%0\t0\t0\t119\t34\t/repo with space\tzeta\tzeta'
		const exec = fakeExec([], { 'list-panes': out })
		const panes = describeRegion(exec, { id: '%0' })
		expect(panes).toEqual([{ id: '%0', rect: { x: 0, y: 0, width: 119, height: 34 }, cwd: '/repo with space' }])
	})

	it('describeRegion() throws when tmux reports nothing', () => {
		const exec: Exec = () => null
		expect(() => describeRegion(exec, { id: '%0' })).toThrow(/could not describe the region/)
	})

	it('describeRegion() throws when tmux reports no panes', () => {
		// A blank line, not '' — '' is falsy and would hit the null-output throw instead of this one.
		const exec = fakeExec([], { 'list-panes': '\n' })
		expect(() => describeRegion(exec, { id: '%0' })).toThrow(/reported no panes/)
	})

	/**
	 * The workspace-wide read. tmux has NO workspace tier, so a workspace is not a fact it holds —
	 * what it holds is the grouping TAG the walk wrote into a window user option. The read is
	 * therefore literally "which windows carry this group id", filtered server-side on the tag.
	 *
	 * Extra: describeWorkspace has no matching scenario in mux/placement, mux/driving, mux/lookup, or
	 * mux/detection — left as a harmless extra per the bridge convention.
	 */
	const describeWorkspace = tmuxMuxAdapter.regions?.describeWorkspace
	if (!describeWorkspace) throw new Error('the tmux adapter must implement describeWorkspace')

	it('describeWorkspace() reads the caller’s window and its tag in one call, then the tagged windows', () => {
		const calls: string[][] = []
		// Each window DISPLAYS the composed `pool - <tab>` and carries its own name in @cm_tab beside
		// the tag — exactly what the walk stored, because composing the display name destroyed the
		// original.
		const exec = fakeExec(calls, {
			'display-message': '@1\tws-7\teditor\tpool - editor',
			'list-windows': ['@1\teditor\tpool - editor', '@2\tlogs\tpool - logs'].join('\n'),
			'list-panes': REGION_OUT,
		})
		const tabs = describeWorkspace(exec, { id: '%0' })
		expect(calls[0]).toEqual([
			'display-message',
			'-p',
			'-t',
			'%0',
			`#{window_id}\t#{${TMUX_WORKSPACE_GROUP_OPTION}}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`,
		])
		// Keyed on the TAG, filtered server-side. `list-windows -a` spans sessions, so a name match
		// would over-collect a same-named window belonging to somebody else's session entirely.
		expect(calls[1]).toEqual([
			'list-windows',
			'-a',
			'-F',
			`#{window_id}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`,
			'-f',
			`#{==:#{${TMUX_WORKSPACE_GROUP_OPTION}},ws-7}`,
		])
		// One region read per tagged window — by WINDOW id, since a workspace's other tabs have no
		// pane the caller named.
		expect(calls.slice(2).map((c) => [c[0], c[1], c[2]])).toEqual([
			['list-panes', '-t', '@1'],
			['list-panes', '-t', '@2'],
		])
		// The tab's OWN name, from the option — never the composed display name the window shows.
		expect(tabs.map((t) => ({ id: t.id, label: t.label, panes: t.panes.length }))).toEqual([
			{ id: '@1', label: 'editor', panes: 3 },
			{ id: '@2', label: 'logs', panes: 3 },
		])
	})

	it('describeWorkspace() throws when tmux cannot resolve the caller’s window', () => {
		expect(() => describeWorkspace(() => null, { id: '%0' })).toThrow(/could not resolve the workspace/)
	})
})

describe('spec:cyber-mux/mux/driving', () => {
	it('driving-send-text-literal-no-enter', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendText(exec, { id: '%3' }, 'hello')
		expect(calls).toEqual([['send-keys', '-t', '%3', '-l', 'hello']])
	})

	it('driving-send-text-literal-no-enter', () => {
		// Without -l, tmux resolves 'Up' as the arrow key and moves the cursor (recalling shell
		// history) instead of typing the word.
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendText(exec, { id: '%3' }, 'Up')
		expect(calls[0]).toEqual(['send-keys', '-t', '%3', '-l', 'Up'])
	})

	it('driving-send-keys-core-vocab', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendKeys(exec, { id: '%3' }, ['Escape', 'Up', 'C-c'])
		expect(calls).toEqual([['send-keys', '-t', '%3', 'Escape', 'Up', 'C-c']])
	})

	it('driving-backspace-renamed-key', () => {
		// tmux has no 'Backspace' key name and would type the word; BSpace is its name for the key.
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendKeys(exec, { id: '%3' }, ['Backspace'])
		// The WHOLE call list, not just the first: the scenario's "never delivered as literal
		// characters" is a claim about every call, and a stray `send-keys -l Backspace` after
		// this one would satisfy an assertion that only looked at calls[0].
		expect(calls).toEqual([['send-keys', '-t', '%3', 'BSpace']])
	})

	it('driving-non-core-key-known-by-backend', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendKeys(exec, { id: '%3' }, ['Home', 'M-x'])
		// No -l anywhere: tmux PRESSES Home rather than typing the word.
		expect(calls).toEqual([['send-keys', '-t', '%3', 'Home', 'M-x']])
	})

	it('driving-unknown-token-not-rescued', () => {
		// A token that names no key at all in tmux's vocabulary, and no rename maps it either. tmux
		// has no way to REFUSE a key name — send-keys just types whatever it does not recognize as a
		// key, so the token reaches tmux unchanged and lands as literal characters on the pane.
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendKeys(exec, { id: '%3' }, ['Zzz'])
		expect(calls).toEqual([['send-keys', '-t', '%3', 'Zzz']])
	})

	it('driving-send-keys-enter-submits', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.sendKeys(exec, { id: '%3' }, ['Enter'])
		expect(calls[0]).toEqual(['send-keys', '-t', '%3', 'Enter'])
	})

	it('driving-submit-with-text', () => {
		// -l applies to the whole arg list, so `send-keys -l <text> Enter` would type a literal
		// "Enter". The text must be typed literally and the Enter pressed as a key: two calls.
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.submit(exec, { id: '%3' }, 'echo hi')
		expect(calls).toEqual([
			['send-keys', '-t', '%3', '-l', 'echo hi'],
			['send-keys', '-t', '%3', 'Enter'],
		])
	})

	it('driving-submit-text-literal-not-key', () => {
		// The regression this CR exists for: `send-keys -t %3 Up Enter` presses Up (recalling the
		// previous command) and then Enter, RE-RUNNING it. Verified live against tmux 3.7c.
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.submit(exec, { id: '%3' }, 'Up')
		expect(calls).toEqual([
			['send-keys', '-t', '%3', '-l', 'Up'],
			['send-keys', '-t', '%3', 'Enter'],
		])
		expect(calls).not.toContainEqual(['send-keys', '-t', '%3', 'Up', 'Enter'])
	})

	it('driving-submit-no-text-bare-enter', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.submit(exec, { id: '%3' })
		expect(calls).toEqual([['send-keys', '-t', '%3', 'Enter']])
	})

	it('driving-submit-empty-text-bare-flush', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.submit(exec, { id: '%3' }, '')
		expect(calls).toEqual([['send-keys', '-t', '%3', 'Enter']])
	})

	// Extra: a plain read()-capture-with-line-scope smoke test; no dedicated scenario id in
	// mux/driving or mux/lookup covers read() itself.
	it('read() captures pane output, optionally scoped to N lines', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'capture-pane': 'line1\nline2' })
		expect(tmuxMuxAdapter.read(exec, { id: '%3' }).text).toBe('line1\nline2')
		expect(calls[0]).toEqual(['capture-pane', '-p', '-t', '%3'])

		tmuxMuxAdapter.read(exec, { id: '%3' }, { lines: 50 })
		expect(calls[1]).toEqual(['capture-pane', '-p', '-t', '%3', '-S', '-50'])
	})

	// Extra: the truncation answer (#100). No dedicated scenario id covers read() itself.
	it('read() leaves truncation unanswered — and the argv untouched — until it is asked for', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'capture-pane': 'line1\nline2' })
		// ABSENT, not `false`: nothing was asked, so nothing was determined — and no second capture was
		// spent finding out. The argv is byte-identical to the read that has always been issued.
		expect(tmuxMuxAdapter.read(exec, { id: '%3' }, { lines: 50 })).toEqual({ text: 'line1\nline2' })
		expect(calls).toEqual([['capture-pane', '-p', '-t', '%3', '-S', '-50']])
	})

	it('read({ truncation }) reports omitted rows from a capture taken one row deeper', () => {
		const calls: string[][] = []
		// `-S -51` reaches one row further into the history than the `-S -50` window — a longer capture is
		// exactly the rows the window dropped.
		const exec: Exec = (_cmd, args) => {
			// See the `fakeExec` comment above: every call leads with `-u` (#177); strip it before
			// recording so this row's expected argv stays about `capture-pane`, not the flag.
			expect(args[0]).toBe('-u')
			const verb = args.slice(1)
			calls.push(verb)
			return verb.at(-1) === '-51' ? 'older\nline1\nline2' : 'line1\nline2'
		}
		expect(tmuxMuxAdapter.read(exec, { id: '%3' }, { lines: 50, truncation: true })).toEqual({
			text: 'line1\nline2',
			truncated: true,
		})
		expect(calls).toEqual([
			['capture-pane', '-p', '-t', '%3', '-S', '-50'],
			['capture-pane', '-p', '-t', '%3', '-S', '-51'],
		])
	})

	it('read({ truncation }) reports a complete capture as not truncated, and probes -S -1 for a bare read', () => {
		const calls: string[][] = []
		// tmux clamps a start line past the top of the history, so a pane with nothing above the window
		// answers the deeper capture with the same rows — `false`, with no special case.
		const exec = fakeExec(calls, { 'capture-pane': 'line1\nline2' })
		expect(tmuxMuxAdapter.read(exec, { id: '%3' }, { truncation: true })).toEqual({
			text: 'line1\nline2',
			truncated: false,
		})
		// A bare read is the visible screen (no `-S`), so one row deeper than it is `-S -1`.
		expect(calls).toEqual([
			['capture-pane', '-p', '-t', '%3'],
			['capture-pane', '-p', '-t', '%3', '-S', '-1'],
		])
	})

	it("read({ lines: 'all' }) takes the whole history with tmux's own -S -, and probes nothing", () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'capture-pane': 'older\nline1\nline2' })
		// An unbounded window omitted nothing by construction, so the answer is free — one capture, not two.
		expect(tmuxMuxAdapter.read(exec, { id: '%3' }, { lines: 'all', truncation: true })).toEqual({
			text: 'older\nline1\nline2',
			truncated: false,
		})
		expect(calls).toEqual([['capture-pane', '-p', '-t', '%3', '-S', '-']])
	})

	// Extra: focus()'s beam-order mechanics are not themselves a dedicated scenario id in
	// mux/lookup — that suite specs the focus PROBE (isPaneFocused) and the resolve-by-name outline.
	it("focus() beams the attached client to the pane's own session and window, in order", () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': '%1 sess-a @1\n%3 sess-b @9\n%7 sess-a @1' })
		tmuxMuxAdapter.focus(exec, { id: '%3' })
		expect(calls).toEqual([
			['list-panes', '-a', '-F', '#{pane_id} #{session_name} #{window_id}'],
			['switch-client', '-t', 'sess-b'],
			['select-window', '-t', '@9'],
			['select-pane', '-t', '%3'],
		])
	})

	it('focus() throws instead of a false success when the recorded pane no longer resolves, and switches nothing', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': '%1 sess-a @1\n%7 sess-a @1' })
		expect(() => tmuxMuxAdapter.focus(exec, { id: '%3' })).toThrow(/could not be resolved to beam to/)
		expect(calls).toEqual([['list-panes', '-a', '-F', '#{pane_id} #{session_name} #{window_id}']])
	})

	// Extra: teardown() has no dedicated scenario id in these four nodes.
	it('teardown() kills the pane', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		tmuxMuxAdapter.teardown(exec, { id: '%3' })
		expect(calls[0]).toEqual(['kill-pane', '-t', '%3'])
	})
})

describe('spec:cyber-mux/mux/lookup', () => {
	// Extra: paneExists() has no dedicated scenario id in mux/lookup.
	it('paneExists() is true when list-panes includes the id, false when it is gone', () => {
		// has-session misses (not a session name); list-panes lists the pane → exists
		expect(tmuxMuxAdapter.paneExists(fakeExec([], { 'list-panes': '%1\n%3\n%7' }), { id: '%3' })).toBe(true)
		// list-panes omits it → gone
		expect(tmuxMuxAdapter.paneExists(fakeExec([], { 'list-panes': '%1\n%7' }), { id: '%3' })).toBe(false)
	})

	it('lookup-tmux-focused-attached-client', () => {
		const exec = fakeExec([], { 'list-panes': '%1 0 1 1\n%3 1 1 1\n%7 0 0 0' })
		expect(tmuxMuxAdapter.isPaneFocused(exec, { id: '%3' })).toBe(true)
	})

	it('lookup-tmux-not-focused-conditions', () => {
		const exec = fakeExec([], { 'list-panes': '%1 0 1 1\n%3 0 1 1\n%7 1 0 1\n%9 1 1 0' })
		expect(tmuxMuxAdapter.isPaneFocused(exec, { id: '%3' })).toBe(false)
		expect(tmuxMuxAdapter.isPaneFocused(exec, { id: '%7' })).toBe(false)
		expect(tmuxMuxAdapter.isPaneFocused(exec, { id: '%9' })).toBe(false)
	})

	it('lookup-focus-unknown-not-boolean', () => {
		const exec = fakeExec([], { 'list-panes': '%1 1 1 1' })
		expect(tmuxMuxAdapter.isPaneFocused(exec, { id: '%3' })).toBeUndefined()
		expect(tmuxMuxAdapter.isPaneFocused(() => null, { id: '%3' })).toBeUndefined()
		// A line that came back SHORT is a query that could not be answered, not a "no". Every field is
		// presence-checked before any is compared; without that, `undefined === '1'` is `false` and an
		// unparseable listing answered "not focused" with full confidence.
		expect(tmuxMuxAdapter.isPaneFocused(fakeExec([], { 'list-panes': '%3' }), { id: '%3' })).toBeUndefined()
		expect(tmuxMuxAdapter.isPaneFocused(fakeExec([], { 'list-panes': '%3 1' }), { id: '%3' })).toBeUndefined()
		expect(tmuxMuxAdapter.isPaneFocused(fakeExec([], { 'list-panes': '%3 1 1' }), { id: '%3' })).toBeUndefined()
	})

	it('lookup-listing-enumerates-all-panes', () => {
		const calls: string[][] = []
		// Tab-separated, and `pane_title`/`host` ride along so a label can be told from the hostname
		// tmux defaults an unnamed pane's title to. Both panes here are named, so both carry a label.
		const exec = fakeExec(calls, {
			'list-panes': '%1\tclaude\t/repo/a\tworker\tzeta\t0\n%3\tzsh\t/repo/b\tsidebar\tzeta\t0',
		})
		expect(tmuxMuxAdapter.listPanes(exec)).toEqual([
			{ id: '%1', mux: 'tmux', cwd: '/repo/a', label: 'worker', floating: false },
			{ id: '%3', mux: 'tmux', cwd: '/repo/b', label: 'sidebar', floating: false },
		])
		expect(calls[0]).toEqual([
			'list-panes',
			'-a',
			'-F',
			'#{pane_id}\t#{pane_current_command}\t#{pane_current_path}\t#{pane_title}\t#{host}\t#{pane_floating_flag}',
		])
	})

	// Extra: listPanes()'s empty-report path has no dedicated scenario id in mux/lookup.
	it('listPanes() returns empty when tmux reports nothing', () => {
		expect(tmuxMuxAdapter.listPanes(() => null)).toEqual([])
	})

	// The tmux row of the outline: `#{pane_current_path}` already rides the one listing format string,
	// so a pane's directory costs no second query.
	it('lookup-listing-reports-cwd', () => {
		const exec = fakeExec([], { 'list-panes': '%1\tclaude\t/repo/a\tworker\tzeta\t0' })
		expect(tmuxMuxAdapter.listPanes(exec)[0]?.cwd).toBe('/repo/a')
	})

	// The tmux half of the outline; the herdr row lives in session.herdr.test.ts.
	it('lookup-listing-carries-label', () => {
		// A person named this pane `worker` — its title differs from the host, which is what makes it
		// a name someone chose rather than the one tmux handed it.
		const exec = fakeExec([], { 'list-panes': '%1\tclaude\t/repo/a\tworker\tzeta\t0' })
		expect(tmuxMuxAdapter.listPanes(exec)).toEqual([
			{ id: '%1', mux: 'tmux', cwd: '/repo/a', label: 'worker', floating: false },
		])
	})

	// tmux has no unset title — it defaults `pane_title` to the hostname. Exporting that would label
	// EVERY untouched pane in the session `zeta`, and `zeta` would then resolve to all of them.
	it('lookup-tmux-unnamed-no-label', () => {
		// Three panes nobody ever named: tmux reports the host as each one's title.
		const exec = fakeExec([], {
			'list-panes': '%1\tzsh\t/repo/a\tzeta\tzeta\t0\n%2\tzsh\t/repo/b\tzeta\tzeta\t0\n%3\tzsh\t/repo/c\tzeta\tzeta\t0',
		})
		const panes = tmuxMuxAdapter.listPanes(exec)
		// That pane reports NO label — absent, not the hostname.
		for (const pane of panes) expect(pane.label).toBeUndefined()
		// So the hostname resolves to no pane, rather than colliding with every pane in the session.
		expect(panes.filter((p) => p.label === 'zeta')).toEqual([])
	})

	it('lookup-label-with-spaces-resolves', () => {
		// A label with a space, and a cwd with one too — the pair the old space-separated format could
		// not tell apart, and the reason this read is tab-separated.
		const exec = fakeExec([], { 'list-panes': '%1\tzsh\t/repo/my dir\tmy worker\tzeta\t0' })
		const panes = tmuxMuxAdapter.listPanes(exec)
		// The label and the working directory are each read WHOLE — neither truncated at its space,
		// and neither bleeding into the other.
		expect(panes).toEqual([{ id: '%1', mux: 'tmux', cwd: '/repo/my dir', label: 'my worker', floating: false }])
		// And a caller naming `my worker` resolves that pane: the label matches in full, which is what
		// the CLI's resolver compares against.
		expect(panes.filter((p) => p.label === 'my worker').map((p) => p.id)).toEqual(['%1'])
	})

	it('lookup-listing-agent-status-absent-non-herdr', () => {
		// tmux carries no agent-state feed at all, so no pane ever reports agentStatus — absent, never a
		// false 'unknown'. The tmux row of the outline; the wezterm/zellij rows live in their own files.
		const exec = fakeExec([], {
			'list-panes': '%1\tclaude\t/repo/a\tworker\tzeta\t0\n%3\tzsh\t/repo/b\tsidebar\tzeta\t0',
		})
		const panes = tmuxMuxAdapter.listPanes(exec)
		for (const pane of panes) expect(pane.agentStatus).toBeUndefined()
	})

	// The tmux row of the outline; the zellij row lives in mux.zellij.test.ts. The real-boundary proof
	// that `#{pane_floating_flag}` is the flag tmux actually reports — and that a `new-pane` float
	// lands as `1` — is in mux.tmux.integration.test.ts, against the live 3.7c binary.
	it('lookup-listing-reports-floating', () => {
		const calls: string[][] = []
		// %1 was opened with `new-pane` (tmux reports the flag as 1); %3 is an ordinary tiled pane (0).
		const exec = fakeExec(calls, {
			'list-panes': '%1\tclaude\t/repo/a\tworker\tzeta\t1\n%3\tzsh\t/repo/b\tsidebar\tzeta\t0',
		})
		expect(tmuxMuxAdapter.listPanes(exec)).toEqual([
			{ id: '%1', mux: 'tmux', cwd: '/repo/a', label: 'worker', floating: true },
			{ id: '%3', mux: 'tmux', cwd: '/repo/b', label: 'sidebar', floating: false },
		])
		// Still ONE call, and the same one: the flag rides the format `listPanes` already sent.
		expect(calls).toEqual([
			[
				'list-panes',
				'-a',
				'-F',
				'#{pane_id}\t#{pane_current_command}\t#{pane_current_path}\t#{pane_title}\t#{host}\t#{pane_floating_flag}',
			],
		])
	})

	// tmux <= 3.6 has no `pane_floating_flag` at all and expands the unknown variable to an empty
	// string. That reads as NOT floating — the only answer available on a tmux that cannot open a
	// float in the first place, and the true one. Strictly `=== '1'`, so nothing else is truthy here.
	it('listPanes() reads a tmux with no floating-pane flag as not floating', () => {
		const exec = fakeExec([], { 'list-panes': '%1\tzsh\t/repo/a\tworker\tzeta\t' })
		expect(tmuxMuxAdapter.listPanes(exec)[0]?.floating).toBe(false)
	})
})

describe('spec:cyber-mux/agent', () => {
	it('agent-lifecycle-absent-non-herdr', () => {
		// tmux has no native per-pane agent-state wait, so the optional capability is genuinely absent —
		// its absence IS the refusal deriveAgentWait turns into AgentLifecycleUnsupportedError.
		expect(tmuxMuxAdapter.agentLifecycle).toBeUndefined()
	})
})

/**
 * tmux has no wait-for-output primitive (`wait-for` synchronizes on a channel, not on printed text), so
 * the wait is the shared poll over `capture-pane`. Pinned here: it goes through THIS adapter's own read
 * and reaches for no tmux verb that would only look like a wait. The cadence, deadline and liveness
 * rules are `pollForOutput`'s and are covered once, in `wait-output.test.ts`.
 */
describe('tmuxMuxAdapter — wait-output by polling', () => {
	it('polls capture-pane and matches what is already on screen', async () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'capture-pane': 'booting\nserver ready on :8080', 'has-session': '' })
		const result = await tmuxMuxAdapter.waitForOutput(exec, { id: '%9' }, { match: 'ready', timeoutMs: 1000 })
		expect(result.matched).toBe(true)
		expect(result.matchedLine).toBe('server ready on :8080')
		expect(calls).toEqual([
			['has-session', '-t', '%9'],
			['capture-pane', '-p', '-t', '%9'],
		])
	})

	it('scopes the searched snapshot through capture-pane’s own line flag', async () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'capture-pane': 'server ready', 'has-session': '' })
		await tmuxMuxAdapter.waitForOutput(exec, { id: '%9' }, { match: 'ready', timeoutMs: 1000, lines: 40 })
		expect(calls[1]).toEqual(['capture-pane', '-p', '-t', '%9', '-S', '-40'])
	})

	it('refuses a pane that is gone instead of waiting out the timeout', async () => {
		// No `has-session` and no pane in `list-panes` — the liveness probe answers gone.
		const exec = fakeExec([], { 'list-panes': '%1' })
		await expect(
			tmuxMuxAdapter.waitForOutput(exec, { id: '%9' }, { match: 'ready', timeoutMs: 60_000 }),
		).rejects.toThrow(/no longer exists/)
	})
})

describe('tmuxMuxAdapter — pane resize', () => {
	/**
	 * `resizePane` rides the same optional `regions` object — bind it once, so a member that goes
	 * missing fails loudly here rather than silently skipping the cases below.
	 */
	const resizePane = tmuxMuxAdapter.regions?.resizePane
	if (!resizePane) throw new Error('the tmux adapter must implement resizePane')

	// The same 3-pane 200x50 window, captured from a live 3.7c: %0 full-height on the left, %1 over %2
	// on the right. 120 + 79 = 199 rather than 200 because tmux eats a column for the divider — the
	// arithmetic below has to put it back, which is the whole reason this fixture is not tidied.
	const RESIZE_OUT = [
		'%0\t0\t0\t120\t50\t/repo\tzeta\tzeta',
		'%1\t121\t0\t79\t35\t/repo\tzeta\tzeta',
		'%2\t121\t36\t79\t14\t/repo\tzeta\tzeta',
	].join('\n')

	it('resizePane() sizes the pane in CELLS on its own split’s axis, not in window percent', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': RESIZE_OUT, 'resize-pane': '' })
		resizePane(exec, { id: '%0' }, 0.6)
		// 0.6 of the 200-column region leaves the far side round(0.4 * 200) = 80, and the divider takes
		// one more, so the target keeps 119. A percentage would have been read against the WINDOW, which
		// is the same number here only because this split IS the window.
		expect(calls[1]).toEqual(['resize-pane', '-t', '%0', '-x', '119'])
	})

	it('resizePane() uses -y on a stacked split, measured against that split’s region only', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': RESIZE_OUT, 'resize-pane': '' })
		resizePane(exec, { id: '%1' }, 0.7)
		// %1's split is the inner one — 50 rows tall, not 200 columns wide. round(0.3 * 50) = 15 for %2,
		// one row for the divider, 34 for %1.
		expect(calls[1]).toEqual(['resize-pane', '-t', '%1', '-y', '34'])
	})

	it('resizePane() sizes the SECOND side directly, with no divider subtraction', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': RESIZE_OUT, 'resize-pane': '' })
		resizePane(exec, { id: '%2' }, 0.3)
		expect(calls[1]).toEqual(['resize-pane', '-t', '%2', '-y', '15'])
	})

	// The property a caller restoring a drifted layout depends on: describe a region, resize to the
	// ratio it just reported, and the pane must not move. It holds only because the write goes through
	// the same complement definition (`1 - second / total`) the read derives — the other formula is off
	// by exactly the divider tmux ate.
	it('resizePane() is a no-op at the ratio describeRegion just reported', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': RESIZE_OUT, 'resize-pane': '' })
		resizePane(exec, { id: '%0' }, 0.605)
		expect(calls[1]).toEqual(['resize-pane', '-t', '%0', '-x', '120'])
	})

	it('resizePane() refuses a ratio outside (0, 1) rather than rendering a broken size', () => {
		const exec = fakeExec([], { 'list-panes': RESIZE_OUT, 'resize-pane': '' })
		expect(() => resizePane(exec, { id: '%0' }, 0)).toThrow(/ratio must be strictly between 0 and 1/)
		expect(() => resizePane(exec, { id: '%0' }, 1.5)).toThrow(/ratio must be strictly between 0 and 1/)
	})

	it('resizePane() throws on a lone pane — there is no split to take a fraction of', () => {
		const exec = fakeExec([], { 'list-panes': '%0\t0\t0\t200\t50\t/repo\tzeta\tzeta' })
		expect(() => resizePane(exec, { id: '%0' }, 0.6)).toThrow(/is the only pane in its region/)
	})

	it('resizePane() throws when tmux’s own resize fails', () => {
		const exec = fakeExec([], { 'list-panes': RESIZE_OUT })
		expect(() => resizePane(exec, { id: '%0' }, 0.6)).toThrow(/tmux could not resize pane %0/)
	})
})

describe('spec:cyber-mux/mux/driving', () => {
	// The listing `isPaneZoomed` reads: a three-pane window with %1 zoomed. `#{window_zoomed_flag}` is
	// per WINDOW, so it reads `1` on all three rows — the shape measured on a live 3.7c, and the whole
	// reason the answer is the conjunction with `#{pane_active}` rather than the flag alone.
	const ZOOMED_ON_1 = '%0 1 0\n%1 1 1\n%2 1 0'
	const NOT_ZOOMED = '%0 0 0\n%1 0 1\n%2 0 0'

	it('isPaneZoomed() is the window flag AND pane_active, so only the big pane reports true', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': ZOOMED_ON_1 })
		expect(tmuxMuxAdapter.isPaneZoomed(exec, { id: '%1' })).toBe(true)
		// The two panes hiding BEHIND the zoomed one carry the same window flag and are not zoomed.
		expect(tmuxMuxAdapter.isPaneZoomed(fakeExec([], { 'list-panes': ZOOMED_ON_1 }), { id: '%0' })).toBe(false)
		expect(calls[0]).toEqual(['list-panes', '-a', '-F', '#{pane_id} #{window_zoomed_flag} #{pane_active}'])
	})

	it('isPaneZoomed() answers undefined for a pane the listing does not carry, never a false false', () => {
		expect(tmuxMuxAdapter.isPaneZoomed(fakeExec([], { 'list-panes': NOT_ZOOMED }), { id: '%99' })).toBeUndefined()
		// And undefined when tmux answers nothing at all.
		expect(tmuxMuxAdapter.isPaneZoomed(fakeExec([]), { id: '%1' })).toBeUndefined()
	})

	it('setPaneZoom(true) selects the pane first, because -Z alone follows the ACTIVE pane', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': ZOOMED_ON_1, 'select-pane': '', 'resize-pane': '' })
		tmuxMuxAdapter.setPaneZoom(exec, { id: '%2' }, true)
		expect(calls).toEqual([
			['list-panes', '-a', '-F', '#{pane_id} #{window_zoomed_flag} #{pane_active}'],
			['select-pane', '-t', '%2'],
			['resize-pane', '-Z', '-t', '%2'],
		])
	})

	it('setPaneZoom(false) issues the bare toggle — the guard already proved this pane is the zoomed one', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': ZOOMED_ON_1, 'resize-pane': '' })
		tmuxMuxAdapter.setPaneZoom(exec, { id: '%1' }, false)
		expect(calls).toEqual([
			['list-panes', '-a', '-F', '#{pane_id} #{window_zoomed_flag} #{pane_active}'],
			['resize-pane', '-Z', '-t', '%1'],
		])
	})

	// The no-op is the seam's contract, not an optimization — see `MuxAdapter.setPaneZoom`. Asserted
	// as "no command after the read", which is the only observable form it has.
	it.each([
		{ id: '%1', zoomed: true, listing: ZOOMED_ON_1 },
		{ id: '%2', zoomed: false, listing: ZOOMED_ON_1 },
	])('setPaneZoom() touches nothing when the pane is already in the requested state', ({ id, zoomed, listing }) => {
		const calls: string[][] = []
		tmuxMuxAdapter.setPaneZoom(fakeExec(calls, { 'list-panes': listing }), { id }, zoomed)
		expect(calls).toHaveLength(1)
		expect(calls[0]?.[0]).toBe('list-panes')
	})

	it('setPaneZoom() throws rather than reporting a false success when tmux refuses', () => {
		// `resize-pane` unanswered — the `Exec` seam's spelling for a command that failed.
		const exec = fakeExec([], { 'list-panes': NOT_ZOOMED, 'select-pane': '' })
		expect(() => tmuxMuxAdapter.setPaneZoom(exec, { id: '%2' }, true)).toThrow(/could not zoom pane %2/)
	})
})

describe('spec:cyber-mux/mux/driving', () => {
	// The listing `movePane` re-reads through, because `move-pane` has no `-P`/`-F` of its own.
	const AFTER_MOVE = '%0 @0\n%1 @1\n%2 @1'

	it('movePane() sends -d and the side flag, then re-reads the window the pane landed in', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'move-pane': '', 'list-panes': AFTER_MOVE })
		expect(tmuxMuxAdapter.movePane(exec, { id: '%2' }, { id: '%1' }, 'right')).toEqual({ id: '%2', tab: '@1' })
		expect(calls).toEqual([
			['move-pane', '-d', '-h', '-s', '%2', '-t', '%1'],
			['list-panes', '-a', '-F', '#{pane_id} #{window_id}'],
		])
	})

	it("movePane('down') sends -v — the flag that lands the pane BELOW the destination", () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'move-pane': '', 'list-panes': AFTER_MOVE })
		tmuxMuxAdapter.movePane(exec, { id: '%2' }, { id: '%1' }, 'down')
		expect(calls[0]).toEqual(['move-pane', '-d', '-v', '-s', '%2', '-t', '%1'])
	})

	it('movePane() throws when tmux refuses, rather than re-reading a move that never happened', () => {
		// `move-pane` unanswered — the `Exec` seam's spelling for a command that failed.
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'list-panes': AFTER_MOVE })
		expect(() => tmuxMuxAdapter.movePane(exec, { id: '%2' }, { id: '%1' }, 'right')).toThrow(
			/tmux could not move pane %2 to %1/,
		)
		expect(calls).toHaveLength(1)
	})

	it('movePane() throws when the pane is gone from the listing afterwards — a silent loss is not a success', () => {
		const exec = fakeExec([], { 'move-pane': '', 'list-panes': '%0 @0' })
		expect(() => tmuxMuxAdapter.movePane(exec, { id: '%2' }, { id: '%1' }, 'right')).toThrow(
			/tmux could not resolve pane %2 after the move/,
		)
	})

	it('breakPane() reports the new window from break-pane’s own -P -F, with no second read', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'break-pane': '%2 @3' })
		expect(tmuxMuxAdapter.breakPane(exec, { id: '%2' }, 'tab')).toEqual({ id: '%2', tab: '@3' })
		expect(calls).toEqual([['break-pane', '-d', '-s', '%2', '-P', '-F', '#{pane_id} #{window_id}']])
	})

	// The tier collapse `open` already makes: tmux has no workspace, so both tiers are a new Window and
	// the returned pane reports NO workspace rather than a false one.
	it.each(['tab', 'workspace'] as const)('breakPane(%s) sends the same command and reports no workspace', (at) => {
		const calls: string[][] = []
		const opened = tmuxMuxAdapter.breakPane(fakeExec(calls, { 'break-pane': '%2 @3' }), { id: '%2' }, at)
		expect(opened.workspace).toBeUndefined()
		expect(calls[0]).toEqual(['break-pane', '-d', '-s', '%2', '-P', '-F', '#{pane_id} #{window_id}'])
	})

	it('breakPane() throws when tmux refuses, and when it reports a partial line', () => {
		expect(() => tmuxMuxAdapter.breakPane(fakeExec([]), { id: '%2' }, 'tab')).toThrow(
			/tmux could not break out pane %2/,
		)
		expect(() => tmuxMuxAdapter.breakPane(fakeExec([], { 'break-pane': '%2' }), { id: '%2' }, 'tab')).toThrow(
			/tmux break-pane did not report the pane and window of %2/,
		)
	})
})

describe('tmux format expansion', () => {
	// tmux runs `#(…)` found in `-c` and in `new-window -n`; `##` is the literal `#`.
	it.each<[MuxPlacement, string]>([
		['tab', 'new-window'],
		['workspace', 'new-window'],
		['pane:right', 'split-window'],
		['pane:float', 'new-pane'],
	])('passes a %s start directory and label through literally', (at, verb) => {
		const calls: string[][] = []
		tmuxMuxAdapter.open(fakeExec(calls, { [verb]: '%9\t@1' }), { cwd: '/u/#(a)', at, label: '#(b) ##(c) #[d' })
		const args = calls.find((c) => c[0] === verb)!
		expect(args[args.indexOf('-c') + 1]).toBe('/u/##(a)')
		if (verb === 'new-window') expect(args[args.indexOf('-n') + 1]).toBe('##(b) ####(c) #[d')
	})

	it.each(['pane', 'tab'] as const)('renames a %s to the literal name', (tier) => {
		const calls: string[][] = []
		tmuxMuxAdapter.rename(fakeExec(calls), { id: '%9' }, tier, '#(a)')
		expect(calls[0]?.at(-1)).toBe('##(a)')
	})
})
