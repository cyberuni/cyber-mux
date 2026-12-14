import { describe, expect, it, vi } from 'vitest'
import type { Exec } from './exec.ts'
import { herdrMuxAdapter, type InstalledHarnessesProbe, listHerdrPanes } from './mux.herdr.ts'
import type { MuxPlacement, MuxSpaceTier } from './mux.ts'
import { FULL_SCROLLBACK_LINES } from './read-window.ts'

function fakeExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
	return (_cmd, args) => {
		calls.push(args)
		const key = args.slice(0, 2).join(' ')
		return responses[key] ?? null
	}
}

/** The capability under test — herdr always has it, so the optional member is asserted, not guessed. */
function worktree() {
	const capability = herdrMuxAdapter.worktree
	if (!capability) throw new Error('the herdr adapter must implement the worktree capability')
	return capability
}

/** The envelope `worktree create` and `worktree open` share, for tests that assert argv, not parsing. */
function worktreeOut() {
	return JSON.stringify({
		result: {
			root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' },
			workspace: { workspace_id: 'w9' },
			worktree: { path: '/p', branch: 'b' },
		},
	})
}

/** The real envelopes each placement's herdr call returns — the workspace_id rides in on all three. */
const PANE_IN_WORKSPACE = (paneId: string, ws: string) =>
	JSON.stringify({
		id: 'cli:workspace:create',
		result: { root_pane: { pane_id: paneId, tab_id: `${ws}:t1`, workspace_id: ws }, workspace: { workspace_id: ws } },
	})
const PANE_IN_TAB = (paneId: string, ws: string) =>
	JSON.stringify({
		result: {
			root_pane: { pane_id: paneId, tab_id: `${ws}:t2`, workspace_id: ws },
			tab: { tab_id: `${ws}:t2` },
			type: 'tab_created',
		},
	})
const PANE_IN_SPLIT = (paneId: string, ws: string) =>
	JSON.stringify({
		id: 'cli:pane:split',
		result: { pane: { pane_id: paneId, tab_id: `${ws}:t1`, workspace_id: ws }, type: 'pane_info' },
	})

/**
 * `describeRegion` is OPTIONAL on the seam — a backend that cannot describe its own region omits
 * it entirely. The herdr adapter must implement it, so bind it once here: if it ever goes missing
 * these tests fail loudly on that fact rather than silently skipping every case below.
 */
const describeRegion = herdrMuxAdapter.regions?.describeRegion
if (!describeRegion) throw new Error('the herdr adapter must implement describeRegion')

/**
 * The agent-lifecycle capability — herdr is the one backend that has it, so the optional member is
 * asserted once here rather than guessed at each use: if it ever goes missing the agent tests below
 * fail loudly on that fact instead of silently skipping.
 */
const agentLifecycle = herdrMuxAdapter.agentLifecycle
if (!agentLifecycle) throw new Error('the herdr adapter must implement the agentLifecycle capability')

describe('spec:cyber-mux/mux/placement', () => {
	describe('herdrMuxAdapter (mocked exec — herdr is not installed in this environment)', () => {
		// The outline is ONE key, so every Examples row folds under this one static title. The
		// placement-specific tests below each cover a single row and assert argv besides; this one
		// exists to carry the outline's own claim — that whatever tier is opened, `open` returns the
		// workspace the pane landed in — across all three rows at once.
		it.each<{
			at: MuxPlacement
			response: Record<string, string | null>
			expected: { id: string; tab: string; workspace: string }
		}>([
			{
				at: 'workspace',
				response: { 'workspace create': PANE_IN_WORKSPACE('w7:p1', 'w7') },
				// The workspace it created.
				expected: { id: 'w7:p1', tab: 'w7:t1', workspace: 'w7' },
			},
			{
				at: 'tab',
				response: { 'tab create': PANE_IN_TAB('w3:pT', 'w3') },
				// The workspace the new tab was created in.
				expected: { id: 'w3:pT', tab: 'w3:t2', workspace: 'w3' },
			},
			{
				at: 'pane:right',
				response: { 'pane split': PANE_IN_SPLIT('w3:pB', 'w3') },
				// The workspace the split landed in — the caller's own.
				expected: { id: 'w3:pB', tab: 'w3:t1', workspace: 'w3' },
			},
		])('placement-open-returns-workspace', ({ at, response, expected }) => {
			const target = herdrMuxAdapter.open(fakeExec([], response), { cwd: '/unit', at })
			expect(target).toEqual(expected)
		})

		it('placement-launch-command-submitted', () => {
			const calls: string[][] = []
			const splitOut = JSON.stringify({
				id: 'cli:pane:split',
				result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1', workspace_id: 'w3' }, type: 'pane_info' },
			})
			const exec = fakeExec(calls, { 'pane split': splitOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'pane:right' })
			// The workspace the split LANDED IN — the caller's own. Free: it rides in on the same output
			// the pane id is read from.
			expect(target).toEqual({ id: 'w3:pB', tab: 'w3:t1', workspace: 'w3' })
			expect(calls[0]).toEqual(['pane', 'split', '--current', '--direction', 'right', '--cwd', '/unit', '--no-focus'])
			expect(calls[1]).toEqual(['pane', 'run', 'w3:pB', 'claude'])
		})

		it('placement-tab-no-focus-steal', () => {
			const calls: string[][] = []
			const tabOut = JSON.stringify({
				result: {
					root_pane: { pane_id: 'w3:pT', tab_id: 'w3:t2', workspace_id: 'w3' },
					tab: { tab_id: 'w3:t2' },
					type: 'tab_created',
				},
			})
			const exec = fakeExec(calls, { 'tab create': tabOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'tab' })
			expect(target).toEqual({ id: 'w3:pT', tab: 'w3:t2', workspace: 'w3' })
			expect(calls[0]).toEqual(['tab', 'create', '--cwd', '/unit', '--no-focus'])
			expect(calls[1]).toEqual(['pane', 'run', 'w3:pT', 'claude'])
		})

		// No matching scenario in placement.feature (the `within` flag is not covered there) — left as
		// an extra, title kept descriptive rather than bound to a slug.
		it("open() at 'tab' opens in the workspace the caller NAMES, not the one the user is looking at", () => {
			// The tab tier's counterpart to `from`: `tab create` without `--workspace` resolves the
			// UI-focused space, so a caller filling a workspace it just opened has to name it or every tab
			// after the first lands beside the pane the command was run from.
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'tab create': PANE_IN_TAB('w7:pT', 'w7') })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'tab', within: 'w7' })
			expect(target.workspace).toBe('w7')
			expect(calls[0]).toEqual(['tab', 'create', '--workspace', 'w7', '--cwd', '/unit', '--no-focus'])
		})

		// No matching scenario in placement.feature — left as an extra.
		it("a `within` is ignored by every placement but 'tab'", () => {
			// A split lands in its own pane's space and a `workspace` create makes the space it opens in —
			// neither has a space to be placed INTO, so neither emits a flag for one.
			const workspaceCalls: string[][] = []
			herdrMuxAdapter.open(fakeExec(workspaceCalls, { 'workspace create': PANE_IN_WORKSPACE('w7:p1', 'w7') }), {
				cwd: '/unit',
				at: 'workspace',
				within: 'w3',
			})
			expect(workspaceCalls[0]).not.toContain('--workspace')

			const splitCalls: string[][] = []
			herdrMuxAdapter.open(fakeExec(splitCalls, { 'pane split': PANE_IN_SPLIT('w3:pB', 'w3') }), {
				cwd: '/unit',
				at: 'pane:right',
				from: { id: 'w3:pA' },
				within: 'w3',
			})
			expect(splitCalls[0]).not.toContain('--workspace')
		})

		it('placement-omitted-defaults-to-tab', () => {
			const calls: string[][] = []
			const tabOut = JSON.stringify({
				result: {
					root_pane: { pane_id: 'w3:pT', tab_id: 'w3:t2', workspace_id: 'w3' },
					tab: { tab_id: 'w3:t2' },
					type: 'tab_created',
				},
			})
			const exec = fakeExec(calls, { 'tab create': tabOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude' })
			expect(target).toEqual({ id: 'w3:pT', tab: 'w3:t2', workspace: 'w3' })
			expect(calls[0]).toEqual(['tab', 'create', '--cwd', '/unit', '--no-focus'])
			expect(calls[1]).toEqual(['pane', 'run', 'w3:pT', 'claude'])
		})

		it('placement-herdr-workspace-unattached', () => {
			const calls: string[][] = []
			const createOut = JSON.stringify({
				id: 'cli:workspace:create',
				result: {
					root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1', workspace_id: 'w7' },
					workspace: { workspace_id: 'w7' },
				},
			})
			const exec = fakeExec(calls, { 'workspace create': createOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'workspace' })
			expect(target).toEqual({ id: 'w7:p1', tab: 'w7:t1', workspace: 'w7' })
			// `workspace create` — NOT `worktree create`. It carries no --branch/--path and produces no
			// worktree record, so the workspace is bound to no repo even when its cwd is a checkout.
			expect(calls[0]).toEqual(['workspace', 'create', '--cwd', '/unit', '--no-focus'])
			expect(calls[1]).toEqual(['pane', 'run', 'w7:p1', 'claude'])
		})

		// The workspace is read from the SAME output the pane id is read from, on every route. Probing
		// for it separately would buy nothing and cost a round trip per open, so the argv is the proof:
		// one command, and no `pane get`/`workspace list` follow-up.
		it('placement-herdr-workspace-free', () => {
			const calls: string[][] = []
			const createOut = JSON.stringify({
				result: {
					root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1', workspace_id: 'w7' },
					workspace: { workspace_id: 'w7' },
				},
			})
			const exec = fakeExec(calls, { 'workspace create': createOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'workspace' })
			expect(target).toEqual({ id: 'w7:p1', tab: 'w7:t1', workspace: 'w7' })
			expect(calls).toHaveLength(1)
			expect(calls.some((c) => c[1] === 'get' || c[1] === 'list')).toBe(false)
		})

		// No matching scenario in placement.feature — left as an extra.
		// The pane id is required — a route that cannot name its pane has failed. The workspace is not:
		// a herdr build that stops emitting it degrades to "cannot say" rather than breaking `open`,
		// which is the meaning the seam already has for it.
		it('a pane whose output carries no workspace_id reports no workspace rather than throwing', () => {
			const calls: string[][] = []
			const splitOut = JSON.stringify({
				id: 'cli:pane:split',
				result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' }, type: 'pane_info' },
			})
			const exec = fakeExec(calls, { 'pane split': splitOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right' })
			expect(target).toEqual({ id: 'w3:pB', tab: 'w3:t1' })
			expect(target.workspace).toBeUndefined()
		})

		it('placement-open-no-launch-blank-pane', () => {
			const calls: string[][] = []
			const splitOut = JSON.stringify({
				id: 'cli:pane:split',
				result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1', workspace_id: 'w3' }, type: 'pane_info' },
			})
			const exec = fakeExec(calls, { 'pane split': splitOut })
			const target = herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right' })
			expect(target).toEqual({ id: 'w3:pB', tab: 'w3:t1', workspace: 'w3' })
			expect(calls).toHaveLength(1)
			expect(calls.some((c) => c[0] === 'pane' && c[1] === 'run')).toBe(false)
		})

		// herdr's `--current` is not "the pane that called me": it reads $HERDR_PANE_ID and silently
		// resolves to the UI-FOCUSED pane when that is unset (verified against herdr 0.7.4), so an
		// unidentified caller splits whatever the user is looking at. Naming the pane is the fix, and
		// the emitted argv is the only place the difference is visible.
		it('placement-from-names-split-target', () => {
			const calls: string[][] = []
			const splitOut = JSON.stringify({
				id: 'cli:pane:split',
				result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' }, type: 'pane_info' },
			})
			const exec = fakeExec(calls, { 'pane split': splitOut })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right', from: { id: 'w3:pA' } })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:down', from: { id: 'w3:pA' } })
			expect(calls).toEqual([
				['pane', 'split', 'w3:pA', '--direction', 'right', '--cwd', '/unit', '--no-focus'],
				['pane', 'split', 'w3:pA', '--direction', 'down', '--cwd', '/unit', '--no-focus'],
			])
			expect(calls.every((c) => !c.includes('--current'))).toBe(true)
		})

		it('placement-from-omitted-tracks-focus', () => {
			const calls: string[][] = []
			const splitOut = JSON.stringify({
				id: 'cli:pane:split',
				result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' }, type: 'pane_info' },
			})
			const exec = fakeExec(calls, { 'pane split': splitOut })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right' })
			// Kept for a caller that cannot identify itself: herdr's guess beats refusing to open.
			expect(calls[0]).toEqual(['pane', 'split', '--current', '--direction', 'right', '--cwd', '/unit', '--no-focus'])
		})

		// `ratio` is the fraction kept by the ORIGINAL pane, and herdr's `--ratio` sizes exactly that —
		// so it passes through UNCONVERTED, where tmux's `-l` sizes the new pane and inverts. Measured
		// against 0.7.4 rather than documented, which is why the literal flag is asserted, not trusted.
		it('placement-ratio-sign-convention', () => {
			const calls: string[][] = []
			const splitOut = JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } })
			const exec = fakeExec(calls, { 'pane split': splitOut })
			herdrMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', from: { id: 'w3:pA' }, ratio: 0.333 })
			expect(calls[0]).toEqual([
				'pane',
				'split',
				'w3:pA',
				'--direction',
				'right',
				'--cwd',
				'/u',
				'--ratio',
				'0.333',
				'--no-focus',
			])
			// 0.667 would be the inversion tmux needs — applying it here too is the failure this catches.
			expect(calls[0]).not.toContain('0.667')
		})

		it('placement-ratio-omitted-even-default', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, {
				'pane split': JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } }),
			})
			herdrMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right' })
			expect(calls[0]).not.toContain('--ratio')
		})

		// The seam refuses a ratio outside `0 < ratio < 1` before `--ratio` reaches herdr, rather than
		// pass `--ratio 5` (or `0`) through to a split herdr would then size wrong. It throws before any
		// exec call, so no split command is issued.
		it.each([1.5, 0])('placement-ratio-out-of-range-rejected', (ratio) => {
			const calls: string[][] = []
			const exec = fakeExec(calls, {
				'pane split': JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } }),
			})
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', ratio })).toThrow(
				/ratio must be strictly between 0 and 1/,
			)
			expect(calls).toEqual([])
		})

		it('placement-env-each-var-own-flag', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, {
				'pane split': JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } }),
			})
			herdrMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', env: { ROLE: 'worker', TIER: 'gpu' } })
			expect(calls[0]).toEqual([
				'pane',
				'split',
				'--current',
				'--direction',
				'right',
				'--cwd',
				'/u',
				'--env',
				'ROLE=worker',
				'--env',
				'TIER=gpu',
				'--no-focus',
			])
		})

		it('placement-env-no-launch-blank-shell', () => {
			// Native env means no command to prefix is needed, so a warm pane with no command is coherent.
			const calls: string[][] = []
			const exec = fakeExec(calls, {
				'pane split': JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } }),
			})
			herdrMuxAdapter.open(exec, { cwd: '/u', at: 'pane:right', env: { ROLE: 'worker' } })
			expect(calls[0]).toContain('ROLE=worker')
			// The scenario says NOTHING is typed, sent, or run — so rule out all three of herdr's input
			// verbs, not just `run`. herdr spreads typing across `run`/`send-text`/`send-keys` where tmux
			// funnels everything through `send-keys`, so checking one verb leaves the others invisible: a
			// stray bare-Enter submit is exactly the regression that would slip through.
			expect(calls.some((c) => c[0] === 'pane' && ['run', 'send-text', 'send-keys'].includes(c[1] ?? ''))).toBe(false)
		})

		it('placement-backend-declares-can-size', () => {
			expect(herdrMuxAdapter.canSizeSplits).toBe(true)
		})

		// The outline is ONE key, so herdr's three Examples rows fold under this one static title. Each
		// row pins the tab herdr reports for that route AND that it cost no second call — the outline's
		// two Thens are one claim, so asserting the tab without the call count would leave the half that
		// a `pane get` follow-up would silently break.
		it.each<{ at: MuxPlacement; response: Record<string, string>; tab: string }>([
			// A new tab reports ITSELF — t2, the tab just created, not the workspace's root t1.
			{ at: 'tab', response: { 'tab create': PANE_IN_TAB('w3:pT', 'w3') }, tab: 'w3:t2' },
			// A created workspace reports its ROOT tab — the one herdr labels `1` and cannot name at birth.
			{ at: 'workspace', response: { 'workspace create': PANE_IN_WORKSPACE('w7:p1', 'w7') }, tab: 'w7:t1' },
			// A split opens no tab of its own, so it reports the tab it LANDED in — the caller's own.
			{ at: 'pane:right', response: { 'pane split': PANE_IN_SPLIT('w3:pB', 'w3') }, tab: 'w3:t1' },
		])('placement-open-reports-tab', ({ at, response, tab }) => {
			const calls: string[][] = []
			const opened = herdrMuxAdapter.open(fakeExec(calls, response), { cwd: '/unit', at })
			expect(opened.tab).toBe(tab)
			// Read from the output the pane id already comes from: one call, so the tab rode in on the
			// envelope that opened the pane rather than a query issued after it.
			expect(calls).toHaveLength(1)
		})

		// The trap this field exists to close. herdr refuses a rename addressed by a pane id outright
		// (`tab_not_found`, exit 1) — and since a failed command's output is discarded, a caller reaching
		// for `id` would leave the root tab named `1` with nothing raised. So the assertion is that the
		// rename carries the TAB and not the pane; asserting only "a tab rename ran" would pass on the
		// broken spelling.
		it('placement-reported-tab-names-root', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'workspace create': PANE_IN_WORKSPACE('w7:p1', 'w7') })
			const opened = herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'workspace' })
			// The caller names the root tab with the tab open reported — never reaching for the pane.
			herdrMuxAdapter.rename(exec, { id: opened.tab }, 'tab', 'ledger')
			expect(calls[1]).toEqual(['tab', 'rename', 'w7:t1', 'ledger'])
			// The pane id and the tab id are different strings, and only the tab may appear.
			expect(opened.id).toBe('w7:p1')
			expect(calls[1]).not.toContain(opened.id)
		})

		// The outline is ONE key, so both of herdr's Examples rows fold under this one static title.
		it.each<{ tier: MuxSpaceTier; id: string; expected: string[] }>([
			{ tier: 'tab', id: 'w2:t3', expected: ['tab', 'rename', 'w2:t3', 'ledger'] },
			{ tier: 'pane', id: 'w2:pB', expected: ['pane', 'rename', 'w2:pB', 'ledger'] },
		])('placement-rename-after-birth', ({ tier, id, expected }) => {
			const calls: string[][] = []
			herdrMuxAdapter.rename(fakeExec(calls), { id }, tier, 'ledger')
			expect(calls).toEqual([expected])
		})

		// herdr labels a new workspace's root tab `1` and takes no flag for it at birth — `--label` on
		// `workspace create` names the WORKSPACE, never that tab. So the check is ordering plus absence:
		// the name must reach herdr only through a `tab rename`, and only after the create that made the
		// tab exist. A `workspace create` that carried the tab name would be the invented flag 0.7.4
		// answers with `unknown option`.
		it('placement-herdr-root-tab-rename-only', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'workspace create': PANE_IN_WORKSPACE('w7:p1', 'w7') })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'workspace' })
			herdrMuxAdapter.rename(exec, { id: 'w7:t1' }, 'tab', 'ledger')
			// The create names no tab: the root tab's name is nowhere in the opening call.
			expect(calls[0]).toEqual(['workspace', 'create', '--cwd', '/unit', '--no-focus'])
			expect(calls[0]).not.toContain('ledger')
			// And the name arrives by a rename, issued AFTER the workspace (and so its root tab) exists.
			expect(calls[1]).toEqual(['tab', 'rename', 'w7:t1', 'ledger'])
		})

		// The read-only claim, asserted as the ABSENCE of any other call rather than as the presence of
		// the rename: a rename that also beamed the client would still emit the right rename argv, so
		// only the exact-call-list assertion can catch it. `workspace focus`/`tab focus` would move
		// focus and `tab create` would open a space — none may appear, and nothing else may either.
		it('placement-rename-no-focus-no-create', () => {
			const calls: string[][] = []
			// A tab the caller is not in — the rename addresses it by id, never by visiting it.
			herdrMuxAdapter.rename(fakeExec(calls), { id: 'w9:t4' }, 'tab', 'ledger')
			expect(calls).toEqual([['tab', 'rename', 'w9:t4', 'ledger']])
		})

		// herdr's workspace IS the group: every pane and tab record already carries its `workspace_id`,
		// so a second grouping would duplicate a fact herdr never reads — and herdr would have to be
		// taught to read it. Asserting the argv is byte-identical to the ungrouped call is the check
		// that catches a flag invented for it (`--group`, `--label`, a `--env` smuggle), including one
		// herdr 0.7.4 would answer with `unknown option` and turn a working open into a failure.
		it('placement-herdr-group-id-ignored', () => {
			const grouped: string[][] = []
			const ungrouped: string[][] = []
			const out = PANE_IN_TAB('w3:pT', 'w3')
			const opts = { cwd: '/quarry', at: 'tab' as const, label: 'oak - ridge - mill' }
			herdrMuxAdapter.open(fakeExec(grouped, { 'tab create': out }), { ...opts, workspaceGroup: 'shift - a' })
			herdrMuxAdapter.open(fakeExec(ungrouped, { 'tab create': out }), opts)
			expect(grouped).toEqual(ungrouped)
			// Named explicitly too: `toEqual` above would also pass if BOTH calls leaked the id, which is
			// exactly the mistake this scenario forbids.
			expect(grouped.flat().join(' ')).not.toContain('shift - a')
			expect(grouped[0]).toEqual(['tab', 'create', '--cwd', '/quarry', '--label', 'oak - ridge - mill', '--no-focus'])
		})

		// The same answer the ignored `workspaceGroup` gives, now at the verb: herdr's tier IS the group
		// (every pane and tab record already carries its `workspace_id`), and its tab label IS the tab's
		// own name — its UI groups by the real workspace label, so the walk composes nothing to prefix.
		// Both are facts the backend already holds, so storing either would duplicate what it never
		// reads.
		it('placement-herdr-stores-neither-group-nor-name', () => {
			const calls: string[][] = []
			// Both a group id AND an own name are offered; neither may reach herdr.
			herdrMuxAdapter.group(fakeExec(calls), { id: 'w3:t1' }, 'shift-a', 'editor')
			// No grouping flag and no name flag — asserted as NO CALL AT ALL, which is stronger and is
			// the honest claim: there is no herdr command for this, so any argv would be invented. A
			// weaker "does not contain shift-a" check would pass an adapter that renamed the tab to
			// `editor`, silently overwriting a label the caller never asked to change.
			expect(calls).toEqual([])
			expect(calls.flat().join(' ')).not.toContain('shift-a')
			expect(calls.flat().join(' ')).not.toContain('editor')
		})

		// `WorkspaceCreateParams` and `TabCreateParams` both carry a native `env` Record in herdr's
		// socket schema (protocol 16), and the CLI takes the same repeatable `--env` there as `pane
		// split` does — verified against 0.7.4. Env is therefore native at EVERY tier, which a template's
		// root pane depends on: it is born by the region open, never by a split.
		// The pane tier of the same scenario. It overlaps the repeatable-flag test above by design:
		// that one owns the per-variable/order contract, this one owns "pane is a tier env reaches",
		// so the tier scenario's key covers every row it names rather than leaving pane to a
		// neighbouring key. Many-to-one binding is intended here.
		it('placement-env-native-at-birth', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, {
				'pane split': JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } }),
			})
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:right', env: { ROLE: 'planner' } })
			expect(calls[0]).toEqual([
				'pane',
				'split',
				'--current',
				'--direction',
				'right',
				'--cwd',
				'/unit',
				'--env',
				'ROLE=planner',
				'--no-focus',
			])
		})

		it('placement-env-native-at-birth', () => {
			const calls: string[][] = []
			const createOut = JSON.stringify({ result: { root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1' } } })
			const exec = fakeExec(calls, { 'workspace create': createOut })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'workspace', env: { ROLE: 'planner', TIER: 'cpu' } })
			expect(calls[0]).toEqual([
				'workspace',
				'create',
				'--cwd',
				'/unit',
				'--env',
				'ROLE=planner',
				'--env',
				'TIER=cpu',
				'--no-focus',
			])
		})

		it('placement-env-native-at-birth', () => {
			const calls: string[][] = []
			const tabOut = JSON.stringify({ result: { root_pane: { pane_id: 'w3:pT', tab_id: 'w3:t1' } } })
			const exec = fakeExec(calls, { 'tab create': tabOut })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'tab', env: { ROLE: 'planner' } })
			expect(calls[0]).toEqual(['tab', 'create', '--cwd', '/unit', '--env', 'ROLE=planner', '--no-focus'])
		})

		// `worktree create` is the ONE tier with no env: `WorktreeCreateParams` is
		// `[base, branch, cwd, focus, label, path, workspace_id]`, and 0.7.4 answers `--env` with
		// `unknown option: --env` — which Exec turns into a null and the adapter into a thrown "worktree
		// create failed". So passing env here must emit NOTHING, or the primary flow (a worktree pool
		// whose root pane sets ROLE) breaks outright. The adapter stays honest about its backend; the
		// caller honors env with the command prefix instead.
		it('placement-herdr-worktree-env-dropped', () => {
			const calls: string[][] = []
			// env with no launch now takes the compensation's warn path — silence its stderr; this test
			// asserts only that no `--env` reaches herdr's command, which the sibling scenarios cover for
			// the warning itself.
			vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
			const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
			worktree().createInWorkspace(exec, {
				primaryRoot: '/repo',
				branch: 'feat-x',
				path: '/repo.worktrees/feat-x',
				env: { ROLE: 'planner' },
			})
			expect(calls[0]).toEqual([
				'worktree',
				'create',
				'--cwd',
				'/repo',
				'--branch',
				'feat-x',
				'--path',
				'/repo.worktrees/feat-x',
				'--no-focus',
			])
			expect(calls[0]).not.toContain('--env')
			expect(calls[0]).not.toContain('ROLE=planner')
		})

		it('placement-herdr-worktree-env-dropped', () => {
			const calls: string[][] = []
			vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
			const exec = fakeExec(calls, { 'worktree open': worktreeOut() })
			worktree().openInWorkspace(exec, { primaryRoot: '/repo', path: '/p', env: { ROLE: 'planner' } })
			expect(calls[0]).toEqual(['worktree', 'open', '--cwd', '/repo', '--path', '/p', '--no-focus'])
			expect(calls[0]).not.toContain('--env')
		})

		it('placement-from-ignored-by-tab-workspace', () => {
			const calls: string[][] = []
			const created = JSON.stringify({
				id: 'cli:workspace:create',
				result: { root_pane: { pane_id: 'w4:p1', tab_id: 'w4:t1' }, type: 'workspace_created' },
			})
			const exec = fakeExec(calls, { 'workspace create': created, 'tab create': created })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'tab', from: { id: 'w3:pA' } })
			herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'workspace', from: { id: 'w3:pA' } })
			expect(calls.every((c) => !c.includes('w3:pA'))).toBe(true)
		})

		// No matching scenario in placement.feature — left as an extra.
		it('open() throws when workspace create reports no root pane id', () => {
			const exec = fakeExec([], { 'workspace create': JSON.stringify({ id: 'cli:workspace:create', result: {} }) })
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'workspace' })).toThrow(/root_pane/)
		})

		// No matching scenario in placement.feature — left as an extra.
		it('open() carries the backend’s own reason for refusing a split, and stays bare without one', () => {
			const exec = fakeExec([])
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:down', from: { id: 'w1:p2' } })).toThrow(
				/^herdr pane split failed$/,
			)
			exec.lastError = 'pane too small to split'
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/unit', at: 'pane:down', from: { id: 'w1:p2' } })).toThrow(
				/^herdr pane split failed — pane too small to split$/,
			)
		})

		// No matching scenario for a bare labeling flag in placement.feature — left as an extra.
		it('open({at:workspace}) labels the workspace', () => {
			const calls: string[][] = []
			const out = JSON.stringify({ result: { root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1' } } })
			herdrMuxAdapter.open(fakeExec(calls, { 'workspace create': out }), {
				cwd: '/unit',
				at: 'workspace',
				label: 'my-name',
			})
			expect(calls[0]).toEqual(['workspace', 'create', '--cwd', '/unit', '--label', 'my-name', '--no-focus'])
		})

		it('open({at:tab}) labels the tab', () => {
			const calls: string[][] = []
			const out = JSON.stringify({ result: { root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1' } } })
			herdrMuxAdapter.open(fakeExec(calls, { 'tab create': out }), { cwd: '/unit', at: 'tab', label: 'my-name' })
			expect(calls[0]).toEqual(['tab', 'create', '--cwd', '/unit', '--label', 'my-name', '--no-focus'])
		})

		it('open({at:pane:right}) renames the pane after the split — herdr has no label flag there', () => {
			const calls: string[][] = []
			const out = JSON.stringify({ result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } } })
			herdrMuxAdapter.open(fakeExec(calls, { 'pane split': out }), {
				cwd: '/unit',
				at: 'pane:right',
				label: 'my-name',
			})
			expect(calls[0]).toEqual(['pane', 'split', '--current', '--direction', 'right', '--cwd', '/unit', '--no-focus'])
			expect(calls[1]).toEqual(['pane', 'rename', 'w3:pB', 'my-name'])
		})

		it('open() names nothing when no label is given', () => {
			const calls: string[][] = []
			const out = JSON.stringify({ result: { root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1' } } })
			herdrMuxAdapter.open(fakeExec(calls, { 'workspace create': out }), { cwd: '/unit', at: 'workspace' })
			expect(calls[0]).toEqual(['workspace', 'create', '--cwd', '/unit', '--no-focus'])
		})

		// No matching scenario in placement.feature — left as an extra.
		it('open() throws when herdr reports no pane id', () => {
			const exec: Exec = () => null
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'pane:right' })).toThrow(
				/herdr pane split/,
			)
		})

		it('open() throws when herdr output lacks result.pane.pane_id', () => {
			const exec = fakeExec([], { 'pane split': JSON.stringify({ id: 'cli:pane:split', result: {} }) })
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'pane:right' })).toThrow(/pane_id/)
		})

		it('open() throws when herdr reports no tab root pane id', () => {
			const exec: Exec = () => null
			expect(() => herdrMuxAdapter.open(exec, { cwd: '/unit', launch: 'claude', at: 'tab' })).toThrow(
				/herdr tab create/,
			)
		})

		// herdr's worktree verbs cannot set env at birth, so the capability compensates on the launch:
		// `carryLaunch` runs `envFallback`, and a `carried` command lands as an `env KEY=VALUE` prefix.
		it('placement-env-rides-command-prefix', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
			worktree().createInWorkspace(exec, {
				primaryRoot: '/repo',
				branch: 'b',
				path: '/p',
				env: { ROLE: 'worker' },
				launch: 'claude',
			})
			const paneRun = calls.find((c) => c[0] === 'pane' && c[1] === 'run')
			expect(paneRun).toEqual(['pane', 'run', 'w9:p1', "env ROLE='worker' claude"])
		})

		it('placement-env-no-command-warns', () => {
			const spy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
			try {
				const calls: string[][] = []
				const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
				worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p', env: { ROLE: 'worker' } })
				// Named on stderr — a caller that asked for env and did not get it is told, not left guessing.
				expect(spy).toHaveBeenCalled()
				expect(String(spy.mock.calls[0]![0])).toContain('ROLE')
				// Nothing rides, because there was no command to ride on — no `pane run` at all.
				expect(calls.some((c) => c[0] === 'pane' && c[1] === 'run')).toBe(false)
			} finally {
				spy.mockRestore()
			}
		})

		it('placement-env-value-quoted-in-prefix', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
			worktree().createInWorkspace(exec, {
				primaryRoot: '/repo',
				branch: 'b',
				path: '/p',
				env: { GREETING: "hi there's" },
				launch: 'claude',
			})
			const paneRun = calls.find((c) => c[0] === 'pane' && c[1] === 'run')!
			// Single-quoted for the shell — the space stays inside one word and the quote does not unbalance it.
			expect(paneRun[3]).toContain("GREETING='hi there'\\''s'")
		})

		// The other half of the env rule, on the tier that DOES carry it natively: `open` sets `--env`
		// on the opening call, so the launch command it runs must never be prefixed on top of that.
		it.each<{ at: MuxPlacement; responses: Record<string, string>; pane: string }>([
			{ at: 'pane:right', responses: { 'pane split': PANE_IN_SPLIT('w3:pB', 'w3') }, pane: 'w3:pB' },
			{ at: 'tab', responses: { 'tab create': PANE_IN_TAB('w3:pT', 'w3') }, pane: 'w3:pT' },
			{ at: 'workspace', responses: { 'workspace create': PANE_IN_WORKSPACE('w7:p1', 'w7') }, pane: 'w7:p1' },
		])('placement-native-env-no-double-prefix', ({ at, responses, pane }) => {
			const calls: string[][] = []
			herdrMuxAdapter.open(fakeExec(calls, responses), {
				cwd: '/unit',
				at,
				env: { ROLE: 'worker' },
				launch: 'claude',
			})
			// Env is native — the flag is on the opening call...
			expect(calls[0]).toContain('--env')
			expect(calls[0]).toContain('ROLE=worker')
			// ...so the launched command runs verbatim, never `env ROLE=... claude`.
			const paneRun = calls.find((c) => c[0] === 'pane' && c[1] === 'run')!
			expect(paneRun).toEqual(['pane', 'run', pane, 'claude'])
		})
	})
})

describe('spec:cyber-mux/mux/driving', () => {
	describe('herdrMuxAdapter (mocked exec — herdr is not installed in this environment)', () => {
		it('driving-send-text-literal-no-enter', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.sendText(exec, { id: 'p-1' }, 'hello')
			expect(calls).toEqual([['pane', 'send-text', 'p-1', 'hello']])
		})

		it('driving-send-text-literal-no-enter', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.sendText(exec, { id: 'p-1' }, 'Up')
			expect(calls[0]).toEqual(['pane', 'send-text', 'p-1', 'Up'])
		})

		it('driving-send-keys-core-vocab', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.sendKeys(exec, { id: 'p-1' }, ['Escape', 'Up', 'C-c'])
			expect(calls).toEqual([['pane', 'send-keys', 'p-1', 'Escape', 'Up', 'C-c']])
		})

		it('driving-send-keys-core-vocab', () => {
			// Backspace is the one key tmux renames; herdr takes the core name as-is.
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.sendKeys(exec, { id: 'p-1' }, ['Backspace'])
			expect(calls[0]).toEqual(['pane', 'send-keys', 'p-1', 'Backspace'])
		})

		it('driving-non-core-token-refused', () => {
			// herdr answers an unknown key with `unsupported key <k>` rather than typing it, so the
			// divergence is loud AT THE HERDR BOUNDARY (tmux types it instead). It is not loud at the
			// CLI: `Exec` drops stderr and reports failure as `null`, so exit 0 either way. What this
			// pins is only that cyber-mux forwards the token instead of pre-rejecting it.
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.sendKeys(exec, { id: 'p-1' }, ['Home'])
			expect(calls[0]).toEqual(['pane', 'send-keys', 'p-1', 'Home'])
		})

		it('driving-send-keys-enter-submits', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.sendKeys(exec, { id: 'p-1' }, ['Enter'])
			expect(calls[0]).toEqual(['pane', 'send-keys', 'p-1', 'Enter'])
		})

		it('driving-submit-with-text', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.submit(exec, { id: 'p-1' }, 'echo hi')
			expect(calls).toEqual([['pane', 'run', 'p-1', 'echo hi']])
		})

		it('driving-submit-text-literal-not-key', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.submit(exec, { id: 'p-1' }, 'Up')
			expect(calls).toEqual([['pane', 'run', 'p-1', 'Up']])
		})

		it('driving-submit-no-text-bare-enter', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.submit(exec, { id: 'p-1' })
			expect(calls).toEqual([['pane', 'send-keys', 'p-1', 'Enter']])
		})

		it('driving-submit-empty-text-bare-flush', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls)
			herdrMuxAdapter.submit(exec, { id: 'p-1' }, '')
			expect(calls).toEqual([['pane', 'send-keys', 'p-1', 'Enter']])
		})

		// No matching scenario in driving.feature (only send text / send keys / submit are specced there)
		// — left as an extra.
		it('read() captures visible pane output, optionally scoped to N lines', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'pane read': 'line1\nline2' })
			expect(herdrMuxAdapter.read(exec, { id: 'p-1' }).text).toBe('line1\nline2')
			expect(calls[0]).toEqual(['pane', 'read', 'p-1', '--source', 'visible'])

			herdrMuxAdapter.read(exec, { id: 'p-1' }, { lines: 50 })
			expect(calls[1]).toEqual(['pane', 'read', 'p-1', '--source', 'visible', '--lines', '50'])
		})

		// The truncation answer (#100). herdr computes this fact ITSELF on the socket API (0.8.0,
		// herdrdev/herdr#1717) and its CLI prints `result.read.text` alone, so this adapter — CLI by
		// construction — derives it with the same one-row-deeper probe every other backend uses.
		it('read() leaves truncation unanswered, and the argv untouched, until it is asked for', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'pane read': 'line1\nline2' })
			expect(herdrMuxAdapter.read(exec, { id: 'p-1' })).toEqual({ text: 'line1\nline2' })
			expect(calls).toEqual([['pane', 'read', 'p-1', '--source', 'visible']])
		})

		it('read({ truncation }) probes one row deeper against --source recent, not visible', () => {
			const calls: string[][] = []
			// `visible` IS the viewport: asking it for more rows than the screen holds returns the screen,
			// which would report every capture as complete. `recent` is the window that sees above it.
			const exec: Exec = (_cmd, args) => {
				calls.push(args)
				return args.includes('recent') ? 'older\nline1\nline2' : 'line1\nline2'
			}
			expect(herdrMuxAdapter.read(exec, { id: 'p-1' }, { truncation: true })).toEqual({
				text: 'line1\nline2',
				truncated: true,
			})
			// The probe depth is the CAPTURE's own row count plus one (2 + 1), not the requested `lines` —
			// a short pane returns fewer rows than asked for, and a probe pinned to the request would find
			// "more" rows that were only ever the ones already in hand.
			expect(calls).toEqual([
				['pane', 'read', 'p-1', '--source', 'visible'],
				['pane', 'read', 'p-1', '--source', 'recent', '--lines', '3'],
			])
		})

		it("read({ lines: 'all' }) reads --source recent, the one window that sees above the viewport", () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'pane read': 'older\nline1\nline2' })
			// `visible` IS the viewport, so asking IT for the whole scrollback would quietly return one
			// screen. Unbounded, so `truncated` costs no probe.
			expect(herdrMuxAdapter.read(exec, { id: 'p-1' }, { lines: 'all', truncation: true })).toEqual({
				text: 'older\nline1\nline2',
				truncated: false,
			})
			expect(calls).toEqual([['pane', 'read', 'p-1', '--source', 'recent', '--lines', String(FULL_SCROLLBACK_LINES)]])
		})

		it('read({ lines, truncation }) reports a capture with nothing above it as not truncated', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'pane read': 'line1\nline2' })
			expect(herdrMuxAdapter.read(exec, { id: 'p-1' }, { lines: 50, truncation: true })).toEqual({
				text: 'line1\nline2',
				truncated: false,
			})
			expect(calls).toEqual([
				['pane', 'read', 'p-1', '--source', 'visible', '--lines', '50'],
				['pane', 'read', 'p-1', '--source', 'recent', '--lines', '3'],
			])
		})
	})
})

describe('spec:cyber-mux/mux/lookup', () => {
	describe('herdrMuxAdapter (mocked exec — herdr is not installed in this environment)', () => {
		// No matching scenario in lookup.feature (which specs the isFocused PROBE, not the focus ACTION)
		// — left as an extra.
		it('focus() focuses the exact pane by id with one socket request, so a pane sharing its tab is reached', () => {
			const calls: { cmd: string; args: string[] }[] = []
			const exec: Exec = (cmd, args) => {
				calls.push({ cmd, args })
				return ''
			}
			herdrMuxAdapter.focus(exec, { id: 'w3:pB' })
			// One call, no workspace/tab hops: herdr emits `pane.focused` only for the real change.
			expect(calls).toHaveLength(1)
			expect(calls[0]?.cmd).toBe(process.execPath)
			expect(calls[0]?.args[0]).toBe('-e')
			expect(calls[0]?.args[1]).toContain("method: 'pane.focus'")
			expect(calls[0]?.args[1]).toContain('process.env.XDG_CONFIG_HOME')
			expect(calls[0]?.args[2]).toBe('w3:pB')
		})

		it('focus() falls back to the workspace/tab beam when the socket request fails', () => {
			const calls: string[][] = []
			const paneGetOut = JSON.stringify({
				result: { pane: { pane_id: 'w3:pB', workspace_id: 'w7', tab_id: 'w7:t2' } },
			})
			const exec = fakeExec(calls, { 'pane get': paneGetOut })
			herdrMuxAdapter.focus(exec, { id: 'w3:pB' })
			expect(calls.slice(1)).toEqual([
				['pane', 'get', 'w3:pB'],
				['workspace', 'focus', 'w7'],
				['tab', 'focus', 'w7:t2'],
			])
		})

		it('focus() throws instead of a false success when the pane no longer resolves, and switches nothing', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'pane get': null })
			expect(() => herdrMuxAdapter.focus(exec, { id: 'gone-pane' })).toThrow(/could not be resolved to beam to/)
			expect(calls.slice(1)).toEqual([['pane', 'get', 'gone-pane']])
		})

		// No matching scenario in lookup.feature — left as an extra.
		it('paneExists() is true for a live pane (read returns content, even empty) and false for a gone one', () => {
			// live pane with content
			expect(herdrMuxAdapter.paneExists(fakeExec([], { 'pane read': 'some output' }), { id: 'w3:p4' })).toBe(true)
			// live but empty pane — '' is non-null, so still exists
			expect(herdrMuxAdapter.paneExists(fakeExec([], { 'pane read': '' }), { id: 'w3:p4' })).toBe(true)
			// gone pane — read fails (Exec yields null)
			expect(herdrMuxAdapter.paneExists((): string | null => null, { id: 'w3:p4' })).toBe(false)
		})

		it('lookup-herdr-focused', () => {
			const focusedOut = JSON.stringify({ result: { pane: { pane_id: 'w3:pB', focused: true } } })
			expect(herdrMuxAdapter.isPaneFocused(fakeExec([], { 'pane get': focusedOut }), { id: 'w3:pB' })).toBe(true)
		})

		it('lookup-herdr-not-focused', () => {
			const notFocusedOut = JSON.stringify({ result: { pane: { pane_id: 'w3:pB', focused: false } } })
			expect(herdrMuxAdapter.isPaneFocused(fakeExec([], { 'pane get': notFocusedOut }), { id: 'w3:pB' })).toBe(false)
		})

		it('lookup-focus-unknown-not-boolean', () => {
			const errorOut = JSON.stringify({ error: { code: 'pane_not_found' } })
			expect(herdrMuxAdapter.isPaneFocused(fakeExec([], { 'pane get': errorOut }), { id: 'gone' })).toBeUndefined()
			expect(herdrMuxAdapter.isPaneFocused(() => null, { id: 'gone' })).toBeUndefined()
			expect(herdrMuxAdapter.isPaneFocused(() => 'not json', { id: 'w3:pB' })).toBeUndefined()
		})

		it('lookup-listing-enumerates-all-panes', () => {
			const listOut = JSON.stringify({
				result: {
					panes: [
						{ pane_id: 'w3:p1', agent: 'claude', cwd: '/repo/a' },
						{ pane_id: 'w3:p2', agent: 'codex', cwd: '/repo/b' },
						{ pane_id: 'w3:p3', cwd: '/repo/c' }, // blank/scaffold pane, no agent — still reported
					],
				},
			})
			expect(herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))).toEqual([
				{ id: 'w3:p1', mux: 'herdr', harness: 'claude', cwd: '/repo/a', floating: false },
				{ id: 'w3:p2', mux: 'herdr', harness: 'codex', cwd: '/repo/b', floating: false },
				{ id: 'w3:p3', mux: 'herdr', harness: undefined, cwd: '/repo/c', floating: false },
			])
		})

		describe('Grok Build panes (Cursor CLI became Grok Build)', () => {
			// herdr 0.9.5, measured: a `grok` pane reports `agent: "grok"`, an `agent`/`cursor-agent` pane
			// reports `agent: "cursor"`.
			const listOut = JSON.stringify({
				result: {
					panes: [
						{ pane_id: 'w3:p1', agent: 'grok' },
						{ pane_id: 'w3:p2', agent: 'cursor' },
						{ pane_id: 'w3:p3', agent: 'claude' },
						{ pane_id: 'w3:p4', agent: 'codex' },
					],
				},
			})
			const exec: Exec = (cmd, args) => (cmd === 'herdr' && args[0] === 'pane' && args[1] === 'list' ? listOut : null)
			/** A stand-in for cyber-agentkit's `installedHarnesses()`, so no test scans the real PATH. */
			function installed(...harnesses: string[]): InstalledHarnessesProbe {
				return () => harnesses.map((harness) => ({ harness }))
			}

			it('lookup-listing-harness-grok', () => {
				// cyber-agentkit drops a `cursor-agent` that is the same file as `grok` (E-GROK-N1), so a
				// `grok`-only answer covers both the alias install and no `cursor-agent` at all.
				const panes = listHerdrPanes(exec, installed('claude', 'grok'))
				expect(panes.slice(0, 2).map((p) => [p.harness, p.harnessAlias])).toEqual([
					['grok', undefined],
					['grok', 'cursor'],
				])
			})

			it('lookup-listing-harness-others-unchanged', () => {
				const panes = listHerdrPanes(exec, installed('grok'))
				expect(panes.slice(2)).toEqual([
					{ id: 'w3:p3', mux: 'herdr', harness: 'claude', cwd: undefined, floating: false },
					{ id: 'w3:p4', mux: 'herdr', harness: 'codex', cwd: undefined, floating: false },
				])
			})

			it('lookup-listing-harness-cursor-without-grok', () => {
				const panes = listHerdrPanes(exec, installed('claude', 'cursor'))
				expect(panes[1]?.harness).toBe('cursor')
				expect(panes[1]).not.toHaveProperty('harnessAlias')
				expect(listHerdrPanes(exec, installed())[1]?.harness).toBe('cursor')
			})

			it('lookup-listing-harness-cursor-separate-install', () => {
				const panes = listHerdrPanes(exec, installed('grok', 'cursor'))
				expect(panes.slice(0, 2).map((p) => [p.harness, p.harnessAlias])).toEqual([
					['grok', undefined],
					['cursor', undefined],
				])
			})

			it('probes installed harnesses once per listing, and only when a pane reports cursor', () => {
				const probe = vi.fn(installed('grok'))
				listHerdrPanes(exec, probe)
				expect(probe).toHaveBeenCalledTimes(1)

				const noCursor = vi.fn(installed('grok'))
				const claudeOnly = JSON.stringify({ result: { panes: [{ pane_id: 'w3:p1', agent: 'claude' }] } })
				listHerdrPanes((cmd, args) => (cmd === 'herdr' && args[1] === 'list' ? claudeOnly : null), noCursor)
				expect(noCursor).not.toHaveBeenCalled()
			})
		})

		// No matching scenario in lookup.feature — left as an extra.
		it("listPanes() drops entries herdr reports with no pane_id, but keeps a bare '' agent as no harness", () => {
			const listOut = JSON.stringify({
				result: {
					panes: [
						{ agent: 'claude', cwd: '/repo/a' }, // no pane_id — dropped
						{ pane_id: 'w3:p9', agent: '' },
					],
				},
			})
			expect(herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))).toEqual([
				{ id: 'w3:p9', mux: 'herdr', harness: undefined, cwd: undefined, floating: false },
			])
		})

		it('listPanes() returns empty when herdr reports nothing or unparseable output', () => {
			expect(herdrMuxAdapter.listPanes((): string | null => null)).toEqual([])
			expect(herdrMuxAdapter.listPanes(() => 'not json')).toEqual([])
		})

		// The herdr row of the outline; the tmux row lives in session.tmux.test.ts.
		// The herdr row of the outline: `cwd` is on the pane record `pane list` already returns.
		it('lookup-listing-reports-cwd', () => {
			const listOut = JSON.stringify({ result: { panes: [{ pane_id: 'w3:p1', cwd: '/repo/a' }] } })
			expect(herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))[0]?.cwd).toBe('/repo/a')
		})

		it('lookup-listing-carries-label', () => {
			// A person renamed this pane — herdr reports the name it was given, as its own field.
			const listOut = JSON.stringify({ result: { panes: [{ pane_id: 'w3:p1', cwd: '/repo/a', label: 'worker' }] } })
			expect(herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))).toEqual([
				{ id: 'w3:p1', mux: 'herdr', harness: undefined, cwd: '/repo/a', label: 'worker', floating: false },
			])
		})

		// The contrast that shows the tmux rule is a workaround, not the shape of the thing: herdr has
		// the honest primitive, so an unnamed pane needs no comparison to be read as unnamed.
		it('lookup-herdr-unnamed-no-label', () => {
			// herdr OMITS the key outright until a pane is renamed — not an empty string, not a default
			// standing in for absence. Nothing here is compared against anything to reach `undefined`.
			const listOut = JSON.stringify({ result: { panes: [{ pane_id: 'w3:p2', cwd: '/repo/b' }] } })
			const panes = herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))
			expect(panes[0]?.label).toBeUndefined()
		})

		it('lookup-listing-floating-false-by-construction', () => {
			// herdr has no floating-pane concept at all, so every pane it reports really is tiled.
			// `false` is the TRUE answer here, not a stub standing in for one — and unlike `harness` and
			// `agentStatus`, which are conditionally spread, `floating` is unconditional: an absent value
			// would leave a caller guessing between "not floating" and "cannot tell". The create side
			// refuses a `pane:float` open here BY NAME because there is no truthful pane to hand back;
			// the read side has a truthful answer, and this is it.
			const listOut = JSON.stringify({
				result: { panes: [{ pane_id: 'w3:p1', cwd: '/repo/a' }, { pane_id: 'w3:p2' }] },
			})
			const panes = herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))
			expect(panes.length).toBe(2)
			for (const pane of panes) expect(pane.floating).toBe(false)
		})

		it('lookup-listing-reports-agent-status-herdr', () => {
			// herdr 0.7.5 carries `agent_status` at the top level of each pane record — listPanes reports
			// it on LivePane.agentStatus, exactly the way the herdr-only `harness` field already works.
			const listOut = JSON.stringify({
				result: { panes: [{ pane_id: 'w3:p1', agent: 'claude', agent_status: 'working', cwd: '/repo/a' }] },
			})
			expect(herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))).toEqual([
				{ id: 'w3:p1', mux: 'herdr', harness: 'claude', agentStatus: 'working', cwd: '/repo/a', floating: false },
			])
		})

		// No matching scenario — an extra pinning the absent-not-false rule for a herdr pane whose feed
		// reports nothing (blank/unmodeled agent_status is OMITTED, never a false 'unknown').
		it('listPanes() omits agentStatus for a herdr pane whose agent_status is empty or unmodeled', () => {
			const listOut = JSON.stringify({
				result: {
					panes: [
						{ pane_id: 'w3:p1', agent_status: '' },
						{ pane_id: 'w3:p2', agent_status: 'bogus-state' },
					],
				},
			})
			const panes = herdrMuxAdapter.listPanes(fakeExec([], { 'pane list': listOut }))
			for (const pane of panes) expect(pane.agentStatus).toBeUndefined()
		})
	})
})

describe('spec:cyber-mux/agent', () => {
	describe('herdrMuxAdapter agentLifecycle (mocked exec — herdr is not installed in this environment)', () => {
		/** herdr's `agent wait` envelope, verified against 0.7.5 — the reached status at `.result.agent.agent_status`. */
		const reachedOut = (status: string) =>
			JSON.stringify({ result: { agent: { pane_id: 'w3:p1', agent_status: status }, type: 'agent_info' } })

		it('agent-wait-herdr-builds-command', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'agent wait': reachedOut('done') })
			const reached = agentLifecycle.waitForState(exec, { id: 'w3:p1' }, { until: ['idle', 'done'], timeoutMs: 5000 })
			expect(calls[0]).toEqual(['agent', 'wait', 'w3:p1', '--until', 'idle', '--until', 'done', '--timeout', '5000'])
			expect(reached).toBe('done')
		})

		it('agent-wait-herdr-until-omitted-uses-herdr-default', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'agent wait': reachedOut('idle') })
			// No until list — cyber-mux sends no --until flag, so herdr applies its own default set.
			agentLifecycle.waitForState(exec, { id: 'w3:p1' }, { timeoutMs: 5000 })
			expect(calls[0]).not.toContain('--until')
		})

		it('agent-wait-herdr-timeout-omitted-indefinite', () => {
			const calls: string[][] = []
			const exec = fakeExec(calls, { 'agent wait': reachedOut('idle') })
			// No timeoutMs — cyber-mux sends no --timeout flag, so the wait is indefinite (herdr's own behavior).
			agentLifecycle.waitForState(exec, { id: 'w3:p1' }, { until: ['idle'] })
			expect(calls[0]).not.toContain('--timeout')
		})

		it('agent-wait-herdr-parses-reached-status', () => {
			// The JSON envelope reports it reached idle — waitForState returns that AgentStatus, so the
			// caller learns WHICH state ended the wait, not merely that it ended.
			const reached = agentLifecycle.waitForState(
				fakeExec([], { 'agent wait': reachedOut('idle') }),
				{ id: 'w3:p1' },
				{},
			)
			expect(reached).toBe('idle')
		})

		// No matching scenario — an extra pinning the defensive parse: an unresolvable envelope throws
		// (naming the pane), rather than returning a bogus status, matching parsePaneRecord.
		it('waitForState throws when herdr reports no reachable agent_status', () => {
			expect(() => agentLifecycle.waitForState(() => null, { id: 'w3:p1' }, {})).toThrow(/agent wait/)
			expect(() => agentLifecycle.waitForState(() => 'not json', { id: 'w3:p1' }, {})).toThrow(/agent wait/)
		})
	})
})

// The tests below prove capabilities with no owned node assigned to this file: the worktree
// capability (worktree/worktree.feature) and the region-description capability (describeRegion /
// describeWorkspace, uncovered by any of the four .agents/spec/mux/* nodes this file binds). Kept
// here, unmoved, but outside any `spec:` describe so the scenario bridge does not mis-attribute them.
describe('herdrMuxAdapter — capabilities without an owned node in this file', () => {
	it('teardown() closes the pane', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls)
		herdrMuxAdapter.teardown(exec, { id: 'p-1' })
		expect(calls[0]).toEqual(['pane', 'close', 'p-1'])
	})

	it('worktree.createInWorkspace() creates the worktree and opens its bound workspace in one call', () => {
		const calls: string[][] = []
		const createOut = JSON.stringify({
			id: 'cli:worktree:create',
			result: {
				root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' },
				workspace: { workspace_id: 'w9' },
				worktree: { branch: 'cyber-mux/unit-abc123', path: '/repo.worktrees/mux-abc123' },
			},
		})
		const exec = fakeExec(calls, { 'worktree create': createOut })
		const result = worktree().createInWorkspace(exec, {
			primaryRoot: '/repo',
			branch: 'cyber-mux/unit-abc123',
			path: '/repo.worktrees/mux-abc123',
			launch: 'claude',
		})
		// The root pane AND its root tab — read from the same `root_pane` record `workspace create`
		// reports both in, so this route hides no fact it already held. The tab is what lets a caller
		// handed this workspace address its region's tab (group it, name it) without reaching for the
		// pane id, which herdr refuses outright.
		expect(result.target).toEqual({ id: 'w9:p1', tab: 'w9:t1' })
		expect(result.worktree).toEqual({ root: '/repo.worktrees/mux-abc123', branch: 'cyber-mux/unit-abc123' })
		// The workspace id IS the binding — the whole reason to route through herdr rather than git.
		expect(result.workspace).toBe('w9')
		expect(calls[0]).toEqual([
			'worktree',
			'create',
			'--cwd',
			'/repo',
			'--branch',
			'cyber-mux/unit-abc123',
			'--path',
			'/repo.worktrees/mux-abc123',
			'--no-focus',
		])
		expect(calls[1]).toEqual(['pane', 'run', 'w9:p1', 'claude'])
	})

	it('worktree.createInWorkspace() labels the bound workspace', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
		worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p', label: 'my-name' })
		// Without it herdr names the workspace after the path basename, since we always pass --path.
		expect(calls[0]).toEqual([
			'worktree',
			'create',
			'--cwd',
			'/repo',
			'--branch',
			'b',
			'--path',
			'/p',
			'--label',
			'my-name',
			'--no-focus',
		])
	})

	it('worktree.openInWorkspace() labels the bound workspace', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'worktree open': worktreeOut() })
		worktree().openInWorkspace(exec, { primaryRoot: '/repo', path: '/p', label: 'my-name' })
		expect(calls[0]).toEqual(['worktree', 'open', '--cwd', '/repo', '--path', '/p', '--label', 'my-name', '--no-focus'])
	})

	it('worktree.createInWorkspace() passes a base as the branch start-point', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
		worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p', base: 'origin/main' })
		expect(calls[0]).toEqual([
			'worktree',
			'create',
			'--cwd',
			'/repo',
			'--branch',
			'b',
			'--path',
			'/p',
			'--base',
			'origin/main',
			'--no-focus',
		])
	})

	it('worktree.createInWorkspace() leaves the pane blank when no launch is given', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'worktree create': worktreeOut() })
		worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p' })
		expect(calls.some((c) => c[0] === 'pane' && c[1] === 'run')).toBe(false)
	})

	it('worktree.createInWorkspace() throws when herdr reports no root pane id', () => {
		const exec = fakeExec([], { 'worktree create': JSON.stringify({ id: 'cli:worktree:create', result: {} }) })
		expect(() => worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p' })).toThrow(
			/root_pane/,
		)
	})

	it('worktree.createInWorkspace() throws when herdr reports no worktree path/branch', () => {
		const out = JSON.stringify({
			id: 'cli:worktree:create',
			result: { root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' } },
		})
		const exec = fakeExec([], { 'worktree create': out })
		expect(() => worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p' })).toThrow(
			/worktree/,
		)
	})

	it('worktree.createInWorkspace() throws when herdr reports no bound workspace', () => {
		const out = JSON.stringify({
			id: 'cli:worktree:create',
			result: { root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' }, worktree: { path: '/p', branch: 'b' } },
		})
		const exec = fakeExec([], { 'worktree create': out })
		expect(() => worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p' })).toThrow(
			/workspace_id/,
		)
	})

	it('worktree.createInWorkspace() throws when herdr reports nothing', () => {
		const exec: Exec = () => null
		expect(() => worktree().createInWorkspace(exec, { primaryRoot: '/repo', branch: 'b', path: '/p' })).toThrow(
			/herdr worktree create/,
		)
	})

	it('worktree.openInWorkspace() opens an existing checkout in a workspace bound to it', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'worktree open': worktreeOut() })
		const result = worktree().openInWorkspace(exec, { primaryRoot: '/repo', path: '/p', launch: 'claude' })
		expect(result.workspace).toBe('w9')
		expect(calls[0]).toEqual(['worktree', 'open', '--cwd', '/repo', '--path', '/p', '--no-focus'])
		expect(calls[1]).toEqual(['pane', 'run', 'w9:p1', 'claude'])
	})

	it('worktree.openInWorkspace() throws when herdr reports nothing', () => {
		expect(() => worktree().openInWorkspace(() => null, { primaryRoot: '/repo', path: '/p' })).toThrow(
			/herdr worktree open/,
		)
	})

	it('worktree.bindings() reports only the worktrees a workspace is currently open on', () => {
		const calls: string[][] = []
		const listOut = JSON.stringify({
			id: 'cli:worktree:list',
			result: {
				worktrees: [
					{ branch: 'main', path: '/repo', open_workspace_id: 'w19' },
					{ branch: 'feat/x', path: '/repo.worktrees/x', open_workspace_id: 'w21' },
					{ branch: 'feat/y', path: '/repo.worktrees/y' },
				],
			},
		})
		const exec = fakeExec(calls, { 'worktree list': listOut })
		const bindings = worktree().bindings(exec, { primaryRoot: '/repo' })
		expect(calls[0]).toEqual(['worktree', 'list', '--cwd', '/repo'])
		expect([...bindings]).toEqual([
			['/repo', 'w19'],
			['/repo.worktrees/x', 'w21'],
		])
		expect(bindings.has('/repo.worktrees/y')).toBe(false)
	})

	it.each([
		['nothing', null],
		['unparseable output', 'not json'],
		['no worktrees array', JSON.stringify({ result: {} })],
		['a non-array worktrees field', JSON.stringify({ result: { worktrees: 'nope' } })],
	])('worktree.bindings() reports no bindings when herdr returns %s', (_label, out) => {
		expect(worktree().bindings(() => out, { primaryRoot: '/repo' }).size).toBe(0)
	})

	it('worktree.releaseWorkspace() closes the whole worktree group by default', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'workspace close': '' })
		worktree().releaseWorkspace(exec, 'w21')
		// `--group` is the default because it is what the verb has always DONE: herdr cascaded
		// implicitly through 0.8.2, and 0.9.0 put that same reach behind the flag. Without it a 0.9.0
		// server closes only the primary and silently leaves the group open (issue #154).
		expect(calls).toEqual([['workspace', 'close', 'w21', '--group']])
	})

	it('worktree.releaseWorkspace({ group: false }) closes only the workspace named', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'workspace close': '' })
		worktree().releaseWorkspace(exec, 'w21', { group: false })
		expect(calls).toEqual([['workspace', 'close', 'w21']])
	})

	it('worktree.releaseWorkspace({ group: true }) is the default spelled out', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'workspace close': '' })
		worktree().releaseWorkspace(exec, 'w21', { group: true })
		expect(calls).toEqual([['workspace', 'close', 'w21', '--group']])
	})

	it('worktree.releaseWorkspace() retries bare when the --group call fails, for pre-0.9.0 herdr', () => {
		// Pre-0.9.0 herdr parses `--group` client-side and answers its usage line WITHOUT contacting the
		// server (measured on 0.8.0: `usage: herdr workspace close <workspace_id>` on stderr, exit 2),
		// so nothing was closed. There the bare verb already cascades — retrying it is what keeps one
		// observable behavior across 0.8.x and 0.9.0. This is the case CI actually runs: the
		// live-backends suite pins herdr v0.8.0.
		const calls: string[][] = []
		const exec: Exec = (_cmd, args) => {
			calls.push(args)
			return args.includes('--group') ? null : ''
		}
		worktree().releaseWorkspace(exec, 'w21')
		expect(calls).toEqual([
			['workspace', 'close', 'w21', '--group'],
			['workspace', 'close', 'w21'],
		])
	})

	it('worktree.releaseWorkspace() retries on the null sentinel ALONE, never on exec.lastError', () => {
		// The regression this pins: keying the retry on the usage TEXT read through `exec.lastError`
		// made the adapter work against some `Exec` implementations and silently not others. `lastError`
		// is documented as a diagnostic a runner may never set, and the live-herdr integration suite's
		// own runner discards stderr entirely — so against it the retry never fired and the close became
		// a no-op on herdr 0.8.0. `null` is the ONE failure sentinel the seam guarantees, so it is the
		// only thing this retry may read. This runner sets no `lastError` at all, exactly like that one.
		const calls: string[][] = []
		const exec: Exec = (_cmd, args) => {
			calls.push(args)
			return args.includes('--group') ? null : ''
		}
		worktree().releaseWorkspace(exec, 'w21')
		expect(exec.lastError).toBeUndefined()
		expect(calls).toEqual([
			['workspace', 'close', 'w21', '--group'],
			['workspace', 'close', 'w21'],
		])
	})

	it('worktree.releaseWorkspace() sends nothing further once --group succeeds', () => {
		// The retry is reachable ONLY through the null sentinel, so a successful group close is one call.
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'workspace close': '' })
		worktree().releaseWorkspace(exec, 'w21')
		expect(calls).toEqual([['workspace', 'close', 'w21', '--group']])
	})

	it('worktree.releaseWorkspace() retrying a SERVER refusal cannot narrow the close', () => {
		// A server-side refusal (`workspace_not_found`, `server_not_running`) fails the bare verb
		// identically — herdr rejects the id or is not there at all, whichever flags are passed. So the
		// retry cannot turn a failed group close into a silent primary-only one: it changes the outcome
		// in exactly the one case it exists for, an argument rejection that never reached the server.
		const calls: string[][] = []
		const exec: Exec = (_cmd, args) => {
			calls.push(args)
			return null
		}
		worktree().releaseWorkspace(exec, 'w21')
		expect(calls).toEqual([
			['workspace', 'close', 'w21', '--group'],
			['workspace', 'close', 'w21'],
		])
	})

	it('worktree.releaseWorkspace({ group: false }) never retries with the flag', () => {
		const calls: string[][] = []
		const exec: Exec = (_cmd, args) => {
			calls.push(args)
			return null
		}
		worktree().releaseWorkspace(exec, 'w21', { group: false })
		expect(calls).toEqual([['workspace', 'close', 'w21']])
	})

	// Real capture from herdr 0.7.4 (`herdr pane layout --pane w3V:p1`): a workspace at x=36,y=1
	// sized 201x45, split right at ratio 0.6 then down at 0.7 — three panes.
	const LAYOUT_OUT = JSON.stringify({
		id: 'cli:pane:layout',
		result: {
			layout: {
				area: { height: 45, width: 201, x: 36, y: 1 },
				focused_pane_id: 'w3V:p1',
				panes: [
					{ focused: true, pane_id: 'w3V:p1', rect: { height: 32, width: 121, x: 36, y: 1 } },
					{ focused: false, pane_id: 'w3V:p3', rect: { height: 13, width: 121, x: 36, y: 33 } },
					{ focused: false, pane_id: 'w3V:p2', rect: { height: 45, width: 80, x: 157, y: 1 } },
				],
				// Deliberately present but never read by describeRegion — see the "ignores splits" test below.
				splits: [
					{ direction: 'right', id: 'split_0_root', ratio: 0.6, rect: { height: 45, width: 201, x: 36, y: 1 } },
					{ direction: 'down', id: 'split_1_0', ratio: 0.7, rect: { height: 45, width: 121, x: 36, y: 1 } },
				],
				tab_id: 'w3V:t1',
				workspace_id: 'w3V',
				zoomed: false,
			},
			type: 'pane_layout',
		},
	})

	// `pane list` companion for LAYOUT_OUT — carries cwd/label, which `pane layout` does not.
	const LIST_OUT = JSON.stringify({
		id: 'cli:pane:list',
		result: {
			panes: [
				{ pane_id: 'w3V:p1', cwd: '/repo', label: 'editor' },
				{ pane_id: 'w3V:p2', cwd: '/repo' },
				{ pane_id: 'w3V:p3', cwd: '/repo/logs', label: 'logs' },
			],
		},
	})

	it('describeRegion() queries pane layout by id, and pane list separately for cwd/label', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane layout': LAYOUT_OUT, 'pane list': LIST_OUT })
		describeRegion(exec, { id: 'w3V:p1' })
		expect(calls).toContainEqual(['pane', 'layout', '--pane', 'w3V:p1'])
		expect(calls).toContainEqual(['pane', 'list'])
	})

	it('describeRegion() parses rects from layout.panes, screen-absolute and passed through verbatim', () => {
		const exec = fakeExec([], { 'pane layout': LAYOUT_OUT, 'pane list': LIST_OUT })
		const panes = describeRegion(exec, { id: 'w3V:p1' })
		expect(panes.map((p) => ({ id: p.id, rect: p.rect }))).toEqual([
			{ id: 'w3V:p1', rect: { height: 32, width: 121, x: 36, y: 1 } },
			{ id: 'w3V:p3', rect: { height: 13, width: 121, x: 36, y: 33 } },
			{ id: 'w3V:p2', rect: { height: 45, width: 80, x: 157, y: 1 } },
		])
		// Screen-absolute, not window-relative like tmux: a workspace can start at x=36, not 0.
		expect(panes.every((p) => p.rect.x === 0)).toBe(false)
	})

	// `layout.splits[]` reports direction/ratio outright, but its parent links live only in an
	// undocumented id convention ("split_1_0") — the rects say the same thing in a fact herdr
	// actually promises, so the export must be derived from `panes[]`, never `splits[]`.
	it('describeRegion() ignores layout.splits, deriving rects from panes only', () => {
		const exec = fakeExec([], { 'pane layout': LAYOUT_OUT, 'pane list': LIST_OUT })
		const panes = describeRegion(exec, { id: 'w3V:p1' })
		// Two panes' worth of rects, not the splits' rects (which include the whole 201x45 area and a
		// 121x45 sub-area that no reported pane actually has).
		expect(panes.some((p) => p.rect.width === 201)).toBe(false)
		expect(panes.some((p) => p.rect.height === 45 && p.rect.width === 121)).toBe(false)
		expect(panes).toHaveLength(3)
	})

	it('describeRegion() attaches a label only when herdr reports one — no hostname filtering needed', () => {
		const exec = fakeExec([], { 'pane layout': LAYOUT_OUT, 'pane list': LIST_OUT })
		const panes = describeRegion(exec, { id: 'w3V:p1' })
		expect(panes.find((p) => p.id === 'w3V:p1')?.label).toBe('editor')
		expect(panes.find((p) => p.id === 'w3V:p3')?.label).toBe('logs')
		// p2's `pane list` entry carries no label key at all — omitted, not a falsy placeholder.
		expect(panes.find((p) => p.id === 'w3V:p2')?.label).toBeUndefined()
	})

	it('describeRegion() parses cwd from pane list, keyed by pane id', () => {
		const exec = fakeExec([], { 'pane layout': LAYOUT_OUT, 'pane list': LIST_OUT })
		const panes = describeRegion(exec, { id: 'w3V:p1' })
		expect(panes.find((p) => p.id === 'w3V:p3')?.cwd).toBe('/repo/logs')
	})

	it('describeRegion() throws when herdr reports nothing', () => {
		const exec: Exec = () => null
		expect(() => describeRegion(exec, { id: 'w3V:p1' })).toThrow(/could not describe the region/)
	})

	it('describeRegion() throws when pane layout returns unparseable JSON', () => {
		const exec = fakeExec([], { 'pane layout': 'not json' })
		expect(() => describeRegion(exec, { id: 'w3V:p1' })).toThrow(/unparseable output/)
	})

	it('describeRegion() throws when herdr reports no panes', () => {
		const out = JSON.stringify({ result: { layout: { panes: [] } } })
		const exec = fakeExec([], { 'pane layout': out })
		expect(() => describeRegion(exec, { id: 'w3V:p1' })).toThrow(/reported no panes/)
	})

	// Best-effort: the geometry is the verbose, hard-won part. A `pane list` failure must not take
	// down a query whose rects came back fine — cwd/label are just visibly absent.
	it('describeRegion() is best-effort: returns geometry without cwd/label when pane list fails', () => {
		const exec = fakeExec([], { 'pane layout': LAYOUT_OUT, 'pane list': null })
		const panes = describeRegion(exec, { id: 'w3V:p1' })
		expect(panes).toHaveLength(3)
		expect(panes.every((p) => p.cwd === undefined && p.label === undefined)).toBe(true)
		expect(panes.map((p) => p.rect)).toEqual([
			{ height: 32, width: 121, x: 36, y: 1 },
			{ height: 13, width: 121, x: 36, y: 33 },
			{ height: 45, width: 80, x: 157, y: 1 },
		])
	})

	/**
	 * The workspace-wide read. herdr HAS a workspace tier, so every fact here is one the backend
	 * already holds: the caller's pane names its workspace, `tab list` enumerates it, and `pane list`
	 * stamps every pane with its tab. No grouping tag is read and none is written — the tier IS the
	 * group, which is why `open` ignores `workspaceGroup` on this backend.
	 */
	const WS_TABS_OUT = JSON.stringify({
		result: {
			tabs: [
				{ tab_id: 'w3V:t1', workspace_id: 'w3V', number: 1, label: 'editor', focused: true, pane_count: 1 },
				{ tab_id: 'w3V:t2', workspace_id: 'w3V', number: 2, label: 'logs', focused: false, pane_count: 1 },
			],
		},
	})
	const WS_PANES_OUT = JSON.stringify({
		result: {
			panes: [
				{ pane_id: 'w3V:p1', tab_id: 'w3V:t1', cwd: '/repo', label: 'editor' },
				{ pane_id: 'w3V:p9', tab_id: 'w3V:t2', cwd: '/repo/logs' },
			],
		},
	})
	const WS_PANE_GET = JSON.stringify({
		result: { pane: { pane_id: 'w3V:p1', tab_id: 'w3V:t1', workspace_id: 'w3V' } },
	})
	const ONE_PANE_LAYOUT = JSON.stringify({
		result: { layout: { panes: [{ pane_id: 'w3V:p9', rect: { x: 0, y: 0, width: 200, height: 50 } }] } },
	})

	const describeWorkspace = herdrMuxAdapter.regions?.describeWorkspace
	if (!describeWorkspace) throw new Error('the herdr adapter must implement describeWorkspace')

	it('describeWorkspace() resolves the caller’s workspace, enumerates its tabs, and reads each tab’s geometry', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, {
			'pane get': WS_PANE_GET,
			'tab list': WS_TABS_OUT,
			'pane list': WS_PANES_OUT,
			'pane layout': ONE_PANE_LAYOUT,
		})
		const tabs = describeWorkspace(exec, { id: 'w3V:p1' })
		expect(calls).toEqual([
			// The workspace the caller sits in — the tier herdr really has, read off the pane record.
			['pane', 'get', 'w3V:p1'],
			['tab', 'list', '--workspace', 'w3V'],
			// Scoped to the workspace, so another workspace's panes never reach a capture — and ONE call
			// for every tab, since each pane arrives stamped with the tab it sits in.
			['pane', 'list', '--workspace', 'w3V'],
			// Geometry is per-PANE, never per-tab: `herdr layout` takes a tab_id but is socket-API-only
			// in 0.7.4, so each tab's rects come through any one pane that sits in it. Race-free — an
			// unfocused tab reports live geometry, so nothing is focused first.
			['pane', 'layout', '--pane', 'w3V:p1'],
			['pane', 'layout', '--pane', 'w3V:p9'],
		])
		expect(tabs.map((t) => t.id)).toEqual(['w3V:t1', 'w3V:t2'])
		expect(tabs.map((t) => t.label)).toEqual(['editor', 'logs'])
	})

	it('describeWorkspace() throws when herdr cannot resolve the pane, rather than guessing a workspace', () => {
		expect(() => describeWorkspace(() => null, { id: 'gone' })).toThrow(/could not resolve the workspace/)
	})

	it('describeWorkspace() throws when the workspace reports no tabs', () => {
		const exec = fakeExec([], { 'pane get': WS_PANE_GET, 'tab list': JSON.stringify({ result: { tabs: [] } }) })
		expect(() => describeWorkspace(exec, { id: 'w3V:p1' })).toThrow(/reported no tabs/)
	})
})

/**
 * The one backend with a NATIVE wait — so what is pinned here is the delegation itself (no poll loop,
 * one command) and the envelope reading that makes a herdr timeout an ANSWER while every other herdr
 * failure stays a failure. Verified against herdr 0.7.5, whose `pane wait-output` exits 1 with
 * `{"error":{"code":...}}` on STDERR for both cases alike — the code is the only thing that tells them
 * apart, which is exactly why it is read.
 */
describe('herdrMuxAdapter — native wait-output', () => {
	const MATCHED = JSON.stringify({
		result: {
			matched_line: 'server ready on :8080',
			read: { text: 'booting\nserver ready on :8080\n' },
			type: 'output_matched',
		},
	})

	/** A runner that fails with a herdr error envelope in `lastError`, exactly as `nodeExec` reports one:
	 * the envelope goes to stderr and stdout is `null`. */
	function failingExec(code: string, calls: string[][] = [], responses: Record<string, string> = {}): Exec {
		const exec: Exec = (_cmd, args) => {
			calls.push(args)
			const hit = responses[args.slice(0, 2).join(' ')]
			if (hit !== undefined) {
				exec.lastError = undefined
				return hit
			}
			exec.lastError = JSON.stringify({ error: { code, message: `herdr says ${code}` } })
			return null
		}
		return exec
	}

	it('drives herdr’s own wait rather than polling — one command, no read loop', async () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane wait-output': MATCHED })
		const result = await herdrMuxAdapter.waitForOutput(exec, { id: 'p-1' }, { match: 'ready', timeoutMs: 5000 })
		expect(calls).toEqual([
			// `--source visible` is PINNED, not left to herdr's own default (`recent_unwrapped`): the seam's
			// rule is that a wait searches exactly what `read` returns, and `read` pins `visible` too.
			['pane', 'wait-output', 'p-1', '--source', 'visible', '--timeout', '5000', '--match', 'ready'],
		])
		expect(result).toEqual({
			matched: true,
			output: 'booting\nserver ready on :8080\n',
			matchedLine: 'server ready on :8080',
		})
	})

	it('forwards a regex as a regex, and a line scope as a line scope', async () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane wait-output': MATCHED })
		await herdrMuxAdapter.waitForOutput(exec, { id: 'p-1' }, { regex: 'ready on \\d+', timeoutMs: 800, lines: 20 })
		expect(calls[0]).toEqual([
			'pane',
			'wait-output',
			'p-1',
			'--source',
			'visible',
			'--timeout',
			'800',
			'--regex',
			'ready on \\d+',
			'--lines',
			'20',
		])
	})

	it('reads a herdr timeout as an answer, and pays one read for the evidence herdr’s envelope omits', async () => {
		const calls: string[][] = []
		const exec = failingExec('timeout', calls, { 'pane read': 'still booting' })
		const result = await herdrMuxAdapter.waitForOutput(exec, { id: 'p-1' }, { match: 'ready', timeoutMs: 400 })
		expect(result).toEqual({ matched: false, output: 'still booting' })
		expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['pane wait-output', 'pane read'])
	})

	it('throws on any other herdr failure — a gone pane is not a timeout', async () => {
		const exec = failingExec('pane_not_found')
		await expect(
			herdrMuxAdapter.waitForOutput(exec, { id: 'gone' }, { match: 'ready', timeoutMs: 400 }),
		).rejects.toThrow(/wait-output failed for pane gone/)
	})

	it('throws when herdr fails with no readable envelope at all, rather than inventing a timeout', async () => {
		await expect(
			herdrMuxAdapter.waitForOutput(() => null, { id: 'p-1' }, { match: 'ready', timeoutMs: 400 }),
		).rejects.toThrow(/wait-output failed/)
	})

	/** A clock that jumps `elapsed` ms across the wait call — how "herdr really did block for its
	 * timeout" is expressed without spending the wall-clock. */
	function clockSpending(elapsed: number) {
		let calls = 0
		return () => (calls++ === 0 ? 0 : elapsed)
	}

	it('falls back to a live pane that SPENT the deadline when the runner captured no envelope', async () => {
		// `Exec.lastError` is a DIAGNOSTIC, never a control-flow signal — a runner that discards stderr has
		// to keep working. With no code to read, a live pane plus a consumed deadline means it timed out;
		// the `pane read` that answers liveness doubles as the snapshot the verdict is reported with.
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane read': 'still booting' })
		const result = await herdrMuxAdapter.waitForOutput(
			exec,
			{ id: 'p-1' },
			{ match: 'ready', timeoutMs: 400, now: clockSpending(400) },
		)
		expect(result).toEqual({ matched: false, output: 'still booting' })
	})

	it('throws when the wait fails INSTANTLY with no envelope — a wait that never ran is not a timeout', async () => {
		// The case a liveness-only rule got wrong, and it is a whole released backend: herdr 0.7.4 has no
		// `pane wait-output`, so it answers with clap usage text (not an envelope) in milliseconds. The
		// pane is alive and the pattern is fine, and reporting that as `matched: false` would be a
		// confident lie about a wait that never happened.
		const exec = fakeExec([], { 'pane read': 'still booting' })
		await expect(
			herdrMuxAdapter.waitForOutput(exec, { id: 'p-1' }, { match: 'ready', timeoutMs: 5000, now: clockSpending(3) }),
		).rejects.toThrow(/wait-output failed for pane p-1/)
	})

	it('refuses an unusable pattern before reaching herdr', async () => {
		const calls: string[][] = []
		await expect(
			herdrMuxAdapter.waitForOutput(fakeExec(calls), { id: 'p-1' }, { match: 'a', regex: 'a', timeoutMs: 400 }),
		).rejects.toThrow(/got both/)
		expect(calls).toEqual([])
	})
})
describe('herdrMuxAdapter — pane resize', () => {
	const resizePane = herdrMuxAdapter.regions?.resizePane
	if (!resizePane) throw new Error('the herdr adapter must implement resizePane')

	/**
	 * A live 0.8.2 capture: a 256-column region split right at 0.5, whose right side is split down at
	 * 0.5. herdr draws no divider, so each split's two sides add up to its whole extent exactly —
	 * the opposite of tmux, and the reason neither adapter hard-codes a divider width.
	 */
	const LAYOUT = JSON.stringify({
		result: {
			layout: {
				panes: [
					{ pane_id: 'wK4:p1', rect: { x: 36, y: 1, width: 128, height: 56 } },
					{ pane_id: 'wK4:p2', rect: { x: 164, y: 1, width: 128, height: 28 } },
					{ pane_id: 'wK4:p3', rect: { x: 164, y: 29, width: 128, height: 28 } },
				],
				// Present and deliberately unread: the parent of `split_1_1` lives only in that id string.
				splits: [
					{ direction: 'right', id: 'split_0_root', ratio: 0.5, rect: { x: 36, y: 1, width: 256, height: 56 } },
					{ direction: 'down', id: 'split_1_1', ratio: 0.5, rect: { x: 164, y: 1, width: 128, height: 56 } },
				],
				tab_id: 'wK4:t1',
				workspace_id: 'wK4',
			},
		},
	})
	const LIST = JSON.stringify({ result: { panes: [{ pane_id: 'wK4:p1', cwd: '/tmp' }] } })
	const responses = { 'pane layout': LAYOUT, 'pane list': LIST, 'pane resize': '{}' }

	it('resizePane() sends a SIGNED delta on the split’s current ratio, not the ratio itself', () => {
		const calls: string[][] = []
		resizePane(fakeExec(calls, responses), { id: 'wK4:p1' }, 0.6)
		// The split is at 0.5 and p1 is its first side, so 0.6 is a +0.1 move of the divider.
		expect(calls).toContainEqual(['pane', 'resize', '--pane', 'wK4:p1', '--direction', 'right', '--amount', '0.1'])
	})

	it('resizePane() flips the DIRECTION rather than the sign for a shrink', () => {
		const calls: string[][] = []
		resizePane(fakeExec(calls, responses), { id: 'wK4:p1' }, 0.4)
		expect(calls).toContainEqual(['pane', 'resize', '--pane', 'wK4:p1', '--direction', 'left', '--amount', '0.1'])
	})

	// herdr's `--direction` names where the DIVIDER moves, not which pane grows. So the target's side
	// is folded into the delta (`1 - ratio` on the second side) and never into the direction: growing
	// the RIGHT pane to 0.6 moves the divider LEFT.
	it('resizePane() folds the target’s side into the delta, not into the direction', () => {
		const pair = JSON.stringify({
			result: {
				layout: {
					panes: [
						{ pane_id: 'wK4:p1', rect: { x: 36, y: 1, width: 128, height: 56 } },
						{ pane_id: 'wK4:p2', rect: { x: 164, y: 1, width: 128, height: 56 } },
					],
					tab_id: 'wK4:t1',
					workspace_id: 'wK4',
				},
			},
		})
		const calls: string[][] = []
		resizePane(fakeExec(calls, { ...responses, 'pane layout': pair }), { id: 'wK4:p2' }, 0.6)
		// Growing the RIGHT pane to 0.6 moves the divider LEFT — the split's own ratio drops to 0.4.
		expect(calls).toContainEqual(['pane', 'resize', '--pane', 'wK4:p2', '--direction', 'left', '--amount', '0.1'])
	})

	it('resizePane() resolves the direction on the ENCLOSING split’s axis, not the region’s', () => {
		const calls: string[][] = []
		resizePane(fakeExec(calls, responses), { id: 'wK4:p3' }, 0.3)
		// p3 sits in the inner STACKED split, so the axis is up/down. Asking `right` here would walk
		// herdr past it to the outer split — a resize of something the caller never named.
		expect(calls).toContainEqual(['pane', 'resize', '--pane', 'wK4:p3', '--direction', 'down', '--amount', '0.2'])
	})

	it('resizePane() sends nothing at all when the pane is already at the ratio asked for', () => {
		const calls: string[][] = []
		resizePane(fakeExec(calls, responses), { id: 'wK4:p1' }, 0.5)
		expect(calls.some((c) => c[1] === 'resize')).toBe(false)
	})

	it('resizePane() refuses a ratio outside (0, 1) rather than rendering a broken amount', () => {
		expect(() => resizePane(fakeExec([], responses), { id: 'wK4:p1' }, 1)).toThrow(
			/ratio must be strictly between 0 and 1/,
		)
	})

	it('resizePane() throws when herdr’s own resize fails', () => {
		const exec = fakeExec([], { 'pane layout': LAYOUT, 'pane list': LIST })
		expect(() => resizePane(exec, { id: 'wK4:p1' }, 0.6)).toThrow(/herdr could not resize pane wK4:p1/)
	})
})

describe('spec:cyber-mux/mux/driving', () => {
	// `pane layout --pane <id>` — the only zoom read herdr has. `zoomed` is TAB-scoped, so the answer
	// is the conjunction with `focused_pane_id`, the same shape tmux's window flag forces.
	const layout = (zoomed: boolean, focused: string) =>
		JSON.stringify({ result: { layout: { zoomed, focused_pane_id: focused, panes: [] } } })

	it('isPaneZoomed() is the tab flag AND focused_pane_id, so only the big pane reports true', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane layout': layout(true, 'w1:p2') })
		expect(herdrMuxAdapter.isPaneZoomed(exec, { id: 'w1:p2' })).toBe(true)
		// The sibling hiding BEHIND the zoomed pane sees the same tab flag and is not the zoomed one.
		expect(herdrMuxAdapter.isPaneZoomed(fakeExec([], { 'pane layout': layout(true, 'w1:p2') }), { id: 'w1:p1' })).toBe(
			false,
		)
		expect(calls[0]).toEqual(['pane', 'layout', '--pane', 'w1:p2'])
	})

	it.each([
		['null output', null],
		['an error envelope', JSON.stringify({ error: { code: 'pane_not_found' } })],
		['unparseable output', 'not json'],
	])('isPaneZoomed() answers undefined on %s, never a false false', (_case, out) => {
		expect(herdrMuxAdapter.isPaneZoomed(fakeExec([], { 'pane layout': out }), { id: 'w1:p2' })).toBeUndefined()
	})

	it.each([
		{ zoomed: true, flag: '--on', current: false },
		{ zoomed: false, flag: '--off', current: true },
	])('setPaneZoom() drives herdr’s own ABSOLUTE flag, with no toggle to compose', ({ zoomed, flag, current }) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane layout': layout(current, 'w1:p2'), 'pane zoom': '{}' })
		herdrMuxAdapter.setPaneZoom(exec, { id: 'w1:p2' }, zoomed)
		expect(calls).toEqual([
			['pane', 'layout', '--pane', 'w1:p2'],
			['pane', 'zoom', 'w1:p2', flag],
		])
	})

	/**
	 * herdr is the backend that PROVES the guard is contract rather than optimization: `--off` names
	 * the pane to FOCUS, not the pane to unzoom, so an unguarded `setPaneZoom(p1, false)` here would
	 * unzoom p2 — a pane the caller never named (measured on a live 0.9.0).
	 */
	it('setPaneZoom(false) on a pane that is not the zoomed one issues NOTHING', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane layout': layout(true, 'w1:p2'), 'pane zoom': '{}' })
		herdrMuxAdapter.setPaneZoom(exec, { id: 'w1:p1' }, false)
		expect(calls).toEqual([['pane', 'layout', '--pane', 'w1:p1']])
	})

	it('setPaneZoom(true) on an already-zoomed pane issues NOTHING', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane layout': layout(true, 'w1:p2'), 'pane zoom': '{}' })
		herdrMuxAdapter.setPaneZoom(exec, { id: 'w1:p2' }, true)
		expect(calls).toEqual([['pane', 'layout', '--pane', 'w1:p2']])
	})

	it('setPaneZoom() throws rather than reporting a false success when herdr refuses', () => {
		const exec = fakeExec([], { 'pane layout': layout(false, 'w1:p1') })
		expect(() => herdrMuxAdapter.setPaneZoom(exec, { id: 'w1:p2' }, true)).toThrow(/could not zoom pane w1:p2/)
	})
})

describe('spec:cyber-mux/mux/driving', () => {
	const paneGet = (id: string, tab: string, workspace: string) =>
		JSON.stringify({ result: { pane: { pane_id: id, tab_id: tab, workspace_id: workspace } } })
	const moved = (id: string, tab: string, workspace: string) =>
		JSON.stringify({
			result: { move_result: { changed: true, pane: { pane_id: id, tab_id: tab, workspace_id: workspace } } },
		})

	it('movePane() resolves the DESTINATION pane’s tab first, because --tab is not optional', () => {
		const calls: string[][] = []
		const exec = fakeExec(calls, {
			'pane get': paneGet('wA:p1', 'wA:t1', 'wA'),
			'pane move': moved('wA:p2', 'wA:t1', 'wA'),
		})
		expect(herdrMuxAdapter.movePane(exec, { id: 'wA:p2' }, { id: 'wA:p1' }, 'right')).toEqual({
			id: 'wA:p2',
			tab: 'wA:t1',
			workspace: 'wA',
		})
		expect(calls).toEqual([
			['pane', 'get', 'wA:p1'],
			['pane', 'move', 'wA:p2', '--tab', 'wA:t1', '--split', 'right', '--target-pane', 'wA:p1', '--no-focus'],
		])
	})

	it('movePane() reports the pane id herdr ANSWERS with, not the one it was given', () => {
		// herdr pane ids are workspace-scoped, so a cross-workspace move renames the pane — measured live
		// on 0.9.0. This is the whole reason the member returns an `OpenedPane` instead of `void`.
		const exec = fakeExec([], {
			'pane get': paneGet('wB:p1', 'wB:t1', 'wB'),
			'pane move': moved('wB:p4', 'wB:t1', 'wB'),
		})
		expect(herdrMuxAdapter.movePane(exec, { id: 'wA:p3' }, { id: 'wB:p1' }, 'down')).toEqual({
			id: 'wB:p4',
			tab: 'wB:t1',
			workspace: 'wB',
		})
	})

	it('movePane() throws when the destination cannot be resolved, before any move is issued', () => {
		const calls: string[][] = []
		expect(() => herdrMuxAdapter.movePane(fakeExec(calls), { id: 'wA:p2' }, { id: 'wA:p9' }, 'right')).toThrow(
			/herdr could not resolve the tab of destination pane wA:p9/,
		)
		expect(calls).toHaveLength(1)
	})

	it('movePane() throws when herdr refuses the move', () => {
		const exec = fakeExec([], { 'pane get': paneGet('wA:p1', 'wA:t1', 'wA') })
		expect(() => herdrMuxAdapter.movePane(exec, { id: 'wA:p2' }, { id: 'wA:p1' }, 'right')).toThrow(
			/herdr could not move pane wA:p2 to wA:p1/,
		)
	})

	it.each([
		['tab', '--new-tab'],
		['workspace', '--new-workspace'],
	] as const)('breakPane(%s) sends %s on the same verb', (at, flag) => {
		const calls: string[][] = []
		const exec = fakeExec(calls, { 'pane move': moved('wE:p1', 'wE:t1', 'wE') })
		expect(herdrMuxAdapter.breakPane(exec, { id: 'wD:p3' }, at)).toEqual({ id: 'wE:p1', tab: 'wE:t1', workspace: 'wE' })
		expect(calls).toEqual([['pane', 'move', 'wD:p3', flag, '--no-focus']])
	})

	it('breakPane() throws on a refusal, and on an envelope with no pane in it', () => {
		expect(() => herdrMuxAdapter.breakPane(fakeExec([]), { id: 'wD:p3' }, 'tab')).toThrow(
			/herdr could not break out pane wD:p3 into its own tab/,
		)
		expect(() =>
			herdrMuxAdapter.breakPane(
				fakeExec([], { 'pane move': JSON.stringify({ result: { move_result: {} } }) }),
				{ id: 'wD:p3' },
				'tab',
			),
		).toThrow(/output had no result\.move_result\.pane\.pane_id/)
	})
})
