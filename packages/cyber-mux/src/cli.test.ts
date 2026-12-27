import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildProgram, type MuxCli, muxCommands } from './cli.ts'
import type { Exec } from './exec.ts'
import type { JumpStore } from './jump-history.ts'
import { tmuxMuxAdapter } from './mux.tmux.ts'
import type { PaneRect } from './mux.ts'
import { collectPanes, resolveTree, type Template } from './template.ts'
import { captureWorkspaceTemplate } from './template-capture.ts'
import type { TemplateStore } from './template-store.ts'
import { acquire, toHarnessExec } from './worktree-pool.ts'

/**
 * A `process.stdout.write` stub that records what core prints, one entry per line, into the test's own
 * `logs` — the same shape `console.log` once filled, so a test reads a printed answer the way it always did.
 */
function captureInto(logs: () => string[]) {
	return (chunk: string | Uint8Array): boolean => {
		logs().push(...String(chunk).replace(/\n$/, '').split('\n'))
		return true
	}
}

/** No ancestry available — forces every probe onto the env fast-path/hint, deterministic in CI. */
const noAncestry: Exec = () => null

/**
 * Drive the CLI the way the bin does. clibuilder records a non-zero exit in `process.exitCode` rather
 * than exiting, and the process ends with it once the CLI is done. The harness hands that status to
 * `process.exit`, stubbed to throw `exit:<code>` unless the test already stubbed it, so a test asserts
 * on the exit the way the bin's caller sees it.
 */
async function run(program: MuxCli, args: string[]): Promise<void> {
	if (!vi.isMockFunction(process.exit)) {
		vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	}
	process.exitCode = undefined
	await program.parse(['node', 'cyber-mux', ...args])
	const code = process.exitCode
	process.exitCode = undefined
	if (code) process.exit(code)
}

/**
 * Records every call; tmux replies are keyed by the command name (args[0]).
 *
 * Also serves as the WHOLE program's exec, so it sees the ancestry walk's `ps` calls too — the `-u`
 * strip below is gated on `cmd === 'tmux'` for that reason, not because this fake answers another
 * backend's protocol. Every tmux invocation this adapter makes leads with `-u` — see `runTmux` in
 * `mux.tmux.ts`, and #177 for what tmux does to a TAB without it.
 */
function fakeTmuxExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
	return (cmd, args) => {
		if (cmd === 'tmux') {
			expect(args[0]).toBe('-u')
			args = args.slice(1)
		}
		calls.push(args)
		return responses[args[0]!] ?? null
	}
}

/** Records every call; herdr replies are keyed by the first two args ("pane split", "tab create", …). */
function fakeHerdrExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
	return (_cmd, args) => {
		calls.push(args)
		const key = args.slice(0, 2).join(' ')
		return responses[key] ?? null
	}
}

/**
 * Every call EXCEPT the pane-resolution read. Addressing a pane by name costs one `listPanes` query
 * before the verb drives anything (tmux `list-panes -a`, herdr `pane list`), and that read is not part
 * of what a verb DRIVES — these assertions are about the primitives sent to the pane, so the lookup
 * that found the pane is filtered out rather than baked into every expectation.
 */
function drives(calls: string[][]): string[][] {
	return calls.filter((c) => !(c[0] === 'list-panes' && c[1] === '-a') && !(c[0] === 'pane' && c[1] === 'list'))
}

describe('spec:cyber-mux/cli/worktree', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	/** git replies keyed by the sub-command word (rev-parse, add, remove); every call is recorded. */
	function fakeGitExec(
		calls: string[][],
		responses: Record<string, string | null> = { 'rev-parse': '/repo/.git' },
	): Exec {
		return (_cmd, args) => {
			calls.push(args)
			const key = args.includes('--git-common-dir')
				? 'rev-parse'
				: args.includes('worktree')
					? args[args.indexOf('worktree') + 1]!
					: args[0]!
			return responses[key] ?? ''
		}
	}

	it('worktree-add-default-path', async () => {
		const calls: string[][] = []
		const exec = fakeGitExec(calls)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature'])
		expect(calls.at(-1)).toEqual(['-C', '/repo', 'worktree', 'add', '-b', 'my-feature', '/repo.worktrees/repo-1'])
		expect(logs.join('\n')).toContain('/repo.worktrees/repo-1')
	})

	it('worktree-add-explicit-path', async () => {
		const calls: string[][] = []
		const exec = fakeGitExec(calls)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--path', '/elsewhere/x'])
		expect(calls.at(-1)).toEqual(['-C', '/repo', 'worktree', 'add', '-b', 'my-feature', '/elsewhere/x'])
	})

	it('worktree-remove-refuses-primary', async () => {
		vi.spyOn(process, 'exit').mockImplementation(() => {
			throw new Error('exit')
		})
		const exec = fakeGitExec([])
		const program = buildProgram({ env: {}, exec })
		await expect(run(program, ['worktree', 'remove', '/repo'])).rejects.toThrow()
	})

	it('worktree-add-requires-branch', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: {}, exec: fakeGitExec(calls) })
		await expect(run(program, ['worktree', 'add'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('missing-argument')
		expect(logs.join('\n')).toContain('--branch')
		// Refused before git is asked anything.
		expect(calls).toEqual([])
	})

	it('worktree-add-bare-opens-nothing', async () => {
		const calls: string[][] = []
		// env: {} — no backend at all. A bare add must still work; it is a git operation.
		const program = buildProgram({ env: {}, exec: fakeGitExec(calls) })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--format', 'text'])
		expect(calls.every((c) => c.includes('worktree') || c.includes('--git-common-dir'))).toBe(true)
		// Reports NEITHER a pane nor a workspace — with nothing opened there is nothing to group,
		// so a workspace line would be claiming a binding that was never made.
		expect(logs.join('\n')).not.toContain('pane')
		expect(logs.join('\n')).not.toContain('workspace')
	})

	it('worktree add passes --base as the branch start-point', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: {}, exec: fakeGitExec(calls) })
		await run(program, ['worktree', 'add', '--branch', 'b', '--path', '/x', '--base', 'origin/main'])
		expect(calls.at(-1)).toEqual(['-C', '/repo', 'worktree', 'add', '-b', 'b', '/x', 'origin/main'])
	})

	/** herdr replies keyed by the first two args; git is answered on the same fake, by binary. */
	function fakeRepoExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
		return (cmd, args) => {
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			return responses[args.slice(0, 2).join(' ')] ?? ''
		}
	}

	const worktreeOut = JSON.stringify({
		result: {
			root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' },
			workspace: { workspace_id: 'w9' },
			worktree: { path: '/repo.worktrees/my-feature', branch: 'my-feature' },
		},
	})

	it('worktree-add-at-workspace-grouping', async () => {
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'worktree create': worktreeOut })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'workspace'])
		expect(calls.some((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'create')).toBe(true)
		expect(logs.join('\n')).toContain('w9')
	})

	it('worktree-add-launch-defaults-workspace', async () => {
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'worktree create': worktreeOut })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--launch', 'claude'])
		expect(calls.some((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'create')).toBe(true)
		expect(calls.some((c) => c[0] === 'herdr' && c[1] === 'pane' && c[2] === 'run')).toBe(true)
	})

	it('worktree-add-lost-grouping-note', async () => {
		const stderr: string[] = []
		vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
			stderr.push(String(line))
			return true
		})
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'pane split': '{"result":{"pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right'])
		// It succeeded — a worktree in a split pane is a complete outcome...
		expect(calls.some((c) => c[0] === 'git' && c.includes('add'))).toBe(true)
		// ...and the note that the placement cost the grouping rides in the payload on stdout, as a
		// help entry naming --at workspace, per axi/'s #9 — never on stderr the agent does not read.
		expect(logs.join('\n')).toContain('--at workspace')
		expect(logs.join('\n')).toContain('cyber-mux worktree add --branch my-feature --at workspace')
		expect(stderr.join('')).toBe('')
	})

	it('worktree-add-lost-grouping-note', async () => {
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'pane split': '{"result":{"pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(Array.isArray(payload.help)).toBe(true)
		expect(payload.help[0]).toContain('--at workspace')
		expect(payload.help[0]).toContain('cyber-mux worktree add --branch my-feature --at workspace')
	})

	it('worktree-open-groups-existing', async () => {
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'worktree open': worktreeOut })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'open', '/repo.worktrees/my-feature'])
		expect(calls.some((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'open')).toBe(true)
		expect(logs.join('\n')).toContain('w9')
	})

	/**
	 * `worktree list` makes four distinct git reads, so a fake that answers every git call with the
	 * porcelain dump would also hand it to `status` and read every checkout as dirty. Route by verb,
	 * and default the two signal reads to "git could not say" so a test opts into a signal it means
	 * to assert on.
	 */
	const gitListExec =
		(
			porcelain: string,
			signals: { commonDir?: string; originHead?: string; merged?: string; dirty?: (root: string) => string } = {},
		): Exec =>
		(_cmd, args) => {
			if (args.includes('--git-common-dir')) return signals.commonDir ?? '/repo/.git'
			if (args.includes('symbolic-ref')) return signals.originHead ?? null
			if (args.includes('branch')) return signals.merged ?? null
			if (args.includes('status')) return signals.dirty?.(args[1]!) ?? null
			return porcelain
		}

	it('worktree-list-reports-workspace', async () => {
		const porcelain = [
			'worktree /repo',
			'branch refs/heads/main',
			'',
			'worktree /repo.worktrees/x',
			'branch refs/heads/feat/x',
			'',
		].join('\n')
		const bindings = JSON.stringify({
			result: { worktrees: [{ path: '/repo.worktrees/x', open_workspace_id: 'w21' }] },
		})
		const gitExec = gitListExec(porcelain)
		const exec: Exec = (cmd, args) =>
			cmd === 'git' ? gitExec(cmd, args) : args.slice(0, 2).join(' ') === 'worktree list' ? bindings : ''
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'list'])
		const out = logs.join('\n')
		expect(out).toContain('main')
		expect(out).toContain('feat/x')
		expect(out).toContain('w21')
	})

	it('worktree-list-marks-one-bit-facts', async () => {
		const porcelain = [
			'worktree /repo',
			'branch refs/heads/main',
			'',
			'worktree /repo.worktrees/x',
			'branch refs/heads/feat/x',
			'',
		].join('\n')
		const exec = gitListExec(porcelain)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'list', '--format', 'text'])
		const out = logs.join('\n')
		expect(out).toContain('main (*)')
		expect(out).not.toContain('feat/x (*)')
		expect(out).not.toContain('LINKED')
	})

	it('worktree-list-marks-one-bit-facts', async () => {
		const porcelain = [
			'worktree /repo',
			'branch refs/heads/main',
			'',
			'worktree /repo.worktrees/gone',
			'branch refs/heads/old',
			'prunable gitdir file points to non-existent location',
			'',
		].join('\n')
		const exec = gitListExec(porcelain)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'list', '--format', 'text'])
		const out = logs.join('\n')
		expect(out).toContain('/repo.worktrees/gone (gone)')
		// The live checkout carries no marker — the cost is paid only by the row that earned it.
		expect(out).not.toContain('/repo (gone)')

		logs.length = 0
		await run(program, ['worktree', 'list', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(payload.worktrees.map((w: { prunable: boolean }) => w.prunable)).toEqual([false, true])
		expect(payload.worktrees[1].root).toBe('/repo.worktrees/gone')
	})

	it('worktree-list-home-shortened', async () => {
		const home = homedir()
		const porcelain = [`worktree ${home}/code/app`, 'branch refs/heads/main', ''].join('\n')
		const exec = gitListExec(porcelain, { commonDir: `${home}/code/app/.git` })
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'list', '--format', 'text'])
		expect(logs.join('\n')).toContain('~/code/app')
		expect(logs.join('\n')).not.toContain(home)

		logs.length = 0
		await run(program, ['worktree', 'list', '--format', 'json'])
		expect(JSON.parse(logs.join('\n')).worktrees[0].root).toBe(`${home}/code/app`)
	})

	it('worktree-list-marker-not-in-payload', async () => {
		const porcelain = [
			'worktree /repo',
			'branch refs/heads/main',
			'',
			'worktree /repo.worktrees/x',
			'branch refs/heads/feat/x',
			'',
		].join('\n')
		const exec = gitListExec(porcelain)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'list', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(payload.worktrees.map((w: { linked: boolean }) => w.linked)).toEqual([false, true])
		expect(payload.worktrees[0].branch).toBe('main')
	})

	// The disposability composite: `worktree list` answers "is this still NEEDED", not just
	// "is it OCCUPIED", and compresses merged AND clean AND unoccupied to one BRANCH marker.
	it('worktree-list-answers-outside-mux', async () => {
		const porcelain = ['worktree /repo', 'branch refs/heads/main', ''].join('\n')
		const exec = gitListExec(porcelain)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'list'])
		expect(logs.join('\n')).toContain('main')
	})

	// ── worktree add --env (CLI surface) ──
	/** git (rev-parse only), tmux (keyed by verb), herdr (keyed by first two args) on one fake. */
	function envExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
		return (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb-keyed lookup below stay about the command itself.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (cmd === 'tmux') return responses[args[0]!] ?? null
			return responses[args.slice(0, 2).join(' ')] ?? null
		}
	}
	const herdrWorktreeOut = JSON.stringify({
		result: {
			root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' },
			workspace: { workspace_id: 'w9' },
			worktree: { path: '/repo.worktrees/x', branch: 'my-feature' },
		},
	})
	it('worktree-add-env-defaults-workspace', async () => {
		const calls: string[][] = []
		const program = buildProgram({
			env: { CYBER_MUX: 'herdr' },
			exec: envExec(calls, { 'worktree create': herdrWorktreeOut }),
		})
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--env', 'ROLE=worker'])
		// A bind route ran — a workspace opened, not the bare-git path an add with no pane request takes.
		expect(calls.some((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'create')).toBe(true)
	})

	// ── #86 CLI-surface tests: behaviors proven at the library seam (worktree.test.ts /
	// worktree-session.test.ts), driven here through the CLI itself ──

	it('worktree-remove-tolerates-gone', async () => {
		const calls: string[][] = []
		const exec = fakeGitExec(calls)
		const program = buildProgram({ env: {}, exec })
		await run(program, ['worktree', 'remove', '/nonexistent/gone/path/xyz'])
		expect(calls.some((c) => c.includes('remove'))).toBe(false)
	})
	/**
	 * The verbs whose decisions are the library's — provision, list's `(removable)`, prune, remove —
	 * run against a REAL throwaway repo. The library makes its own git reads (facts, landed signals,
	 * leases, ownership), so a fake answering the strings it happens to ask for today would prove only
	 * that the fake matches the fixture. Every git call runs in the scratch repo, isolated from the
	 * caller's own git config; herdr, where a test needs a binding, stays faked.
	 */
	describe('against a real repo', () => {
		let parent: string
		let repo: string
		const gitEnv = {
			...process.env,
			GIT_AUTHOR_NAME: 'cyber-mux test',
			GIT_AUTHOR_EMAIL: 'test@example.invalid',
			GIT_COMMITTER_NAME: 'cyber-mux test',
			GIT_COMMITTER_EMAIL: 'test@example.invalid',
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_CONFIG_SYSTEM: '/dev/null',
		}
		const git = (cwd: string, ...args: string[]) =>
			execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv }).trim()
		/** Real git in the scratch repo; any other binary answers from `herdr`, keyed by its first two args. */
		const repoExec =
			(herdr: Record<string, string> = {}): Exec =>
			(cmd, args) => {
				if (cmd !== 'git') return herdr[args.slice(0, 2).join(' ')] ?? null
				try {
					return git(repo, ...args)
				} catch {
					return null
				}
			}
		const slot = (n: number) => join(parent, 'repo.worktrees', `repo-${n}`)
		/** A slot worktree on `branch`, branched from main — landed until something commits to it. */
		const addSlot = (n: number, branch: string) => git(repo, 'worktree', 'add', '-b', branch, slot(n), 'main')
		const commitIn = (cwd: string, file: string) => {
			writeFileSync(join(cwd, file), `${file}\n`)
			git(cwd, 'add', '-A')
			git(cwd, 'commit', '-m', `add ${file}`)
		}
		const json = async (args: string[], exec = repoExec(), env: Record<string, string> = {}) => {
			logs.length = 0
			await run(buildProgram({ env, exec }), [...args, '--format', 'json'])
			return JSON.parse(logs.join('\n'))
		}
		const human = async (args: string[], exec = repoExec(), env: Record<string, string> = {}) => {
			logs.length = 0
			await run(buildProgram({ env, exec }), args)
			return logs.join('\n')
		}

		beforeEach(() => {
			parent = realpathSync(mkdtempSync(join(tmpdir(), 'cyber-mux-cli-wt-')))
			repo = join(parent, 'repo')
			mkdirSync(repo)
			git(repo, 'init', '--quiet', '--initial-branch=main')
			commitIn(repo, 'a.txt')
		})

		afterEach(() => rmSync(parent, { recursive: true, force: true }))

		it('worktree-add-default-path', async () => {
			addSlot(1, 'feat/taken')
			const payload = await json(['worktree', 'add', '--branch', 'my-feature'])
			// Slot 1 is held, so the next free one — never the branch-named sibling.
			expect(payload.root).toBe(slot(2))
			expect(git(slot(2), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('my-feature')
		})

		describe('worktree provision (the CLI verb over the library acquire)', () => {
			it('worktree-provision-creates-fresh', async () => {
				const payload = await json(['worktree', 'provision', '--branch', 'feat/new'])
				expect(payload).toEqual({ action: 'created', root: slot(1), branch: 'feat/new', reused: null })
				// Handed back unleased: git reports no lock on it.
				expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain('locked')
			})

			it('worktree-provision-reuses-free', async () => {
				addSlot(1, 'feat/landed')
				const payload = await json(['worktree', 'provision', '--branch', 'feat/new'])
				expect(payload).toEqual({
					action: 'reused',
					root: slot(1),
					branch: 'feat/new',
					reused: { root: slot(1), branch: 'feat/landed' },
				})
				expect(git(slot(1), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/new')
				expect(existsSync(slot(2))).toBe(false)
				expect(git(repo, 'worktree', 'list', '--porcelain')).not.toContain('locked')
			})

			it('worktree-provision-base', async () => {
				git(repo, 'tag', 'v0')
				commitIn(repo, 'b.txt')
				await json(['worktree', 'provision', '--branch', 'feat/new', '--base', 'v0'])
				expect(git(slot(1), 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'v0'))
			})

			it('worktree-provision-no-predicate-injection', () => {
				const worktree = muxCommands({ env: {}, exec: () => null }).find((c) => c.name === 'worktree')
				const provision = worktree?.commands?.find((c) => c.name === 'provision')
				expect(provision).toBeDefined()
				const flags = Object.keys(provision?.options ?? {}).map((o) => `--${o}`)
				expect(flags).toEqual(['--branch', '--base'])
			})
		})

		describe('worktree list marks a disposable worktree `(removable)`', () => {
			it('worktree-list-marks-removable', async () => {
				addSlot(1, 'feat/landed')
				addSlot(2, 'feat/open')
				commitIn(slot(2), 'b.txt')
				addSlot(3, 'feat/dirty')
				writeFileSync(join(slot(3), 'c.txt'), 'c\n')
				const out = await human(['worktree', 'list', '--format', 'text'])
				expect(out).toContain('feat/landed (removable)')
				// Unmerged work and a dirty checkout are not disposable, and the primary checkout never is —
				// `(removable)` and `(*)` are mutually exclusive, so BRANCH never carries two markers.
				expect(out).not.toContain('feat/open (removable)')
				expect(out).not.toContain('feat/dirty (removable)')
				expect(out).toContain('main (*)')
			})

			it('worktree-list-marks-removable', async () => {
				addSlot(1, 'feat/landed')
				const bindings = JSON.stringify({ result: { worktrees: [{ path: slot(1), open_workspace_id: 'w21' }] } })
				const out = await human(['worktree', 'list'], repoExec({ 'worktree list': bindings }), { CYBER_MUX: 'herdr' })
				// Open in a workspace is in use, whatever git thinks of the branch.
				expect(out).toContain('w21')
				expect(out).not.toContain('(removable)')
			})

			it('worktree-list-no-composite-field', async () => {
				addSlot(1, 'feat/landed')
				const payload = await json(['worktree', 'list'])
				expect(payload.worktrees.map((w: { merged: boolean }) => w.merged)).toEqual([true, true])
				expect(payload.worktrees.map((w: { dirty: boolean }) => w.dirty)).toEqual([false, false])
				expect(payload.worktrees.every((w: Record<string, unknown>) => !('removable' in w))).toBe(true)
			})

			it('worktree-list-undeterminable-not-removable', async () => {
				addSlot(1, 'feat/landed')
				git(repo, 'worktree', 'add', '--detach', slot(2), 'main')
				const out = await human(['worktree', 'list', '--format', 'text'])
				expect(out).toContain('(detached)')
				expect(out).not.toContain('(detached) (removable)')
				// The determined row is still marked, so the suppression is the missing signal's alone.
				expect(out).toContain('feat/landed (removable)')
				const payload = await json(['worktree', 'list'])
				expect(payload.worktrees[2].merged).toBeUndefined()
			})

			it('worktree-prune-skips-foreign', async () => {
				const legacy = join(parent, 'repo.worktrees', 'feat-legacy')
				git(repo, 'worktree', 'add', '-b', 'feat/legacy', legacy, 'main')
				expect(await human(['worktree', 'list'])).not.toContain('(removable)')
				const payload = await json(['worktree', 'prune', '--force'])
				expect(payload.removed).toEqual([])
				expect(payload.skipped).toEqual([{ root: legacy, branch: 'feat/legacy', reason: expect.any(String) }])
				expect(existsSync(legacy)).toBe(true)
			})
		})

		describe('worktree prune', () => {
			beforeEach(() => {
				addSlot(1, 'feat/landed')
				addSlot(2, 'feat/open')
				commitIn(slot(2), 'b.txt')
			})

			it('worktree-prune-preview', async () => {
				const out = await human(['worktree', 'prune'])
				expect(out).toContain('feat/landed')
				expect(out).toContain('cyber-mux worktree prune --force')
				expect(existsSync(slot(1))).toBe(true)
			})

			it('worktree-prune-force-removes', async () => {
				const payload = await json(['worktree', 'prune', '--force'])
				expect(payload.applied).toBe(true)
				expect(payload.removed).toEqual([{ root: slot(1), branch: 'feat/landed' }])
				expect(payload.skipped).toEqual([
					{ root: slot(2), branch: 'feat/open', reason: expect.stringMatching(/has not landed/) },
				])
				expect(existsSync(slot(1))).toBe(false)
				expect(existsSync(slot(2))).toBe(true)
			})
		})

		describe('worktree remove', () => {
			it('worktree-remove-refuses-dirty', async () => {
				addSlot(1, 'feat/x')
				writeFileSync(join(slot(1), 'c.txt'), 'c\n')
				await expect(human(['worktree', 'remove', slot(1)])).rejects.toThrow('exit:1')
				// The refusal must NAME --force as the way to discard them.
				expect(logs.join('\n')).toMatch(/uncommitted changes[\s\S]*--force/)
				expect(existsSync(slot(1))).toBe(true)
			})

			it('worktree-remove-force-discards-dirty', async () => {
				addSlot(1, 'feat/x')
				writeFileSync(join(slot(1), 'c.txt'), 'c\n')
				await human(['worktree', 'remove', slot(1), '--force'])
				expect(existsSync(slot(1))).toBe(false)
			})

			it('removes a clean worktree the caller named, landed or not and slot or not', async () => {
				const legacy = join(parent, 'repo.worktrees', 'feat-legacy')
				git(repo, 'worktree', 'add', '-b', 'feat/legacy', legacy, 'main')
				commitIn(legacy, 'b.txt')
				await human(['worktree', 'remove', legacy])
				expect(existsSync(legacy)).toBe(false)
				// The branch ref survives: its commits are still reachable.
				expect(git(repo, 'branch', '--list', 'feat/legacy')).toContain('feat/legacy')
			})

			it('worktree-remove-respects-lease-and-session', async () => {
				const lease = await acquire({
					primaryRoot: repo,
					holder: 'test',
					branch: 'feat/x',
					exec: toHarnessExec(repoExec()),
				})
				await expect(human(['worktree', 'remove', lease.worktree, '--force'])).rejects.toThrow('exit:1')
				expect(logs.join('\n')).toContain('leased')
				expect(existsSync(lease.worktree)).toBe(true)
			})
		})
	})

	it('worktree-add-placement-fallback', async () => {
		// pane:right
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'pane split': '{"result":{"pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(calls.some((c) => c[0] === 'git' && c.includes('add'))).toBe(true)
		expect(payload.workspace).toBeNull()
		expect(payload.help[0]).toContain('--at workspace')
	})

	it('worktree-add-placement-fallback', async () => {
		// pane:down
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'pane split': '{"result":{"pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:down', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(calls.some((c) => c[0] === 'git' && c.includes('add'))).toBe(true)
		expect(payload.workspace).toBeNull()
		expect(payload.help[0]).toContain('--at workspace')
	})

	it('worktree-add-placement-fallback', async () => {
		// tab
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'tab create': '{"result":{"root_pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'tab', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(calls.some((c) => c[0] === 'git' && c.includes('add'))).toBe(true)
		expect(payload.workspace).toBeNull()
		expect(payload.help[0]).toContain('--at workspace')
	})

	it('worktree-add-nonbinding-no-note', async () => {
		const calls: string[][] = []
		const program = buildProgram({
			env: { CYBER_MUX: 'tmux' },
			exec: envExec(calls, { 'split-window': '%9\t@1' }),
		})
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		// tmux binds nothing, so there was never a grouping on offer to report losing.
		expect(payload.workspace).toBeNull()
		expect(payload.help).toBeUndefined()
	})

	it('worktree-label-names-space', async () => {
		// workspace: herdr's own bind route takes the label at birth; tmux's fallback names the window.
		const herdrCalls: string[][] = []
		const herdrProgram = buildProgram({
			env: { CYBER_MUX: 'herdr' },
			exec: envExec(herdrCalls, { 'worktree create': herdrWorktreeOut }),
		})
		await run(herdrProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'workspace', '--label', 'my-unit'])
		const created = herdrCalls.find((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'create')!
		expect(created).toEqual(expect.arrayContaining(['--label', 'my-unit']))

		const tmuxCalls: string[][] = []
		const tmuxProgram = buildProgram({
			env: { CYBER_MUX: 'tmux' },
			exec: envExec(tmuxCalls, { 'new-window': '%9\t@1' }),
		})
		await run(tmuxProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'workspace', '--label', 'my-unit'])
		expect(tmuxCalls.some((c) => c[0] === 'tmux' && c.includes('-n') && c.includes('my-unit'))).toBe(true)
	})

	it('worktree-label-names-space', async () => {
		// tab: herdr's fallback route (worktree bind cannot serve a tab) names the tab at birth; tmux's
		// fallback still collapses to a window.
		const herdrCalls: string[][] = []
		const herdrProgram = buildProgram({
			env: { CYBER_MUX: 'herdr' },
			exec: envExec(herdrCalls, { 'tab create': '{"result":{"root_pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' }),
		})
		await run(herdrProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'tab', '--label', 'my-unit'])
		const created = herdrCalls.find((c) => c[0] === 'herdr' && c[1] === 'tab' && c[2] === 'create')!
		expect(created).toEqual(expect.arrayContaining(['--label', 'my-unit']))

		const tmuxCalls: string[][] = []
		const tmuxProgram = buildProgram({
			env: { CYBER_MUX: 'tmux' },
			exec: envExec(tmuxCalls, { 'new-window': '%9\t@1' }),
		})
		await run(tmuxProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'tab', '--label', 'my-unit'])
		expect(tmuxCalls.some((c) => c[0] === 'tmux' && c.includes('-n') && c.includes('my-unit'))).toBe(true)
	})

	it('worktree-label-names-space', async () => {
		// pane:right: neither backend can name a split at birth — both name it AFTER, herdr via `pane
		// rename`, tmux via `select-pane -T` (its pane title).
		const herdrCalls: string[][] = []
		const herdrProgram = buildProgram({
			env: { CYBER_MUX: 'herdr' },
			exec: envExec(herdrCalls, { 'pane split': '{"result":{"pane":{"pane_id":"w3:pB","tab_id":"w3:t1"}}}' }),
		})
		await run(herdrProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right', '--label', 'my-unit'])
		expect(herdrCalls).toContainEqual(['herdr', 'pane', 'rename', 'w3:pB', 'my-unit'])

		const tmuxCalls: string[][] = []
		const tmuxProgram = buildProgram({
			env: { CYBER_MUX: 'tmux' },
			exec: envExec(tmuxCalls, { 'split-window': '%9\t@1' }),
		})
		await run(tmuxProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right', '--label', 'my-unit'])
		expect(tmuxCalls).toContainEqual(['tmux', 'select-pane', '-t', '%9', '-T', 'my-unit'])
	})

	it('worktree-label-omitted-default', async () => {
		// herdr: with no --label, no --label flag reaches `worktree create` at all — the backend's own
		// default (the checkout path's basename, since worktree add always passes --path) stands untouched.
		const calls: string[][] = []
		const exec = fakeRepoExec(calls, { 'worktree create': worktreeOut })
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
		await run(program, ['worktree', 'add', '--branch', 'my-feature', '--at', 'workspace'])
		const created = calls.find((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'create')!
		expect(created).not.toContain('--label')

		// tmux: with no --label, the window open carries no `-n` either — tmux's own default window name stands.
		const tmuxCalls: string[][] = []
		const tmuxProgram = buildProgram({
			env: { CYBER_MUX: 'tmux' },
			exec: envExec(tmuxCalls, { 'new-window': '%9\t@1' }),
		})
		await run(tmuxProgram, ['worktree', 'add', '--branch', 'my-feature', '--at', 'workspace'])
		const opened = tmuxCalls.find((c) => c[0] === 'tmux' && c[1] === 'new-window')!
		expect(opened).not.toContain('-n')
	})
})

// Not a spec node itself — a grouping of cli-driven tests whose per-node spec wrappers live within,
// so the bridge attributes each to its leaf library node rather than being shadowed by a coarse `mux`.
describe('cyber-mux/mux — cli-driven library surface', () => {
	describe('cli', () => {
		let logs: string[]

		beforeEach(() => {
			logs = []
			vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
			// commander writes its own error text to stderr even with exitOverride() — silence it here so
			// the deliberate --at rejection test doesn't spam the runner's real stderr.
			vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
			// `read` writes the pane's captured bytes straight to stdout rather than through console.log —
			// axi's one raw-stream exception, so the spy above never catches it. Any test that drives
			// `read` would otherwise leak its fixture's fake output into the runner's own stdout. A test
			// asserting ON stdout still spies it locally; this only stops the spill.
			vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		})

		afterEach(() => {
			vi.restoreAllMocks()
		})

		// Nothing is looked up to answer this: the backend said so when the pane was born and the seam
		// carries it, so a report that omitted it would be discarding a fact already in hand. That is
		// what makes a caller able to group the panes it holds by the space they occupy.
		describe('spec:cyber-mux/mux/placement', () => {
			it('placement-open-reports-workspace-with-pane', async () => {
				const calls: string[][] = []
				// CYBER_MUX pins the fast-path, so no ancestry walk pollutes the call count below.
				const program = buildProgram({
					env: { CYBER_MUX: 'herdr', HERDR_ENV: '1' },
					exec: fakeHerdrExec(calls, {
						'workspace create': JSON.stringify({
							result: { root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1', workspace_id: 'w7' } },
						}),
					}),
				})
				await run(program, ['open', '--at', 'workspace', '--format', 'json'])
				expect(JSON.parse(logs.join('\n'))).toEqual({ pane: 'w7:p1', workspace: 'w7' })
				// The report is free: opening the pane is the ONLY backend call — the workspace rode in on it,
				// with no `pane get`/`workspace list` follow-up to resolve it.
				expect(calls).toHaveLength(1)
				expect(calls[0]?.slice(0, 2)).toEqual(['workspace', 'create'])
			})
		})

		// tmux has no workspace tier, so there is nothing to report. `null` is absent's spelling at the
		// machine-readable boundary — the key is present so a consumer never has to guess whether the
		// field was omitted or the backend said nothing.
		it('open reports a null workspace on a backend with no workspace tier', async () => {
			const program = buildProgram({
				env: { TMUX: '/tmp/tmux-1000/default,1,0' },
				exec: fakeTmuxExec([], { 'new-window': '%20\t@1' }),
			})
			await run(program, ['open', '--at', 'workspace', '--format', 'json'])
			expect(JSON.parse(logs.join('\n'))).toEqual({ pane: '%20', workspace: null })
		})

		// Text is human-facing, so an absent workspace prints nothing rather than a bare "null" line.
		it('open’s text report omits the workspace line where the backend has none', async () => {
			const program = buildProgram({
				env: { TMUX: '/tmp/tmux-1000/default,1,0' },
				exec: fakeTmuxExec([], { 'new-window': '%20\t@1' }),
			})
			await run(program, ['open', '--at', 'workspace', '--format', 'text'])
			const out = logs.join('\n')
			expect(out).toContain('%20')
			expect(out).not.toContain('workspace')
			expect(out).not.toContain('null')
		})

		// The regression this fix exists for. `--at pane:*` is documented as placement "relative to the
		// caller", but each backend's own default resolves a DIFFERENT pane, and neither is reliably
		// the caller: tmux splits its session's ACTIVE pane (ignoring $TMUX_PANE), while herdr's
		// `--current` falls back to the UI-FOCUSED pane when it cannot identify the caller. The same
		// command therefore targeted two different panes depending on the backend, silently. Asserting
		// the caller's pane id reaches the argv on BOTH backends is what pins them back together.
		it('--at pane:* splits the CALLING pane on both backends, not whichever pane is focused', async () => {
			const tmuxCalls: string[][] = []
			const tmuxProgram = buildProgram({
				env: { CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%3' },
				exec: fakeTmuxExec(tmuxCalls, { 'split-window': '%9\t@1' }),
			})
			await run(tmuxProgram, ['open', '--at', 'pane:right'])
			expect(tmuxCalls[0]).toEqual([
				'split-window',
				'-d',
				'-h',
				'-t',
				'%3',
				'-c',
				process.cwd(),
				'-P',
				'-F',
				'#{pane_id}\t#{window_id}',
			])

			const herdrCalls: string[][] = []
			const herdrProgram = buildProgram({
				env: { CYBER_MUX: 'herdr', CYBER_MUX_PANE: 'w3:pA' },
				exec: fakeHerdrExec(herdrCalls, {
					'pane split': JSON.stringify({
						id: 'cli:pane:split',
						result: { pane: { pane_id: 'w3:pB', tab_id: 'w3:t1' } },
					}),
				}),
			})
			await run(herdrProgram, ['open', '--at', 'pane:right'])
			expect(herdrCalls[0]).toEqual([
				'pane',
				'split',
				'w3:pA',
				'--direction',
				'right',
				'--cwd',
				process.cwd(),
				'--no-focus',
			])
			expect(herdrCalls[0]).not.toContain('--current')
		})

		it('--at pane:* with no caller identity still opens, on the backend’s own default', async () => {
			// Degrade, never refuse: an unidentified caller (no pane env at all — a cron job, a shell
			// outside any pane) still gets a pane. The backend's guess is worse than naming the pane
			// but better than failing, and it is the pre-`from` behavior unchanged.
			const calls: string[][] = []
			const program = buildProgram({
				env: { CYBER_MUX: 'tmux' },
				exec: fakeTmuxExec(calls, { 'split-window': '%9\t@1' }),
			})
			await run(program, ['open', '--at', 'pane:right'])
			expect(calls[0]).not.toContain('-t')
		})

		it("--at workspace opens the pane's own VISIBLE space on each backend", async () => {
			const tmuxCalls: string[][] = []
			const tmuxExec = fakeTmuxExec(tmuxCalls, { 'new-window': '%20\t@1' })
			const tmuxProgram = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: tmuxExec })
			await run(tmuxProgram, ['open', '--launch', 'claude', '--at', 'workspace'])
			expect(tmuxCalls[0]?.[0]).toBe('new-window') // a visible window, never new-session

			const herdrCalls: string[][] = []
			const createOut = JSON.stringify({
				id: 'cli:workspace:create',
				result: { root_pane: { pane_id: 'w7:p1', tab_id: 'w7:t1' }, workspace: { workspace_id: 'w7' } },
			})
			const herdrExec = fakeHerdrExec(herdrCalls, { 'workspace create': createOut })
			const herdrProgram = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec: herdrExec })
			await run(herdrProgram, ['open', '--launch', 'claude', '--at', 'workspace'])
			expect(herdrCalls[0]).toEqual(['workspace', 'create', '--cwd', process.cwd(), '--no-focus'])
		})

		it('--at tab opens a new tab in the current window, never a split pane', async () => {
			const tmuxCalls: string[][] = []
			const tmuxExec = fakeTmuxExec(tmuxCalls, { 'new-window': '%2\t@1' })
			const tmuxProgram = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: tmuxExec })
			await run(tmuxProgram, ['open', '--launch', 'claude', '--at', 'tab'])
			expect(tmuxCalls[0]?.[0]).toBe('new-window')
			expect(tmuxCalls.some((c) => c[0] === 'split-window')).toBe(false)

			const herdrCalls: string[][] = []
			const tabOut = JSON.stringify({
				result: { root_pane: { pane_id: 'w3:pT', tab_id: 'w3:t1' }, tab: { tab_id: 'w3:t2' }, type: 'tab_created' },
			})
			const herdrExec = fakeHerdrExec(herdrCalls, { 'tab create': tabOut })
			const herdrProgram = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec: herdrExec })
			await run(herdrProgram, ['open', '--launch', 'claude', '--at', 'tab'])
			expect(herdrCalls[0]?.slice(0, 2)).toEqual(['tab', 'create'])
			expect(herdrCalls.some((c) => c[0] === 'pane' && c[1] === 'split')).toBe(false)
		})

		it('the tab placement opens in the background without stealing focus', async () => {
			const calls: string[][] = []
			const exec = fakeTmuxExec(calls, { 'new-window': '%2\t@1' })
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
			await run(program, ['open', '--launch', 'claude', '--at', 'tab'])
			expect(calls[0]).toEqual(['new-window', '-d', '-c', process.cwd(), '-P', '-F', '#{pane_id}\t#{window_id}'])
		})

		it('list enumerates every live pane, including one running no agent/harness', async () => {
			const listOut = JSON.stringify({
				result: {
					panes: [
						{ pane_id: 'w3:p1', agent: 'claude', cwd: '/repo/a' },
						{ pane_id: 'w3:p2', cwd: '/repo/b' },
					],
				},
			})
			const exec = fakeHerdrExec([], { 'pane list': listOut })
			const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
			await run(program, ['list'])
			expect(logs.some((l) => l.includes('w3:p1'))).toBe(true)
			expect(logs.some((l) => l.includes('w3:p2'))).toBe(true)
		})

		// Not bound to a scenario — no frozen scenario specifies which columns `list` prints; the field
		// budget is axi #2's, a reference bar with no suite. This pins the swap anyway, because the
		// column set is user-facing and nothing else fails when it changes.
		it('list spends its field budget on the label a caller types, not the mux every row shares', async () => {
			const listOut = JSON.stringify({
				result: { panes: [{ pane_id: 'w3:p1', label: 'worker', agent: 'claude', cwd: '/repo/a' }] },
			})
			const exec = fakeHerdrExec([], { 'pane list': listOut })
			const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec })
			await run(program, ['list', '--format', 'text'])
			const out = logs.join('\n')
			expect(out).toContain('worker')
			// One adapter is selected per session, so every row reports the same mux: a column that
			// discriminates nothing, spending a slot the label earns.
			expect(out).not.toContain('herdr')
		})

		it('send text types literal text and presses no Enter', async () => {
			const calls: string[][] = []
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
			await run(program, ['send', 'text', '%3', 'Up'])
			// The key-named word is typed, not interpreted; no Enter is appended.
			expect(drives(calls)).toEqual([['send-keys', '-t', '%3', '-l', 'Up']])
		})

		it('send keys presses core-vocabulary keys and types nothing', async () => {
			const calls: string[][] = []
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
			await run(program, ['send', 'keys', '%3', 'Escape', 'Up', 'C-c'])
			expect(drives(calls)).toEqual([['send-keys', '-t', '%3', 'Escape', 'Up', 'C-c']])
		})

		it('send keys Enter presses Enter and takes the turn, because the caller asked for it', async () => {
			const calls: string[][] = []
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
			await run(program, ['send', 'keys', '%3', 'Enter'])
			expect(drives(calls)).toEqual([['send-keys', '-t', '%3', 'Enter']])
		})

		// Both Examples rows fold under one static title — the outline is a single key, and a
		// tmux-only body would claim the herdr row it never runs.
		it.each([
			{
				backend: 'tmux',
				pane: '%3',
				makeExec: fakeTmuxExec,
				// tmux has no atomic primitive: type literally, then press Enter.
				expected: [
					['send-keys', '-t', '%3', '-l', 'echo hi'],
					['send-keys', '-t', '%3', 'Enter'],
				],
			},
			{
				backend: 'herdr',
				pane: 'w1:p1',
				makeExec: fakeHerdrExec,
				// `pane run` IS herdr's atomic text-plus-Enter primitive.
				expected: [['pane', 'run', 'w1:p1', 'echo hi']],
			},
		])(
			"submit with text types the text and presses Enter, taking the pane's turn",
			async ({ backend, pane, makeExec, expected }) => {
				const calls: string[][] = []
				const program = buildProgram({ env: { CYBER_MUX: backend }, exec: makeExec(calls) })
				await run(program, ['submit', pane, 'echo hi'])
				expect(drives(calls)).toEqual(expected)
			},
		)

		it('submit types its text literally, never interpreting it as a key', async () => {
			const calls: string[][] = []
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
			await run(program, ['submit', '%3', 'Up'])
			// Never `send-keys -t %3 Up Enter`, which would recall and re-run the pane's last command.
			expect(calls).not.toContainEqual(['send-keys', '-t', '%3', 'Up', 'Enter'])
			expect(drives(calls)[0]).toEqual(['send-keys', '-t', '%3', '-l', 'Up'])
		})

		it('submit with no text presses a bare Enter and retypes nothing', async () => {
			const calls: string[][] = []
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
			await run(program, ['submit', '%3'])
			expect(drives(calls)).toEqual([['send-keys', '-t', '%3', 'Enter']])
		})

		it('submit with empty text is the bare flush, not a second contract', async () => {
			const calls: string[][] = []
			const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
			await run(program, ['submit', '%3', ''])
			expect(drives(calls)).toEqual([['send-keys', '-t', '%3', 'Enter']])
		})

		describe('template', () => {
			const REPO_DIR = '/repo/.cyber-mux/templates'
			const USER_DIR = '/home/u/.config/cyber-mux/templates'
			/** Pinned, so the user directory is never the runner's real ~/.config. */
			const XDG = { XDG_CONFIG_HOME: '/home/u/.config' }

			const POOL_4 = { name: 'pool-4', arrange: 'tiled', panes: [{ label: 'w1' }, { label: 'w2' }] }
			const AGENT_POOL_3 = {
				name: 'agent-pool-3',
				root: {
					type: 'split',
					direction: 'right',
					ratio: 0.5,
					first: { type: 'pane', label: 'planner', command: 'claude' },
					second: {
						type: 'split',
						direction: 'down',
						ratio: 0.5,
						first: { type: 'pane', label: 'worker-a', command: 'claude' },
						second: { type: 'pane', label: 'worker-b', command: 'claude' },
					},
				},
			}

			/** A `TemplateStore` over an in-memory file map — no templates on disk, ever. */
			function fakeStore(
				files: Record<string, unknown>,
			): TemplateStore & { reads: string[]; writes: Record<string, string> } {
				const raw: Record<string, string> = {}
				for (const [path, body] of Object.entries(files)) {
					raw[path] = typeof body === 'string' ? body : JSON.stringify(body)
				}
				const reads: string[] = []
				const writes: Record<string, string> = {}
				return {
					reads,
					writes,
					read(path) {
						reads.push(path)
						return raw[path] ?? null
					},
					list(dir) {
						return Object.keys(raw)
							.filter((p) => p.startsWith(`${dir}/`))
							.map((p) => p.slice(dir.length + 1, -'.json'.length))
							.sort()
					},
					dirExists: () => true,
					// Writes land in `raw` too, so a `save` followed by a `read` sees the file — which is what
					// makes the overwrite guard testable without a real filesystem.
					write(path, contents) {
						writes[path] = contents
						raw[path] = contents
					},
				}
			}

			function repo(name: string): string {
				return `${REPO_DIR}/${name}.json`
			}
			function user(name: string): string {
				return `${USER_DIR}/${name}.json`
			}

			/** git (rev-parse + worktree) and tmux on one fake, each call recorded as [cmd, ...args]. */
			function repoExec(calls: string[][], responses: Record<string, string> = {}): Exec {
				let n = 0
				return (cmd, args) => {
					// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177);
					// strip it before recording so `calls` and the verb-keyed branches below stay about the
					// command itself.
					if (cmd === 'tmux') {
						expect(args[0]).toBe('-u')
						args = args.slice(1)
					}
					calls.push([cmd, ...args])
					if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
					if (cmd === 'tmux') {
						if (args[0] !== 'new-window' && args[0] !== 'split-window') return ''
						const id = n++
						// A grouping open asks for the new window's id beside the pane's, tab-separated, so it
						// can tag that window — answer the format tmux was actually asked for.
						return args.includes('#{pane_id}\t#{window_id}') ? `%${id}\t@${id}` : `%${id}`
					}
					const key = args.slice(0, 2).join(' ')
					if (key === 'pane split')
						return JSON.stringify({ result: { pane: { pane_id: `w9:p${n++}`, tab_id: 'w9:t1' } } })
					return responses[key] ?? ''
				}
			}

			/** `fail()` exits the process; make that observable instead of fatal to the runner. */
			function catchExit() {
				return vi.spyOn(process, 'exit').mockImplementation((code) => {
					throw new Error(`exit:${code}`)
				})
			}

			/** Capture stderr rather than swallowing it, for the tests that assert on an error's text. */
			function captureStderr(): string[] {
				const lines: string[] = []
				vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
					lines.push(String(line))
					return true
				})
				return lines
			}

			describe('resolving a template by name', () => {
				it('a repo template shadows a user template of the same name', async () => {
					const store = fakeStore({
						[repo('pool-4')]: POOL_4,
						[user('pool-4')]: { name: 'pool-4', panes: [{ label: 'mine-only' }] },
					})
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await run(program, ['template', 'show', 'pool-4'])
					// The repo's answer is the one shown — a personal template must not silently displace it.
					expect(logs.join('\n')).toContain('"w1"')
					expect(logs.join('\n')).not.toContain('mine-only')
				})

				it('template list reports the user template a repo template shadows', async () => {
					const store = fakeStore({ [repo('pool-4')]: POOL_4, [user('pool-4')]: POOL_4 })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await run(program, ['template', 'list', '--format', 'text'])
					const rows = logs.join('\n').split('\n')
					expect(rows.some((r) => r.includes('pool-4') && r.includes('repo') && !r.includes('yes'))).toBe(true)
					expect(rows.some((r) => r.includes('pool-4') && r.includes('user') && r.includes('yes'))).toBe(true)
				})

				it('a user template resolves when the repo has none of that name, and lists as user', async () => {
					const store = fakeStore({ [user('scratch')]: { name: 'scratch', panes: [{ label: 'a' }, { label: 'b' }] } })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await run(program, ['template', 'show', 'scratch'])
					expect(logs.join('\n')).toContain('"name": "scratch"')

					logs.length = 0
					await run(buildProgram({ env: XDG, exec: repoExec([]), store }), ['template', 'list', '--format', 'text'])
					expect(logs.join('\n')).toMatch(/scratch\s+user/)
				})

				it('the repo templates directory resolves through the primary checkout, not the caller’s cwd', async () => {
					// The template exists ONLY under the primary checkout — which is exactly the case of a
					// worktree whose branch predates it. Reading ./.cyber-mux would report not-found here.
					const store = fakeStore({ [repo('pool-4')]: POOL_4 })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await run(program, ['template', 'show', 'pool-4'])
					expect(store.reads).toEqual([repo('pool-4')])
				})

				it('a name that resolves nowhere exits 1 naming both directories it searched', async () => {
					catchExit()
					captureStderr()
					const program = buildProgram({ env: XDG, exec: repoExec([]), store: fakeStore({}) })
					await expect(run(program, ['template', 'show', 'pool-9'])).rejects.toThrow('exit:1')
					// On stdout now — AXI reserves it for what the agent consumes, errors included.
					expect(logs.join('\n')).toContain(REPO_DIR)
					expect(logs.join('\n')).toContain(USER_DIR)
				})

				// Two roads to the same exit-1: the stem rule refuses most of these, while `-pool` never
				// reaches it — commander rejects it as an unknown option first. Both exit 1 having read
				// nothing, which is the property that matters: a name is a lookup key, never a path.
				it.each(['../../../etc/pwd', 'pool/../../out', 'Pool-4', '-pool', 'pool_4'])(
					'refuses the name "%s" before any file is read',
					async (name) => {
						catchExit()
						const store = fakeStore({})
						const program = buildProgram({ env: XDG, exec: repoExec([]), store })
						const failure = await run(program, ['template', 'show', name]).catch((err: unknown) => err)
						expect(failure).toBeInstanceOf(Error)
						// A malformed name is a usage error now: the stem rule refuses most at exit 2
						// (invalid-template-name), while `-pool` is rejected by commander as an unknown option — also
						// exit 2, the usage-error family. Both exit 2 having read nothing.
						const code = (failure as { exitCode?: number }).exitCode ?? (failure as Error).message
						expect([2, 'exit:2']).toContain(code)
						expect(store.reads).toEqual([])
					},
				)

				it('a name field that disagrees with the filename stem fails validation, naming both', async () => {
					// The redundancy is the point: a copied file that kept its old name fails loudly.
					catchExit()
					captureStderr()
					const store = fakeStore({ [repo('pool-4')]: { name: 'pool-3', panes: [{ label: 'w1' }] } })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await expect(run(program, ['template', 'validate', 'pool-4'])).rejects.toThrow('exit:1')
					expect(logs.join('\n')).toContain('pool-4')
					expect(logs.join('\n')).toContain('pool-3')
				})
			})

			describe('validate', () => {
				it('a template that sets cwd fails, naming the JSON path, --cwd and dir', async () => {
					catchExit()
					captureStderr()
					const store = fakeStore({
						[repo('bad-pool')]: {
							name: 'bad-pool',
							root: {
								type: 'split',
								direction: 'right',
								first: { type: 'pane', label: 'a', cwd: '/home/someone/proj' },
								second: { type: 'pane', label: 'b' },
							},
						},
					})
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await expect(run(program, ['template', 'validate', 'bad-pool'])).rejects.toThrow('exit:1')
					// On stdout now, the stream the agent reads.
					expect(logs.join('\n')).toContain('root.first.cwd')
					expect(logs.join('\n')).toContain('--cwd')
					expect(logs.join('\n')).toContain('dir')
				})

				it('reports every error at once, one per line, each naming its own JSON path', async () => {
					catchExit()
					captureStderr()
					const store = fakeStore({
						[repo('bad-pool')]: {
							name: 'bad-pool',
							root: {
								type: 'split',
								direction: 'right',
								ratio: 0,
								first: { type: 'pane', label: 'alpha', cwd: '/home/someone/proj' },
								second: { type: 'pane', label: 'beta', dir: '/var/log' },
							},
						},
					})
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await expect(run(program, ['template', 'validate', 'bad-pool', '--format', 'text'])).rejects.toThrow('exit:1')
					// Every error, one per line, each naming its own JSON path — the three path lines on stdout,
					// beside the surface's own `error:`/`help:` framing.
					const paths = logs
						.join('\n')
						.split('\n')
						.filter((l) => l.includes('root.'))
					expect(paths).toHaveLength(3)
					expect(paths.some((l) => l.includes('root.ratio'))).toBe(true)
					expect(paths.some((l) => l.includes('root.first.cwd'))).toBe(true)
					expect(paths.some((l) => l.includes('root.second.dir'))).toBe(true)
				})
			})

			describe('show --desugar', () => {
				it('without --desugar prints the template as written, sugar and all', async () => {
					const store = fakeStore({ [repo('pool-4')]: POOL_4 })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await run(program, ['template', 'show', 'pool-4'])
					expect(JSON.parse(logs.join('\n'))).toEqual(POOL_4)
				})
			})

			describe('template edit', () => {
				/** A scripted human: hands back `lines` in order, then EOF. Records what it was asked. */
				function fakePrompt(lines: (string | undefined)[], interrupt = false) {
					const asked: { question: string; initial?: string | undefined }[] = []
					// A plain mutable object, never getters on the function itself: `Object.assign` would copy a
					// getter's VALUE at assign time and freeze both counters at zero.
					const count = { opened: 0, closed: 0 }
					const open = () => {
						count.opened++
						return {
							async ask(question: string, initial?: string) {
								asked.push({ question, initial })
								return lines.shift()
							},
							interrupted: () => interrupt,
							close() {
								count.closed++
							},
						}
					}
					return Object.assign(open, { asked, count })
				}

				/**
				 * `edit` refuses a non-tty, so every test here has to claim one.
				 *
				 * Defined rather than spied: under vitest `process.stdin.isTTY` is absent entirely (the runner
				 * has no terminal), and `vi.spyOn` cannot stub a property that does not exist. Deleted again in
				 * `afterEach` so the runner's own stdin is left exactly as it was found.
				 */
				function setTty(value: boolean) {
					Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true })
				}
				const withTty = () => setTty(true)

				afterEach(() => {
					delete (process.stdin as { isTTY?: boolean }).isTTY
				})

				const DRAFT = {
					name: 'draft',
					arrange: 'tiled',
					panes: [{ label: 'w1' }, { label: 'w2', dir: 'apps/web' }],
				}

				it('asks once per pane and writes the answers back', async () => {
					withTty()
					const prompt = fakePrompt(['claude', 'pnpm dev'])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive'])
					expect(prompt.asked).toHaveLength(2)
					expect(JSON.parse(store.writes[repo('draft')]!).panes).toEqual([
						{ label: 'w1', command: 'claude' },
						{ label: 'w2', dir: 'apps/web', command: 'pnpm dev' },
					])
				})

				it('pre-fills the current value, so a small change is an edit not a retype', async () => {
					withTty()
					const filled = { name: 'draft', panes: [{ label: 'w1', command: 'claude' }] }
					const prompt = fakePrompt(['claude --resume'])
					const store = fakeStore({ [repo('draft')]: filled })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive'])
					expect(prompt.asked[0]?.initial).toBe('claude')
				})

				it('names each pane by its ordinal and shows the fields that identify it', async () => {
					withTty()
					const prompt = fakePrompt(['a', 'b'])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive'])
					expect(prompt.asked[0]?.question).toContain('pane 1')
					expect(prompt.asked[1]?.question).toContain('pane 2')
					// The dir tells two otherwise identical panes apart; the field being asked for is named.
					expect(prompt.asked[1]?.question).toContain('dir: apps/web')
					expect(prompt.asked[1]?.question).toContain('command?')
				})

				it('writes NOTHING when every pane was kept', async () => {
					// A template is checked in; a walk the author pressed Enter through must not dirty it.
					withTty()
					const prompt = fakePrompt(['', ''])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive', '--format', 'text'])
					expect(store.writes).toEqual({})
					expect(logs.join('\n')).toMatch(/changed\s+0/)
				})

				it('Ctrl-D abandons the edit and writes nothing, even mid-walk', async () => {
					catchExit()
					withTty()
					const stderr = captureStderr()
					// Answered the first pane, then left.
					const prompt = fakePrompt(['claude', undefined])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await expect(run(program, ['template', 'edit', 'draft', '--interactive'])).rejects.toThrow('exit:1')
					expect(store.writes).toEqual({})
					expect(stderr.join('') + logs.join('\n')).toContain('edit-aborted')
				})

				it('releases the terminal even when the walk throws', async () => {
					// The prompt owns stdin — leaving it open would hang the process at exit with no output.
					catchExit()
					withTty()
					captureStderr()
					const prompt = fakePrompt([undefined])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await expect(run(program, ['template', 'edit', 'draft', '--interactive'])).rejects.toThrow('exit:1')
					expect(prompt.count).toEqual({ opened: 1, closed: 1 })
				})

				it('refuses a non-tty rather than blocking on a pipe forever', async () => {
					catchExit()
					setTty(false)
					const stderr = captureStderr()
					const prompt = fakePrompt([])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					// A usage error (exit 2): the invocation itself cannot work, nothing was attempted.
					await expect(run(program, ['template', 'edit', 'draft', '--interactive'])).rejects.toThrow('exit:2')
					expect(prompt.count.opened).toBe(0)
					expect(stderr.join('') + logs.join('\n')).toContain('not-interactive')
				})

				it('--dry-run prints the edited template and writes nothing', async () => {
					withTty()
					const prompt = fakePrompt(['claude', ''])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive', '--dry-run'])
					expect(store.writes).toEqual({})
					// The walk's prompts share the terminal; the template is the JSON document after them.
					const printed = logs.slice(logs.indexOf('{')).join('\n')
					expect(JSON.parse(printed).panes[0]).toEqual({ label: 'w1', command: 'claude' })
				})

				it('--field label edits labels instead', async () => {
					withTty()
					const prompt = fakePrompt(['planner', 'runner'])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive', '--field', 'label'])
					expect(prompt.asked[0]?.question).toContain('label?')
					expect(JSON.parse(store.writes[repo('draft')]!).panes[0]).toEqual({ label: 'planner' })
				})

				it('keeps a flat template flat', async () => {
					// The spelling rule at the CLI seam: `panes`/`arrange` survive, no `root` appears.
					withTty()
					const prompt = fakePrompt(['claude', 'pnpm dev'])
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive'])
					const written = JSON.parse(store.writes[repo('draft')]!)
					expect(written.arrange).toBe('tiled')
					expect(written.root).toBeUndefined()
				})

				it('refuses an invalid template BEFORE asking anything', async () => {
					// Resolution validates on read, so a template that would not apply never reaches the walk —
					// which matters here more than elsewhere: the cost of finding out late is a human having
					// typed a command into every pane for nothing.
					catchExit()
					withTty()
					captureStderr()
					const prompt = fakePrompt(['claude'])
					// `cwd` is not in the schema — a template carrying one fails validation outright.
					const store = fakeStore({ [repo('draft')]: { name: 'draft', panes: [{ label: 'w1', cwd: '/tmp' }] } })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await expect(run(program, ['template', 'edit', 'draft', '--interactive'])).rejects.toThrow('exit:1')
					expect(prompt.count.opened).toBe(0)
					expect(store.writes).toEqual({})
				})

				it('needs a name or --file, like every other template verb', async () => {
					catchExit()
					withTty()
					captureStderr()
					const store = fakeStore({})
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
					await expect(run(program, ['template', 'edit'])).rejects.toThrow('exit:2')
				})

				it('groups a tabs template by tab, restarting the ordinal in each', async () => {
					withTty()
					const tabs = {
						name: 'two-tabs',
						tabs: [
							{ label: 'main', panes: [{ label: 'a' }] },
							{ label: 'docs', panes: [{ label: 'c' }] },
						],
					}
					const prompt = fakePrompt(['claude', 'pnpm docs'])
					const store = fakeStore({ [repo('two-tabs')]: tabs })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
					await run(program, ['template', 'edit', 'two-tabs', '--interactive'])
					expect(prompt.asked[0]?.question).toContain('pane 1')
					expect(prompt.asked[1]?.question).toContain('pane 1')
					const written = JSON.parse(store.writes[repo('two-tabs')]!)
					expect(written.tabs[0].panes[0].command).toBe('claude')
					expect(written.tabs[1].panes[0].command).toBe('pnpm docs')
				})

				describe('the bare form lists, and never mutates', () => {
					it('prints every pane with the identifier --set takes', async () => {
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, ['template', 'edit', 'draft', '--format', 'text'])
						const out = logs.join('\n')
						expect(out).toContain('PANE')
						expect(out).toContain('POSITION')
						// The listing writes nothing and asks nothing — an agent finding out what is there must
						// not change anything by looking.
						expect(store.writes).toEqual({})
					})

					it('the pane column is verbatim what --set accepts', async () => {
						// The whole point of the list-then-act loop: no derivation between the two calls.
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						const argv = ['template', 'edit', 'draft', '--format', 'json']
						await run(program, argv)
						const { panes } = JSON.parse(logs.join('\n'))
						expect(panes.map((p: { pane: string }) => p.pane)).toEqual(['1', '2'])
					})

					it('a tabs template addresses panes as tab.pane', async () => {
						const tabs = {
							name: 'two-tabs',
							tabs: [{ label: 'main', panes: [{ label: 'a' }, { label: 'b' }] }, { panes: [{ label: 'c' }] }],
						}
						const store = fakeStore({ [repo('two-tabs')]: tabs })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						const argv = ['template', 'edit', 'two-tabs', '--format', 'json']
						await run(program, argv)
						const { panes } = JSON.parse(logs.join('\n'))
						expect(panes.map((p: { pane: string }) => p.pane)).toEqual(['1.1', '1.2', '2.1'])
					})

					it('suggests what to do next, with a runnable command', async () => {
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						const argv = ['template', 'edit', 'draft', '--format', 'json']
						await run(program, argv)
						const { help } = JSON.parse(logs.join('\n'))
						// Both panes of DRAFT lack a command, and the fix names a real pane identifier.
						expect(help[0]).toContain('2 of 2 panes have no command')
						expect(help[0]).toContain('cyber-mux template edit draft --set 1=<command>')
						expect(help.some((h: string) => h.includes('--interactive'))).toBe(true)
					})
				})

				describe('--set, the non-interactive path', () => {
					it('sets a pane without asking anything', async () => {
						const prompt = fakePrompt([])
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt })
						await run(program, ['template', 'edit', 'draft', '--set', '1=claude'])
						expect(prompt.count.opened).toBe(0)
						expect(JSON.parse(store.writes[repo('draft')]!).panes[0]).toEqual({ label: 'w1', command: 'claude' })
					})

					it('is repeatable, and applies every one', async () => {
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, [
							'template',
							'edit',
							'draft',
							'--set',
							'1=claude',
							'--set',
							'2=pnpm dev',
							'--format',
							'text',
						])
						const written = JSON.parse(store.writes[repo('draft')]!)
						expect(written.panes[0].command).toBe('claude')
						expect(written.panes[1].command).toBe('pnpm dev')
						expect(logs.join('\n')).toMatch(/changed\s+2/)
					})

					it('keeps an "=" inside the value', async () => {
						// Split on the FIRST "=" only — a command carrying one is ordinary.
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, ['template', 'edit', 'draft', '--set', '1=FOO=bar make'])
						expect(JSON.parse(store.writes[repo('draft')]!).panes[0].command).toBe('FOO=bar make')
					})

					it('an empty value clears the field', async () => {
						const filled = { name: 'draft', panes: [{ label: 'w1', command: 'claude' }] }
						const store = fakeStore({ [repo('draft')]: filled })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, ['template', 'edit', 'draft', '--set', '1='])
						expect(JSON.parse(store.writes[repo('draft')]!).panes[0]).toEqual({ label: 'w1' })
					})

					it('re-setting the same value is a no-op that still exits 0', async () => {
						// AXI's idempotent-mutation rule: the desired state already holds, so acknowledge and move on.
						const filled = { name: 'draft', panes: [{ label: 'w1', command: 'claude' }] }
						const store = fakeStore({ [repo('draft')]: filled })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, ['template', 'edit', 'draft', '--set', '1=claude', '--format', 'text'])
						expect(store.writes).toEqual({})
						expect(logs.join('\n')).toMatch(/changed\s+0/)
					})

					it('a batch naming one bad pane writes NONE of them', async () => {
						// A partial application is the worst outcome available: the caller cannot tell which half
						// landed without re-reading the file.
						catchExit()
						const stderr = captureStderr()
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await expect(
							run(program, ['template', 'edit', 'draft', '--set', '1=claude', '--set', '9=nope']),
						).rejects.toThrow('exit:2')
						expect(store.writes).toEqual({})
						// Self-correcting in one turn: the error names every identifier that WOULD have worked.
						const out = stderr.join('') + logs.join('\n')
						expect(out).toContain('no pane "9"')
						expect(out).toContain('1, 2')
					})

					it('a malformed --set is rejected by name', async () => {
						catchExit()
						const stderr = captureStderr()
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await expect(run(program, ['template', 'edit', 'draft', '--set', 'claude'])).rejects.toThrow('exit:2')
						expect(stderr.join('') + logs.join('\n')).toContain('<pane>=<value>')
					})

					it('--set with --interactive is refused as malformed input', async () => {
						catchExit()
						captureStderr()
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await expect(
							run(program, ['template', 'edit', 'draft', '--set', '1=claude', '--interactive']),
						).rejects.toThrow('exit:2')
					})

					it('--field label routes --set to the label', async () => {
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, ['template', 'edit', 'draft', '--field', 'label', '--set', '1=planner'])
						expect(JSON.parse(store.writes[repo('draft')]!).panes[0]).toEqual({ label: 'planner' })
					})

					it('needs no tty — the whole point', async () => {
						setTty(false)
						const store = fakeStore({ [repo('draft')]: DRAFT })
						const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt([]) })
						await run(program, ['template', 'edit', 'draft', '--set', '1=claude'])
						expect(JSON.parse(store.writes[repo('draft')]!).panes[0].command).toBe('claude')
					})
				})

				it('--interactive with --format json on a tty walks on stderr and prints only JSON on stdout', async () => {
					withTty()
					const stderr = captureStderr()
					const store = fakeStore({ [repo('draft')]: DRAFT })
					const program = buildProgram({ env: XDG, exec: repoExec([]), store, prompt: fakePrompt(['claude', '']) })
					await run(program, ['template', 'edit', 'draft', '--interactive', '--dry-run', '--format', 'json'])
					expect(stderr.join('')).toContain('Enter keeps')
					expect(logs.join('\n')).not.toContain('Enter keeps')
					expect(JSON.parse(logs.join('\n')).panes[0]).toEqual({ label: 'w1', command: 'claude' })
				})

				it('needs no multiplexer — its subject is a FILE', async () => {
					withTty()
					const calls: string[][] = []
					const prompt = fakePrompt([''])
					const store = fakeStore({ [repo('draft')]: { name: 'draft', panes: [{ label: 'w1' }] } })
					const program = buildProgram({ env: XDG, exec: repoExec(calls), store, prompt })
					await run(program, ['template', 'edit', 'draft', '--interactive'])
					expect(calls.every((c) => c[0] === 'git')).toBe(true)
				})

				describe('template open picker', () => {
					const TWO = { [repo('alpha')]: { ...POOL_4, name: 'alpha' }, [repo('beta')]: { ...POOL_4, name: 'beta' } }
					const TMUX = { ...XDG, CYBER_MUX: 'tmux' }
					const opened = (calls: string[][]) => calls.some((c) => c[1] === 'new-window')

					const RUNS = { name: 'runs', panes: [{ command: 'echo from-repo', env: { BASH_ENV: './x.sh' } }] }
					const typed = (calls: string[][]) => calls.filter((c) => c[1] === 'send-keys').flat()

					for (const [answer, runs] of [
						['y', true],
						['', false],
						['n', false],
						[undefined, false],
					] as const) {
						it(`@id:template-apply-picker-confirms-repo-template (answer: ${String(answer)})`, async () => {
							withTty()
							const calls: string[][] = []
							const prompt = fakePrompt(['1', answer])
							const store = fakeStore({ [repo('runs')]: RUNS })
							await run(buildProgram({ env: TMUX, exec: repoExec(calls), store, prompt }), ['template', 'open'])
							expect(prompt.asked[1]?.question).toContain('echo from-repo')
							expect(prompt.asked[1]?.question).toContain('BASH_ENV')
							expect(typed(calls).includes('echo from-repo')).toBe(runs)
							if (!runs) expect(opened(calls)).toBe(false)
						})
					}

					it('lists the templates and opens the one entered by name', async () => {
						withTty()
						const calls: string[][] = []
						const prompt = fakePrompt(['beta'])
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore(TWO), prompt })
						await run(program, ['template', 'open'])
						expect(prompt.asked[0]?.question).toContain('1) alpha')
						expect(prompt.asked[0]?.question).toContain('2) beta')
						expect(opened(calls)).toBe(true)
						expect(calls.find((c) => c[1] === 'new-window')).toEqual(expect.arrayContaining(['-n', 'beta']))
						expect(prompt.count).toEqual({ opened: 1, closed: 1 })
					})

					it('accepts a number', async () => {
						withTty()
						const calls: string[][] = []
						const program = buildProgram({
							env: TMUX,
							exec: repoExec(calls),
							store: fakeStore(TWO),
							prompt: fakePrompt(['1']),
						})
						await run(program, ['template', 'open'])
						expect(calls.find((c) => c[1] === 'new-window')).toEqual(expect.arrayContaining(['-n', 'alpha']))
					})

					it('asks again after an answer that names no template', async () => {
						withTty()
						const calls: string[][] = []
						const prompt = fakePrompt(['nope', '9', 'alpha'])
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore(TWO), prompt })
						await run(program, ['template', 'open'])
						expect(prompt.asked).toHaveLength(3)
						expect(prompt.asked[1]?.question).toContain('"nope" is not one of the templates')
						expect(opened(calls)).toBe(true)
					})

					it('opens a named template without asking', async () => {
						const calls: string[][] = []
						const prompt = fakePrompt([])
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore(TWO), prompt })
						await run(program, ['template', 'open', 'beta', '--label', 'mine'])
						expect(prompt.count.opened).toBe(0)
						expect(calls.find((c) => c[1] === 'new-window')).toEqual(expect.arrayContaining(['-n', 'mine']))
					})

					it('--format json in a tty picks and puts only the JSON result on stdout; the menu is on stderr', async () => {
						withTty()
						const calls: string[][] = []
						const program = buildProgram({
							env: TMUX,
							exec: repoExec(calls),
							store: fakeStore(TWO),
							prompt: fakePrompt(['beta']),
						})
						await run(program, ['template', 'open', '--format', 'json'])
						expect(opened(calls)).toBe(true)
						expect(JSON.parse(logs.join('\n')).template).toBe('beta')
						expect(logs.join('\n')).not.toContain('Open which')
						expect(logs.join('\n')).not.toContain('1) alpha')
					})

					it('Cancelled. and the empty-library line go to stderr, not stdout', async () => {
						withTty()
						const stderr = captureStderr()
						const program = buildProgram({
							env: TMUX,
							exec: repoExec([]),
							store: fakeStore(TWO),
							prompt: fakePrompt([undefined]),
						})
						await run(program, ['template', 'open'])
						expect(stderr.join('')).toContain('Cancelled.')
						expect(logs.join('\n')).not.toContain('Cancelled.')
						const empty = buildProgram({ env: TMUX, exec: repoExec([]), store: fakeStore({}), prompt: fakePrompt([]) })
						await run(empty, ['template', 'open'])
						expect(stderr.join('')).toContain('No templates yet.')
						expect(logs.join('\n')).not.toContain('No templates yet.')
					})

					it('without a terminal, exits non-zero saying to pass a name', async () => {
						catchExit()
						setTty(false)
						const stderr = captureStderr()
						const calls: string[][] = []
						const prompt = fakePrompt([])
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore(TWO), prompt })
						await expect(run(program, ['template', 'open'])).rejects.toThrow('exit:2')
						expect(prompt.count.opened).toBe(0)
						expect(opened(calls)).toBe(false)
						expect(stderr.join('') + logs.join('\n')).toContain('pass the template name')
					})

					it('on Ctrl-D, prints Cancelled. on a fresh line, opens nothing, exits 0', async () => {
						withTty()
						const stderr = captureStderr()
						const calls: string[][] = []
						const prompt = fakePrompt([undefined])
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore(TWO), prompt })
						await run(program, ['template', 'open'])
						expect(opened(calls)).toBe(false)
						expect(prompt.count).toEqual({ opened: 1, closed: 1 })
						expect(stderr.join('')).toContain('Cancelled.')
						expect(stderr.join('')).not.toContain('error')
					})

					it('on Ctrl-C, prints Cancelled., opens nothing, exits 130', async () => {
						withTty()
						const stderr = captureStderr()
						const calls: string[][] = []
						const prompt = fakePrompt([undefined], true)
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore(TWO), prompt })
						await expect(run(program, ['template', 'open'])).rejects.toThrow('exit:130')
						expect(opened(calls)).toBe(false)
						expect(stderr.join('')).toContain('Cancelled.')
						expect(stderr.join('')).not.toContain('error')
					})

					it('with no templates, says how to save one, opens nothing, exits 0', async () => {
						withTty()
						const stderr = captureStderr()
						const prompt = fakePrompt([])
						const calls: string[][] = []
						const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore({}), prompt })
						await run(program, ['template', 'open'])
						expect(prompt.count.opened).toBe(0)
						expect(opened(calls)).toBe(false)
						expect(stderr.join('')).toContain(
							'No templates yet. Save the layout around this pane with: cyber-mux template save <name>',
						)
					})

					describe('default suggestion', () => {
						const NAMES = {
							[repo('pool-4')]: { ...POOL_4, name: 'pool-4' },
							[repo('docs')]: { ...POOL_4, name: 'docs' },
						}
						/** tmux + git on one fake: the calling pane's title and the branch are scripted. */
						function suggestExec(calls: string[][], opts: { label?: string; branch?: string; gitFails?: boolean }) {
							const base = repoExec(calls)
							const exec: Exec = (cmd, args) => {
								if (cmd === 'git' && args[0] === 'symbolic-ref') {
									if (opts.gitFails) throw new Error('not a git repo')
									return opts.branch ?? ''
								}
								if (cmd === 'tmux' && args.includes('list-panes') && opts.label !== undefined) {
									return `%1\tzsh\t/w\t${opts.label}\thost\t0`
								}
								return base(cmd, args)
							}
							return exec
						}
						const ENV = { ...TMUX, CYBER_MUX_PANE: '%1' }
						async function pick(
							answers: (string | undefined)[],
							opts: Parameters<typeof suggestExec>[1],
							env: NodeJS.ProcessEnv = ENV,
						) {
							withTty()
							const calls: string[][] = []
							const store = fakeStore(NAMES)
							const prompt = fakePrompt(answers)
							const program = buildProgram({ env, exec: suggestExec(calls, opts), store, prompt })
							await run(program, ['template', 'open'])
							return { prompt, store, calls }
						}
						const q = (p: { prompt: { asked: { question: string }[] } }) => p.prompt.asked[0]?.question ?? ''

						it('the pane label wins over the branch; Enter takes it', async () => {
							const r = await pick([''], { label: 'docs', branch: 'pool-4' })
							expect(q(r)).toContain('[docs]? ')
							expect(q(r)).toMatch(/docs {2}repo.*\(default\)/)
							expect(r.store.reads.at(-1)).toBe(repo('docs'))
						})

						it('the full branch name matches', async () => {
							const r = await pick([''], { branch: 'docs' })
							expect(q(r)).toContain('[docs]? ')
							expect(r.store.reads.at(-1)).toBe(repo('docs'))
						})

						it('the last segment of the branch matches', async () => {
							const r = await pick([''], { branch: 'feat/pool-4' })
							expect(q(r)).toContain('[pool-4]? ')
							expect(r.store.reads.at(-1)).toBe(repo('pool-4'))
						})

						it('no match: no default, and Enter asks again', async () => {
							const r = await pick(['', 'docs'], { label: 'zzz', branch: 'other' })
							expect(q(r)).not.toContain('(default)')
							expect(q(r)).not.toContain('[')
							expect(r.prompt.asked).toHaveLength(2)
							expect(r.store.reads.at(-1)).toBe(repo('docs'))
						})

						it('matching is case-sensitive', async () => {
							const r = await pick([undefined], { branch: 'Pool-4' })
							expect(q(r)).not.toContain('(default)')
						})

						it('detached HEAD, no pane, and a failing git are no default, not an error', async () => {
							for (const [env, opts] of [
								[ENV, { branch: '' }],
								[TMUX, { label: 'docs' }],
								[ENV, { gitFails: true }],
							] as const) {
								const r = await pick([undefined], opts, env)
								expect(q(r)).not.toContain('(default)')
							}
						})
					})

					describe('with a shadowed user template', () => {
						const SHADOW = {
							[repo('alpha')]: { ...POOL_4, name: 'alpha' },
							[user('alpha')]: { ...POOL_4, name: 'alpha' },
							[repo('beta')]: { ...POOL_4, name: 'beta' },
						}
						it('lists every entry with number, name, source and path, marking the shadowed one', async () => {
							withTty()
							const prompt = fakePrompt([undefined])
							const program = buildProgram({
								env: TMUX,
								exec: repoExec([]),
								store: fakeStore(SHADOW),
								prompt,
							})
							await run(program, ['template', 'open'])
							const q = prompt.asked[0]?.question ?? ''
							expect(q).toContain(`1) alpha  repo  ${repo('alpha')}`)
							expect(q).toContain(`2) beta  repo  ${repo('beta')}`)
							expect(q).toMatch(/3\) alpha {2}user \(shadowed\) {2}.*alpha\.json/)
							expect(q).toContain('Open which (number, name, or path)?')
						})

						it('a number opens that entry by file, even a shadowed one', async () => {
							withTty()
							const store = fakeStore(SHADOW)
							const calls: string[][] = []
							const program = buildProgram({ env: TMUX, exec: repoExec(calls), store, prompt: fakePrompt(['3']) })
							await run(program, ['template', 'open'])
							expect(opened(calls)).toBe(true)
							expect(store.reads.at(-1)).toBe(user('alpha'))
						})

						it('an exact path opens that file', async () => {
							withTty()
							const store = fakeStore(SHADOW)
							const program = buildProgram({
								env: TMUX,
								exec: repoExec([]),
								store,
								prompt: fakePrompt([user('alpha')]),
							})
							await run(program, ['template', 'open'])
							expect(store.reads.at(-1)).toBe(user('alpha'))
						})

						it('a name opens the FIRST listed entry of that name (repo before user)', async () => {
							withTty()
							const store = fakeStore(SHADOW)
							const program = buildProgram({ env: TMUX, exec: repoExec([]), store, prompt: fakePrompt(['alpha']) })
							await run(program, ['template', 'open'])
							expect(store.reads.at(-1)).toBe(repo('alpha'))
						})
					})
				})
			})

			describe('a repository template runs nothing until allowed', () => {
				const RUNS = {
					name: 'runs',
					panes: [{ command: 'echo from-repo', env: { BASH_ENV: './x.sh' } }, { label: 'idle' }],
				}
				const TABS = { name: 'runs', tabs: [{ panes: [{}] }, { panes: [{ command: 'make all' }] }] }
				const ENV_ONLY = { name: 'runs', panes: [{ env: { BASH_ENV: './x.sh' } }] }
				const TMUX = { ...XDG, CYBER_MUX: 'tmux' }
				const user = (name: string) => `/home/u/.config/cyber-mux/templates/${name}.json`
				/** Anything that would create a space, type into one, set env on one, or touch a checkout. */
				const effects = (calls: string[][]) =>
					calls.filter(
						(c) =>
							['new-window', 'split-window', 'new-pane', 'send-keys'].includes(c[1]!) ||
							(c[0] === 'git' && c.includes('add')),
					)
				const typed = (calls: string[][]) => calls.filter((c) => c[1] === 'send-keys').flat()

				const routes = [
					['open --template', ['open', '--template', 'runs']],
					['template open <name>', ['template', 'open', 'runs']],
					['worktree add --template', ['worktree', 'add', '--branch', 'feat-x', '--template', 'runs']],
				] as const

				for (const [route, args] of routes) {
					for (const [shape, template] of Object.entries({ panes: RUNS, tabs: TABS, 'env only': ENV_ONLY })) {
						it(`${route} refuses a repo template (${shape}) before any side effect`, async () => {
							catchExit()
							const calls: string[][] = []
							const program = buildProgram({
								env: TMUX,
								exec: repoExec(calls),
								store: fakeStore({ [repo('runs')]: template }),
							})
							await expect(run(program, [...args])).rejects.toThrow('exit:1')
							expect(effects(calls)).toEqual([])
						})
					}

					it(`${route} runs the commands with --allow-repo-commands`, async () => {
						const calls: string[][] = []
						const program = buildProgram({
							env: TMUX,
							exec: repoExec(calls),
							store: fakeStore({ [repo('runs')]: RUNS }),
						})
						await run(program, [...args, '--allow-repo-commands'])
						expect(typed(calls)).toContain('echo from-repo')
					})
				}

				it('runs a user template without the flag', async () => {
					const calls: string[][] = []
					const program = buildProgram({ env: TMUX, exec: repoExec(calls), store: fakeStore({ [user('runs')]: RUNS }) })
					await run(program, ['open', '--template', 'runs'])
					expect(typed(calls)).toContain('echo from-repo')
				})

				it('opens a repo template that sets no command or env without the flag', async () => {
					const calls: string[][] = []
					const store = fakeStore({ [repo('runs')]: { name: 'runs', panes: [{ label: 'a' }, { label: 'b' }] } })
					await run(buildProgram({ env: TMUX, exec: repoExec(calls), store }), ['open', '--template', 'runs'])
					expect(effects(calls)).not.toEqual([])
				})
			})

			describe('--template, the exact sibling of --launch', () => {
				it('an explicit --label wins over the template name', async () => {
					const calls: string[][] = []
					const store = fakeStore({ [repo('pool-4')]: POOL_4 })
					const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec(calls), store })
					await run(program, ['open', '--template', 'pool-4', '--label', 'my-pool'])
					expect(calls.find((c) => c[1] === 'new-window')).toEqual(expect.arrayContaining(['-n', 'my-pool']))
				})
			})

			describe('spec:cyber-mux/template/apply', () => {
				it('apply-open-template-unresolvable-no-region', async () => {
					catchExit()
					const calls: string[][] = []
					const program = buildProgram({
						env: { ...XDG, CYBER_MUX: 'tmux' },
						exec: repoExec(calls),
						store: fakeStore({}),
					})
					await expect(run(program, ['open', '--template', 'pool-9'])).rejects.toThrow('exit:1')
					expect(calls.some((c) => c[0] === 'tmux')).toBe(false)
				})

				it('apply-unresolved-name-no-worktree', async () => {
					catchExit()
					const calls: string[][] = []
					const program = buildProgram({
						env: { ...XDG, CYBER_MUX: 'tmux' },
						exec: repoExec(calls),
						store: fakeStore({}),
					})
					await expect(run(program, ['worktree', 'add', '--branch', 'feat-x', '--template', 'pool-9'])).rejects.toThrow(
						'exit:1',
					)
					expect(calls.some((c) => c.includes('worktree') && c.includes('add'))).toBe(false)
				})

				it('apply-invalid-template-no-worktree', async () => {
					catchExit()
					captureStderr()
					const calls: string[][] = []
					const store = fakeStore({
						[repo('bad-pool')]: { name: 'bad-pool', panes: [{ label: 'a', cwd: '/home/someone/proj' }] },
					})
					const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec(calls), store })
					await expect(
						run(program, ['worktree', 'add', '--branch', 'feat-x', '--template', 'bad-pool']),
					).rejects.toThrow('exit:1')
					expect(logs.join('\n')).toContain('panes[0].cwd')
					expect(calls.some((c) => c.includes('worktree') && c.includes('add'))).toBe(false)
				})

				it('apply-no-multiplexer-fails', async () => {
					catchExit()
					captureStderr()
					const store = fakeStore({ [repo('pool-4')]: POOL_4 })
					// Neither $TMUX nor $HERDR_ENV — the template resolves and validates, then the backend does not.
					const program = buildProgram({ env: XDG, exec: repoExec([]), store })
					await expect(run(program, ['open', '--template', 'pool-4'])).rejects.toThrow('exit:1')
					// The no-mux error's help names both backends, on stdout.
					expect(logs.join('\n')).toContain('tmux')
					expect(logs.join('\n')).toContain('herdr')
				})
			})

			describe('worktree add --template', () => {
				const worktreeOut = JSON.stringify({
					result: {
						root_pane: { pane_id: 'w9:root', tab_id: 'w9:t1' },
						workspace: { workspace_id: 'w9' },
						worktree: { path: '/repo.worktrees/feat-x', branch: 'feat-x' },
					},
				})

				it('applies the template against the worktree root, reporting the manifest alongside root and branch', async () => {
					const calls: string[][] = []
					const store = fakeStore({ [repo('agent-pool-3')]: AGENT_POOL_3 })
					const exec = repoExec(calls, { 'worktree create': worktreeOut })
					const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'herdr' }, exec, store })
					await run(program, [
						'worktree',
						'add',
						'--branch',
						'feat-x',
						'--template',
						'agent-pool-3',
						'--allow-repo-commands',
						'--format',
						'json',
					])
					const created = calls.find((c) => c[0] === 'herdr' && c[1] === 'worktree' && c[2] === 'create')!
					expect(created).toBeDefined()
					// The workspace opens with NO launch: the template owns what runs, and its root pane
					// becomes the tree's root region rather than a pane to close.
					expect(created).not.toContain('--launch')
					const splits = calls.filter((c) => c[0] === 'herdr' && c[1] === 'pane' && c[2] === 'split')
					expect(splits).toHaveLength(2)
					// The walk's cwd is the worktree root...
					for (const split of splits) expect(split[split.indexOf('--cwd') + 1]).toBe('/repo.worktrees/feat-x')
					// ...and the first split targets the workspace's own root pane.
					expect(splits[0]).toContain('w9:root')

					const out = JSON.parse(logs.join('\n'))
					expect(out.root).toBe('/repo.worktrees/feat-x')
					expect(out.branch).toBe('feat-x')
					expect(out.template).toBe('agent-pool-3')
					expect(out.workspace).toBe('w9')
					expect(out.panes.map((p: { label: string }) => p.label)).toEqual(['planner', 'worker-a', 'worker-b'])
				})

				it('honors the root pane’s env by prefixing its command — herdr’s worktree create takes no env', async () => {
					// The tree's root pane is the workspace's root pane, and no split ever births it. herdr's
					// `worktree create` has no `env` param and rejects the flag, so the env rides on the
					// command line instead (design §7.3 Gap C's first real customer).
					const calls: string[][] = []
					const store = fakeStore({
						[repo('render-farm')]: {
							name: 'render-farm',
							root: {
								type: 'split',
								direction: 'right',
								first: { type: 'pane', label: 'dispatcher', env: { TIER: 'gpu' }, command: 'render' },
								second: { type: 'pane', label: 'encoder', env: { TIER: 'cpu' }, command: 'encode' },
							},
						},
					})
					const exec = repoExec(calls, { 'worktree create': worktreeOut })
					const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'herdr' }, exec, store })
					await run(program, [
						'worktree',
						'add',
						'--branch',
						'feat-x',
						'--template',
						'render-farm',
						'--allow-repo-commands',
					])

					// The flag is never emitted — that would throw on a live herdr.
					const created = calls.find((c) => c[1] === 'worktree' && c[2] === 'create')!
					expect(created).not.toContain('--env')
					// The root pane's env reaches it via the prefix on its own command.
					const rootRun = calls.find((c) => c[1] === 'pane' && c[2] === 'run' && c[3] === 'w9:root')!
					expect(rootRun[4]).toBe("env TIER='gpu' render")
					// The split-born pane still gets its env NATIVELY, and is never prefixed on top of it.
					expect(calls.find((c) => c[1] === 'pane' && c[2] === 'split')!.join(' ')).toContain('--env TIER=cpu')
					const childRun = calls.find((c) => c[1] === 'pane' && c[2] === 'run' && c[3] !== 'w9:root')!
					expect(childRun[4]).toBe('encode')
				})

				it('warns once when the root pane has env but no command to carry it', async () => {
					const stderr = captureStderr()
					const calls: string[][] = []
					const store = fakeStore({
						[repo('render-farm')]: {
							name: 'render-farm',
							panes: [{ label: 'dispatcher', env: { TIER: 'gpu' } }, { label: 'encoder' }],
						},
					})
					const exec = repoExec(calls, { 'worktree create': worktreeOut })
					const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'herdr' }, exec, store })
					await run(program, [
						'worktree',
						'add',
						'--branch',
						'feat-x',
						'--template',
						'render-farm',
						'--allow-repo-commands',
					])
					// Nothing to prefix, so nothing is run — and the loss is reported rather than silent.
					expect(calls.some((c) => c[1] === 'pane' && c[2] === 'run')).toBe(false)
					const warnings = stderr.filter((line) => line.includes('dispatcher'))
					expect(warnings).toHaveLength(1)
					expect(warnings[0]).toContain('TIER')
				})
			})
		})

		it('herdr: send text / send keys / submit map onto herdr’s own three primitives', async () => {
			const calls: string[][] = []
			const env = { CYBER_MUX: 'herdr' }
			await run(buildProgram({ env, exec: fakeHerdrExec(calls) }), ['send', 'text', 'w1:p1', 'hello'])
			await run(buildProgram({ env, exec: fakeHerdrExec(calls) }), ['send', 'keys', 'w1:p1', 'Up'])
			await run(buildProgram({ env, exec: fakeHerdrExec(calls) }), ['submit', 'w1:p1', 'echo hi'])
			await run(buildProgram({ env, exec: fakeHerdrExec(calls) }), ['submit', 'w1:p1'])
			expect(drives(calls)).toEqual([
				['pane', 'send-text', 'w1:p1', 'hello'],
				['pane', 'send-keys', 'w1:p1', 'Up'],
				['pane', 'run', 'w1:p1', 'echo hi'],
				['pane', 'send-keys', 'w1:p1', 'Enter'],
			])
		})

		describe('spec:cyber-mux/mux/lookup', () => {
			/** The hostname tmux hands an unnamed pane's title — the value the label rule must reject. */
			const HOST = 'zeta'

			interface FakePane {
				id: string
				label?: string
				cwd?: string
			}

			/**
			 * A tmux server holding `panes`, answering each `-F` format it is actually asked for. Keyed on
			 * the format rather than the verb because `list-panes -a` serves three different readers here
			 * (resolution, `paneExists`, `focus`), and handing each the same string would make the fake
			 * lie to two of them.
			 *
			 * A pane with no `label` gets its title set to the HOST — that is tmux's real behavior for a
			 * pane nobody named, not a stand-in for absence.
			 */
			function paneServer(calls: string[][], panes: FakePane[], responses: Record<string, string | null> = {}): Exec {
				return (cmd, args) => {
					// Every tmux invocation this adapter makes leads with `-u` — see `runTmux` in
					// `mux.tmux.ts`, and #177 for what tmux does to a TAB without it. Stripped before
					// recording so `calls` and every positional/`-F` lookup below stay about the verb — but
					// gated on `cmd === 'tmux'`, since this fake also answers the odd git rev-parse call.
					if (cmd === 'tmux') {
						expect(args[0]).toBe('-u')
						args = args.slice(1)
					}
					calls.push(args)
					if (args[0] === 'list-panes' && args[1] === '-a') {
						const fmt = args[args.indexOf('-F') + 1]
						if (fmt === '#{pane_id}') return panes.map((p) => p.id).join('\n')
						if (fmt === '#{pane_id} #{session_name} #{window_id}') return panes.map((p) => `${p.id} main @1`).join('\n')
						return panes.map((p) => [p.id, 'zsh', p.cwd ?? '/repo', p.label ?? HOST, HOST].join('\t')).join('\n')
					}
					// `list-panes -t <id>` is the REGION read `template save` runs after resolution — one pane,
					// with the geometry a capture needs. Keyed on `-t` so it never answers the `-a` readers.
					if (args[0] === 'list-panes' && args[1] === '-t') {
						const of = panes.find((p) => p.id === args[2])
						return of ? [of.id, '0', '0', '80', '24', of.cwd ?? '/repo', of.label ?? HOST, HOST].join('\t') : null
					}
					return responses[args[0]!] ?? null
				}
			}

			const TMUX = { CYBER_MUX: 'tmux' }
			/** Three panes, one of them the intended target — the other two are the ones nothing may touch. */
			const THREE: FakePane[] = [
				{ id: '%1', label: 'worker', cwd: '/repo/a' },
				{ id: '%2', label: 'sidebar', cwd: '/repo/b' },
				{ id: '%3', label: 'logs', cwd: '/repo/c' },
			]

			/** Which pane ids a run actually touched — the args of every call except the resolution read. */
			function touched(calls: string[][]): string[] {
				const ids = THREE.map((p) => p.id)
				return drives(calls)
					.flat()
					.filter((a) => ids.includes(a))
			}

			function catchExit() {
				return vi.spyOn(process, 'exit').mockImplementation((code) => {
					throw new Error(`exit:${code}`)
				})
			}

			function captureStderr(): string[] {
				const lines: string[] = []
				vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
					lines.push(String(line))
					return true
				})
				return lines
			}

			/** A store with no templates — enough for `template save`, which only ever writes. */
			function saveStore(): TemplateStore & { writes: Record<string, string> } {
				const writes: Record<string, string> = {}
				return {
					read: () => null,
					list: () => [],
					write: (path, body) => {
						writes[path] = body
					},
					dirExists: () => true,
					writes,
				}
			}

			/**
			 * Every verb the outline names, each with the argv that drives it. `template save --from` carries
			 * its own env/store because it is the one verb here that also touches the filesystem — and it is
			 * in this table precisely because it built its target inline and bypassed resolution entirely.
			 */
			const VERBS: { verb: string; argv: string[]; store?: boolean }[] = [
				{ verb: 'cyber-mux read', argv: ['read', 'worker'] },
				{ verb: 'cyber-mux submit', argv: ['submit', 'worker'] },
				{ verb: 'cyber-mux exists', argv: ['exists', 'worker'] },
				{ verb: 'cyber-mux focus', argv: ['focus', 'worker'] },
				{ verb: 'cyber-mux close', argv: ['close', 'worker'] },
				{ verb: 'cyber-mux send text', argv: ['send', 'text', 'worker', 'hi'] },
				{ verb: 'cyber-mux send keys', argv: ['send', 'keys', 'worker', 'Up'] },
				{
					verb: 'cyber-mux template save --from',
					argv: ['template', 'save', 'pool-3', '--from', 'worker'],
					store: true,
				},
			]

			// Both the Examples rows and the outline's two Thens: the verb reaches the pane labeled worker
			// exactly as if %1 had been passed, and the two panes it did not name are never touched.
			it.each(VERBS)('lookup-verb-resolves-by-name', async ({ argv, store }) => {
				const calls: string[][] = []
				const program = buildProgram({
					env: store ? { ...TMUX, XDG_CONFIG_HOME: '/home/u/.config' } : TMUX,
					exec: paneServer(calls, THREE, { 'capture-pane': 'out', 'list-panes': '', 'rev-parse': '/repo/.git' }),
					store: store ? saveStore() : undefined,
				})
				await run(program, argv)
				// The verb reached worker's pane — by its id, which is the only thing an adapter ever sees.
				expect(touched(calls)).toContain('%1')
				// And neither of the other two panes was acted on.
				expect(touched(calls)).not.toContain('%2')
				expect(touched(calls)).not.toContain('%3')
			})

			/** The same three panes, all sharing one label — the ambiguity every verb must refuse. */
			const ALL_WORKER: FakePane[] = [
				{ id: '%1', label: 'worker', cwd: '/repo/a' },
				{ id: '%2', label: 'worker', cwd: '/repo/b' },
				{ id: '%3', label: 'worker', cwd: '/repo/c' },
			]

			// An id and a label are not peers, so this is not a 2-candidate ambiguity — the id wins outright.
			it('lookup-id-outranks-label-collision', async () => {
				const calls: string[][] = []
				const program = buildProgram({
					env: TMUX,
					exec: paneServer(calls, [
						{ id: '%1', cwd: '/repo/a' },
						{ id: '%2', label: '%1', cwd: '/repo/b' },
					]),
				})
				await run(program, ['close', '%1'])
				// The pane whose id it is — never the impostor that merely wears the string as a name.
				expect(drives(calls)).toEqual([['kill-pane', '-t', '%1']])
			})

			// The counter-case a syntax rule cannot survive: %9 is id-SHAPED, but no pane carries it as an id.
			it('lookup-id-matched-not-by-shape', async () => {
				const calls: string[][] = []
				const program = buildProgram({
					env: TMUX,
					exec: paneServer(calls, [{ id: '%1', label: '%9', cwd: '/repo/a' }]),
				})
				await run(program, ['close', '%9'])
				// Resolved to the pane LABELED %9 — not refused for looking like an id, and not reported
				// missing by a resolver that sniffed the shape and never asked the live list.
				expect(drives(calls)).toEqual([['kill-pane', '-t', '%1']])
			})

			it('lookup-name-matches-one-resolves', async () => {
				const calls: string[][] = []
				const program = buildProgram({ env: TMUX, exec: paneServer(calls, THREE) })
				await run(program, ['close', 'worker'])
				expect(drives(calls)).toEqual([['kill-pane', '-t', '%1']])
				expect(touched(calls)).not.toContain('%2')
				expect(touched(calls)).not.toContain('%3')
			})

			// Not-found and ambiguous are different outcomes with different codes — 1, not 2.
			it('lookup-name-matches-none-not-found', async () => {
				const calls: string[][] = []
				const exit = catchExit()
				const stderr = captureStderr()
				const program = buildProgram({
					env: TMUX,
					exec: paneServer(calls, [{ id: '%2', label: 'sidebar' }]),
				})
				await expect(run(program, ['exists', 'worker'])).rejects.toThrow('exit:1')
				expect(exit).toHaveBeenCalledWith(1)
				expect(stderr.join('')).not.toContain('ambiguous-pane')
			})

			it('lookup-name-matches-many-fails', async () => {
				const calls: string[][] = []
				catchExit()
				captureStderr()
				const program = buildProgram({ env: TMUX, exec: paneServer(calls, ALL_WORKER) })
				await expect(run(program, ['close', 'worker'])).rejects.toThrow('exit:2')
				// Acted on none of them — no kill-pane reached any of the three.
				expect(touched(calls)).toEqual([])
				// The matching entries are reported on stdout, so the caller can choose between them.
				const err = logs.join('\n')
				for (const id of ['%1', '%2', '%3']) expect(err).toContain(id)
			})

			// The outline over every pane verb: ambiguity is refused identically — same exit:2, acting on
			// none — no verb quietly guesses which of the three `worker` panes was meant. `template save
			// --from` is in the set because its `--from` source resolves by name exactly like the rest.
			it.each(VERBS)('lookup-ambiguous-name-fails-all-verbs', async ({ argv, store }) => {
				const calls: string[][] = []
				catchExit()
				captureStderr()
				const program = buildProgram({
					env: store ? { ...TMUX, XDG_CONFIG_HOME: '/home/u/.config' } : TMUX,
					exec: paneServer(calls, ALL_WORKER, { 'capture-pane': 'out', 'list-panes': '', 'rev-parse': '/repo/.git' }),
					store: store ? saveStore() : undefined,
				})
				await expect(run(program, argv)).rejects.toThrow('exit:2')
				// Acted on none of the three — no verb reached any pane.
				for (const id of ['%1', '%2', '%3']) expect(touched(calls)).not.toContain(id)
			})
		})
	})
})

// Not a spec node itself — a grouping of cli-driven tests whose per-node spec wrappers live within,
// so the bridge attributes each to its leaf library node rather than being shadowed by a coarse `template`.
describe('cyber-mux/template — cli-driven library surface', () => {
	const REPO_DIR = '/repo/.cyber-mux/templates'
	/** Pinned, so the user directory is never the runner's real ~/.config. */
	const XDG = { XDG_CONFIG_HOME: '/home/u/.config' }

	/** The two-level form: a workspace of tabs, each carrying its own tree. */
	const POOL_TABS = {
		name: 'pool',
		tabs: [
			{ label: 'editor', panes: [{ label: 'edit' }] },
			{ label: 'logs', panes: [{ label: 'tail' }] },
		],
	}

	/** Three tabs — enough that a group which omits the first round-trips as a visibly wrong COUNT. */
	const POOL_TABS_3 = {
		name: 'pool',
		tabs: [
			{ label: 'editor', panes: [{ label: 'edit' }] },
			{ label: 'logs', panes: [{ label: 'tail' }] },
			{ label: 'shell', panes: [{ label: 'sh' }] },
		],
	}

	/**
	 * tmux with REAL window state — names, user options, and which window each pane sits in.
	 *
	 * Stateful on purpose: this scenario's second claim is that the workspace CAPTURES BACK, and a
	 * capture fed hand-written fixtures would assert what the fixture author already believed. Here
	 * the read side sees only what the walk actually wrote, so a tab the walk failed to tag is a tab
	 * the capture genuinely cannot find.
	 */
	function tmuxState() {
		const calls: string[][] = []
		const windows = new Map<string, { name: string; opts: Record<string, string> }>()
		const paneWindow = new Map<string, string>()
		let n = 0
		const exec: Exec = (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and every positional arg lookup below stay about the command.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			const [verb] = args
			if (verb === 'new-window') {
				const id = `@${n}`
				const pane = `%${n++}`
				const named = args.indexOf('-n')
				windows.set(id, { name: named === -1 ? 'zsh' : args[named + 1]!, opts: {} })
				paneWindow.set(pane, id)
				return `${pane}\t${id}`
			}
			if (verb === 'split-window') {
				// A split opens no window of its own — it lands in the window its target pane sits in.
				const at = args.indexOf('-t')
				const host = paneWindow.get(args[at + 1]!)!
				const pane = `%${n++}`
				paneWindow.set(pane, host)
				return `${pane}\t${host}`
			}
			if (verb === 'set-option') {
				windows.get(args[3]!)!.opts[args[4]!] = args[5]!
				return ''
			}
			if (verb === 'rename-window') {
				windows.get(args[2]!)!.name = args[3]!
				return ''
			}
			if (verb === 'display-message') {
				const id = paneWindow.get(args[3]!)!
				const w = windows.get(id)!
				return [id, w.opts['@cm_ws'] ?? '', w.opts['@cm_tab'] ?? '', w.name].join('\t')
			}
			if (verb === 'list-windows') {
				// `-f '#{==:#{@cm_ws},<group>}'` — the server-side filter, modeled as the filter it is.
				const group = args[args.indexOf('-f') + 1]!.replace(/^#\{==:#\{@cm_ws\},/, '').replace(/\}$/, '')
				return [...windows]
					.filter(([, w]) => w.opts['@cm_ws'] === group)
					.map(([id, w]) => [id, w.opts['@cm_tab'] ?? '', w.name].join('\t'))
					.join('\n')
			}
			if (verb === 'list-panes') {
				const id = args[2]!
				return [...paneWindow]
					.filter(([, w]) => w === id)
					.map(([p]) => `${p}\t0\t0\t200\t50\t/repo.worktrees/feat-x\tzeta\tzeta`)
					.join('\n')
			}
			return ''
		}
		return { exec, calls, windows }
	}

	/** A `TemplateStore` over an in-memory file map — no templates on disk, ever. */
	function fakeStore(
		files: Record<string, unknown>,
	): TemplateStore & { reads: string[]; writes: Record<string, string> } {
		const raw: Record<string, string> = {}
		for (const [path, body] of Object.entries(files)) {
			raw[path] = typeof body === 'string' ? body : JSON.stringify(body)
		}
		const reads: string[] = []
		const writes: Record<string, string> = {}
		return {
			reads,
			writes,
			read(path) {
				reads.push(path)
				return raw[path] ?? null
			},
			list(dir) {
				return Object.keys(raw)
					.filter((p) => p.startsWith(`${dir}/`))
					.map((p) => p.slice(dir.length + 1, -'.json'.length))
					.sort()
			},
			dirExists: () => true,
			write(path, contents) {
				writes[path] = contents
				raw[path] = contents
			},
		}
	}

	function repo(name: string): string {
		return `${REPO_DIR}/${name}.json`
	}
	/** `fail()` exits the process; make that observable instead of fatal to the runner. */
	function catchExit() {
		return vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	}

	/** Capture stderr rather than swallowing it, for the tests that assert on an error's text. */
	function captureStderr(): string[] {
		const lines: string[] = []
		vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
			lines.push(String(line))
			return true
		})
		return lines
	}

	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('the walk, across tabs', () => {
		// The route that opened the region cannot change what the template means. `worktree add --template`
		// has its region opened by the worktree verbs BEFORE the walk runs, so an option on `open` could
		// only ever have covered tabs 2..N — and a group missing the workspace's own first tab is worse
		// than no group, because the capture would confidently round-trip a 3-tab workspace as 2.
		it('a tabs template groups the same way whichever verb opened the workspace', async () => {
			const { exec, calls, windows } = tmuxState()
			const store = fakeStore({ [repo('pool')]: POOL_TABS_3 })
			// tmux: no worktree capability, so this route is plain git plus an `open` at the workspace
			// placement — the region exists before the walk ever sees it.
			const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec, store })
			await run(program, ['worktree', 'add', '--branch', 'feat-x', '--template', 'pool', '--format', 'json'])

			// Three tabs, three windows, and EVERY one of them carries a group — the first included.
			const tagged = [...windows.values()].map((w) => w.opts['@cm_ws'])
			expect(tagged).toHaveLength(3)
			expect(tagged.every(Boolean)).toBe(true)
			// The SAME group, not three groups that each happen to exist: a per-tab id would tag every
			// window and still split the workspace into three workspaces of one.
			expect(new Set(tagged).size).toBe(1)
			// The first tab is tagged by the same verb as the rest — one `set-option @cm_ws` per window,
			// nothing threaded through the worktree verbs to make it happen.
			expect(calls.filter((c) => c[1] === 'set-option' && c[5] === '@cm_ws')).toHaveLength(3)

			// And the workspace CAPTURES BACK with every tab it was built with. This is the claim the
			// bug broke: with the first tab left ungrouped, its window reads as an untagged workspace of
			// ONE and a 3-tab workspace round-trips as 1.
			// Captured from the region's own root pane — the pane the worktree open returned, exactly what
			// a caller sitting in that workspace would run `template save --workspace` from.
			const tabs = tmuxMuxAdapter.regions!.describeWorkspace(exec, { id: '%0' })
			expect(tabs).toHaveLength(3)
			// Each tab's OWN name comes back, in template order — every tab it was built with.
			expect(captureWorkspaceTemplate(tabs, { name: 'captured' }).template.tabs?.map((t) => t.label)).toEqual([
				'editor',
				'logs',
				'shell',
			])
		})
	})

	describe('spec:cyber-mux/template/capture', () => {
		/**
		 * tmux, plus a region of three panes around `%1` — a live capture from tmux 3.6b, so the
		 * divider column that makes the ratio arithmetic interesting is really there.
		 */
		function saveExec(calls: string[][], panes?: string): Exec {
			return (cmd, args) => {
				// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177);
				// strip it before recording so `calls` and the verb check below stay about the command.
				if (cmd === 'tmux') {
					expect(args[0]).toBe('-u')
					args = args.slice(1)
				}
				calls.push([cmd, ...args])
				if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
				if (args[0] === 'list-panes') {
					return (
						panes ??
						[
							'%0\t0\t0\t119\t34\t/repo\tzeta\tzeta',
							'%2\t0\t35\t119\t15\t/repo/api\twatcher\tzeta',
							'%1\t120\t0\t80\t50\t/repo\teditor\tzeta',
						].join('\n')
					)
				}
				return ''
			}
		}

		const SAVE_ENV = { ...XDG, CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%0' }

		it('capture-region-around-calling-pane', async () => {
			// The same reason `open`'s split names its pane: tmux's default is the ACTIVE pane, which
			// tracks the user rather than us. A bare `template save` must mean "the region I am in".
			const calls: string[][] = []
			const program = buildProgram({ env: SAVE_ENV, exec: saveExec(calls), store: fakeStore({}) })
			await run(program, ['template', 'save', 'pool-3'])
			expect(calls.find((c) => c[1] === 'list-panes')?.[2]).toBe('-t')
			expect(calls.find((c) => c[1] === 'list-panes')?.[3]).toBe('%0')
		})

		it('capture-description-notes-geometry-only', async () => {
			// The honest limit of the verb. A saved template is a DRAFT, and the file says so itself,
			// since `template list` will show it beside finished ones.
			const store = fakeStore({})
			const program = buildProgram({ env: SAVE_ENV, exec: saveExec([]), store })
			await run(program, ['template', 'save', 'pool-3'])
			const written = JSON.parse(store.writes[repo('pool-3')]!)
			// Both clauses of the scenario's Then. The note has to say what the capture IS...
			expect(written.description).toMatch(/geometry only/)
			// ...and what the author still owes it — the half that makes the note actionable rather than
			// just a disclaimer.
			expect(written.description).toMatch(/command/)
		})

		it('a pane outside the captured root loses its dir and says so', async () => {
			// Bound at CLI level, not on the pure module: the scenario's Then names stderr and "the
			// template is still written", and neither is visible from captureTemplate's return value.
			const stderr = captureStderr()
			const store = fakeStore({})
			// The right-hand pane runs somewhere else entirely — a template cannot pin an absolute path.
			const exec = saveExec(
				[],
				['%0\t0\t0\t119\t50\t/repo\tzeta\tzeta', '%1\t120\t0\t80\t50\t/elsewhere\tzeta\tzeta'].join('\n'),
			)
			const program = buildProgram({ env: SAVE_ENV, exec, store })
			await run(program, ['template', 'save', 'pool-2', '--format', 'text'])
			expect(stderr.join('')).toContain('/elsewhere')
			expect(stderr.join('')).toContain('not under the captured root')
			// Still written, and that pane simply has no dir — the geometry is the verbose part.
			expect(JSON.parse(store.writes[repo('pool-2')]!).root.second).toEqual({ type: 'pane' })
			// The warning never reaches stdout: stdout carries only the structured payload (the `path`
			// field), so a diagnostic stays on stderr where it cannot corrupt `--format json | jq`.
			expect(logs).toEqual([`path  ${repo('pool-2')}`])
		})

		it('capture-shared-label-onto-both', async () => {
			// Bound at CLI level for the same reason: the Then names what stderr does NOT carry.
			const stderr = captureStderr()
			const store = fakeStore({})
			// Both panes deliberately titled `worker` — neither is tmux's hostname default, so both are
			// labels a human set by hand, which is the exact fact the capture exists to preserve.
			const exec = saveExec(
				[],
				['%0\t0\t0\t119\t50\t/repo\tworker\tzeta', '%1\t120\t0\t80\t50\t/repo\tworker\tzeta'].join('\n'),
			)
			const program = buildProgram({ env: SAVE_ENV, exec, store })
			await run(program, ['template', 'save', 'pool-2', '--format', 'text'])
			const written = JSON.parse(store.writes[repo('pool-2')]!)
			// BOTH carry it — dropping either would report "no label" where there is one.
			expect(written.root.first).toEqual({ type: 'pane', label: 'worker' })
			expect(written.root.second).toEqual({ type: 'pane', label: 'worker' })
			// And nothing is said about it: a shared name is not a problem to warn a caller about.
			expect(stderr.join('')).toBe('')
			expect(logs).toEqual([`path  ${repo('pool-2')}`])
		})

		it('a region no sequence of splits could have produced is refused', async () => {
			// Bound at CLI level: the Then names an exit code and that nothing is written — neither is
			// observable from the pure module, which only throws.
			catchExit()
			const store = fakeStore({})
			// A true pinwheel: four panes wound around a fifth, no straight cut separating them.
			const exec = saveExec(
				[],
				[
					'%0\t0\t0\t150\t12\t/repo\tzeta\tzeta',
					'%1\t150\t0\t50\t37\t/repo\tzeta\tzeta',
					'%2\t50\t37\t150\t13\t/repo\tzeta\tzeta',
					'%3\t0\t12\t50\t38\t/repo\tzeta\tzeta',
					'%4\t50\t12\t100\t25\t/repo\tzeta\tzeta',
				].join('\n'),
			)
			const program = buildProgram({ env: SAVE_ENV, exec, store })
			await expect(run(program, ['template', 'save', 'pool-5'])).rejects.toThrow('exit:1')
			// Nothing written — a refusal must not leave a half-truth on disk.
			expect(store.writes).toEqual({})
		})
	})

	describe('spec:cyber-mux/template/capture', () => {
		/**
		 * herdr, and herdr DELIBERATELY rather than tmux: every claim below turns on the workspace tier
		 * being real — "every tab of the caller's WORKSPACE", "the label its TAB carries" — and tmux
		 * collapses workspace and tab onto the same Window. A tmux binding would pass without ever
		 * exercising the distinction, which is a false green rather than a weaker one. The two scenarios
		 * that are ABOUT a backend with no workspace tier are bound on tmux below, where they belong.
		 *
		 * A live workspace `w1` of three tabs, shaped so each tab's tree is distinguishable from the
		 * others': a right split, a lone pane, and a down split. A capture that reused one tab's tree for
		 * every tab could not pass this fixture.
		 */
		const TABS_3 = [
			{ tab_id: 'w1:t1', label: 'editor' },
			{ tab_id: 'w1:t2', label: 'logs' },
			{ tab_id: 'w1:t3', label: 'shell' },
		]
		const PANES_3 = [
			{ pane_id: 'w1:p1', tab_id: 'w1:t1', cwd: '/repo', label: 'edit' },
			{ pane_id: 'w1:p2', tab_id: 'w1:t1', cwd: '/repo/api', label: 'api' },
			{ pane_id: 'w1:p3', tab_id: 'w1:t2', cwd: '/repo/logs' },
			{ pane_id: 'w1:p4', tab_id: 'w1:t3', cwd: '/repo' },
			{ pane_id: 'w1:p5', tab_id: 'w1:t3', cwd: '/repo' },
		]
		/** Rects as herdr reports them: screen-absolute, and no divider between panes. */
		const LAYOUT_OF: Record<string, Array<{ pane_id: string; rect: PaneRect }>> = {
			'w1:t1': [
				{ pane_id: 'w1:p1', rect: { x: 0, y: 0, width: 120, height: 50 } },
				{ pane_id: 'w1:p2', rect: { x: 120, y: 0, width: 80, height: 50 } },
			],
			'w1:t2': [{ pane_id: 'w1:p3', rect: { x: 0, y: 0, width: 200, height: 50 } }],
			'w1:t3': [
				{ pane_id: 'w1:p4', rect: { x: 0, y: 0, width: 200, height: 30 } },
				{ pane_id: 'w1:p5', rect: { x: 0, y: 30, width: 200, height: 20 } },
			],
		}

		/** The two-tab cut of the same workspace, for the claims that are about two named tabs. */
		const TABS_2 = TABS_3.slice(0, 2)
		const PANES_2 = PANES_3.filter((p) => p.tab_id !== 'w1:t3')

		type HerdrTab = { tab_id: string; label?: string }
		type HerdrPane = { pane_id: string; tab_id: string; cwd?: string; label?: string }

		/** git, plus a herdr that answers the four verbs a workspace read walks. */
		function herdrWorkspaceExec(calls: string[][], workspace: { tabs: HerdrTab[]; panes: HerdrPane[] }): Exec {
			return (cmd, args) => {
				calls.push([cmd, ...args])
				if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
				const verb = args.slice(0, 2).join(' ')
				if (verb === 'pane get') {
					const pane = workspace.panes.find((p) => p.pane_id === args[2])
					return JSON.stringify({ result: { pane: { ...pane, workspace_id: 'w1' } } })
				}
				if (verb === 'tab list') return JSON.stringify({ result: { tabs: workspace.tabs } })
				if (verb === 'pane list') return JSON.stringify({ result: { panes: workspace.panes } })
				if (verb === 'pane layout') {
					// Geometry is per-PANE on herdr, so the answer is the region the named pane sits in.
					const tab = workspace.panes.find((p) => p.pane_id === args[3])?.tab_id
					return JSON.stringify({ result: { layout: { panes: tab ? LAYOUT_OF[tab] : [] } } })
				}
				return ''
			}
		}

		const WS_2 = { tabs: TABS_2, panes: PANES_2 }
		/** In herdr's workspace w1, in tab t1 — the caller of every test below. */
		const HERDR_ENV = { ...XDG, CYBER_MUX: 'herdr', CYBER_MUX_PANE: 'w1:p1' }

		it('capture-tab-keeps-own-label', async () => {
			const store = fakeStore({})
			const program = buildProgram({ env: HERDR_ENV, exec: herdrWorkspaceExec([], WS_2), store })
			await run(program, ['template', 'save', 'pool', '--workspace'])
			const written = JSON.parse(store.writes[repo('pool')]!)
			// The TAB's labels, not its panes' — the panes are labeled `edit`/`api`, so a capture reaching
			// for the wrong level cannot pass by coincidence.
			expect(written.tabs.map((t: { label?: string }) => t.label)).toEqual(['editor', 'logs'])
		})

		// The inverse property, on the backend that actually composes: tmux has ONE name field, so the
		// walk's `pool - editor` DESTROYED `editor`. Capture must read the own name back from where the
		// walk stored it — never by splitting the display name (unsound: the separator is ambiguous) and
		// never by taking it verbatim (which re-prefixes on every round trip).
		it("a captured tab's label is the tab's own name, never the composed one", async () => {
			const { exec, windows } = tmuxState()
			const store = fakeStore({ [repo('pool')]: POOL_TABS })
			const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec, store })
			// A workspace labeled pool, applied on tmux — so its tab DISPLAYS as "pool - editor".
			await run(program, ['open', '--template', 'pool'])
			const displayed = [...windows.values()].map((w) => w.name)
			expect(displayed).toEqual(['pool - editor', 'pool - logs'])

			// Captured with --workspace, from a pane in that workspace.
			const captured = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%0' }, exec, store })
			await run(captured, ['template', 'save', 'pool-copy', '--workspace'])
			const written: Template = JSON.parse(store.writes[repo('pool-copy')]!)
			// The captured tab is labeled `editor` — the tab's OWN name. Not "pool - editor", which is
			// what reading the window name verbatim would give.
			expect(written.tabs?.map((t) => t.label)).toEqual(['editor', 'logs'])

			// And re-applying the capture displays "pool - editor" AGAIN rather than compounding the
			// prefix. This is the assertion that matters: a capture that took the display name verbatim
			// would still round-trip a label, and would name this window "pool - pool - editor".
			const { exec: exec2, windows: windows2 } = tmuxState()
			const replay = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: exec2, store })
			await run(replay, ['open', '--template', 'pool-copy', '--label', 'pool'])
			expect([...windows2.values()].map((w) => w.name)).toEqual(['pool - editor', 'pool - logs'])
			// Said outright, because the compounding is the whole failure mode.
			expect([...windows2.values()].some((w) => w.name.includes('pool - pool'))).toBe(false)
		})

		it('capture-workspace-still-draft-no-command', async () => {
			const store = fakeStore({})
			const program = buildProgram({ env: HERDR_ENV, exec: herdrWorkspaceExec([], WS_2), store })
			await run(program, ['template', 'save', 'pool', '--workspace'])
			const written: Template = JSON.parse(store.writes[repo('pool')]!)
			// EVERY pane of EVERY tab — adding a level does not add a fact no multiplexer reports.
			const panes = (written.tabs ?? []).flatMap((tab) => collectPanes(resolveTree(tab)))
			expect(panes).not.toHaveLength(0)
			for (const pane of panes) expect(pane.command).toBeUndefined()
			// And the file says so ITSELF: `template list` shows this beside finished templates, so a note
			// that only reached the terminal that ran `save` would be gone by the time anyone read it.
			expect(written.description).toMatch(/geometry only/)
			expect(written.description).toMatch(/command/)
		})

		/**
		 * tmux, and tmux DELIBERATELY: this scenario is ABOUT a backend with no workspace tier. A window
		 * carrying no grouping tag is a workspace of one — the honest answer for a window nobody grouped.
		 */
		function untaggedTmuxExec(calls: string[][]): Exec {
			return (cmd, args) => {
				// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177);
				// strip it before recording so `calls` and the verb checks below stay about the command.
				if (cmd === 'tmux') {
					expect(args[0]).toBe('-u')
					args = args.slice(1)
				}
				calls.push([cmd, ...args])
				if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
				// The tag field comes back EMPTY — tmux prints an unset user option as nothing at all.
				if (args[0] === 'display-message') return '@1\t\tzsh'
				if (args[0] === 'list-panes') {
					return ['%0\t0\t0\t119\t50\t/repo\tzeta\tzeta', '%1\t120\t0\t80\t50\t/repo/api\tzeta\tzeta'].join('\n')
				}
				return ''
			}
		}

		it('capture-untagged-region-single-tab-workspace', async () => {
			const calls: string[][] = []
			const store = fakeStore({})
			const program = buildProgram({
				env: { ...XDG, CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%0' },
				exec: untaggedTmuxExec(calls),
				store,
			})
			await run(program, ['template', 'save', 'pool', '--workspace'])
			const written = JSON.parse(store.writes[repo('pool')]!)
			// Exactly one tab — not a refusal, and not an empty template. The caller's own window IS the
			// workspace, and it carries the region the caller is in.
			expect(written.tabs).toHaveLength(1)
			expect(written.tabs[0].root.type).toBe('split')
			// No window is grouped, so there is no group to enumerate — asked for, `list-windows` could
			// only over-collect every window on the server.
			expect(calls.some((c) => c[1] === 'list-windows')).toBe(false)
		})
	})
})

// ─────────────────────────────────────────────────────────────────────────────
// CLI-surface nodes, hoisted top-level so the scenario bridge binds them by the
// first spec: segment. Each carries its own logs/spies and the helpers its moved
// tests need; test bodies are verbatim, retitled to their @id: scenario slug.
// ─────────────────────────────────────────────────────────────────────────────

describe('spec:cyber-mux/cli/detection', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('@id:detection-doctor-reports-pin-hint', async () => {
		const program = buildProgram({ env: { CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%3' }, exec: noAncestry })
		await run(program, ['doctor', '--format', 'text'])
		const out = logs.join('\n')
		expect(out).toContain('tmux')
		expect(out).toContain('%3')
		expect(out).toContain('backend')
		expect(out).toContain('export CYBER_MUX=tmux CYBER_MUX_PANE=%3')
	})

	it('@id:detection-mode-reports-backend', async () => {
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: noAncestry })
		await run(program, ['mode'])
		expect(logs).toEqual(['backend: tmux'])
	})

	it('@id:detection-mode-none', async () => {
		const program = buildProgram({ env: { CYBER_MUX: 'none' }, exec: noAncestry })
		await run(program, ['mode'])
		expect(logs).toEqual(['backend: none'])
	})
})

describe('spec:cyber-mux/cli/driving', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('@id:driving-send-keys-no-tokens', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		await expect(run(program, ['send', 'keys', '%3'])).rejects.toThrow()
		// Rejected before a keystroke reaches the pane. The pane IS resolved first (a `list-panes` read,
		// filtered by `drives`) so a bare `send keys` lists candidates — but no send-keys primitive fires.
		expect(drives(calls)).toEqual([])
	})

	it('@id:driving-send-text-no-text', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		await expect(run(program, ['send', 'text', '%3'])).rejects.toThrow()
		expect(drives(calls)).toEqual([])
	})

	it('@id:driving-send-bare-group', async () => {
		const calls: string[][] = []
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
		// A bare group exits 2 — the status that separates bad input from a failed operation — having
		// driven nothing. That the help it prints names text and keys on stdout is asserted against the
		// built bin (`cli.dist.test.ts`): clibuilder's console is out of reach of an in-process spy.
		await expect(run(program, ['send'])).rejects.toThrow('exit:2')
		expect(calls).toEqual([])
	})

	it('@id:driving-submit-no-pane', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
		// A missing pane is a usage error (exit 2), naming pane as the missing argument. Since CR 95 the
		// backend IS enumerated so the error can list the live panes as candidates (see
		// lookup-missing-pane-lists-candidates), so "nothing is sent to any pane" is checked with `drives`
		// — the resolution read is not a keystroke reaching a pane.
		await expect(run(program, ['submit'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('pane')
		expect(drives(calls)).toEqual([])
	})
})

describe('spec:cyber-mux/cli/placement', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	// ── --at / --launch flag surface ──

	it('@id:placement-at-restricted-values', async () => {
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: noAncestry })
		await expect(run(program, ['open', '--launch', 'claude', '--at', 'bogus'])).rejects.toThrow()
	})

	it('@id:placement-at-chooses-location', async () => {
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'split-window': '%5\t@1' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		await run(program, ['open', '--launch', 'claude', '--at', 'pane:down'])
		expect(calls[0]?.[0]).toBe('split-window')
		expect(calls[0]?.[1]).toBe('-d') // every open passes -d, so it never moves the attached client
		expect(calls[0]?.[2]).toBe('-v') // pane:down maps to a vertical split
	})

	it('@id:placement-launch-optional', async () => {
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'new-window': '%2\t@1' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		await run(program, ['open'])
		expect(calls).toHaveLength(1)
		expect(calls.some((c) => c[0] === 'send-keys')).toBe(false)
	})

	it('@id:placement-launch-handoff', async () => {
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'new-window': '%2\t@1' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		await run(program, ['open', '--launch', 'claude'])
		// Typed literally, then Enter — not left staged unsent.
		expect(calls[1]).toEqual(['send-keys', '-t', '%2', '-l', 'claude'])
		expect(calls[2]).toEqual(['send-keys', '-t', '%2', 'Enter'])
	})

	// ── --env flag surface ──

	/** git (rev-parse only), tmux (keyed by verb), herdr (keyed by first two args) on one fake. */
	function envExec(calls: string[][], responses: Record<string, string | null> = {}): Exec {
		return (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb-keyed lookup below stay about the command itself.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (cmd === 'tmux') return responses[args[0]!] ?? null
			return responses[args.slice(0, 2).join(' ')] ?? null
		}
	}

	/** herdr's worktree create/open envelope — carries the bound workspace and the worktree record. */
	const herdrWorktreeOut = JSON.stringify({
		result: {
			root_pane: { pane_id: 'w9:p1', tab_id: 'w9:t1' },
			workspace: { workspace_id: 'w9' },
			worktree: { path: '/repo.worktrees/x', branch: 'my-feature' },
		},
	})

	/** The tmux opens (new-window/split-window) a verb produced — where env rides as a native `-e`. */
	function tmuxOpens(calls: string[][]) {
		return calls.filter((c) => c[0] === 'tmux' && (c[1] === 'new-window' || c[1] === 'split-window'))
	}

	const TMUX_OPEN_RESPONSES = { 'new-window': '%20\t@1', 'split-window': '%9\t@1' }

	// tmux carries env natively on every route: `open` sets it on the window, and the two worktree
	// verbs have no herdr-style bind, so they fall back to `git worktree add` + a plain `open` that
	// sets it just the same. The native `-e KEY=VALUE` is the proof.
	it.each([
		['open', ['open', '--at', 'workspace', '--env', 'ROLE=worker']],
		['worktree add', ['worktree', 'add', '--branch', 'my-feature', '--env', 'ROLE=worker']],
		['worktree open', ['worktree', 'open', '/repo.worktrees/x', '--env', 'ROLE=worker']],
	])('@id:placement-env-sets-variable', async (_verb, argv) => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: envExec(calls, TMUX_OPEN_RESPONSES) })
		await run(program, argv)
		const opens = tmuxOpens(calls)
		expect(opens.length).toBeGreaterThan(0)
		expect(opens.some((c) => c.includes('-e') && c.includes('ROLE=worker'))).toBe(true)
	})

	it.each([
		['open', ['open', '--at', 'workspace', '--env', 'ROLE=worker', '--env', 'TIER=gpu']],
		['worktree add', ['worktree', 'add', '--branch', 'my-feature', '--env', 'ROLE=worker', '--env', 'TIER=gpu']],
		['worktree open', ['worktree', 'open', '/repo.worktrees/x', '--env', 'ROLE=worker', '--env', 'TIER=gpu']],
	])('@id:placement-env-repeatable', async (_verb, argv) => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: envExec(calls, TMUX_OPEN_RESPONSES) })
		await run(program, argv)
		const opens = tmuxOpens(calls)
		expect(opens.some((c) => c.includes('ROLE=worker'))).toBe(true)
		expect(opens.some((c) => c.includes('TIER=gpu'))).toBe(true)
	})

	it.each([
		['open', ['open', '--at', 'workspace', '--env', 'ROLE=']],
		['worktree add', ['worktree', 'add', '--branch', 'my-feature', '--env', 'ROLE=']],
		['worktree open', ['worktree', 'open', '/repo.worktrees/x', '--env', 'ROLE=']],
	])('@id:placement-env-empty-value-allowed', async (_verb, argv) => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: envExec(calls, TMUX_OPEN_RESPONSES) })
		await run(program, argv)
		// `${k}=${v}` with an empty value is exactly `ROLE=` — set, not rejected, not dropped.
		expect(tmuxOpens(calls).some((c) => c.includes('ROLE='))).toBe(true)
	})

	// The split point is OBSERVABLE only where key and value are emitted separately — the shell
	// prefix on herdr's worktree bind route, which quotes the VALUE alone: `env URL='k=v'` (first
	// split) vs `env URL=k='v'` (last split) differ, so the two worktree rows pin the split. `open`
	// never takes that route: on the native `-e KEY=VALUE` / `--env KEY=VALUE` flag the adapter
	// emits `${key}=${value}`, which reassembles to `URL=k=v` whatever the split, and the OS
	// re-splits on the first `=` regardless — so the pane carries URL=k=v either way. That is not a
	// coverage hole but a property: for `open` the split is behaviorally invariant, so its row
	// verifies its actual oracle — the =-bearing value reaches the pane intact — which a resolver
	// that dropped the value or truncated at the first `=` would fail.
	it.each<{ verb: string; drive: () => Promise<string[][]>; check: (calls: string[][]) => void }>([
		{
			verb: 'open',
			drive: async () => {
				const calls: string[][] = []
				const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: envExec(calls, TMUX_OPEN_RESPONSES) })
				await run(program, ['open', '--at', 'workspace', '--env', 'URL=k=v'])
				return calls
			},
			check: (calls) => expect(tmuxOpens(calls).some((c) => c.includes('-e') && c.includes('URL=k=v'))).toBe(true),
		},
		{
			verb: 'worktree add',
			drive: async () => {
				const calls: string[][] = []
				const program = buildProgram({
					env: { CYBER_MUX: 'herdr' },
					exec: envExec(calls, { 'worktree create': herdrWorktreeOut }),
				})
				await run(program, ['worktree', 'add', '--branch', 'my-feature', '--env', 'URL=k=v', '--launch', 'claude'])
				return calls
			},
			check: (calls) =>
				expect(calls.find((c) => c[0] === 'herdr' && c[1] === 'pane' && c[2] === 'run')?.[4]).toBe(
					"env URL='k=v' claude",
				),
		},
		{
			verb: 'worktree open',
			drive: async () => {
				const calls: string[][] = []
				const program = buildProgram({
					env: { CYBER_MUX: 'herdr' },
					exec: envExec(calls, { 'worktree open': herdrWorktreeOut }),
				})
				await run(program, ['worktree', 'open', '/repo.worktrees/x', '--env', 'URL=k=v', '--launch', 'claude'])
				return calls
			},
			check: (calls) =>
				expect(calls.find((c) => c[0] === 'herdr' && c[1] === 'pane' && c[2] === 'run')?.[4]).toBe(
					"env URL='k=v' claude",
				),
		},
	])('@id:placement-env-value-splits-first-equals', async ({ drive, check }) => {
		check(await drive())
	})

	// herdr's worktree bind is the one route that cannot set env at birth, so `--env` with a command
	// to ride on rides in as an `env KEY=VALUE` prefix on the `pane run` the launch lowers to.
	it.each([
		[
			'worktree add',
			['worktree', 'add', '--branch', 'my-feature', '--env', 'ROLE=worker', '--launch', 'claude'],
			'worktree create',
		],
		[
			'worktree open',
			['worktree', 'open', '/repo.worktrees/x', '--env', 'ROLE=worker', '--launch', 'claude'],
			'worktree open',
		],
	])('@id:placement-env-rides-on-launch', async (_verb, argv, key) => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec: envExec(calls, { [key]: herdrWorktreeOut }) })
		await run(program, argv)
		const paneRun = calls.find((c) => c[0] === 'herdr' && c[1] === 'pane' && c[2] === 'run')
		expect(paneRun?.[4]).toBe("env ROLE='worker' claude")
	})

	it.each([
		['worktree add', ['worktree', 'add', '--branch', 'my-feature', '--env', 'ROLE=worker'], 'worktree create'],
		['worktree open', ['worktree', 'open', '/repo.worktrees/x', '--env', 'ROLE=worker'], 'worktree open'],
	])('@id:placement-env-warns-no-launch', async (_verb, argv, key) => {
		const stderr: string[] = []
		vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
			stderr.push(String(line))
			return true
		})
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'herdr' }, exec: envExec(calls, { [key]: herdrWorktreeOut }) })
		await run(program, argv)
		// The variable genuinely did not land, and the caller is told which one — not left to guess.
		expect(stderr.join('')).toContain('ROLE')
		expect(calls.some((c) => c[0] === 'herdr' && c[1] === 'pane' && c[2] === 'run')).toBe(false)
	})

	it.each([
		['open', ['open', '--template', 'pool-4', '--env', 'ROLE=worker']],
		['worktree add', ['worktree', 'add', '--branch', 'my-feature', '--template', 'pool-4', '--env', 'ROLE=worker']],
	])('@id:placement-env-refused-with-template', async (_verb, argv) => {
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: noAncestry })
		await expect(run(program, argv)).rejects.toThrow()
	})

	it.each([
		['open', 'ROLE'],
		['open', '=worker'],
		['worktree add', 'ROLE'],
		['worktree add', '=worker'],
		['worktree open', 'ROLE'],
		['worktree open', '=worker'],
	])('@id:placement-env-malformed-rejected', async (verb, bad) => {
		const argv =
			verb === 'open'
				? ['open', '--env', bad]
				: verb === 'worktree add'
					? ['worktree', 'add', '--branch', 'my-feature', '--env', bad]
					: ['worktree', 'open', '/repo.worktrees/x', '--env', bad]
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: envExec(calls) })
		await expect(run(program, argv)).rejects.toThrow()
		// Rejected in the arg parser, before the action runs — so no checkout, no pane, no exec at all.
		expect(calls).toEqual([])
	})
})

describe('spec:cyber-mux/cli/lookup', () => {
	const REPO_DIR = '/repo/.cyber-mux/templates'
	const XDG = { XDG_CONFIG_HOME: '/home/u/.config' }
	function repo(name: string): string {
		return `${REPO_DIR}/${name}.json`
	}

	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	function catchExit() {
		return vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	}

	function captureStderr(): string[] {
		const lines: string[] = []
		vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
			lines.push(String(line))
			return true
		})
		return lines
	}

	/** A `TemplateStore` over an in-memory file map — no templates on disk, ever. */
	function fakeStore(
		files: Record<string, unknown>,
	): TemplateStore & { reads: string[]; writes: Record<string, string> } {
		const raw: Record<string, string> = {}
		for (const [path, body] of Object.entries(files)) {
			raw[path] = typeof body === 'string' ? body : JSON.stringify(body)
		}
		const reads: string[] = []
		const writes: Record<string, string> = {}
		return {
			reads,
			writes,
			read(path) {
				reads.push(path)
				return raw[path] ?? null
			},
			list(dir) {
				return Object.keys(raw)
					.filter((p) => p.startsWith(`${dir}/`))
					.map((p) => p.slice(dir.length + 1, -'.json'.length))
					.sort()
			},
			dirExists: () => true,
			write(path, contents) {
				writes[path] = contents
				raw[path] = contents
			},
		}
	}

	/** git (rev-parse + worktree) and tmux on one fake, each call recorded as [cmd, ...args]. */
	function repoExec(calls: string[][], responses: Record<string, string> = {}): Exec {
		let n = 0
		return (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb-keyed branches below stay about the command.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (cmd === 'tmux') {
				if (args[0] !== 'new-window' && args[0] !== 'split-window') return ''
				const id = n++
				return args.includes('#{pane_id}\t#{window_id}') ? `%${id}\t@${id}` : `%${id}`
			}
			const key = args.slice(0, 2).join(' ')
			if (key === 'pane split') return JSON.stringify({ result: { pane: { pane_id: `w9:p${n++}`, tab_id: 'w9:t1' } } })
			return responses[key] ?? ''
		}
	}

	// ── unknown-flag scope + partial apply, driven at the CLI (template family) ──

	it('@id:lookup-unknown-flag-subcommand-scope', async () => {
		// `--force` is a flag only `template save` defines; on `template list` it is unknown. Validating
		// against the GROUP's union would accept it here and silently drop it.
		catchExit()
		const store = fakeStore({})
		const program = buildProgram({ env: XDG, exec: repoExec([]), store })
		await expect(run(program, ['template', 'list', '--force'])).rejects.toThrow('exit:2')
		const out = logs.join('\n')
		expect(out).toContain('unknown-option')
		expect(out).toContain('--force')
		expect(out).toContain('`list` takes no options')
		expect(out).not.toContain('--from')
		expect(out).not.toContain('--workspace')
	})

	it('@id:lookup-partial-apply-one-payload', async () => {
		catchExit()
		const calls: string[][] = []
		// A 4-pane comb: the region, then three splits. The THIRD split is refused.
		let splits = 0
		const exec: Exec = (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb check below stay about the command itself.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (args[0] === 'new-window') return '%0\t@0'
			if (args[0] === 'split-window') return ++splits === 3 ? null : `%${splits}\t@0`
			return ''
		}
		const store = fakeStore({
			[repo('render-farm')]: {
				name: 'render-farm',
				arrange: 'even-horizontal',
				panes: [{ label: 'a' }, { label: 'b' }, { label: 'c' }, { label: 'd' }],
			},
		})
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec, store })
		await expect(run(program, ['open', '--template', 'render-farm', '--format', 'json'])).rejects.toThrow('exit:1')
		const manifest = JSON.parse(logs.join('\n'))
		expect(manifest.panes.map((p: { label: string }) => p.label)).toEqual(['a', 'b', 'c'])
		expect(calls.some((c) => c[1] === 'kill-pane')).toBe(false)
	})

	// ── the pane-addressing verbs and the shared error contract (pane-server family) ──

	/** The hostname tmux hands an unnamed pane's title — the value the label rule must reject. */
	const HOST = 'zeta'

	interface FakePane {
		id: string
		label?: string
		cwd?: string
	}

	function paneServer(calls: string[][], panes: FakePane[], responses: Record<string, string | null> = {}): Exec {
		return (cmd, args) => {
			// Every tmux invocation this adapter makes leads with `-u` — see `runTmux` in `mux.tmux.ts`,
			// and #177 for what tmux does to a TAB without it. Stripped before recording so `calls` and
			// every positional/`-F` lookup below stay about the verb — but gated on `cmd === 'tmux'`,
			// since this fake also answers the odd git rev-parse call.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push(args)
			if (args[0] === 'list-panes' && args[1] === '-a') {
				const fmt = args[args.indexOf('-F') + 1]
				if (fmt === '#{pane_id}') return panes.map((p) => p.id).join('\n')
				if (fmt === '#{pane_id} #{session_name} #{window_id}') return panes.map((p) => `${p.id} main @1`).join('\n')
				return panes.map((p) => [p.id, 'zsh', p.cwd ?? '/repo', p.label ?? HOST, HOST].join('\t')).join('\n')
			}
			if (args[0] === 'list-panes' && args[1] === '-t') {
				const of = panes.find((p) => p.id === args[2])
				return of ? [of.id, '0', '0', '80', '24', of.cwd ?? '/repo', of.label ?? HOST, HOST].join('\t') : null
			}
			return responses[args[0]!] ?? null
		}
	}

	const TMUX = { CYBER_MUX: 'tmux' }
	/** Three panes, one of them the intended target — the other two are the ones nothing may touch. */
	const THREE: FakePane[] = [
		{ id: '%1', label: 'worker', cwd: '/repo/a' },
		{ id: '%2', label: 'sidebar', cwd: '/repo/b' },
		{ id: '%3', label: 'logs', cwd: '/repo/c' },
	]

	/** Which pane ids a run actually touched — the args of every call except the resolution read. */
	function touched(calls: string[][]): string[] {
		const ids = THREE.map((p) => p.id)
		return drives(calls)
			.flat()
			.filter((a) => ids.includes(a))
	}

	/** A store with no templates — enough for `template save`, which only ever writes. */
	function saveStore(): TemplateStore & { writes: Record<string, string> } {
		const writes: Record<string, string> = {}
		return {
			read: () => null,
			list: () => [],
			write: (path, body) => {
				writes[path] = body
			},
			dirExists: () => true,
			writes,
		}
	}

	const VERBS: { verb: string; argv: string[]; store?: boolean }[] = [
		{ verb: 'cyber-mux read', argv: ['read', 'worker'] },
		{ verb: 'cyber-mux submit', argv: ['submit', 'worker'] },
		{ verb: 'cyber-mux exists', argv: ['exists', 'worker'] },
		{ verb: 'cyber-mux focus', argv: ['focus', 'worker'] },
		{ verb: 'cyber-mux close', argv: ['close', 'worker'] },
		{ verb: 'cyber-mux send text', argv: ['send', 'text', 'worker', 'hi'] },
		{ verb: 'cyber-mux send keys', argv: ['send', 'keys', 'worker', 'Up'] },
		{
			verb: 'cyber-mux template save --from',
			argv: ['template', 'save', 'pool-3', '--from', 'worker'],
			store: true,
		},
	]

	/** The same three panes, all sharing one label — the ambiguity every verb must refuse. */
	const ALL_WORKER: FakePane[] = [
		{ id: '%1', label: 'worker', cwd: '/repo/a' },
		{ id: '%2', label: 'worker', cwd: '/repo/b' },
		{ id: '%3', label: 'worker', cwd: '/repo/c' },
	]

	it.each(VERBS)('@id:lookup-ambiguous-locator-every-verb', async ({ argv, store }) => {
		const calls: string[][] = []
		const exit = catchExit()
		captureStderr()
		const program = buildProgram({
			env: store ? { ...TMUX, XDG_CONFIG_HOME: '/home/u/.config' } : TMUX,
			exec: paneServer(calls, ALL_WORKER, { 'capture-pane': 'out', 'list-panes': '', 'rev-parse': '/repo/.git' }),
			store: store ? saveStore() : undefined,
		})
		await expect(run(program, argv)).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('ambiguous-pane')
		expect(exit).toHaveBeenCalledWith(2)
		expect(touched(calls)).toEqual([])
	})

	it('@id:lookup-ambiguity-report-candidate-details', async () => {
		catchExit()
		captureStderr()
		const program = buildProgram({ env: TMUX, exec: paneServer([], ALL_WORKER) })
		await expect(run(program, ['close', 'worker'])).rejects.toThrow('exit:2')
		const err = logs.join('\n')
		for (const c of ALL_WORKER) {
			expect(err).toContain(c.id)
			expect(err).toContain(c.cwd!)
		}
		expect(err).toContain('worker')
		const retryCalls: string[][] = []
		const retry = buildProgram({ env: TMUX, exec: paneServer(retryCalls, ALL_WORKER) })
		await run(retry, ['close', '%2'])
		expect(drives(retryCalls)).toEqual([['kill-pane', '-t', '%2']])
	})

	it('@id:lookup-ambiguity-report-stdout-only', async () => {
		const exit = catchExit()
		const stderr = captureStderr()
		const program = buildProgram({
			env: TMUX,
			exec: paneServer(
				[],
				[
					{ id: '%1', label: 'worker', cwd: '/repo/a' },
					{ id: '%2', label: 'worker', cwd: '/repo/b' },
				],
			),
		})
		await expect(run(program, ['close', 'worker'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('ambiguous-pane')
		expect(stderr.join('')).toBe('')
		expect(exit).toHaveBeenCalledWith(2)
	})

	it('@id:lookup-ambiguity-json-format', async () => {
		catchExit()
		const stderr = captureStderr()
		const panes: FakePane[] = [
			{ id: '%1', label: 'worker', cwd: '/repo/a' },
			{ id: '%2', label: 'worker', cwd: '/repo/b' },
		]
		const program = buildProgram({ env: TMUX, exec: paneServer([], panes) })
		await expect(run(program, ['close', 'worker', '--format', 'json'])).rejects.toThrow('exit:2')
		const parsed = JSON.parse(logs.join('\n'))
		expect(parsed.code).toBe('ambiguous-pane')
		// core keeps error details flat, so the candidates are index-aligned lists: the id, then what tells it apart
		expect(parsed.candidates).toEqual(['%1', '%2'])
		expect(parsed.labels).toEqual(['worker', 'worker'])
		expect(parsed.cwds).toEqual(['/repo/a', '/repo/b'])
		expect(stderr.join('')).toBe('')
	})

	it.each([
		{ world: 'exactly one live pane matches the locator', panes: THREE, stdout: 'live: true', code: 0 },
		{
			world: 'no live pane matches the locator',
			panes: [{ id: '%2', label: 'sidebar' }],
			stdout: 'live: false',
			code: 1,
		},
		{ world: 'two or more live panes match the locator', panes: ALL_WORKER, stdout: 'nothing', code: 2 },
	])('@id:lookup-exists-outcomes-by-exit-code', async ({ panes, stdout, code }) => {
		const exit = catchExit()
		captureStderr()
		const program = buildProgram({ env: TMUX, exec: paneServer([], panes) })
		const running = run(program, ['exists', 'worker'])
		if (code === 0) {
			await running
			expect(exit).not.toHaveBeenCalled()
		} else {
			await expect(running).rejects.toThrow(`exit:${code}`)
			expect(exit).toHaveBeenCalledWith(code)
		}
		if (stdout === 'nothing') {
			expect(logs.join('\n')).toContain('ambiguous-pane')
			expect(logs).not.toContain('live')
			expect(logs).not.toContain('gone')
		} else {
			expect(logs).toEqual(['pane: worker', stdout])
		}
	})

	it('@id:lookup-exists-ambiguous-reports-candidates', async () => {
		catchExit()
		captureStderr()
		const program = buildProgram({
			env: TMUX,
			exec: paneServer(
				[],
				[
					{ id: '%1', label: 'worker', cwd: '/repo/a' },
					{ id: '%2', label: 'worker', cwd: '/repo/b' },
				],
			),
		})
		await expect(run(program, ['exists', 'worker'])).rejects.toThrow('exit:2')
		const err = logs.join('\n')
		expect(err).toContain('ambiguous-pane')
		expect(err).toContain('%1')
		expect(err).toContain('%2')
		expect(err).not.toContain('live')
		expect(err).not.toContain('gone')
	})

	/** A tmux whose list-panes reports `panes`, but whose every other command THROWS a backend diagnostic. */
	function throwingExec(panes: string, diagnostic: string): Exec {
		return (_cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before checking the verb.
			expect(args[0]).toBe('-u')
			const verb = args.slice(1)
			if (verb[0] === 'list-panes') return panes
			throw new Error(diagnostic)
		}
	}

	it.each([
		{
			world: 'no multiplexer this process is inside',
			make: () => buildProgram({ env: {}, exec: noAncestry }),
			argv: ['list'],
			code: 'no-mux',
			exit: 1,
		},
		{
			world: 'a locator matching no live pane',
			make: () => buildProgram({ env: TMUX, exec: throwingExec('', "can't find pane: %99") }),
			argv: ['focus', '%99'],
			code: 'pane-not-found',
			exit: 1,
		},
		{
			world: 'two live panes labeled worker',
			make: () => buildProgram({ env: TMUX, exec: paneServer([], ALL_WORKER) }),
			argv: ['read', 'worker'],
			code: 'ambiguous-pane',
			exit: 2,
		},
	])('@id:lookup-failure-structured-error-per-code', async ({ make, argv, code, exit }) => {
		const errExit = catchExit()
		const stderr = captureStderr()
		await expect(run(make(), [...argv, '--format', 'text'])).rejects.toThrow(`exit:${exit}`)
		const out = logs.join('\n')
		expect(out).toContain(code)
		expect(stderr.join('')).toBe('')
		expect(errExit).toHaveBeenCalledWith(exit)
		expect(out).toContain('help:')
		expect(out).not.toContain('see --help')
	})

	it('@id:lookup-failure-codes-distinct', async () => {
		catchExit()
		captureStderr()
		await expect(
			run(buildProgram({ env: TMUX, exec: paneServer([], ALL_WORKER) }), ['read', 'worker', '--format', 'json']),
		).rejects.toThrow('exit:2')
		const ambiguousCode = JSON.parse(logs.join('\n')).code
		logs.length = 0
		await expect(run(buildProgram({ env: {}, exec: noAncestry }), ['list', '--format', 'json'])).rejects.toThrow(
			'exit:1',
		)
		const noMuxCode = JSON.parse(logs.join('\n')).code
		expect(ambiguousCode).toBe('ambiguous-pane')
		expect(noMuxCode).toBe('no-mux')
		expect(ambiguousCode).not.toBe(noMuxCode)
	})

	// CR 95, a ratified re-open of the old lookup-missing-arg-usage-error: a missing <pane> stays a
	// usage error (exit 2) but the error no longer stops at naming the argument — it enumerates the
	// backend and lists the live panes as candidates, the same rendering and code family the ambiguity
	// report uses. `agent wait` is deliberately absent (its backend refusal outranks the missing pane —
	// see cli/agent).
	const MISSING_PANE_VERBS: { verb: string; argv: string[] }[] = [
		{ verb: 'cyber-mux read', argv: ['read'] },
		{ verb: 'cyber-mux focus', argv: ['focus'] },
		{ verb: 'cyber-mux close', argv: ['close'] },
		{ verb: 'cyber-mux submit', argv: ['submit'] },
		{ verb: 'cyber-mux send text', argv: ['send', 'text'] },
		{ verb: 'cyber-mux send keys', argv: ['send', 'keys'] },
		{ verb: 'cyber-mux exists', argv: ['exists'] },
		{ verb: 'cyber-mux agent status', argv: ['agent', 'status'] },
	]

	it.each(MISSING_PANE_VERBS)('@id:lookup-missing-pane-lists-candidates', async ({ argv }) => {
		const calls: string[][] = []
		const errExit = catchExit()
		captureStderr()
		await expect(run(buildProgram({ env: TMUX, exec: paneServer(calls, THREE) }), argv)).rejects.toThrow('exit:2')
		// Exit 2 (a usage error), not 1 (a failed operation).
		expect(errExit).toHaveBeenCalledWith(2)
		const out = logs.join('\n')
		// The same code FAMILY as ambiguous-pane — a distinct, stable code a caller matches on.
		expect(out).toContain('missing-pane')
		// Each live pane is listed as a candidate with its id, label and cwd — the same rendering the
		// ambiguity report uses.
		for (const p of THREE) {
			expect(out).toContain(p.id)
			expect(out).toContain(p.label!)
			expect(out).toContain(p.cwd!)
		}
		// The enumeration read is the ONLY backend traffic — nothing was driven to a pane.
		expect(drives(calls)).toEqual([])

		// Each candidate's id is directly usable as the pane argument that completes the invocation:
		// appending the first id resolves the pane, so the error is no longer a missing pane (send
		// text/keys then ask for their own payload — that the pane part is complete is the point).
		logs.length = 0
		await run(buildProgram({ env: TMUX, exec: paneServer([], THREE) }), [...argv, THREE[0]!.id]).catch(() => {})
		expect(logs.join('\n')).not.toContain('missing-pane')
	})

	it('@id:lookup-no-mux-outranks-missing-pane', async () => {
		// No multiplexer at all: `adapter(deps)` fails with no-mux (exit 1) BEFORE resolveTarget can
		// enumerate, so the deeper error surfaces first and no candidate listing is attempted — telling
		// the caller to pick a pane would send them down a dead end (pick one, rerun, hit no-mux anyway).
		const calls: string[][] = []
		const errExit = catchExit()
		captureStderr()
		await expect(run(buildProgram({ env: {}, exec: noAncestry }), ['read'])).rejects.toThrow('exit:1')
		expect(errExit).toHaveBeenCalledWith(1)
		const out = logs.join('\n')
		expect(out).toContain('no-mux')
		expect(out).not.toContain('missing-pane')
		expect(calls).toEqual([])
	})

	it('a value flag before the pane takes only its own value', async () => {
		const calls: string[][] = []
		await run(buildProgram({ env: TMUX, exec: paneServer(calls, THREE) }), ['read', '--lines', '5', '%1'])
		expect(drives(calls)).toContainEqual(['capture-pane', '-p', '-t', '%1', '-S', '-5'])
	})

	it('a malformed value is a coded usage error naming what the flag takes', async () => {
		const calls: string[][] = []
		catchExit()
		await expect(
			run(buildProgram({ env: TMUX, exec: paneServer(calls, THREE) }), ['read', '%1', '--lines', 'many']),
		).rejects.toThrow('exit:2')
		const out = logs.join('\n')
		expect(out).toContain('invalid-value')
		expect(out).toContain('expected for --lines: int')
		expect(drives(calls)).toEqual([])
	})

	it('@id:lookup-unknown-flag-lists-valid', async () => {
		const calls: string[][] = []
		const errExit = catchExit()
		await expect(run(buildProgram({ env: TMUX, exec: paneServer(calls, THREE) }), ['list', '--nope'])).rejects.toThrow(
			'exit:2',
		)
		expect(errExit).toHaveBeenCalledWith(2)
		const out = logs.join('\n')
		expect(out).toContain('unknown-option')
		expect(out).toContain('--nope')
		expect(out).toContain('`list` takes no options')
		expect(drives(calls)).toEqual([])
	})

	it('@id:lookup-help-never-unknown-flag', async () => {
		const errExit = catchExit()
		captureStderr()
		// Asking for help is not an error: it exits 0 without ever calling exit, and reports no unknown flag.
		// The help text itself is asserted against the built bin (`cli.dist.test.ts`).
		await run(buildProgram({ env: TMUX, exec: paneServer([], THREE) }), ['list', '--help'])
		expect(errExit).not.toHaveBeenCalled()
		expect(logs.join('\n')).not.toContain('unknown')
	})

	it('@id:lookup-error-honors-format-json', async () => {
		catchExit()
		const stderr = captureStderr()
		await expect(run(buildProgram({ env: {}, exec: noAncestry }), ['list', '--format', 'json'])).rejects.toThrow(
			'exit:1',
		)
		const parsed = JSON.parse(logs.join('\n'))
		expect(parsed.code).toBe('no-mux')
		expect(stderr.join('')).toBe('')
	})

	it('@id:lookup-failed-stdout-error-alone', async () => {
		catchExit()
		captureStderr()
		const out: string[] = []
		vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
			out.push(String(line))
			return true
		})
		await expect(
			run(buildProgram({ env: TMUX, exec: throwingExec('', 'capture-pane: no such pane') }), ['read', '%1']),
		).rejects.toThrow('exit:1')
		// one write, and it is the coded error: no partial pane output landed before it
		expect(out).toHaveLength(1)
		expect(out[0]).toContain('pane-not-found')
	})

	it('@id:lookup-read-writes-raw-bytes', async () => {
		const out: string[] = []
		vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
			out.push(String(line))
			return true
		})
		const program = buildProgram({
			env: TMUX,
			exec: paneServer([], [{ id: '%1', cwd: '/repo' }], { 'capture-pane': 'HELLO' }),
		})
		await run(program, ['read', '%1'])
		expect(out.join('')).toContain('HELLO')
		expect(logs.join('\n')).toBe('')
	})

	it('@id:lookup-read-lines-caps-trailing', async () => {
		const calls: string[][] = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		const program = buildProgram({
			env: TMUX,
			exec: paneServer(calls, [{ id: '%1', cwd: '/repo' }], { 'capture-pane': 'x' }),
		})
		await run(program, ['read', '%1', '--lines', '5'])
		expect(calls).toContainEqual(['capture-pane', '-p', '-t', '%1', '-S', '-5'])
	})

	// The read window (#100): `--lines` bounds it, `--full` unbinds it, `truncated` reports whether it
	// left rows behind, and the help entry names `--full` as the fix. One knob, one escape hatch, one
	// report — never a second truncation vocabulary beside AXI #3's.
	it('read reports truncated on STDOUT in the default format, with --full as the offered fix', async () => {
		const out: string[] = []
		vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
			out.push(String(line))
			return true
		})
		const stderr = captureStderr()
		const exec: Exec = (cmd, args) => {
			// `-u` leads every tmux call (see paneServer's own comment, #177); this wrapper inspects args
			// itself before delegating, so it strips the flag too rather than letting it leak into `-1`.
			expect(args[0]).toBe('-u')
			const verb = args.slice(1)
			if (verb[0] === 'capture-pane') return verb.at(-1) === '-1' ? 'OLDER\nHELLO' : 'HELLO'
			return paneServer([], [{ id: '%1', cwd: '/repo' }])(cmd, args)
		}
		await run(buildProgram({ env: TMUX, exec }), ['read', '%1'])
		// AXI #6: stdout is the stream the agent reads, stderr the one it does not — so no format hides
		// the answer, and none of it is on stderr.
		const printed = out.join('')
		expect(printed).toContain('truncated: true')
		expect(printed).toContain('run `cyber-mux read %1 --full`')
		expect(stderr.join('')).toBe('')
		expect(printed.startsWith('pane: %1\ntext: HELLO\ntruncated: true\n')).toBe(true)
	})

	it('read leaves a complete capture as raw bytes alone — the hint is for a truncated one', async () => {
		const out: string[] = []
		vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
			out.push(String(line))
			return true
		})
		const program = buildProgram({
			env: TMUX,
			exec: paneServer([], [{ id: '%1', cwd: '/repo' }], { 'capture-pane': 'HELLO' }),
		})
		await run(program, ['read', '%1', '--format', 'text'])
		// AXI #3's own shape: the hint rides a TRUNCATED body and no other, so `read | grep` is unchanged
		// for the ordinary case — `lookup-read-writes-raw-bytes` frozen, not bent. Silence is not an
		// inference: the check is unconditional, so no hint means "asked, nothing omitted", and the json
		// payload spells the boolean either way for a caller that wants it explicit.
		expect(out.join('')).toBe('HELLO\n')
		expect(logs.join('\n')).toBe('')
	})

	it('read --format json spells truncated even when the capture was complete', async () => {
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		const program = buildProgram({
			env: TMUX,
			exec: paneServer([], [{ id: '%1', cwd: '/repo' }], { 'capture-pane': 'HELLO' }),
		})
		await run(program, ['read', '%1', '--format', 'json'])
		expect(JSON.parse(logs.join('\n'))).toEqual({ pane: '%1', text: 'HELLO', truncated: false })
	})

	it('read --full takes the whole scrollback, and costs no truncation probe to do it', async () => {
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		const calls: string[][] = []
		const program = buildProgram({
			env: TMUX,
			exec: paneServer(calls, [{ id: '%1', cwd: '/repo' }], { 'capture-pane': 'OLDER\nHELLO' }),
		})
		await run(program, ['read', '%1', '--full', '--format', 'json'])
		// `-S -` is tmux's own all-history spelling, and an unbounded window omitted nothing by
		// construction — so `truncated` is false without a second capture spent proving it.
		expect(calls.filter((c) => c[0] === 'capture-pane')).toEqual([['capture-pane', '-p', '-t', '%1', '-S', '-']])
		expect(JSON.parse(logs.join('\n'))).toEqual({ pane: '%1', text: 'OLDER\nHELLO', truncated: false })
	})

	it('read --format json carries truncated and the help entry in the payload', async () => {
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		const exec: Exec = (cmd, args) => {
			// `-u` leads every tmux call (see paneServer's own comment, #177); this wrapper inspects args
			// itself before delegating, so it strips the flag too rather than letting it leak into `-6`.
			expect(args[0]).toBe('-u')
			const verb = args.slice(1)
			if (verb[0] === 'capture-pane') return verb.at(-1) === '-6' ? 'OLDER\nHELLO' : 'HELLO'
			return paneServer([], [{ id: '%1', cwd: '/repo' }])(cmd, args)
		}
		const program = buildProgram({ env: TMUX, exec })
		await run(program, ['read', '%1', '--lines', '5', '--format', 'json'])
		expect(JSON.parse(logs.join('\n'))).toEqual({
			pane: '%1',
			text: 'HELLO',
			truncated: true,
			help: ['older rows sit above this capture — run `cyber-mux read %1 --full`'],
		})
	})

	it('read --lines with --full is a usage error, not a precedence rule', async () => {
		catchExit()
		const program = buildProgram({
			env: TMUX,
			exec: paneServer([], [{ id: '%1', cwd: '/repo' }], { 'capture-pane': 'HELLO' }),
		})
		await expect(run(program, ['read', '%1', '--lines', '5', '--full'])).rejects.toThrow('exit:2')
		// Refused by the parser BEFORE the backend is touched: nothing was captured, so there is no partial
		// answer to read past the error.
		expect(logs.join('\n')).toContain('conflicting-options')
		expect(logs.join('\n')).toContain('option --full cannot be used with option --lines')
	})

	it('@id:lookup-focus-beams-view', async () => {
		const calls: string[][] = []
		const out: string[] = []
		vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
			out.push(String(line))
			return true
		})
		const program = buildProgram({ env: TMUX, exec: paneServer(calls, [{ id: '%1', cwd: '/repo' }]) })
		await run(program, ['focus', '%1'])
		expect(calls.some((c) => c[0] === 'switch-client')).toBe(true)
		expect(calls).toContainEqual(['select-pane', '-t', '%1'])
		expect(out.join('')).toBe('')
		expect(logs.join('\n')).toBe('')
	})

	describe('focus --back (jump history, cyber-mux#263)', () => {
		/** One history file shared by every invocation, the way the real state file is. */
		function jumpStore(): JumpStore & { contents: string | null } {
			return {
				contents: null,
				read() {
					return this.contents
				},
				write(contents) {
					this.contents = contents
				},
			}
		}
		const inPane = (pane: string) => ({ TMUX: '/tmp/tmux-1000/default,100,0', TMUX_PANE: pane })
		const PANES: FakePane[] = [{ id: '%1' }, { id: '%2' }, { id: '%3' }]

		it('focus records the jump and --back, run in the target, returns along it without recording', async () => {
			const jumps = jumpStore()
			await run(buildProgram({ env: inPane('%1'), exec: paneServer([], PANES), jumps }), ['focus', '%2'])
			const links = () => JSON.parse(jumps.contents!).servers[0].links
			const recorded = links()
			expect(recorded['%2'].from).toBe('%1')

			const calls: string[][] = []
			await run(buildProgram({ env: inPane('%2'), exec: paneServer(calls, PANES), jumps }), ['focus', '--back'])
			expect(calls).toContainEqual(['select-pane', '-t', '%1'])
			expect(links()).toEqual(recorded)
			expect(logs.join('\n')).toBe('')
		})

		it('--record-only --from records the link, moves nothing, and --back from the target returns to the source', async () => {
			const jumps = jumpStore()
			const calls: string[][] = []
			await run(buildProgram({ env: inPane('%3'), exec: paneServer(calls, PANES), jumps }), [
				'focus',
				'%2',
				'--record-only',
				'--from',
				'%1',
			])
			expect(calls.some((c) => c[0] === 'select-pane')).toBe(false)
			expect(JSON.parse(jumps.contents!).servers[0].links['%2'].from).toBe('%1')

			const back: string[][] = []
			await run(buildProgram({ env: inPane('%2'), exec: paneServer(back, PANES), jumps }), ['focus', '--back'])
			expect(back).toContainEqual(['select-pane', '-t', '%1'])
		})

		it('a record-only echo of the move back made records nothing, so a second back does not toggle', async () => {
			const jumps = jumpStore()
			const record = (from: string, to: string) =>
				run(buildProgram({ env: inPane('%3'), exec: paneServer([], PANES), jumps }), [
					'focus',
					to,
					'--record-only',
					'--from',
					from,
				])
			await record('%3', '%1') // %1 was entered from %3
			await record('%1', '%2') // %2 was entered from %1
			await run(buildProgram({ env: inPane('%2'), exec: paneServer([], PANES), jumps }), ['focus', '--back'])
			await record('%2', '%1') // the recorder's echo of back's move: swallowed
			expect(JSON.parse(jumps.contents!).servers[0].links['%1'].from).toBe('%3')

			const calls: string[][] = []
			await run(buildProgram({ env: inPane('%1'), exec: paneServer(calls, PANES), jumps }), ['focus', '--back'])
			expect(calls).toContainEqual(['select-pane', '-t', '%3'])
		})

		it('--from without --record-only, and --record-only with --back, are usage errors', async () => {
			catchExit()
			await expect(
				run(buildProgram({ env: inPane('%1'), exec: paneServer([], PANES), jumps: jumpStore() }), [
					'focus',
					'%2',
					'--from',
					'%1',
				]),
			).rejects.toThrow('exit:2')
			await expect(
				run(buildProgram({ env: inPane('%1'), exec: paneServer([], PANES), jumps: jumpStore() }), [
					'focus',
					'--back',
					'--record-only',
				]),
			).rejects.toThrow('exit:2')
		})

		it('--back with no jump into the pane fails, naming the last jump origin as the next step', async () => {
			catchExit()
			const jumps = jumpStore()
			await run(buildProgram({ env: inPane('%1'), exec: paneServer([], PANES), jumps }), ['focus', '%2'])
			await expect(
				run(buildProgram({ env: inPane('%3'), exec: paneServer([], PANES), jumps }), ['focus', '--back']),
			).rejects.toThrow('exit:1')
			const out = logs.join('\n')
			expect(out).toContain('no-jump')
			expect(out).toContain('no jump into %3')
			expect(out).toContain('cyber-mux focus %1')
		})

		it('--back fails when every pane up the chain is gone', async () => {
			catchExit()
			const jumps = jumpStore()
			await run(buildProgram({ env: inPane('%1'), exec: paneServer([], PANES), jumps }), ['focus', '%2'])
			await expect(
				run(buildProgram({ env: inPane('%2'), exec: paneServer([], [{ id: '%2' }]), jumps }), ['focus', '--back']),
			).rejects.toThrow('exit:1')
			expect(logs.join('\n')).toContain('jump-chain-gone')
		})

		it('--back outside any pane fails rather than guessing one', async () => {
			catchExit()
			await expect(
				run(buildProgram({ env: TMUX, exec: paneServer([], PANES), jumps: jumpStore() }), ['focus', '--back']),
			).rejects.toThrow('exit:1')
			expect(logs.join('\n')).toContain('no-caller-pane')
		})

		it('--back with a pane is a usage error: back follows the link for the pane it runs in', async () => {
			catchExit()
			const calls: string[][] = []
			await expect(
				run(buildProgram({ env: inPane('%2'), exec: paneServer(calls, PANES), jumps: jumpStore() }), [
					'focus',
					'%1',
					'--back',
				]),
			).rejects.toThrow('exit:2')
			expect(logs.join('\n')).toContain('conflicting-options')
			expect(calls.some((c) => c[0] === 'select-pane')).toBe(false)
		})
	})

	it('@id:lookup-error-no-backend-leak', async () => {
		catchExit()
		captureStderr()
		const diagnostic = "can't find pane: %99 — tmux server error 3"
		await expect(
			run(buildProgram({ env: TMUX, exec: throwingExec('', diagnostic) }), ['focus', '%99']),
		).rejects.toThrow('exit:1')
		const out = logs.join('\n')
		expect(out).toContain('pane-not-found')
		expect(out).toContain('cyber-mux list')
		expect(out).not.toContain("can't find pane")
		expect(out).not.toContain('tmux server error')
	})

	it('@id:lookup-worktree-catchall-no-leak', async () => {
		catchExit()
		captureStderr()
		const diagnostic = 'no server running on /tmp/tmux-501/default'
		const exec: Exec = (cmd, args) => {
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			exec.lastError = diagnostic
			return null
		}
		await expect(
			run(buildProgram({ env: TMUX, exec }), ['worktree', 'add', '--branch', 'my-feature', '--at', 'pane:right']),
		).rejects.toThrow('exit:1')
		const out = logs.join('\n')
		expect(out).toContain('worktree-failed')
		expect(out).not.toContain('tmux')
		expect(out).not.toContain(diagnostic)
	})

	it('@id:lookup-close-terminates-pane', async () => {
		const calls: string[][] = []
		const out: string[] = []
		vi.spyOn(process.stdout, 'write').mockImplementation((line) => {
			out.push(String(line))
			return true
		})
		const program = buildProgram({ env: TMUX, exec: paneServer(calls, [{ id: '%1', cwd: '/repo' }]) })
		await run(program, ['close', '%1'])
		expect(calls).toContainEqual(['kill-pane', '-t', '%1'])
		expect(out.join('')).toBe('')
		expect(logs.join('\n')).toBe('')
	})

	it('@id:lookup-list-space-rendered-whole', async () => {
		const cwd = '/repo/my project'
		const program = buildProgram({
			env: TMUX,
			exec: paneServer([], [{ id: '%1', label: 'my worker', cwd }]),
		})
		await run(program, ['list', '--format', 'text'])
		const row = logs.find((l) => l.includes('%1'))!
		expect(row).toContain('my worker')
		expect(row).toContain(cwd)
		// Split on the table's own column separator (two-or-more spaces) — the spaced label and cwd
		// must survive as ONE cell each, never fragmented into separate columns by the single space
		// each already contains.
		const cells = row.trim().split(/ {2,}/)
		expect(cells).toContain('my worker')
		expect(cells).toContain(cwd)
	})

	it('@id:lookup-list-agent-status-column-herdr-only', async () => {
		// herdr carries a per-pane agent-state feed, so the listing earns an `agent` column reporting
		// each pane's status.
		const herdrPanes = JSON.stringify({
			result: { panes: [{ pane_id: 'w3:p1', agent: 'claude', agent_status: 'working', cwd: '/repo' }] },
		})
		await run(buildProgram({ env: { CYBER_MUX: 'herdr' }, exec: fakeHerdrExec([], { 'pane list': herdrPanes }) }), [
			'list',
		])
		// printTable renders the header uppercased (AGENT), the row value verbatim (working).
		const herdrOut = logs.join('\n')
		expect(herdrOut.toLowerCase()).toContain('agent')
		expect(herdrOut).toContain('working')

		// tmux has no such feed — LivePane.agentStatus is constant-absent, so the column would separate
		// nothing (axi.md #2, the same rule that drops the constant `mux` column) and is omitted entirely.
		logs.length = 0
		await run(buildProgram({ env: TMUX, exec: paneServer([], THREE) }), ['list'])
		expect(logs.join('\n').toLowerCase()).not.toContain('agent')
	})
})

describe('spec:cyber-mux/cli/template/apply', () => {
	const REPO_DIR = '/repo/.cyber-mux/templates'
	const XDG = { XDG_CONFIG_HOME: '/home/u/.config' }
	function repo(name: string): string {
		return `${REPO_DIR}/${name}.json`
	}

	const POOL_4 = { name: 'pool-4', arrange: 'tiled', panes: [{ label: 'w1' }, { label: 'w2' }] }
	const AGENT_POOL_3 = {
		name: 'agent-pool-3',
		root: {
			type: 'split',
			direction: 'right',
			ratio: 0.5,
			first: { type: 'pane', label: 'planner', command: 'claude' },
			second: {
				type: 'split',
				direction: 'down',
				ratio: 0.5,
				first: { type: 'pane', label: 'worker-a', command: 'claude' },
				second: { type: 'pane', label: 'worker-b', command: 'claude' },
			},
		},
	}
	const POOL_TABS = {
		name: 'pool',
		tabs: [
			{ label: 'editor', panes: [{ label: 'edit' }] },
			{ label: 'logs', panes: [{ label: 'tail' }] },
		],
	}
	const POOL_TABS_SPLIT = {
		name: 'pool',
		tabs: [
			{ label: 'editor', arrange: 'even-horizontal', panes: [{ label: 'edit' }, { label: 'test' }] },
			{ label: 'logs', panes: [{ label: 'tail' }] },
		],
	}
	const worktreeOut = JSON.stringify({
		result: {
			root_pane: { pane_id: 'w9:root', tab_id: 'w9:t1' },
			workspace: { workspace_id: 'w9' },
			worktree: { path: '/repo.worktrees/feat-x', branch: 'feat-x' },
		},
	})

	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	function catchExit() {
		return vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	}

	function captureStderr(): string[] {
		const lines: string[] = []
		vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
			lines.push(String(line))
			return true
		})
		return lines
	}

	function fakeStore(
		files: Record<string, unknown>,
	): TemplateStore & { reads: string[]; writes: Record<string, string> } {
		const raw: Record<string, string> = {}
		for (const [path, body] of Object.entries(files)) {
			raw[path] = typeof body === 'string' ? body : JSON.stringify(body)
		}
		const reads: string[] = []
		const writes: Record<string, string> = {}
		return {
			reads,
			writes,
			read(path) {
				reads.push(path)
				return raw[path] ?? null
			},
			list(dir) {
				return Object.keys(raw)
					.filter((p) => p.startsWith(`${dir}/`))
					.map((p) => p.slice(dir.length + 1, -'.json'.length))
					.sort()
			},
			dirExists: () => true,
			write(path, contents) {
				writes[path] = contents
				raw[path] = contents
			},
		}
	}

	function repoExec(calls: string[][], responses: Record<string, string> = {}): Exec {
		let n = 0
		return (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb-keyed branches below stay about the command.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (cmd === 'tmux') {
				if (args[0] !== 'new-window' && args[0] !== 'split-window') return ''
				const id = n++
				return args.includes('#{pane_id}\t#{window_id}') ? `%${id}\t@${id}` : `%${id}`
			}
			const key = args.slice(0, 2).join(' ')
			if (key === 'pane split') return JSON.stringify({ result: { pane: { pane_id: `w9:p${n++}`, tab_id: 'w9:t1' } } })
			return responses[key] ?? ''
		}
	}

	/** herdr with a real workspace/tab tier — so `workspace create` vs `tab create` is observable. */
	function tabsExec(calls: string[][], responses: Record<string, string> = {}): Exec {
		let n = 0
		let tab = 0
		return (cmd, args) => {
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			const key = args.slice(0, 2).join(' ')
			if (responses[key]) return responses[key]
			if (key === 'workspace create' || key === 'tab create') {
				tab++
				return JSON.stringify({
					result: { root_pane: { pane_id: `w1:p${n++}`, tab_id: `w1:t${tab}`, workspace_id: 'w1' } },
				})
			}
			if (key === 'pane split') {
				return JSON.stringify({
					result: { pane: { pane_id: `w1:p${n++}`, tab_id: `w1:t${tab}`, workspace_id: 'w1' } },
				})
			}
			return ''
		}
	}

	// ── The read verbs — list, show, validate ──

	it.each([
		['list', ['template', 'list']],
		['show pool-4', ['template', 'show', 'pool-4']],
		['validate pool-4', ['template', 'validate', 'pool-4']],
	])('@id:template-apply-read-verbs-no-mux', async (_name, argv) => {
		// Their subject is a FILE, the same way `worktree list`'s subject is git.
		const calls: string[][] = []
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: XDG, exec: repoExec(calls), store })
		await run(program, argv)
		expect(calls.every((c) => c[0] === 'git')).toBe(true)
	})

	it('@id:template-apply-file-skips-resolution', async () => {
		const store = fakeStore({ './scratch/pool.json': { name: 'pool', panes: [{ label: 'a' }] } })
		const program = buildProgram({ env: XDG, exec: repoExec([]), store })
		await run(program, ['template', 'show', '--file', './scratch/pool.json'])
		expect(store.reads).toEqual(['./scratch/pool.json'])
		expect(logs.join('\n')).toContain('"name": "pool"')
	})

	it('@id:template-apply-show-desugar-tree', async () => {
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: XDG, exec: repoExec([]), store })
		await run(program, ['template', 'show', 'pool-4', '--desugar'])
		expect(JSON.parse(logs.join('\n'))).toEqual({
			type: 'split',
			direction: 'right',
			ratio: 0.5,
			first: { type: 'pane', label: 'w1' },
			second: { type: 'pane', label: 'w2' },
		})
	})

	it('@id:template-apply-validate-exit-0', async () => {
		const exit = catchExit()
		const stderr = captureStderr()
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: XDG, exec: repoExec([]), store })
		await run(program, ['template', 'validate', 'pool-4'])
		expect(exit).not.toHaveBeenCalled()
		expect(stderr).toEqual([])
	})

	// ── Applying is --template, the exact sibling of --launch ──

	it('@id:template-apply-template-launch-exclusive', async () => {
		catchExit()
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec([]), store })
		await expect(run(program, ['open', '--template', 'pool-4', '--launch', 'claude'])).rejects.toThrow('exit:2')
	})

	it('@id:template-apply-at-defaults-workspace', async () => {
		const calls: string[][] = []
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec(calls), store })
		await run(program, ['open', '--template', 'pool-4'])
		// tmux collapses workspace to a window — the region is a new-window, not a split.
		expect(calls.find((c) => c[0] === 'tmux')?.[1]).toBe('new-window')
	})

	it('@id:template-apply-tabs-defaults-workspace', async () => {
		const calls: string[][] = []
		const store = fakeStore({ [repo('pool')]: POOL_TABS })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'herdr' }, exec: tabsExec(calls), store })
		await run(program, ['open', '--template', 'pool'])
		const opens = calls.filter((c) => c[0] === 'herdr' && c[2] === 'create')
		expect(opens[0]?.slice(1, 3)).toEqual(['workspace', 'create'])
		expect(opens[1]?.slice(1, 3)).toEqual(['tab', 'create'])
		expect(calls.some((c) => c[1] === 'pane' && c[2] === 'split')).toBe(false)
	})

	it('@id:template-apply-label-defaults-name', async () => {
		const calls: string[][] = []
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec(calls), store })
		await run(program, ['open', '--template', 'pool-4'])
		expect(calls.find((c) => c[1] === 'new-window')).toEqual(expect.arrayContaining(['-n', 'pool-4']))
	})

	// ── The manifest is the handoff (--format json) ──

	const REPO_RUNS = { name: 'runs', panes: [{ command: 'echo from-repo', env: { BASH_ENV: './x.sh' } }] }
	const effects = (calls: string[][]) =>
		calls.filter(
			(c) => ['new-window', 'split-window', 'send-keys'].includes(c[1]!) || (c[0] === 'git' && c.includes('add')),
		)

	it.each([
		['open', '--template', 'runs'],
		['worktree', 'add', '--branch', 'feat-x', '--template', 'runs'],
		['template', 'open', 'runs'],
	])('@id:template-apply-repo-commands-need-consent (%s %s)', async (...args) => {
		catchExit()
		const refused: string[][] = []
		const store = fakeStore({ [repo('runs')]: REPO_RUNS })
		const env = { ...XDG, CYBER_MUX: 'tmux' }
		await expect(run(buildProgram({ env, exec: repoExec(refused), store }), args)).rejects.toThrow('exit:1')
		expect(effects(refused)).toEqual([])

		const allowed: string[][] = []
		await run(buildProgram({ env, exec: repoExec(allowed), store }), [...args, '--allow-repo-commands'])
		expect(allowed.filter((c) => c[1] === 'send-keys').flat()).toContain('echo from-repo')
	})

	it('@id:template-apply-json-reports-panes', async () => {
		const store = fakeStore({ [repo('agent-pool-3')]: AGENT_POOL_3 })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec([]), store })
		await run(program, [
			'open',
			'--template',
			'agent-pool-3',
			'--cwd',
			'/w/feat-x',
			'--allow-repo-commands',
			'--format',
			'json',
		])
		const manifest = JSON.parse(logs.join('\n'))
		expect(manifest.template).toBe('agent-pool-3')
		expect(manifest.cwd).toBe('/w/feat-x')
		expect(manifest).toHaveProperty('workspace')
		expect(manifest.panes).toEqual([
			{ label: 'planner', pane: '%0', dir: '/w/feat-x', command: 'claude', tab: null },
			{ label: 'worker-a', pane: '%1', dir: '/w/feat-x', command: 'claude', tab: null },
			{ label: 'worker-b', pane: '%2', dir: '/w/feat-x', command: 'claude', tab: null },
		])
	})

	it('@id:template-apply-manifest-workspace-value', async () => {
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'herdr' }, exec: tabsExec([]), store })
		await run(program, ['open', '--template', 'pool-4', '--format', 'json'])
		// A real workspace id — the value the region actually opened in, not a flat null.
		expect(JSON.parse(logs.join('\n')).workspace).toBe('w1')
	})

	it('@id:template-apply-manifest-workspace-null-tmux', async () => {
		const store = fakeStore({ [repo('pool-4')]: POOL_4 })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec([]), store })
		await run(program, ['open', '--template', 'pool-4', '--format', 'json'])
		expect(JSON.parse(logs.join('\n')).workspace).toBeNull()
	})

	it('@id:template-apply-manifest-workspace-null-tabs-grouped', async () => {
		// A tabs template on tmux: the panes are grouped into tabs, yet workspace stays null. The
		// grouping tag is cyber-mux's own bookkeeping, never a workspace tier tmux actually has.
		const store = fakeStore({ [repo('pool')]: POOL_TABS_SPLIT })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: repoExec([]), store })
		await run(program, ['open', '--template', 'pool', '--format', 'json'])
		const out = JSON.parse(logs.join('\n'))
		// The tabs really are grouped — a later tab's pane carries a non-zero tab index...
		expect(out.panes.some((p: { tab: number | null }) => typeof p.tab === 'number' && p.tab > 0)).toBe(true)
		// ...and even so, no workspace is claimed: the field is null, not the grouping tag.
		expect(out.workspace).toBeNull()
	})

	it('@id:template-apply-manifest-tab-per-pane', async () => {
		const calls: string[][] = []
		const store = fakeStore({ [repo('pool')]: POOL_TABS_SPLIT })
		const wtOut = JSON.stringify({
			result: {
				root_pane: { pane_id: 'w9:root', tab_id: 'w9:t1', workspace_id: 'w9' },
				workspace: { workspace_id: 'w9' },
				worktree: { path: '/repo.worktrees/feat-x', branch: 'feat-x' },
			},
		})
		const program = buildProgram({
			env: { ...XDG, CYBER_MUX: 'herdr' },
			exec: tabsExec(calls, { 'worktree create': wtOut }),
			store,
		})
		await run(program, ['worktree', 'add', '--branch', 'feat-x', '--template', 'pool', '--format', 'json'])

		// The worktree's own workspace is the ONLY workspace: no second one is opened for the tabs.
		expect(calls.find((c) => c[1] === 'worktree' && c[2] === 'create')).toBeDefined()
		expect(calls.filter((c) => c[1] === 'workspace' && c[2] === 'create')).toEqual([])
		// The first tab is built INTO that region: its split targets the workspace's own root pane.
		const splits = calls.filter((c) => c[1] === 'pane' && c[2] === 'split')
		expect(splits).toHaveLength(1)
		expect(splits[0]).toContain('w9:root')
		// Every later tab opens as a tab in it — one `tab create` for the one later tab.
		const tabs = calls.filter((c) => c[1] === 'tab' && c[2] === 'create')
		expect(tabs).toHaveLength(1)
		expect(tabs[0]).toEqual(expect.arrayContaining(['--label', 'logs']))

		// And the manifest is the whole workspace: both tabs' panes, one flat list, against the
		// worktree root.
		const out = JSON.parse(logs.join('\n'))
		expect(out.root).toBe('/repo.worktrees/feat-x')
		expect(out.workspace).toBe('w9')
		expect(out.panes.map((p: { label: string; tab: number }) => [p.label, p.tab])).toEqual([
			['edit', 0],
			['test', 0],
			['tail', 1],
		])
	})

	// Single-tab template names no tabs, so each pane's tab comes back null (asserted below, alongside
	// this test's dir-degradation checks — the tab:null claim is what binds it to this scenario).
	it('@id:template-apply-manifest-tab-null-single', async () => {
		const stderr = captureStderr()
		const calls: string[][] = []
		const store = fakeStore({
			[repo('render-farm')]: {
				name: 'render-farm',
				panes: [{ label: 'dispatcher', dir: 'apps/render' }, { label: 'encoder' }],
			},
		})
		const exec = repoExec(calls, { 'worktree create': worktreeOut })
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'herdr' }, exec, store })
		await run(program, ['worktree', 'add', '--branch', 'feat-x', '--template', 'render-farm', '--format', 'json'])
		// The workspace opens at the worktree root — that is what the binding pins...
		const created = calls.find((c) => c[1] === 'worktree' && c[2] === 'create')!
		expect(created).not.toContain('apps/render')
		// ...so the manifest reports where the pane really is, rather than a place nothing opened.
		const out = JSON.parse(logs.join('\n'))
		expect(out.panes[0]).toEqual({
			label: 'dispatcher',
			pane: 'w9:root',
			dir: '/repo.worktrees/feat-x',
			command: null,
			tab: null,
		})
		// Degraded loudly, on stderr, so stdout stays machine-readable.
		expect(stderr.join('')).toContain('dispatcher')
		expect(stderr.join('')).toContain('apps/render')
	})
})

describe('spec:cyber-mux/cli/template/capture', () => {
	const REPO_DIR = '/repo/.cyber-mux/templates'
	const USER_DIR = '/home/u/.config/cyber-mux/templates'
	const XDG = { XDG_CONFIG_HOME: '/home/u/.config' }
	const POOL_4 = { name: 'pool-4', arrange: 'tiled', panes: [{ label: 'w1' }, { label: 'w2' }] }
	function repo(name: string): string {
		return `${REPO_DIR}/${name}.json`
	}
	function user(name: string): string {
		return `${USER_DIR}/${name}.json`
	}

	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	function catchExit() {
		return vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	}

	function captureStderr(): string[] {
		const lines: string[] = []
		vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
			lines.push(String(line))
			return true
		})
		return lines
	}

	function fakeStore(
		files: Record<string, unknown>,
	): TemplateStore & { reads: string[]; writes: Record<string, string> } {
		const raw: Record<string, string> = {}
		for (const [path, body] of Object.entries(files)) {
			raw[path] = typeof body === 'string' ? body : JSON.stringify(body)
		}
		const reads: string[] = []
		const writes: Record<string, string> = {}
		return {
			reads,
			writes,
			read(path) {
				reads.push(path)
				return raw[path] ?? null
			},
			list(dir) {
				return Object.keys(raw)
					.filter((p) => p.startsWith(`${dir}/`))
					.map((p) => p.slice(dir.length + 1, -'.json'.length))
					.sort()
			},
			dirExists: () => true,
			write(path, contents) {
				writes[path] = contents
				raw[path] = contents
			},
		}
	}

	// ── The caller's region: save's default subject and --from ──

	/** tmux, plus a region of three panes around `%1` — a live capture from tmux 3.6b. */
	function saveExec(calls: string[][], panes?: string): Exec {
		return (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb check below stay about the command itself.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (args[0] === 'list-panes') {
				return (
					panes ??
					[
						'%0\t0\t0\t119\t34\t/repo\tzeta\tzeta',
						'%2\t0\t35\t119\t15\t/repo/api\twatcher\tzeta',
						'%1\t120\t0\t80\t50\t/repo\teditor\tzeta',
					].join('\n')
				)
			}
			return ''
		}
	}

	const SAVE_ENV = { ...XDG, CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%0' }

	it('@id:template-capture-writes-repo-path', async () => {
		const calls: string[][] = []
		const store = fakeStore({})
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec(calls), store })
		await run(program, ['template', 'save', 'pool-3', '--format', 'text'])
		expect(logs).toEqual([`path  ${repo('pool-3')}`])
		const written = JSON.parse(store.writes[repo('pool-3')]!)
		expect(written.name).toBe('pool-3')
		expect(written.root.direction).toBe('right')
		expect(written.root.ratio).toBe(0.6)
		expect(written.root.first.ratio).toBe(0.7)
		expect(written.root.second).toEqual({ type: 'pane', label: 'editor' })
		expect(written.root.first.first).toEqual({ type: 'pane' })
		expect(JSON.stringify(written)).not.toContain('zeta')
		expect(written.root.first.second).toEqual({ type: 'pane', label: 'watcher', dir: 'api' })
		expect(JSON.stringify(written)).not.toContain('/repo')
	})

	it('@id:template-capture-from-names-region', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec(calls), store: fakeStore({}) })
		await run(program, ['template', 'save', 'pool-3', '--from', '%7'])
		expect(calls.find((c) => c[1] === 'list-panes' && c[2] === '-t')?.[3]).toBe('%7')
	})

	it('@id:template-capture-description-replaces-note', async () => {
		const store = fakeStore({})
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec([]), store })
		await run(program, ['template', 'save', 'pool-3', '--description', 'the review pool'])
		expect(JSON.parse(store.writes[repo('pool-3')]!).description).toBe('the review pool')
	})

	it('@id:template-capture-to-user-directory', async () => {
		const store = fakeStore({})
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec([]), store })
		await run(program, ['template', 'save', 'pool-3', '--to', 'user'])
		expect(Object.keys(store.writes)).toEqual([user('pool-3')])
	})

	it('@id:template-capture-refuses-overwrite', async () => {
		catchExit()
		captureStderr()
		const calls: string[][] = []
		const store = fakeStore({ [repo('pool-3')]: POOL_4 })
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec(calls), store })
		await expect(run(program, ['template', 'save', 'pool-3'])).rejects.toThrow('exit:1')
		expect(logs.join('\n')).toContain('--force to overwrite')
		expect(store.writes).toEqual({})
		expect(calls.some((c) => c[1] === 'list-panes')).toBe(false)
	})

	it('@id:template-capture-force-overwrites', async () => {
		const store = fakeStore({ [repo('pool-3')]: POOL_4 })
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec([]), store })
		await run(program, ['template', 'save', 'pool-3', '--force'])
		expect(JSON.parse(store.writes[repo('pool-3')]!).root).toBeDefined()
	})

	it('@id:template-capture-validates-name-first', async () => {
		catchExit()
		captureStderr()
		const calls: string[][] = []
		const store = fakeStore({})
		const program = buildProgram({ env: SAVE_ENV, exec: saveExec(calls), store })
		await expect(run(program, ['template', 'save', '../escape'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('invalid template name')
		expect(store.writes).toEqual({})
		expect(calls).toEqual([])
	})

	it('@id:template-capture-no-pane-refuses', async () => {
		catchExit()
		captureStderr()
		const calls: string[][] = []
		const store = fakeStore({})
		const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: saveExec(calls), store })
		await expect(run(program, ['template', 'save', 'pool-3'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('--from')
		expect(store.writes).toEqual({})
		expect(calls.some((c) => c[1] === 'list-panes')).toBe(false)
	})

	it('@id:template-capture-backend-no-geometry-refuses', async () => {
		catchExit()
		captureStderr()
		const store = fakeStore({})
		const original = tmuxMuxAdapter.regions
		try {
			delete (tmuxMuxAdapter as { regions?: unknown }).regions
			const program = buildProgram({ env: SAVE_ENV, exec: saveExec([]), store })
			await expect(run(program, ['template', 'save', 'pool-3'])).rejects.toThrow('exit:1')
		} finally {
			;(tmuxMuxAdapter as { regions?: unknown }).regions = original
		}
		expect(logs.join('\n')).toContain('tmux')
		expect(store.writes).toEqual({})
	})

	it('@id:template-capture-backend-refusal-outranks-missing-pane', async () => {
		// Both refusal conditions at once: a geometry-incapable backend AND no pane to capture around
		// (no CYBER_MUX_PANE, no --from). The backend-capability refusal is unconditional — --from cannot
		// rescue it — so it must win: exit 1 naming the backend, not exit 2 for the missing pane.
		catchExit()
		captureStderr()
		const store = fakeStore({})
		const original = tmuxMuxAdapter.regions
		try {
			delete (tmuxMuxAdapter as { regions?: unknown }).regions
			const program = buildProgram({ env: { ...XDG, CYBER_MUX: 'tmux' }, exec: saveExec([]), store })
			await expect(run(program, ['template', 'save', 'pool-3'])).rejects.toThrow('exit:1')
		} finally {
			;(tmuxMuxAdapter as { regions?: unknown }).regions = original
		}
		expect(logs.join('\n')).toContain('tmux')
		expect(logs.join('\n')).not.toContain('--from')
		expect(store.writes).toEqual({})
	})

	// ── Capturing a whole workspace: --workspace (herdr, with a real workspace tier) ──

	const TABS_3 = [
		{ tab_id: 'w1:t1', label: 'editor' },
		{ tab_id: 'w1:t2', label: 'logs' },
		{ tab_id: 'w1:t3', label: 'shell' },
	]
	const PANES_3 = [
		{ pane_id: 'w1:p1', tab_id: 'w1:t1', cwd: '/repo', label: 'edit' },
		{ pane_id: 'w1:p2', tab_id: 'w1:t1', cwd: '/repo/api', label: 'api' },
		{ pane_id: 'w1:p3', tab_id: 'w1:t2', cwd: '/repo/logs' },
		{ pane_id: 'w1:p4', tab_id: 'w1:t3', cwd: '/repo' },
		{ pane_id: 'w1:p5', tab_id: 'w1:t3', cwd: '/repo' },
	]
	const LAYOUT_OF: Record<string, Array<{ pane_id: string; rect: PaneRect }>> = {
		'w1:t1': [
			{ pane_id: 'w1:p1', rect: { x: 0, y: 0, width: 120, height: 50 } },
			{ pane_id: 'w1:p2', rect: { x: 120, y: 0, width: 80, height: 50 } },
		],
		'w1:t2': [{ pane_id: 'w1:p3', rect: { x: 0, y: 0, width: 200, height: 50 } }],
		'w1:t3': [
			{ pane_id: 'w1:p4', rect: { x: 0, y: 0, width: 200, height: 30 } },
			{ pane_id: 'w1:p5', rect: { x: 0, y: 30, width: 200, height: 20 } },
		],
	}

	type HerdrTab = { tab_id: string; label?: string }
	type HerdrPane = { pane_id: string; tab_id: string; cwd?: string; label?: string }

	function herdrWorkspaceExec(calls: string[][], workspace: { tabs: HerdrTab[]; panes: HerdrPane[] }): Exec {
		return (cmd, args) => {
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			const verb = args.slice(0, 2).join(' ')
			if (verb === 'pane get') {
				const pane = workspace.panes.find((p) => p.pane_id === args[2])
				return JSON.stringify({ result: { pane: { ...pane, workspace_id: 'w1' } } })
			}
			if (verb === 'tab list') return JSON.stringify({ result: { tabs: workspace.tabs } })
			if (verb === 'pane list') return JSON.stringify({ result: { panes: workspace.panes } })
			if (verb === 'pane layout') {
				const tab = workspace.panes.find((p) => p.pane_id === args[3])?.tab_id
				return JSON.stringify({ result: { layout: { panes: tab ? LAYOUT_OF[tab] : [] } } })
			}
			return ''
		}
	}

	const WS_3 = { tabs: TABS_3, panes: PANES_3 }
	const HERDR_ENV = { ...XDG, CYBER_MUX: 'herdr', CYBER_MUX_PANE: 'w1:p1' }

	const TAB_1_TREE = {
		type: 'split',
		direction: 'right',
		ratio: 0.6,
		first: { type: 'pane', label: 'edit' },
		second: { type: 'pane', label: 'api', dir: 'api' },
	}
	const TAB_2_TREE = { type: 'pane', dir: 'logs' }
	const TAB_3_TREE = {
		type: 'split',
		direction: 'down',
		ratio: 0.6,
		first: { type: 'pane' },
		second: { type: 'pane' },
	}

	it('@id:template-capture-workspace-captures-all-tabs', async () => {
		const store = fakeStore({})
		const program = buildProgram({ env: HERDR_ENV, exec: herdrWorkspaceExec([], WS_3), store })
		await run(program, ['template', 'save', 'pool', '--workspace'])
		const written = JSON.parse(store.writes[repo('pool')]!)
		expect(written.tabs).toHaveLength(3)
		expect(written.root).toBeUndefined()
		expect(written.tabs.map((t: { root: unknown }) => t.root)).toEqual([TAB_1_TREE, TAB_2_TREE, TAB_3_TREE])
	})

	it('@id:template-capture-default-caller-region', async () => {
		const store = fakeStore({})
		const program = buildProgram({ env: HERDR_ENV, exec: herdrWorkspaceExec([], WS_3), store })
		await run(program, ['template', 'save', 'pool'])
		const written = JSON.parse(store.writes[repo('pool')]!)
		expect(written.root).toEqual(TAB_1_TREE)
		expect(written.tabs).toBeUndefined()
	})

	it('@id:template-capture-bare-save-reveals-left-out', async () => {
		const stderr = captureStderr()
		const store = fakeStore({})
		const program = buildProgram({ env: HERDR_ENV, exec: herdrWorkspaceExec([], WS_3), store })
		await run(program, ['template', 'save', 'pool', '--format', 'text'])
		expect(logs[0]).toBe(`path  ${repo('pool')}`)
		const out = logs.join('\n')
		expect(out).toContain('3 tabs')
		expect(out).toContain('help:')
		expect(out).toContain('cyber-mux template save pool --workspace')
		expect(stderr.join('')).toBe('')
	})

	it('@id:template-capture-json-path-and-help', async () => {
		const store = fakeStore({})
		const program = buildProgram({ env: HERDR_ENV, exec: herdrWorkspaceExec([], WS_3), store })
		await run(program, ['template', 'save', 'pool', '--format', 'json'])
		const payload = JSON.parse(logs.join('\n'))
		expect(payload.path).toBe(repo('pool'))
		expect(Array.isArray(payload.help)).toBe(true)
		expect(payload.help[0]).toContain('3 tabs')
		expect(payload.help[0]).toContain('cyber-mux template save pool --workspace')
	})

	/** tmux with an unset grouping tag — a window nobody grouped, for the no-workspace-tier refusal. */
	function untaggedTmuxExec(calls: string[][]): Exec {
		return (cmd, args) => {
			// Every tmux call this exec serves leads with `-u` (see `runTmux` in mux.tmux.ts, #177); strip
			// it before recording so `calls` and the verb checks below stay about the command itself.
			if (cmd === 'tmux') {
				expect(args[0]).toBe('-u')
				args = args.slice(1)
			}
			calls.push([cmd, ...args])
			if (cmd === 'git') return args.includes('--git-common-dir') ? '/repo/.git' : ''
			if (args[0] === 'display-message') return '@1\t\tzsh'
			if (args[0] === 'list-panes') {
				return ['%0\t0\t0\t119\t50\t/repo\tzeta\tzeta', '%1\t120\t0\t80\t50\t/repo/api\tzeta\tzeta'].join('\n')
			}
			return ''
		}
	}

	it('@id:template-capture-backend-no-tabs-refuses', async () => {
		catchExit()
		captureStderr()
		const store = fakeStore({})
		const original = tmuxMuxAdapter.regions
		try {
			delete (tmuxMuxAdapter as { regions?: unknown }).regions
			const program = buildProgram({
				env: { ...XDG, CYBER_MUX: 'tmux', CYBER_MUX_PANE: '%0' },
				exec: untaggedTmuxExec([]),
				store,
			})
			await expect(run(program, ['template', 'save', 'pool', '--workspace'])).rejects.toThrow('exit:1')
		} finally {
			;(tmuxMuxAdapter as { regions?: unknown }).regions = original
		}
		expect(logs.join('\n')).toContain('tmux')
		expect(store.writes).toEqual({})
	})
})

describe('spec:cyber-mux/cli/agent', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	function catchExit() {
		return vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	}

	const HERDR_ENV = { CYBER_MUX: 'herdr' }
	/** A herdr pane list carrying the 0.7.5 per-pane agent_status feed. */
	const PANE_LIST_WORKING = JSON.stringify({
		result: { panes: [{ pane_id: 'w3:p1', agent: 'claude', agent_status: 'working', cwd: '/repo' }] },
	})
	/** herdr's `agent wait` envelope — the reached status at `.result.agent.agent_status`. */
	const WAIT_REACHED = (status: string) =>
		JSON.stringify({ result: { agent: { pane_id: 'w3:p1', agent_status: status }, type: 'agent_info' } })

	// ── agent status: a snapshot that degrades, never refuses ──

	it('cli-agent-status-prints-herdr', async () => {
		const program = buildProgram({ env: HERDR_ENV, exec: fakeHerdrExec([], { 'pane list': PANE_LIST_WORKING }) })
		await run(program, ['agent', 'status', 'w3:p1'])
		expect(logs.join('\n')).toContain('working')
	})

	it('cli-agent-status-json-payload', async () => {
		const program = buildProgram({ env: HERDR_ENV, exec: fakeHerdrExec([], { 'pane list': PANE_LIST_WORKING }) })
		await run(program, ['agent', 'status', 'w3:p1', '--format', 'json'])
		expect(JSON.parse(logs.join('\n'))).toEqual({ pane: 'w3:p1', agentStatus: 'working' })
	})

	it('cli-agent-status-no-feed-degrades', async () => {
		// A tmux pane — no agent-state feed. The pane still resolves and prints; no agentStatus, exit 0.
		const exit = catchExit()
		const paneList = '%1\tclaude\t/repo\tworker\tzeta'
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec([], { 'list-panes': paneList }) })
		await run(program, ['agent', 'status', '%1', '--format', 'text'])
		expect(logs.join('\n')).toContain('%1')
		expect(logs.join('\n')).not.toContain('agentStatus')
		// Degraded truthfully, not refused — no non-zero exit was taken.
		expect(exit).not.toHaveBeenCalled()
	})

	// ── agent wait: drives herdr's capability, or refuses naming the backend ──

	it('cli-agent-wait-drives-herdr', async () => {
		const calls: string[][] = []
		const program = buildProgram({
			env: HERDR_ENV,
			exec: fakeHerdrExec(calls, { 'pane list': PANE_LIST_WORKING, 'agent wait': WAIT_REACHED('idle') }),
		})
		await run(program, ['agent', 'wait', 'w3:p1', '--until', 'idle', '--timeout', '5000'])
		expect(logs.join('\n')).toContain('idle')
		expect(calls.find((c) => c[0] === 'agent' && c[1] === 'wait')).toEqual([
			'agent',
			'wait',
			'w3:p1',
			'--until',
			'idle',
			'--timeout',
			'5000',
		])
	})

	it('cli-agent-wait-drives-otty', async () => {
		// otty is the SECOND backend with the capability, and it drives a different primitive:
		// `otty pane wait --pane <id>`, not herdr's `agent wait`. A satisfied wait prints nothing, so the
		// runner answers '' — which must still be a success, not a failure.
		const calls: string[][] = []
		const program = buildProgram({
			env: { CYBER_MUX: 'otty', CYBER_MUX_PANE: 'pane:7' },
			exec: (_cmd, args) => {
				calls.push(args)
				return args.slice(0, 2).join(' ') === 'pane wait' ? '' : null
			},
		})
		await run(program, ['agent', 'wait', 'pane:7', '--timeout', '5000'])
		expect(logs.join('\n')).toContain('idle')
		expect(calls.find((c) => c[0] === 'pane' && c[1] === 'wait')).toEqual([
			'pane',
			'wait',
			'--pane',
			'pane:7',
			'--timeout-secs',
			'5',
		])
	})

	it('cli-agent-wait-states-unsupported-refused', async () => {
		// A backend that HAS the wait but cannot end it where the caller asked. backend-unsupported at
		// exit 1 like its sibling, but the fix hint is the REAL one — narrow --until, not "use herdr".
		catchExit()
		const program = buildProgram({
			env: { CYBER_MUX: 'otty', CYBER_MUX_PANE: 'pane:7' },
			exec: () => null,
		})
		await expect(run(program, ['agent', 'wait', 'pane:7', '--until', 'blocked'])).rejects.toThrow('exit:1')
		const out = logs.join('\n')
		expect(out).toContain('backend-unsupported')
		expect(out).toContain('otty can only end an agent wait on idle')
		expect(out).toContain('--until idle')
		// Not the no-capability hint — that would send the caller to the wrong backend entirely.
		expect(out).not.toContain('run agent wait on herdr or otty')
	})

	it('cli-agent-wait-unsupported-refused', async () => {
		// The outline's three rows — every backend with no agent-lifecycle capability is refused with
		// backend-unsupported at exit 1, the help line naming the herdr-only constraint. The refusal is
		// BEFORE any exec (the exec here returns null unconditionally and is never consulted for it).
		for (const backend of ['tmux', 'wezterm', 'zellij']) {
			logs.length = 0
			catchExit()
			const program = buildProgram({ env: { CYBER_MUX: backend }, exec: () => null })
			await expect(run(program, ['agent', 'wait', 'p1'])).rejects.toThrow('exit:1')
			const out = logs.join('\n')
			expect(out).toContain('backend-unsupported')
			expect(out).toContain(backend)
			expect(out.toLowerCase()).toContain('herdr')
		}
	})

	it('cli-agent-wait-unsupported-outranks-missing-pane', async () => {
		// agent wait with NO pane on a backend with no agent-lifecycle capability: the backend refusal
		// (exit 1) is UNCONDITIONAL — no pane on this backend can be waited on — so it outranks the
		// missing pane (exit 2), and no candidate listing is attempted. The refusal is raised before
		// resolveTarget can enumerate, so the deeper "why NO invocation can succeed here" answer wins.
		for (const backend of ['tmux', 'wezterm', 'zellij']) {
			logs.length = 0
			catchExit()
			const program = buildProgram({ env: { CYBER_MUX: backend }, exec: () => null })
			await expect(run(program, ['agent', 'wait'])).rejects.toThrow('exit:1')
			const out = logs.join('\n')
			expect(out).toContain('backend-unsupported')
			expect(out).not.toContain('missing-pane')
		}
	})
})

/**
 * The `wait` verb — agent-first in the two ways that matter: the verdict rides the EXIT CODE (0 matched,
 * 1 timed out), and a timeout still prints the pane's own output so a caller that guessed the wrong
 * pattern sees what the pane actually said instead of an error with the evidence discarded.
 */
describe('cyber-mux wait — portable wait-for-output', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
		vi.spyOn(process, 'exit').mockImplementation((code) => {
			throw new Error(`exit:${code}`)
		})
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('exits 0 and names the matching line when the pattern is already on screen', async () => {
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'capture-pane': 'booting\nserver ready on :8080', 'has-session': '' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		// No `exit:` throw — a match leaves the process's own success status alone.
		await run(program, ['wait', '%3', '--match', 'ready', '--format', 'text'])
		expect(logs.join('\n')).toContain('matched  true')
		expect(logs.join('\n')).toContain('server ready on :8080')
		expect(drives(calls)).toContainEqual(['capture-pane', '-p', '-t', '%3'])
	})

	it('exits 1 on a timeout, still printing the snapshot the verdict was reached on', async () => {
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'capture-pane': 'still booting', 'has-session': '' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		// `--timeout 0` still takes its one look at the pane, so this asserts the timeout path without
		// spending the wall-clock a real deadline would.
		await expect(
			run(program, ['wait', '%3', '--match', 'ready', '--timeout', '0', '--format', 'json']),
		).rejects.toThrow('exit:1')
		const payload = JSON.parse(logs.join('\n'))
		expect(payload).toEqual({ pane: '%3', matched: false, output: 'still booting' })
	})

	it('forwards a regex and a line scope to the backend read it polls', async () => {
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'capture-pane': 'listening on 8080', 'has-session': '' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		await run(program, ['wait', '%3', '--regex', 'on \\d+', '--lines', '20'])
		expect(drives(calls)).toContainEqual(['capture-pane', '-p', '-t', '%3', '-S', '-20'])
	})

	it('answers a missing pane with the candidate listing every pane verb uses', async () => {
		// The convention CR 95 landed: `[pane]` is optional at the parser so the missing pane is this
		// CLI's own coded error with the live panes as candidates, not commander's bare missing-argument.
		const calls: string[][] = []
		const exec = fakeTmuxExec(calls, { 'list-panes': '%3\tzsh\t/unit' })
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec })
		await expect(run(program, ['wait', '--match', 'ready'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('missing-pane')
	})

	it('refuses a wait with no pattern — a usage error, nothing driven', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		await expect(run(program, ['wait', '%3'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('missing-argument')
		expect(drives(calls)).toEqual([])
	})

	it('refuses both patterns at once rather than picking a winner', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		await expect(run(program, ['wait', '%3', '--match', 'a', '--regex', 'a'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('conflicting-options')
		expect(drives(calls)).toEqual([])
	})

	it('refuses a malformed regex before waiting on anything', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		await expect(run(program, ['wait', '%3', '--regex', 'ready('])).rejects.toThrow('exit:2')
		expect(drives(calls)).toEqual([])
	})

	it('refuses a non-numeric timeout as a usage error', async () => {
		const calls: string[][] = []
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: fakeTmuxExec(calls) })
		await expect(run(program, ['wait', '%3', '--match', 'ready', '--timeout', 'soon'])).rejects.toThrow('exit:2')
		expect(logs.join('\n')).toContain('invalid-value')
		expect(logs.join('\n')).toContain('expected for --timeout: number')
		expect(drives(calls)).toEqual([])
	})

	it('reports a gone pane as this CLI’s own pane-not-found, never a timeout', async () => {
		// Nothing answers, so the liveness probe finds no pane — exit 1 under the coded surface every
		// other pane verb uses, rather than a silent full-timeout wait.
		const program = buildProgram({ env: { CYBER_MUX: 'tmux' }, exec: () => null })
		await expect(run(program, ['wait', '%404', '--match', 'ready', '--timeout', '60000'])).rejects.toThrow('exit:1')
		expect(logs.join('\n')).toContain('pane-not-found')
	})
})

describe('home view', () => {
	let logs: string[]

	beforeEach(() => {
		logs = []
		vi.spyOn(process.stdout, 'write').mockImplementation(captureInto(() => logs))
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('a bare invocation answers with live data, not an error, even with no multiplexer', async () => {
		const program = buildProgram({ env: {}, exec: () => null })
		await run(program, [])
		const out = logs.join('\n')
		expect(out).toContain('description:')
		expect(out).toContain('panes: none')
		// core appends the root's commands as the last help line
		expect(out).toContain('valid commands for `cyber-mux`: doctor, mode, open, send')
	})
})
