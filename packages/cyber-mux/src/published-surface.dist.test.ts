/// <reference types="node" />

import { statSync } from 'node:fs'
// Imported BY PACKAGE NAME, so these resolve through package.json `exports` to the built `dist` —
// exactly what a downstream consumer gets. Testing against `src` would not catch a broken exports
// map, a missing entry, or `dts: true` emitting nothing.
import * as lib from 'cyber-mux'
import * as agent from 'cyber-mux/agent'
import * as tpl from 'cyber-mux/template'
import * as wt from 'cyber-mux/worktree'
import { describe, expect, it } from 'vitest'

/**
 * The published-surface guard. This suite runs against the BUILT package (`pnpm test:dist`, after a
 * build), never the source — it is what freezes the library's public shape at the 0.2.0 boundary and
 * proves the whole chain (multi-entry build + exports map + `dts`) actually produced something usable.
 */
describe('spec:cyber-mux/library — published surface', () => {
	describe('built-package smoke: entries import and key values are real', () => {
		it('the . barrel yields the mux core as live values', () => {
			expect(typeof lib.resolveMux).toBe('function')
			expect(typeof lib.probeMultiplexer).toBe('function')
			expect(typeof lib.nudge).toBe('function')
			expect(typeof lib.pollForOutput).toBe('function')
			expect(typeof lib.nodeExec).toBe('function')
			expect(typeof lib.nodeNewId).toBe('function')
			expect(typeof lib.focusBack).toBe('function')
			expect(lib.tmuxMuxAdapter.name).toBe('tmux')
			expect(lib.herdrMuxAdapter.name).toBe('herdr')
			expect(lib.weztermMuxAdapter.name).toBe('wezterm')
			expect(lib.zellijMuxAdapter.name).toBe('zellij')
			// The floating-pane refusal rides the `.` barrel, not a subpath — the verb it refuses (`open`)
			// is on the surface everybody gets, so a consumer must be able to catch it from there.
			expect(typeof lib.canFloatPanes).toBe('function')
			expect(new lib.FloatingPanesUnsupportedError('herdr').backend).toBe('herdr')
		})

		it('the ./worktree and ./template subpaths yield their seams', () => {
			expect(typeof wt.resolvePrimaryRoot).toBe('function')
			expect(typeof wt.gitWorktreeAdapter.add).toBe('function')
			expect(typeof wt.nodeWorktreeFs.exists).toBe('function')
			expect(typeof wt.worktreeApi).toBe('function')
			expect(typeof tpl.nodeTemplateStore.read).toBe('function')
			expect(typeof tpl.resolveTemplate).toBe('function')
			expect(typeof tpl.templateApi).toBe('function')
		})

		it('the ./agent subpath yields the agent-lifecycle orchestrator and its refusal', () => {
			expect(typeof agent.deriveAgentWait).toBe('function')
			expect(typeof agent.agentApi).toBe('function')
			expect(typeof agent.AgentLifecycleUnsupportedError).toBe('function')
			expect(typeof agent.AgentWaitStatesUnsupportedError).toBe('function')
			expect(typeof agent.agentWaitStatesSatisfiable).toBe('function')
			expect(typeof agent.refuseAgentWaitStates).toBe('function')
			// The refusal error is real and names the backend it refused.
			expect(new agent.AgentLifecycleUnsupportedError('tmux').backend).toBe('tmux')
		})

		it('emits non-empty .d.mts declarations for every entry (dts: true actually produced types)', () => {
			for (const entry of ['index', 'worktree', 'template', 'agent', 'plugin']) {
				expect(statSync(`dist/${entry}.d.mts`).size).toBeGreaterThan(200)
			}
		})
	})

	describe('surface freeze: the exact exported names of each entry', () => {
		it('. exports the mux core and NOTHING from the CLI-only internals', () => {
			expect(Object.keys(lib).sort()).toEqual([
				'DEFAULT_WAIT_POLL_MS',
				'FULL_SCROLLBACK_LINES',
				'FloatingPanesUnsupportedError',
				// The break-out and move refusals, beside the float and zoom ones and for their reason: the
				// verbs they refuse are core pane control, on the surface everybody gets.
				// Why `focusBack` could not go back — the jump history every `focus` records (#263).
				'JumpBackError',
				'PaneBreakUnsupportedError',
				'PaneMoveUnsupportedError',
				'PaneResizeUnsupportedError',
				'PaneZoomUnsupportedError',
				'RMUX_TAB_NAME_OPTION',
				'RMUX_WORKSPACE_GROUP_OPTION',
				'TMUX_TAB_NAME_OPTION',
				'TMUX_WORKSPACE_GROUP_OPTION',
				'assertWaitPattern',
				'callerPane',
				'canBreakPanes',
				'canFloatPanes',
				// `canMovePanes` and `canBreakPanes` are TWO reads rather than one, because cmux has exactly
				// one of the two capabilities — see `move.ts`.
				'canMovePanes',
				// The zoom declaration read, beside `canFloatPanes` and for its reason: a caller asks BEFORE
				// zooming through one spelling rather than reaching into an optional member itself.
				'canZoomPanes',
				'capturedRows',
				'createWeztermAdapter',
				'createZellijAdapter',
				'currentPane',
				// The pane-resize orchestrator, beside `refuseFloatingPane` and for its reason: an out-of-tree
				// caller gates on the capability through one spelling of the refusal rather than its own.
				'derivePaneResize',
				// The jump history: what records a focus, and what follows it back.
				'focusAndRecord',
				'focusBack',
				'herdrMuxAdapter',
				'isReadTruncated',
				'isStaged',
				'jumpStatePath',
				'matchWaitPattern',
				'nodeExec',
				'nodeJumpStore',
				'nodeNewId',
				'nudge',
				'pollForOutput',
				'probeMultiplexer',
				'recordJump',
				'recordOnly',
				// The refusal helper rides out beside the error for the reason `pollForOutput` and `withReason`
				// do: an out-of-tree adapter implementing `MuxAdapter` needs the one spelling of the refusal,
				// not a second message of its own that could drift from this one.
				'refuseFloatingPane',
				// And the zoom refusal helper, for `refuseFloatingPane`'s reason exactly: an out-of-tree adapter
				// that cannot zoom needs the one spelling of the refusal, not a second message that can drift.
				// The two relocation refusal helpers, for `refuseFloatingPane`'s reason: an out-of-tree adapter
				// that cannot move or break out a pane needs the one spelling of each refusal.
				'refusePaneBreak',
				'refusePaneMove',
				'refusePaneZoom',
				'resolveMux',
				'resolveMuxAdapter',
				// The two halves of the `focusOnOpen: 'restored'` behavior, public for the same reason
				// `refusePaneZoom` is: an out-of-tree adapter declaring that value has to realize it, and
				// four in-tree adapters already share this exact spelling rather than four of their own.
				'restoringFocus',
				// rmux's option constants and adapter ride the barrel exactly as tmux's do — the two
				// backends have the same shape, and an out-of-tree caller that reaches for one has the same
				// reason to reach for the other.
				'rmuxMuxAdapter',
				'soleFocusedPane',
				'tmuxMuxAdapter',
				'weztermMuxAdapter',
				// Gives an out-of-tree adapter the same recording focus every in-tree adapter has.
				'withJumpHistory',
				'withReason',
				'zellijMuxAdapter',
			])
			// The CLI-only surface (console.log / process.exit) must be structurally unreachable from any
			// library entry. Assert the names are absent rather than trusting the list above alone.
			for (const forbidden of [
				'output',
				'printTable',
				'printFields',
				'reportError',
				'CliError',
				'buildProgram',
				'run',
				'tildify',
			]) {
				expect(lib).not.toHaveProperty(forbidden)
				expect(wt).not.toHaveProperty(forbidden)
				expect(tpl).not.toHaveProperty(forbidden)
				expect(agent).not.toHaveProperty(forbidden)
			}
		})

		it('./worktree exports the git-worktree adapter, its seam, and the leased pool', () => {
			expect(Object.keys(wt).sort()).toEqual([
				'AcquireError',
				'LEASE_LIBRARY',
				'WORKTREE_INCLUDE',
				'WorktreeGitError',
				'acquire',
				'assertDistinctFromPrimary',
				'claimLease',
				'classifyOwner',
				'explain',
				'ghForgeMergedProbe',
				'gitWorktreeAdapter',
				'gitWorktreeCreator',
				'holdsLease',
				'leaseFile',
				'listWorktrees',
				'muxWorktreeCreator',
				'nodeLeaseFs',
				'nodeSeedFs',
				'nodeWorktreeFs',
				'normalizeWorktreePath',
				'occupants',
				'parseLeaseReason',
				'primaryRoot',
				'probeProcesses',
				'procfsProcessSource',
				'pruneWorktrees',
				'readDirty',
				'release',
				'removeWorktree',
				'removeWorktreeSafely',
				'resolvePrimaryRoot',
				'seedWorktree',
				'slotNumber',
				'slotPath',
				'toHarnessExec',
				'worktreeApi',
				'worktreesDir',
			])
		})

		it('./template exports resolution + the store seam, but NOT the apply engine', () => {
			expect(Object.keys(tpl).sort()).toEqual([
				'assertTemplateName',
				'collectPanes',
				'desugar',
				'firstPane',
				'isValidTemplateName',
				'listTemplates',
				'nodeTemplateStore',
				'parseTemplate',
				'resolveTemplate',
				'resolveTree',
				'templateApi',
				'templateDirs',
				'validateTemplate',
			])
			// The apply engine (openTemplate/applyTemplateToRegion/captureTemplate) is deliberately NOT
			// published — freezing it would lock a much larger, unexercised contract.
			for (const engine of ['openTemplate', 'applyTemplateToRegion', 'captureTemplate']) {
				expect(tpl).not.toHaveProperty(engine)
			}
		})

		it('./agent exports the agent-lifecycle orchestrator and its refusal (types carry no runtime name)', () => {
			// Only the runtime VALUES appear in Object.keys — the AgentStatus/AgentLifecycle/AgentWaitOptions
			// types ride the surface via `mux.ts` on the `.` barrel and produce no runtime export here.
			expect(Object.keys(agent).sort()).toEqual([
				'AgentLifecycleUnsupportedError',
				'AgentWaitStatesUnsupportedError',
				'agentApi',
				'agentWaitStatesSatisfiable',
				'deriveAgentWait',
				'refuseAgentWaitStates',
			])
		})
	})

	describe('probeMultiplexer envPrefix default is CYBER_MUX', () => {
		it('reads $CYBER_MUX by default, and a host prefix when asked', () => {
			const noExec: lib.Exec = () => null
			expect(lib.probeMultiplexer(noExec, { CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%3' })).toEqual({
				mux: 'tmux',
				pane: '%3',
				via: 'env',
			})
			expect(
				lib.probeMultiplexer(noExec, { ACME_MUX: 'herdr', ACME_MUX_PANE: 'p1' }, { envPrefix: 'ACME_MUX' }),
			).toEqual({ mux: 'herdr', pane: 'p1', via: 'env' })
		})
	})

	describe('fake-only integration: drive open/send/read/close through the PUBLISHED adapter', () => {
		it('records the commands a real tmux would receive, touching no real mux/fs/process', () => {
			const commands: string[][] = []
			// A recording fake Exec — the ONLY effect the core touches. No child process is spawned.
			const exec: lib.Exec = (cmd, args) => {
				// Every tmux invocation leads with `-u` — see `runTmux` in `mux.tmux.ts` and #177 for what
				// tmux does to a TAB without it. Asserted here rather than woven into the verb assertions
				// below, and this is the ONE place it is asserted against the BUILT bundle rather than the
				// source: a fix that survived the source suite but got dropped by the bundler would be a
				// silently locale-broken published package, which is exactly the shape #177 already was.
				if (cmd === 'tmux') {
					expect(args[0]).toBe('-u')
					args = args.slice(1)
				}
				commands.push([cmd, ...args])
				if (args[0] === 'new-window' || args[0] === 'split-window') return '%7\t@2'
				if (args.includes('capture-pane')) return 'pane output'
				return ''
			}
			// Backend resolved from injected env alone — no ambient detection, no `ps` walk — and the
			// recording `exec` BOUND into the session, so the driving calls carry no exec of their own.
			const mux = lib.resolveMux({ CYBER_MUX: 'tmux' }, { exec })
			expect(mux.name).toBe('tmux')

			const opened = mux.open({ cwd: '/work', at: 'workspace' })
			expect(opened.id).toBe('%7')
			mux.submit(opened, 'echo hello')
			const view = mux.read(opened)
			expect(view.text).toBe('pane output')
			// Unasked truncation is ABSENT through the published surface too, never a `false` that would
			// read as "you have everything".
			expect(view.truncated).toBeUndefined()
			mux.teardown(opened)

			// The recorded command stream: a window opened, keys submitted, the pane captured and killed —
			// all as argv handed to the injected Exec, never executed.
			const verbs = commands.map((c) => `${c[0]} ${c[1]}`)
			expect(verbs).toContain('tmux new-window')
			expect(verbs.some((v) => v.startsWith('tmux send-keys'))).toBe(true)
			expect(verbs).toContain('tmux capture-pane')
			expect(verbs.some((v) => v.startsWith('tmux kill'))).toBe(true)
		})
	})
})
