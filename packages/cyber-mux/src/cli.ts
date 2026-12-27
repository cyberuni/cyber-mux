import { join } from 'node:path'
import { type Answer, cli, t as ct, document, exitCodes } from 'clibuilder'
import { homeHeader } from 'clibuilder/axi'
import type { PruneOutcome } from 'cyber-agentkit/worktrees'
import pkg from '../package.json' with { type: 'json' }
import { AgentLifecycleUnsupportedError, deriveAgentWait } from './agent.ts'
import { AgentWaitStatesUnsupportedError } from './agent-states.ts'
import { callerPane, resolveMuxAdapter } from './backend.ts'
import { AmbiguousPaneError, CliError, MissingPaneError } from './cli-error.ts'
import { AT_OPTION, ENV_OPTION, LABEL_OPTION, parseEnv } from './cli-options.ts'
import { type Exec, nodeExec } from './exec.ts'
import { canFloatPanes, FloatingPanesUnsupportedError } from './floating.ts'
import {
	focusAndRecord,
	focusBack,
	JumpBackError,
	type JumpContext,
	type JumpStore,
	jumpStatePath,
	nodeJumpStore,
	recordOnly,
} from './jump-history.ts'
import type { AgentStatus, LivePane, MuxAdapter, MuxPlacement, MuxTarget } from './mux.ts'
import { currentPane, probeMultiplexer } from './mux-probe.ts'
import { nodeNewId } from './new-id.ts'
import { answer, fields, lines, step, table, tildify } from './output.ts'
import { type OpenPrompt, realPrompt } from './prompt.ts'
import {
	collectPanes,
	isValidTemplateName,
	parseTemplate,
	resolveTree,
	type Template,
	validateTemplate,
} from './template.ts'
import { CaptureUnsupportedError, deriveRegionCapture, deriveWorkspaceCapture } from './template-capture.ts'
import {
	applyEdits,
	type EditAnswer,
	type EditField,
	type EditInput,
	type EditSlot,
	parseSet,
	planEdits,
	readEditInput,
	resolveSets,
	slotRef,
	toAnswers,
} from './template-edit.ts'
import {
	applyTemplateToRegion,
	openTemplate,
	TemplateApplyError,
	type TemplateManifest,
	templateRootPane,
} from './template-session.ts'
import {
	listTemplates,
	nodeTemplateStore,
	type ResolvedTemplate,
	resolveTemplate as resolveTemplateSource,
	type TemplateSource,
	type TemplateStore,
	templateDirs,
} from './template-store.ts'
import { gitWorktreeAdapter, WorktreeGitError } from './worktree.ts'
import {
	addAndOpenWorktree,
	listWorktrees,
	nextSlotPath,
	type OpenedWorktree,
	openExistingWorktree,
	primaryCheckout,
	provisionWorktree,
	pruneUnboundWorktrees,
	removeWorktree,
} from './worktree-session.ts'

// NOTE: the verb surface below is provisional — the behavior spec is the next milestone and may
// rename verbs, adjust flags, or split concerns (e.g. move `nudge` behind its own group).

/** The env/exec pair every command resolves the backend and multiplexer through — injected so the
 * CLI can be driven deterministically in tests, the same seam every adapter already takes. */
export interface CliDeps {
	env: NodeJS.ProcessEnv
	exec: Exec
	/** The filesystem half, for the `template` group — injected for the same reason `exec` is: it is the
	 * only way `template` can be driven hermetically in tests, with no real templates on disk. Optional
	 * at this boundary so a caller that drives no template command need not know the seam exists. */
	store?: TemplateStore | undefined
	/** The interactive half, for `template edit` — injected for the same reason `store` is, and a
	 * FACTORY rather than a live prompt so no other verb pays stdin for its existence (`prompt.ts`
	 * has the why). */
	prompt?: OpenPrompt | undefined
	/** The jump-history file `focus` records into and `focus --back` reads — injected for the same
	 * reason `store` is. Defaults to `jumpStatePath(env)` on disk. */
	jumps?: JumpStore | undefined
}

/** `CliDeps` with every optional dep resolved — what each command is actually handed. */
interface Deps {
	env: NodeJS.ProcessEnv
	exec: Exec
	store: TemplateStore
	prompt: OpenPrompt
	jumps: JumpStore
}

const DEFAULT_DEPS: CliDeps = { env: process.env, exec: nodeExec, store: nodeTemplateStore, prompt: realPrompt }

/** One command in the tree, its argument and option shapes erased. */
export type MuxCommand = cli.Command

/**
 * Declare a command with its `run` arguments typed from its own `arguments`/`options`, then erase those
 * shapes so commands of different signatures can sit side by side in one tree. The erasure is sound
 * because clibuilder only ever calls `run` with the arguments the same declaration describes.
 */
function muxCommand<AName extends string, A extends cli.Command.Argument<AName>[], O extends cli.Command.Options>(
	cmd: cli.Command<Record<string, never>, cli.ConfigSchema, A, O>,
): MuxCommand {
	return cmd as unknown as MuxCommand
}

/**
 * Resolve the adapter for the multiplexer this process is inside, failing with a coded `no-mux` error
 * when there is none. The underlying throw is TRANSLATED, never forwarded — `resolveMuxAdapter`
 * names `$TMUX`/`$HERDR_ENV`, which is backend plumbing an agent driving cyber-mux cannot act on; the
 * help names how to get a backend through this CLI instead.
 */
function adapter(deps: Deps): MuxAdapter {
	try {
		return resolveMuxAdapter(deps.env, deps.exec)
	} catch {
		throw noMux()
	}
}

/** No multiplexer around this process — an operation failure (exit 1), not a usage error. */
function noMux(): CliError {
	return new CliError({
		code: 'no-mux',
		message: 'no multiplexer detected around this process',
		help: 'run cyber-mux inside tmux or herdr, or set CYBER_MUX to name one',
		exitCode: exitCodes.error,
	})
}

/** A locator that resolved to no live pane — a pane verb's not-found. Exit 1: a real operation
 * failure, distinct from a malformed argument. */
function paneNotFound(locator: string): CliError {
	return new CliError({
		code: 'pane-not-found',
		message: `pane "${locator}" matched no live pane`,
		help: 'list the live panes with: cyber-mux list',
		exitCode: exitCodes.error,
	})
}

/**
 * `send text`/`send keys` given a pane but no payload — a usage error (exit 2), the fix is to add the
 * payload. The payload argument is optional at the parser (`[text]`/`[keys...]`) only so a bare
 * `send text` resolves its MISSING pane through `resolveTarget` and lists candidates rather than
 * tripping the parser's own missing-argument error first; once a pane is resolved, an absent payload is
 * caught here so the operation never runs on nothing.
 */
function missingSendPayload(verb: 'text' | 'keys'): CliError {
	return verb === 'text'
		? new CliError({
				code: 'missing-argument',
				message: 'send text needs the text to type',
				help: 'pass the text: cyber-mux send text <pane> <text>',
				exitCode: exitCodes.usage,
			})
		: new CliError({
				code: 'missing-argument',
				message: 'send keys needs at least one key to press',
				help: 'pass one or more keys: cyber-mux send keys <pane> <keys...>',
				exitCode: exitCodes.usage,
			})
}

/** A malformed template name — a usage error (exit 2): the fix is a different name, nothing was
 * attempted. The same family a missing required argument is in. */
function invalidTemplateName(name: string): CliError {
	return new CliError({
		code: 'invalid-template-name',
		message: `invalid template name "${name}" — a name must match [a-z0-9][a-z0-9-]* and be a plain filename stem`,
		help: 'use a lowercase stem like pool-4',
		exitCode: exitCodes.usage,
	})
}

/**
 * A git/worktree operation that refused or failed — exit 1. A coded surface already on its way out (a
 * `no-mux`, a resolved-template error, an apply failure) passes through untouched rather than being
 * flattened into this generic one. A `WorktreeGitError` is this CLI's own worktree text (a refusal
 * naming `--force`, a primary-checkout guard), which is kept because the frozen worktree refusals are
 * asserted on it. Anything else reaching here comes from the session adapter opening/binding the
 * worktree's pane (`session.tmux.ts`/`session.herdr.ts`) and embeds the backend's own name plus its raw
 * stderr (`withReason`, `exec.lastError`) — AXI #6 forbids leaking a dependency's name or text, so that
 * detail is not load-bearing for the agent and goes to stderr as a diagnostic only; stdout carries this
 * CLI's own coded, translated error.
 */
function worktreeFailure(err: unknown): CliError {
	if (err instanceof CliError) return err
	// `--at pane:float` on a backend with no floating pane, asked through a worktree verb. The library's
	// refusal, surfaced under its own code rather than swallowed by the generic `worktree-failed` below:
	// nothing about the worktree failed, and telling a caller to "check the worktree path" would send
	// them after the wrong thing entirely.
	if (err instanceof FloatingPanesUnsupportedError) return floatingUnsupported(err)
	if (err instanceof WorktreeGitError) {
		return new CliError({
			code: 'worktree-failed',
			message: err.message,
			help: 'check the worktree path and its state, then re-run',
			exitCode: exitCodes.error,
		})
	}
	if (err instanceof Error && err.message) process.stderr.write(`${err.message}\n`)
	return new CliError({
		code: 'worktree-failed',
		message: 'the worktree operation failed',
		help: 'check the worktree path and its state, then re-run',
		exitCode: exitCodes.error,
	})
}

/**
 * Resolve a locator — a pane id or a human label — to the one pane it names.
 *
 * **Id first, then name.** An id can never be made to mean something else by a person renaming an
 * unrelated pane, so every caller that passes ids today keeps working no matter what anyone labels.
 * That also makes ambiguity a fuzzy-tier condition only: an id hit and a label hit are not peers, so
 * they are not candidates to choose between — the same ladder git, Docker and tmux resolve targets by.
 *
 * **An id is recognized by EXISTENCE, never by syntax.** The question asked is "does a live pane carry
 * this id?", not "does this string look like an id?". Docker sniffs shape (`sg-` → an id) and it is
 * the cheaper rule, refused here: encoding a backend's id format in the CLI is exactly the backend
 * leak this seam exists to prevent, and every new backend would owe a new syntax rule. It is also
 * wrong on a real case — `%9` is id-SHAPED, but if no pane carries it as an id and one carries it as a
 * label, a sniffer reports a missing pane while the live list finds the label.
 *
 * One `listPanes` read answers both halves, so name support costs the id path a single query and no
 * behavior. The SEAM is untouched: adapters keep receiving concrete ids, and never learn that a name
 * was ever involved.
 *
 * A locator matching NOTHING resolves to itself, deliberately — it is handed to the backend as an id
 * and takes the verb's existing not-found path (exit 1). Failing here instead would make every verb's
 * "no such pane" message this function's to write.
 */
function resolveTarget(deps: Deps, a: MuxAdapter, locator: string | undefined): MuxTarget {
	// No locator at all is a usage error (exit 2), and it is caught HERE — the single chokepoint every
	// pane verb resolves through — so one throw covers them all. The old "no backend called" guarantee
	// is deliberately gone (CR 95): the live panes ARE enumerated so they can be listed as candidates,
	// the caller's deterministic next move after "missing pane" folded into the error. A listing that
	// cannot be read costs the candidates, not the error — the missing pane is still reported.
	if (!locator) {
		let listed: LivePane[] = []
		try {
			listed = a.listPanes(deps.exec)
		} catch {
			// Cannot enumerate; the error carries no candidates and points at `cyber-mux list` instead.
		}
		throw new MissingPaneError(listed.map((p) => ({ id: p.id, label: p.label ?? null, cwd: p.cwd ?? null })))
	}
	let panes: LivePane[]
	try {
		panes = a.listPanes(deps.exec)
	} catch {
		// A listing that cannot be read must not deny an id that would have worked — the id path never
		// needed this query. Degrade to the pre-resolution behavior rather than failing the verb.
		return { id: locator }
	}
	if (panes.some((p) => p.id === locator)) return { id: locator }
	const named = panes.filter((p) => p.label === locator)
	if (named.length === 1) return { id: named[0]!.id }
	// Guessing (first match, most recent, the focused one) would act on a pane the caller never named,
	// which is worse than making them look. The caller is present and is the only one who can say.
	if (named.length > 1) {
		throw new AmbiguousPaneError(
			locator,
			named.map((p) => ({ id: p.id, label: p.label ?? null, cwd: p.cwd ?? null })),
		)
	}
	return { id: locator }
}

/**
 * Run a pane verb's body, translating a backend throw into a `pane-not-found` on the way out.
 *
 * `resolveTarget` hands an unmatched locator to the backend as an id, so a bad target surfaces as the
 * backend's OWN diagnostic — which must never reach the caller: an agent handed a tmux/herdr error
 * cannot act on it through cyber-mux. A `CliError` already on its way out (a `no-mux` from `adapter`,
 * an ambiguity from `resolveTarget`) is a coded surface and passes through untouched; anything else is
 * the multiplexer's raw failure and becomes this CLI's own code and help instead.
 */
function paneVerb<T>(locator: string | undefined, body: () => T): T {
	try {
		return body()
	} catch (err) {
		if (err instanceof CliError) throw err
		// A missing locator is pre-empted by `resolveTarget`'s `MissingPaneError` (a `CliError`, rethrown
		// above), so reaching here means a locator WAS given and the backend rejected it as a pane.
		throw paneNotFound(locator ?? '')
	}
}

/**
 * The backend when there is one, `undefined` when there is not — unlike `adapter`, which fails. For
 * verbs whose subject is git (`worktree list`/`remove`): a multiplexer can only ever add to the
 * answer, so its absence must not deny one.
 */
function optionalAdapter(deps: Deps): MuxAdapter | undefined {
	try {
		return resolveMuxAdapter(deps.env, deps.exec)
	} catch {
		return undefined
	}
}

/**
 * One shape for every verb that opens a worktree. The text form drops nullish fields, so a bare
 * `worktree add` — which opens nothing — prints exactly what it always did.
 *
 * When the chosen placement cost the workspace grouping, the backend could have grouped this worktree
 * and did not — worth saying out loud. Per axi/'s #9 that next move rides in the answer on STDOUT as a
 * `help` line, not on stderr the agent never reads; `workspace: null` is the machine-readable half of
 * the same report. `regroupCommand` is the caller's own verb re-stated with `--at workspace`, so the
 * flag that would have grouped it is named as a concrete command. Emitted only when a grouping was
 * actually lost (#9's omit-when-self-contained rule), so `help` never rides along otherwise.
 */
function openedWorktreeAnswer(opened: OpenedWorktree, regroupCommand: string): Answer {
	const help = opened.degraded
		? [step('opened ungrouped — pass --at workspace to group it with the repo', regroupCommand)]
		: []
	return answer(
		{
			root: opened.worktree.root,
			branch: opened.worktree.branch,
			pane: opened.target.id,
			workspace: opened.workspace ?? null,
		},
		(v) => fields({ root: v.root, branch: v.branch, pane: v.pane, workspace: v.workspace }),
		help,
	)
}

/**
 * `--template`, the exact sibling of `--launch`: both answer "what runs in the space you are opening",
 * one for a single pane and one for a pool. Mutually exclusive by construction — the parser rejects
 * the pair rather than picking a winner.
 *
 * Conflicts with both `--launch` (one command line for the space) and `--env` (the template owns its
 * own panes' env) — each answers "what is in the space you are opening", and a template names all of it.
 */
const TEMPLATE_OPTION = {
	description: 'Named template to build in the opened space',
	type: ct.string().optional(),
	conflicts: ['launch', 'env'],
}

/**
 * The consent a repository-supplied template needs before its `command` or `env` reaches a shell.
 * Those files arrive with a checkout, so opening one by name must not be enough to run them. `env`
 * counts: a variable like `BASH_ENV` or `PROMPT_COMMAND` runs code as the shell starts.
 */
const ALLOW_REPO_COMMANDS_OPTION = {
	description: "Run the commands and env of a template from the repository's .cyber-mux/templates",
	type: ct.boolean().optional(),
}

/** Every pane of a template that would run or set something, across every tab. */
function runnablePanes(template: Template) {
	return (template.tabs ?? [template])
		.flatMap((tree) => collectPanes(resolveTree(tree)))
		.filter((pane) => pane.command || Object.keys(pane.env ?? {}).length > 0)
		.map((pane) => ({ label: pane.label ?? null, command: pane.command ?? null, env: pane.env ?? null }))
}

/** Refuse a repository template that runs or sets anything, unless the caller allowed it. Called
 * BEFORE any side effect, on the same bytes apply then builds from. */
function assertRepoTemplateAllowed(resolved: ResolvedTemplate & { template: Template }, allowed: boolean | undefined) {
	if (allowed || resolved.source !== 'repo') return
	const panes = runnablePanes(resolved.template)
	if (panes.length === 0) return
	throw new CliError({
		code: 'repo-template-not-allowed',
		message: `template "${resolved.stem}" comes from the repository and sets commands or env; none were run`,
		details: {
			path: resolved.path,
			// A detail row holds scalars only, so a pane's env travels as its JSON text.
			panes: panes.map((pane) => ({ ...pane, env: pane.env && JSON.stringify(pane.env) })),
		},
		help: `review it with: cyber-mux template show ${resolved.stem}, then re-run with --allow-repo-commands`,
		exitCode: exitCodes.error,
	})
}

/** Text from a template, made safe to print at a terminal: no control or bidi characters survive. */
function printable(value: unknown): string {
	return JSON.stringify(value).replace(
		/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
	)
}

/**
 * The picker's form of the same consent: show what a repository template would run and ask. Anything
 * but `y`/`yes`, including a closed stream, declines.
 */
async function confirmRepoTemplate(deps: Deps, resolved: ResolvedTemplate & { template: Template }): Promise<boolean> {
	const panes = runnablePanes(resolved.template)
	if (panes.length === 0) return true
	const listing = panes
		.map((pane) =>
			[
				pane.command === null ? null : `command: ${printable(pane.command)}`,
				pane.env === null ? null : `env: ${printable(pane.env)}`,
			]
				.filter((part) => part !== null)
				.join('  '),
		)
		.map((line) => `  ${line}`)
		.join('\n')
	const prompt = deps.prompt()
	try {
		const line = await prompt.ask(
			`"${resolved.stem}" comes from the repository (${tildify(resolved.path)}) and would run:\n${listing}\nRun it? [y/N] `,
		)
		return /^y(es)?$/i.test(line?.trim() ?? '')
	} finally {
		prompt.close()
	}
}

/**
 * A required flag the caller left out — a usage error (exit 2), the fix is to add it. clibuilder
 * validates only the options that were PASSED, so a mandatory one is checked here, before anything runs.
 */
function requireOption(value: string | undefined, flag: string, usage: string): string {
	if (value !== undefined) return value
	throw new CliError({
		code: 'missing-argument',
		message: `missing required option --${flag}`,
		help: `provide it: ${usage}`,
		exitCode: exitCodes.usage,
	})
}

/**
 * Resolve, parse and validate a template — the whole answer BEFORE any side effect. A typo in a
 * template name must never leave a worktree behind, and an invalid template must not either, so every
 * caller runs this before it opens or creates anything.
 */
function resolveTemplate(
	deps: Deps,
	opts: { name?: string | undefined; file?: string | undefined },
): ResolvedTemplate & { template: Template } {
	// A malformed NAME is a usage error (exit 2), and it is caught HERE — before `resolveTemplateSource` reads —
	// so it is told apart from a well-formed name that simply resolves nowhere (exit 1, below). The name
	// is a lookup key that must also be a filename; `../../../etc/pwd` must never get as far as a read.
	if (opts.name !== undefined && opts.file === undefined && !isValidTemplateName(opts.name)) {
		throw invalidTemplateName(opts.name)
	}
	let resolved: ResolvedTemplate
	try {
		resolved = resolveTemplateSource({
			name: opts.name,
			file: opts.file,
			store: deps.store,
			exec: deps.exec,
			env: deps.env,
		})
	} catch (err) {
		// A well-formed name that resolves nowhere is a failed lookup, not malformed input (exit 1). The
		// message is this CLI's own — it names the directories it searched — so it is kept, not a backend's.
		throw new CliError({
			code: 'template-not-found',
			message: err instanceof Error ? err.message : String(err),
			help: 'list the templates resolvable from here with: cyber-mux template list',
			exitCode: exitCodes.error,
		})
	}
	let parsed: unknown
	try {
		parsed = parseTemplate(resolved.raw)
	} catch (err) {
		throw new CliError({
			code: 'invalid-template',
			message: `${resolved.path}: ${err instanceof Error ? err.message : String(err)}`,
			help: 'fix the template JSON, then re-run',
			exitCode: exitCodes.error,
		})
	}
	// A template's CONTENT being invalid is a predicate answer (exit 1), not a usage error — the
	// invocation was well-formed, the fix is to the file. Every error at once, one `errors` entry each,
	// each naming its own JSON path — first-only would make a template with three mistakes take three
	// runs to fix.
	const errors = validateTemplate(parsed, resolved.stem)
	if (errors.length > 0) {
		throw new CliError({
			code: 'invalid-template',
			message: `template "${resolved.stem}" has ${errors.length} ${errors.length === 1 ? 'error' : 'errors'}`,
			details: { path: resolved.path, errors },
			help: 'fix the fields named in errors, then re-run',
			exitCode: exitCodes.error,
		})
	}
	return { ...resolved, template: parsed as Template }
}

/** The apply manifest — the handoff: aligned fields and a pane table for humans, the raw object otherwise. */
function manifestAnswer(manifest: TemplateManifest, extra: Record<string, string | null> = {}): Answer {
	return answer({ ...extra, ...manifest }, () =>
		lines(
			fields({ ...extra, template: manifest.template, cwd: manifest.cwd, workspace: manifest.workspace }),
			table(manifest.panes, [
				{ label: 'label', get: (p) => p.label ?? '' },
				{ label: 'pane', get: (p) => p.pane },
				{ label: 'dir', get: (p) => p.dir },
				{ label: 'command', get: (p) => p.command ?? '' },
			]),
		),
	)
}

/**
 * A walk that threw reports what it BUILT and exits 1, killing nothing. Rolling back would mean
 * killing panes, and a kill is not obviously safer than a half-built template the caller can see and
 * finish.
 */
function applyFailure(err: unknown, extra: Record<string, string | null> = {}): Answer {
	if (err instanceof TemplateApplyError) {
		// The manifest is the WHOLE of stdout — one answer, with the failed pane named inside it, never a
		// second structured error concatenated after it. The message is supplementary debug, so it goes to
		// stderr: moving it to stdout would break the "stdout carries exactly one payload" invariant the
		// stream decision rests on. The answer is printed, and the exit status still says it failed.
		process.stderr.write(`${err.message}\n`)
		process.exitCode = exitCodes.error
		return manifestAnswer(err.manifest, extra)
	}
	// A totally-failed apply that produced no result — a predictable pre-open failure (a missing dir
	// names the pane and the resolved path). Its message is this CLI's own text, exit 1.
	throw new CliError({
		code: 'template-apply-failed',
		message: err instanceof Error ? err.message : String(err),
		help: 'check the template and the target directory, then re-run',
		exitCode: exitCodes.error,
	})
}

function templateListCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'list',
		examples: [{ command: 'cyber-mux template list', description: 'List every template resolvable from here' }],
		description: 'Every template resolvable from here, with its source and pane count',
		run() {
			const dirs = templateDirs(deps.exec, deps.env)
			const templates = listTemplates(deps.store, dirs).map((entry) => {
				// A template that does not parse still LISTS — `list` answers "what is here", and
				// `validate` answers "is it any good". Conflating them would hide a broken file entirely.
				let panes = 0
				try {
					const raw = deps.store.read(entry.path)
					if (raw) panes = collectPanes(resolveTree(parseTemplate(raw) as Template)).length
				} catch {
					panes = 0
				}
				return { ...entry, panes }
			})
			return answer({ templates }, (v) =>
				table(v.templates, [
					{ label: 'name', get: (l) => l.name },
					{ label: 'source', get: (l) => l.source },
					{ label: 'panes', get: (l) => String(l.panes) },
					{ label: 'shadowed', get: (l) => (l.shadowed ? 'yes' : '') },
				]),
			)
		},
	})
}

function templateShowCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'show',
		examples: [
			{ command: 'cyber-mux template show pool-4', description: 'Print the resolved template as JSON' },
			{ command: 'cyber-mux template show pool-4 --desugar', description: 'Print the canonical tree apply builds' },
		],
		description: 'Print a resolved template as JSON',
		arguments: [{ name: 'name', description: 'Template name', type: ct.string().optional() }],
		options: {
			file: { description: 'Read this path instead, skipping resolution entirely', type: ct.string().optional() },
			desugar: { description: 'Print the canonical tree panes/arrange expands to — exactly what apply builds' },
		},
		run({ name, ...opts }) {
			if (!name && !opts.file) {
				throw new CliError({
					code: 'missing-argument',
					message: 'template show needs a template name or --file <path>',
					help: 'pass a template name, or --file <path>',
					exitCode: exitCodes.usage,
				})
			}
			const { template } = resolveTemplate(deps, { name, file: opts.file })
			// One desugarer, so `--desugar` and the walk can never disagree about what a flat template means.
			// The template IS the answer, so it is printed as the JSON file it is, in every format.
			return document(JSON.stringify(opts.desugar ? resolveTree(template) : template, null, 2))
		},
	})
}

function templateValidateCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'validate',
		examples: [
			{ command: 'cyber-mux template validate pool-4', description: 'Validate a template by name' },
			{ command: 'cyber-mux template validate --file ./pool-4.json', description: 'Validate a file directly' },
		],
		description: 'Validate a template — exit 0 valid, 1 invalid, every error at once with a JSON path',
		arguments: [{ name: 'name', description: 'Template name', type: ct.string().optional() }],
		options: {
			file: { description: 'Validate this path instead, skipping resolution entirely', type: ct.string().optional() },
		},
		run({ name, ...opts }) {
			if (!name && !opts.file) {
				throw new CliError({
					code: 'missing-argument',
					message: 'template validate needs a template name or --file <path>',
					help: 'pass a template name, or --file <path>',
					exitCode: exitCodes.usage,
				})
			}
			// resolveTemplate already fails with every error, one per line. Reaching here means valid, and
			// a valid template says nothing at all — this is the CI hook, so silence is the pass signal.
			resolveTemplate(deps, { name, file: opts.file })
		},
	})
}

/**
 * `save` is the one verb here that reads a multiplexer rather than a file, and the only one that
 * WRITES: it captures a live region into a named template, so a pool built by hand once can be named
 * rather than hand-written. That is the schema's one real authoring cost — a 4+ pane grid needs
 * nested `split` nodes nobody wants to type.
 *
 * **What it saves is a draft, and the file says so.** A capture recovers geometry, labels and dirs;
 * it never recovers commands, because what a backend can report about a running pane is a resolved,
 * machine-local command line rather than a portable one (`template-capture.ts` has the why). A saved
 * template therefore lands with no `command` on any pane
 * and is immediately listed by `template list` alongside finished ones, so the draft has to announce
 * itself IN the file — hence the `description` default. Saying it only on stderr would put the
 * warning everywhere except where the reader is.
 *
 * `--to` defaults to `repo`, matching resolution's own precedence: a template is a statement about
 * how the PROJECT is worked on, and that is the copy worth having by default.
 *
 * **`save`'s subject is a REGION and stays one.** `--workspace` widens it to every tab of the
 * workspace the caller's region sits in — one captured tab per live tab, each with its own derived
 * tree, the exact inverse of the tabs walk. It is opt-in rather than the default because widening the
 * default silently would rewrite what `save` has always meant for every caller already relying on it.
 * The bare form does not stay quiet about the narrowing, though: capturing one tab of three notes on
 * stderr what it left out, rather than letting a caller believe a 3-tab workspace round-trips from a
 * 1-tab template.
 */
function templateSaveCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'save',
		examples: [
			{
				command: 'cyber-mux template save my-layout',
				description: 'Capture the region around this pane into a repo template',
			},
			{
				command: 'cyber-mux template save my-layout --from %3 --to user --force',
				description: 'Capture around pane %3 into the user directory, overwriting',
			},
		],
		description:
			'Capture the live region around a pane into a named template\n' +
			'\nA capture recovers geometry, labels and dirs — NOT commands. A backend can often say what is\n' +
			'RUNNING, but it reports the resolved command line rather than the one you typed (`nr web dev`\n' +
			'comes back as `node /run/user/1000/fnm_multishells/.../bin/nr web dev`), which is not portable\n' +
			'to another machine — so every pane is saved without one.\n' +
			'\nFill them in before the template is worth applying:\n' +
			'  cyber-mux template edit <name>                  # list the panes\n' +
			'  cyber-mux template edit <name> --set 1=claude   # fill one in',
		arguments: [{ name: 'name', description: 'Name for the captured template' }],
		options: {
			from: {
				description: "Pane whose region to capture; defaults to this process's own pane",
				type: ct.string().optional(),
			},
			workspace: { description: "Capture every tab of the caller's workspace, as a tabs template" },
			description: { description: 'Description to record in the template', type: ct.string().optional() },
			to: {
				description: 'Which templates directory to write to',
				type: ct.enum(['repo', 'user']).optional(),
				default: 'repo',
			},
			force: { description: 'Overwrite an existing template of this name' },
		},
		run({ name, to = 'repo', ...opts }) {
			// Before the multiplexer is touched: a name is a lookup key that must also be a filename, so an
			// unusable one should not cost a region read to find out. A usage error (exit 2), the same
			// malformed-name family `show` refuses at 2.
			if (!isValidTemplateName(name)) throw invalidTemplateName(name)
			try {
				const path = join(templateDirs(deps.exec, deps.env)[to], `${name}.json`)
				// Checked BEFORE the capture, so a refusal costs nothing — and refused by default, because a
				// template is hand-edited after it is saved (the commands are added by hand) and silently
				// overwriting one would throw that work away.
				if (!opts.force && deps.store.read(path) !== null) {
					throw new CliError({
						code: 'template-exists',
						message: `template "${name}" already exists at ${path} — pass --force to overwrite it`,
						help: 're-run with --force to replace it',
						exitCode: exitCodes.error,
					})
				}
				const a = adapter(deps)
				// The geometry-capability refusal is UNCONDITIONAL and so outranks the missing-pane usage
				// error below: a backend that cannot report geometry (or enumerate a workspace) cannot be
				// captured for ANY pane, so no --from rescues it. Telling such a caller to "pass --from"
				// would send them down a dead end — pass it, rerun, and get exit 1 anyway. So the
				// backend-unsupported refusal (exit 1) is raised BEFORE the target is resolved. The DECISION
				// stays in the library: throw its typed `CaptureUnsupportedError`, mapped to
				// `backend-unsupported` in the catch below, so the message and exit code are single-source.
				// Each mode asks only for the member it needs (a backend is never refused for lacking one
				// this run would not call), matching the derive orchestrator's own check.
				if (!(opts.workspace ? a.regions?.describeWorkspace : a.regions?.describeRegion)) {
					throw new CaptureUnsupportedError(a.name, opts.workspace ? 'workspace' : 'region')
				}
				// `--from` names a pane explicitly; otherwise capture around the pane THIS process sits in,
				// which is what makes a bare `template save pool-4` mean "the screen I am looking at".
				//
				// Through the same resolver every flat verb uses, rather than the `{ id: opts.from }` this
				// built inline: `--from` is a pane locator like any other, and a name that works on `read`
				// and silently means nothing here is the drift a second spelling guarantees. The caller's
				// OWN pane needs no resolution — `callerPane` already answers with a concrete id.
				const target = opts.from ? resolveTarget(deps, a, opts.from) : callerPane(a, deps.env)
				if (!target) {
					// A required parameter is missing, not an operation that failed — a usage error (exit 2).
					throw new CliError({
						code: 'missing-pane',
						message:
							'template save needs a pane to capture the region around — pass --from <pane>, or run it inside one',
						help: 'pass --from <pane>, or run template save inside a pane',
						exitCode: exitCodes.usage,
					})
				}
				const captureOpts = { name, description: opts.description ?? CAPTURED_DESCRIPTION }
				// The orchestrators re-check the same seam member and refuse the same way — that check is
				// their own library contract (it is what makes the template/capture refusal provable at that
				// node, independent of this verb). The early guard above only fixes the ORDER relative to the
				// missing-pane error; reaching here, the member is already known present.
				const { template, warnings } = opts.workspace
					? deriveWorkspaceCapture(a, deps.exec, target, captureOpts)
					: deriveRegionCapture(a, deps.exec, target, captureOpts)
				deps.store.write(path, `${JSON.stringify(template, null, 2)}\n`)
				// A capture warning (a dir outside the repo root) is a diagnostic, not part of the answer —
				// it stays on stderr, where `capture.feature` pins it. The PAYLOAD is stdout.
				for (const warning of warnings) process.stderr.write(`${warning}\n`)
				// save's stdout is a structured answer: a `path` field, plus a `help` line only when a bare save
				// left tabs behind (#9's reveal-a-truncated-list, omitted otherwise). Programmatic composition
				// reads `--format json | jq -r .path`.
				const entry = opts.workspace ? null : noteTabsLeftOut(deps, a, target, name)
				return answer({ path }, (v) => fields({ path: v.path }), entry ? [entry] : [])
			} catch (err) {
				// A coded failure (the refusals above, an ambiguity, a no-mux) is already a surface and
				// passes through to core, which reports it. Anything else is a capture that could not produce a tree — a
				// region no splits could have built, or an empty one — reported under this CLI's own code,
				// never the backend's raw text. Exit 1: the capture failed, the invocation was well-formed.
				if (err instanceof CliError) throw err
				// The library's geometry-capability refusal: the DECISION is the orchestrator's; the exit
				// code, the fix hint and the exact sentence are this CLI's, composed from the backend name
				// and which seam was missing. Exit 1 — a genuine operation failure, not a usage error.
				if (err instanceof CaptureUnsupportedError) throw backendUnsupported(err)
				throw new CliError({
					code: 'unsplittable-region',
					message: 'this region could not be captured — it is not a tree any sequence of splits could have produced',
					help: 'template save can only capture a region built by splitting',
					exitCode: exitCodes.error,
				})
			}
		},
	})
}

/**
 * What a bare `save` left behind: a `help` entry when the caller's workspace holds tabs this capture
 * did not take, so the capture is honest about its own scope rather than letting a caller believe a
 * 3-tab workspace round-trips from a 1-tab template.
 *
 * Per axi/'s #9 this reveal rides in `save`'s stdout answer as a `help` line, not on stderr the
 * agent never reads — programmatic composition reads the path from `--format json`, not bare stdout.
 * It is a NOTE rather than a refusal: the template the caller asked for is correct and is already
 * written. Which is also why this is best-effort — a workspace read that fails or that the backend
 * cannot do at all returns `null` (no entry), costing the caller a courtesy, not their capture. An
 * untagged window on a backend with no workspace tier reports one tab and yields nothing, which is
 * right — a window nobody grouped is a workspace of one, and nothing was left out. The `command`
 * re-states the caller's own `name` with `--workspace`, the flag that captures every tab.
 */
/**
 * The CLI surface of the library's geometry-capability refusal: exit 1 (a genuine operation failure,
 * not a usage error), naming the backend, with the flag-specific fix hint. The DECISION to refuse is
 * the orchestrator's (`CaptureUnsupportedError`); this composes only the presentation from the two
 * structured fields the error carries, so the sentence lives in one place per surface.
 */
function backendUnsupported(err: CaptureUnsupportedError): CliError {
	return err.capability === 'region'
		? new CliError({
				code: 'backend-unsupported',
				message: `${err.backend} cannot report a region's geometry — template save needs a backend that can`,
				help: 'run template save on a backend that reports geometry (tmux or herdr)',
				exitCode: exitCodes.error,
			})
		: new CliError({
				code: 'backend-unsupported',
				message: `${err.backend} cannot enumerate a workspace's tabs — template save --workspace needs a backend that can`,
				help: 'run template save --workspace on a backend that enumerates tabs (tmux or herdr)',
				exitCode: exitCodes.error,
			})
}

function noteTabsLeftOut(deps: Deps, adapter: MuxAdapter, target: MuxTarget, name: string): string | null {
	const describeWorkspace = adapter.regions?.describeWorkspace
	if (!describeWorkspace) return null
	let tabs: number
	try {
		tabs = describeWorkspace(deps.exec, target).length
	} catch {
		return null
	}
	if (tabs <= 1) return null
	return step(
		`this pane's workspace holds ${tabs} tabs — only the caller's own region was captured. ` +
			'Pass --workspace to capture every tab of it',
		`cyber-mux template save ${name} --workspace`,
	)
}

/**
 * The default `description` on a captured template — the draft warning, written where the reader
 * actually is. A saved capture is listed by `template list` next to finished templates and shows up in
 * `template show`, so a note that only ever reached the terminal that ran `save` would be gone by the
 * time anyone reads the file. Overridden by `--description`, since an author who names the template's
 * purpose has said something more useful than this.
 */
const CAPTURED_DESCRIPTION = 'Captured from a live region — geometry only; add a command to each pane.'

/**
 * `edit` is `save`'s other half, and exists because of what `save` cannot do: a capture recovers
 * geometry, labels and dirs and lands with no `command` on any pane (`template-capture.ts` has the
 * why), so a saved template is a draft that is worth nothing until every command is filled in. Doing
 * that by hand means opening JSON and counting braces to work out which leaf is the pane on the left.
 *
 * **Three modes, and the DEFAULT is the one an agent uses.** AXI's no-interactive-prompts rule is not
 * a preference here — a verb whose only mode is a conversation is unusable by the caller this CLI is
 * built for, and a prompt against a pipe hangs with nothing on screen to say why. So:
 *
 * - bare — LIST the panes and what each says. AXI #8's content-first home view, and the half of the
 *   agent's loop that makes the other half possible: the `pane` column prints exactly the token
 *   `--set` takes, so acting on the listing is a paste rather than a derivation.
 * - `--set <pane>=<value>` — the mutation, complete with flags alone, repeatable, idempotent.
 * - `--interactive` — the guided walk, for a human filling a fresh capture in one pass.
 *
 * **Line-based rather than a TUI even in the interactive mode.** A full-screen editor would need a
 * rendering dependency in a package that has exactly one, and a raw-mode event loop the synchronous
 * `Exec` seam every other verb is built on cannot express.
 *
 * **Nothing is written until every answer is in and the result validates.** `applyEdits` clones, so a
 * refusal costs the author nothing and there is never a half-edited template on disk — which is what
 * lets Ctrl-D mean "abandon this" rather than "commit whatever I happened to have typed", and what
 * makes a `--set` batch naming one bad pane write none of them.
 */
function templateEditCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'edit',
		examples: [
			{ command: 'cyber-mux template edit pool-4', description: 'List the panes of the template' },
			{ command: 'cyber-mux template edit pool-4 --set 1=claude', description: 'Fill in the command of pane 1' },
		],
		description:
			'Show a template’s panes, and fill them in with --set or --interactive\n' +
			'\nPanes are addressed by ordinal, never by label (two panes may share one): "3" in a\n' +
			'single-region template, "2.3" for tab 2 pane 3. Run the bare form to see them.\n' +
			'\nExamples\n' +
			'  cyber-mux template edit pool-4                        # list the panes\n' +
			'  cyber-mux template edit pool-4 --set 1=claude         # fill one in\n' +
			'  cyber-mux template edit pool-4 --set 2="pnpm dev" --set 3=          # set two, clear one\n' +
			'  cyber-mux template edit pool-4 --field label --set 1=planner\n' +
			'  cyber-mux template edit pool-4 --interactive          # one prompt per pane',
		arguments: [{ name: 'name', description: 'Template name', type: ct.string().optional() }],
		options: {
			file: { description: 'Edit this path instead, skipping resolution entirely', type: ct.string().optional() },
			set: {
				description: 'Set the field on a pane, e.g. --set 1=claude (repeatable; empty value clears)',
				type: ct.array(ct.string()).optional(),
			},
			interactive: {
				description: 'Ask one question per pane instead, pre-filling the current value',
				alias: ['i'],
			},
			field: {
				description: 'Which field --set and --interactive write',
				type: ct.enum(['command', 'label']).optional(),
				default: 'command',
			},
			'dry-run': { description: 'Print the edited template instead of writing it' },
		},
		async run({ name, set = [], field = 'command', 'dry-run': dryRun, ...rest }) {
			const opts = { ...rest, set, field: field as EditField, dryRun }
			if (!name && !opts.file) {
				throw new CliError({
					code: 'missing-argument',
					message: 'template edit needs a template name or --file <path>',
					help: 'pass a template name, or --file <path>',
					exitCode: exitCodes.usage,
				})
			}
			// Two ways of saying what to write, given together, cannot be reconciled — the same
			// malformed-input family `--template` with `--launch` is in (exit 2).
			if (opts.interactive && opts.set.length > 0) {
				throw new CliError({
					code: 'conflicting-options',
					message: 'template edit takes --set or --interactive, not both',
					help: 'pass --set for a scripted edit, or --interactive to be asked pane by pane',
					exitCode: exitCodes.usage,
				})
			}
			const resolved = resolveTemplate(deps, { name, file: opts.file })
			const slots = planEdits(resolved.template)
			if (slots.length === 0) {
				throw new CliError({
					code: 'empty-template',
					message: `template "${resolved.stem}" declares no panes to edit`,
					help: 'check the template with: cyber-mux template validate',
					exitCode: exitCodes.error,
				})
			}
			// The bare form MUTATES NOTHING. It is the listing, so an agent that runs the verb to find
			// out what is there cannot accidentally change anything by doing so.
			if (!opts.interactive && opts.set.length === 0) return slotsAnswer(resolved, slots, opts.field)
			const answers = opts.interactive
				? await interactiveAnswers(deps, resolved, slots, opts.field)
				: setAnswers(slots, opts.set, opts.field)
			const edited = applyEdits(resolved.template, answers)
			// Belt-and-braces, and honestly so: `resolveTemplate` already validated on the way in, and
			// neither field this verb offers can be made invalid (both are free strings), so today this
			// cannot fire. It is here because `--field` is the seam that grows — a `dir` can escape the
			// apply-time root and a `ratio` can leave `(0,1)`, and the moment one of those is offered
			// this is the check that stops an answer from writing a template apply would then refuse.
			const errors = validateTemplate(edited, resolved.stem)
			if (errors.length > 0) {
				throw new CliError({
					code: 'invalid-template',
					message: `those answers would make "${resolved.stem}" invalid`,
					details: { errors },
					help: 'give a value the schema accepts',
					exitCode: exitCodes.error,
				})
			}
			if (opts.dryRun) return document(JSON.stringify(edited, null, 2))
			// Unchanged writes nothing at all, and exits 0 — AXI's idempotent-mutation rule. Re-running the
			// same `--set` is a no-op rather than an error, and a walk the author pressed Enter through
			// leaves the file's mtime alone: a template is checked in, and a no-op edit that dirtied the
			// working tree would show up as a change in review that is not one.
			if (answers.length > 0) deps.store.write(resolved.path, `${JSON.stringify(edited, null, 2)}\n`)
			return answer({ path: resolved.path, changed: answers.length }, (v) =>
				fields({ path: v.path, changed: String(v.changed) }),
			)
		},
	})
}

/**
 * The listing — AXI #8's content-first view, and the first half of an agent's list-then-act loop.
 *
 * The `pane` column is `slotRef`, which is verbatim what `--set` takes: an identifier a caller has to
 * transform before reusing is an identifier that invites transforming it wrong. `position` is here
 * for the same reason it is in the prompt — apply order is a tree walk, not a reading order, so an
 * ordinal alone cannot tell a caller which pane on screen it is about to write to.
 */
function slotsAnswer(resolved: ResolvedTemplate & { template: Template }, slots: EditSlot[], field: EditField): Answer {
	const missing = slots.filter((slot) => slot[field] === undefined)
	const panes = slots.map((slot) => ({
		pane: slotRef(slot),
		tab: slot.tabLabel ?? (slot.tab === undefined ? '' : String(slot.tab + 1)),
		position: slot.position ?? '',
		label: slot.label ?? '',
		dir: slot.dir ?? '',
		command: slot.command ?? '',
	}))
	// #9 disclosure: what to do next, parameterized rather than guessed. The name is echoed back from
	// what the caller actually passed, so the suggestion is runnable as printed.
	const subject = resolved.source === 'file' ? `--file ${resolved.path}` : resolved.stem
	const help: string[] = []
	if (missing.length > 0) {
		help.push(
			step(
				`${missing.length} of ${slots.length} panes have no ${field} — a template applies without one, but the pane just sits at a shell`,
				`cyber-mux template edit ${subject} --set ${slotRef(missing[0]!)}=<${field}>`,
			),
		)
	}
	help.push(
		step(
			'Fill them in one prompt at a time, with the current value pre-filled',
			`cyber-mux template edit ${subject} --interactive`,
		),
	)
	return answer(
		{ path: resolved.path, field, panes },
		() =>
			lines(
				fields({ template: resolved.stem, path: tildify(resolved.path), source: resolved.source }),
				table(panes, [
					{ label: 'pane', get: (p) => p.pane },
					// Dropped entirely for a single-region template rather than printed empty — a column of blanks
					// is a claim that there is a tab tier to think about, and there is not.
					...(resolved.template.tabs ? [{ label: 'tab', get: (p: (typeof panes)[number]) => p.tab }] : []),
					{ label: 'position', get: (p) => p.position },
					{ label: 'label', get: (p) => p.label },
					{ label: 'dir', get: (p) => p.dir },
					{ label: field, get: (p) => (field === 'label' ? p.label : p.command) },
				]),
			),
		help,
	)
}

/**
 * `--set` resolved against the listing's own identifiers.
 *
 * The parse and the lookup both throw plain `Error`s from the pure module; they become coded usage
 * errors HERE, at the boundary that owns exit codes. Exit 2 rather than 1 for the same reason
 * `invalidTemplateName` is a 2: the fix is a different argument, and nothing was attempted.
 */
function setAnswers(slots: EditSlot[], specs: string[], field: EditField): EditAnswer[] {
	try {
		return resolveSets(slots, specs.map(parseSet), field)
	} catch (err) {
		throw new CliError({
			code: 'invalid-set',
			message: err instanceof Error ? err.message : String(err),
			help: 'list the panes and their identifiers with: cyber-mux template edit <name>',
			exitCode: exitCodes.usage,
		})
	}
}

/**
 * The guided walk's answers — the interactive mode's whole body, kept out of the action so the two
 * mutation paths meet at exactly one place (`applyEdits`) and cannot drift on validation or writing.
 */
async function interactiveAnswers(
	deps: Deps,
	resolved: ResolvedTemplate & { template: Template },
	slots: EditSlot[],
	field: EditField,
): Promise<EditAnswer[]> {
	// A prompt against a pipe would block forever with nothing on screen to say why — the one failure
	// mode an agent driving this CLI cannot diagnose or escape. The conversation is on stderr, so any
	// `--format` is fine on a tty: stdout still carries exactly the one result document.
	if (!process.stdin.isTTY) {
		throw new CliError({
			code: 'not-interactive',
			message: 'template edit --interactive asks questions and needs a terminal',
			help: 'set the values directly instead: cyber-mux template edit <name> --set <pane>=<value>',
			exitCode: exitCodes.usage,
		})
	}
	const inputs = await askSlots(deps, resolved, slots, field)
	// `undefined` is Ctrl-D — the human left. Nothing is written, and it is a failure rather than a
	// quiet success so a caller that wrapped this can tell an abandoned edit from a finished one.
	if (!inputs) {
		throw new CliError({
			code: 'edit-aborted',
			message: `edit of "${resolved.stem}" abandoned — nothing was written`,
			help: 'run it again to start over',
			exitCode: exitCodes.error,
		})
	}
	return toAnswers(slots, inputs, field)
}

/**
 * The walk itself: a header, then one question per pane, in apply order.
 *
 * Returns `undefined` the moment the prompt reports EOF, rather than collecting a partial list —
 * "the human left" has to reach the caller as one fact, and a short array would be indistinguishable
 * from a walk where the last few panes were skipped.
 *
 * The prompt is closed in a `finally` because it owns stdin: a throw from anywhere in the walk that
 * left it open would hang the process at exit with no output, turning a diagnosable error into a
 * silent freeze.
 */
async function askSlots(
	deps: Deps,
	resolved: ResolvedTemplate & { template: Template },
	slots: EditSlot[],
	field: EditField,
): Promise<EditInput[] | undefined> {
	const tabs = resolved.template.tabs?.length
	const scope = tabs ? `${tabs} tabs, ${slots.length} panes` : `${slots.length} panes`
	process.stderr.write(`\n${resolved.stem} — ${scope}  (${resolved.source}: ${tildify(resolved.path)})\n`)
	process.stderr.write(`Enter keeps, "-" clears, Ctrl-D abandons.\n\n`)
	const prompt = deps.prompt()
	const inputs: EditInput[] = []
	try {
		let tab: number | undefined
		for (const slot of slots) {
			// Printed only when it CHANGES, so a single-region template shows no tab header at all and a
			// tabs template shows each one once — the grouping the author sees matches the one in the file.
			if (slot.tab !== undefined && slot.tab !== tab) {
				tab = slot.tab
				// The count is the tab's OWN, not the walk's — a tabs panes of the template are numbered within
				// each tab, so "4 panes" here is what the ordinals below actually run to.
				const panes = slots.filter((other) => other.tab === tab).length
				const label = slot.tabLabel ? ` "${slot.tabLabel}"` : ''
				process.stderr.write(`  tab ${tab + 1}${label} (${panes} ${panes === 1 ? 'pane' : 'panes'})\n`)
			}
			const line = await prompt.ask(`  ${describeSlot(slot, field)} `, slot[field])
			if (line === undefined) return undefined
			inputs.push(readEditInput(line))
		}
	} finally {
		prompt.close()
	}
	return inputs
}

/**
 * One pane's prompt text: which pane, what already identifies it, and the field being asked for.
 *
 * The context shown is every field EXCEPT the one being edited — a pane is told apart by its dir and
 * its label, and echoing the current value here would duplicate what the pre-filled line already
 * shows. Panes carry no identity of their own beyond their ordinal (a label is a name two panes may
 * share, by design), so the ordinal always leads.
 *
 * **The position leads the rest of the context**, because it is the only part that answers the
 * question the author is actually asking — which pane on my screen is this? Apply order is a tree
 * walk rather than a reading order, so pane 2 of a 2x2 is the one BELOW pane 1, not the one beside
 * it; without a bearing the ordinal alone invites filling the right command into the wrong pane.
 */
function describeSlot(slot: EditSlot, field: EditField): string {
	const context = [
		slot.position ?? null,
		slot.label !== undefined && field !== 'label' ? `label: ${slot.label}` : null,
		slot.dir !== undefined ? `dir: ${slot.dir}` : null,
		slot.command !== undefined && field !== 'command' ? `command: ${slot.command}` : null,
	].filter((part) => part !== null)
	const indent = slot.tab === undefined ? '' : '  '
	return `${indent}pane ${slot.index + 1}${context.length ? ` (${context.join(', ')})` : ''} ${field}?`
}

/**
 * Resolve a template by name and build it — the one body `open --template` and `template open` share,
 * so the picker cannot drift from what the flag does. Resolves and validates BEFORE touching a
 * backend, so an unresolvable name opens nothing.
 */
function openNamedTemplate(
	deps: Deps,
	resolved: ResolvedTemplate & { template: Template },
	opts: {
		cwd: string
		at: MuxPlacement | undefined
		label: string | undefined
		allowRepoCommands: boolean | undefined
	},
): Answer {
	assertRepoTemplateAllowed(resolved, opts.allowRepoCommands)
	const { template } = resolved
	const a = adapter(deps)
	try {
		return manifestAnswer(
			openTemplate(deps.exec, a, template, {
				cwd: opts.cwd,
				// A fresh space is empty by construction, which is why the pool defaults there.
				at: opts.at ?? 'workspace',
				label: opts.label ?? template.name,
				dirExists: deps.store.dirExists,
				newId: nodeNewId,
				from: callerPane(a, deps.env),
			}),
		)
	} catch (err) {
		return applyFailure(err)
	}
}

/** The picker needs a human: no terminal. A scripted caller is told to pass a name. */
function pickerNeedsName(message: string, exitCode: number): CliError {
	return new CliError({
		code: 'not-interactive',
		message,
		help: 'pass the template name: cyber-mux template open <name> (list them with: cyber-mux template list)',
		exitCode,
	})
}

/** What the picker ended with: a file to open, or a plain-text ending that opens nothing. */
type Picked = { file: string; source: TemplateSource } | { ended: true }

/** A friendly ending: one plain line on stdout in every format (like the edit walk, a human is reading),
 * nothing opened, exit 0 unless the caller sets another. */
function endedWith(text: string, exitCode?: number): Picked {
	process.stderr.write(`${text}\n`)
	if (exitCode !== undefined) process.exitCode = exitCode
	return { ended: true }
}

/**
 * The template the picker suggests: the first listed name equal (case-sensitively) to, in order, the
 * calling pane's label, the git branch, the branch's last `/` segment. Every read is best-effort — a
 * detached HEAD, no repo, no pane, no backend or an adapter error is just no candidate from that source.
 */
function defaultTemplateName(deps: Deps, names: string[]): string | undefined {
	const candidates: (string | undefined)[] = []
	candidates.push(
		attempt(() => {
			const a = adapter(deps)
			const self = callerPane(a, deps.env)
			return self ? a.listPanes(deps.exec).find((p) => p.id === self.id)?.label : undefined
		}),
	)
	const branch = attempt(() => deps.exec('git', ['symbolic-ref', '--short', '-q', 'HEAD'])?.trim() || undefined)
	candidates.push(branch, branch?.split('/').pop())
	return candidates.find((c) => c && names.includes(c))
}

function attempt<T>(read: () => T): T | undefined {
	try {
		return read()
	} catch {
		return undefined
	}
}

/**
 * Ask which template to open. Lists EVERY listed template, shadowed user ones included, each with its
 * number, name, source and path, and takes a number, an exact path, or a name (the first listed entry
 * of that name, repo before user — normal name resolution). The pick is returned as a FILE path so a
 * shadowed template picked by number or path opens that file, not the repo one with the same name.
 *
 * A wrong answer asks again. Ctrl-D and Ctrl-C end it with a plain `Cancelled.` on a fresh line
 * (exit 0, and 130 for Ctrl-C when the prompt can tell them apart); no templates ends it with a
 * friendly pointer to `template save`, exit 0.
 */
async function pickTemplate(deps: Deps): Promise<Picked> {
	// A prompt against a pipe blocks forever with nothing on screen. The picker talks on stderr, so
	// `--format json` in a terminal is fine: stdout carries only the result.
	if (!process.stdin.isTTY) {
		throw pickerNeedsName('template open without a name asks which one and needs a terminal', exitCodes.usage)
	}
	const entries = listTemplates(deps.store, templateDirs(deps.exec, deps.env))
	if (entries.length === 0) {
		return endedWith('No templates yet. Save the layout around this pane with: cyber-mux template save <name>')
	}
	const fallback = defaultTemplateName(
		deps,
		entries.map((e) => e.name),
	)
	const def = fallback === undefined ? undefined : entries.findIndex((e) => e.name === fallback)
	const menu = entries
		.map(
			(t, i) =>
				`  ${i + 1}) ${t.name}  ${t.source}${t.shadowed ? ' (shadowed)' : ''}  ${tildify(t.path)}${i === def ? '  (default)' : ''}`,
		)
		.join('\n')
	const hint = fallback === undefined ? '' : ` [${fallback}]`
	const prompt = deps.prompt()
	try {
		let question = `Templates:\n${menu}\nOpen which (number, name, or path)${hint}? `
		for (;;) {
			const line = (await prompt.ask(question))?.trim()
			if (line === undefined) {
				const interrupted = prompt.interrupted?.() === true
				return endedWith('\nCancelled.', interrupted ? 130 : undefined)
			}
			if (line === '' && def !== undefined) return { file: entries[def]!.path, source: entries[def]!.source }
			const byNumber = /^\d+$/.test(line) ? entries[Number(line) - 1] : undefined
			const choice =
				byNumber ??
				entries.find((e) => e.path === line || tildify(e.path) === line) ??
				entries.find((e) => e.name === line)
			if (choice) return { file: choice.path, source: choice.source }
			question = `"${line}" is not one of the templates. Open which (number, name, or path)${hint}? `
		}
	} finally {
		prompt.close()
	}
}

function templateOpenCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'open',
		examples: [
			{ command: 'cyber-mux template open', description: 'Pick a template from a list, then open it' },
			{ command: 'cyber-mux template open pool-4', description: 'Open pool-4 without asking' },
		],
		description: 'Open a template; with no name, list the templates and ask which',
		arguments: [{ name: 'name', description: 'Template name (omit to pick)', type: ct.string().optional() }],
		options: {
			cwd: { description: 'Working directory for the new space', type: ct.string().optional(), default: process.cwd() },
			at: AT_OPTION,
			label: LABEL_OPTION,
			'allow-repo-commands': ALLOW_REPO_COMMANDS_OPTION,
		},
		async run({ name, cwd = process.cwd(), at, label, ...rest }) {
			const opts = { cwd, at: at as MuxPlacement | undefined, label, allowRepoCommands: rest['allow-repo-commands'] }
			if (name !== undefined) return openNamedTemplate(deps, resolveTemplate(deps, { name }), opts)
			const picked = await pickTemplate(deps)
			if ('ended' in picked) return undefined
			// The pick is read by path, so the listing's source is what says whose file it is.
			const resolved = { ...resolveTemplate(deps, { file: picked.file }), source: picked.source }
			if (resolved.source === 'repo' && !opts.allowRepoCommands) {
				if (!(await confirmRepoTemplate(deps, resolved))) {
					process.stderr.write('Cancelled.\n')
					return undefined
				}
				opts.allowRepoCommands = true
			}
			return openNamedTemplate(deps, resolved, opts)
		},
	})
}

/**
 * The `template` group manages templates — there is deliberately no `template apply`. Applying is what
 * `open` and `worktree add` already do, told to build N panes instead of one, so it is `--template` on
 * those verbs.
 *
 * `list` / `show` / `validate` take a FILE as their subject and touch no multiplexer. `save` is the
 * exception in both respects — it reads a live region and writes a file — and it belongs here anyway:
 * it AUTHORS a template, which is what this group is for.
 */
function templateCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'template',
		description: 'Manage named templates (apply one with open/worktree --template)',
		commands: [
			templateListCommand(deps),
			templateShowCommand(deps),
			templateValidateCommand(deps),
			templateSaveCommand(deps),
			templateEditCommand(deps),
			templateOpenCommand(deps),
		],
	})
}

function doctorCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'doctor',
		examples: [{ command: 'cyber-mux doctor', description: 'Probe the multiplexer, self pane and backend' }],
		description: 'Probe the multiplexer, self pane, and backend; print fast-path pins',
		run() {
			const probe = probeMultiplexer(deps.exec, deps.env)
			const self = currentPane(deps.env)
			let backend = 'none'
			try {
				backend = resolveMuxAdapter(deps.env, deps.exec).name
			} catch {
				// no backend — reported as 'none'
			}
			const data = {
				mux: probe.mux,
				via: probe.via,
				pane: self?.pane ?? probe.pane ?? null,
				backend,
			}
			return answer(data, (v) =>
				lines(
					fields({
						multiplexer: v.mux,
						'detected via': v.via,
						pane: v.pane ?? '(none)',
						backend: v.backend,
					}),
					self
						? `\nPin the fast-path to skip detection:\n  export CYBER_MUX=${self.mux} CYBER_MUX_PANE=${self.pane}`
						: '',
				),
			)
		},
	})
}

function modeCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'mode',
		examples: [{ command: 'cyber-mux mode', description: 'Report the detected backend' }],
		description: 'Report the detected drivable backend (tmux / rmux / herdr / wezterm / zellij / cmux / otty / none)',
		run() {
			let name = 'none'
			try {
				name = resolveMuxAdapter(deps.env, deps.exec).name
			} catch {
				// no backend — reported as 'none'
			}
			// The text form is the bare name, so `$(cyber-mux mode)` reads it as is.
			return answer({ backend: name }, (v) => v.backend)
		},
	})
}

function openCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'open',
		examples: [
			{ command: 'cyber-mux open --launch claude', description: 'Open a new pane running claude' },
			{ command: 'cyber-mux open --cwd ~/code/app --label web', description: 'Open a labelled pane in a directory' },
		],
		description: 'Open a new pane/tab/workspace, optionally launching a command in it',
		options: {
			launch: { description: 'Command line to run in the new pane', type: ct.string().optional() },
			template: TEMPLATE_OPTION,
			'allow-repo-commands': ALLOW_REPO_COMMANDS_OPTION,
			cwd: { description: 'Working directory for the new pane', type: ct.string().optional(), default: process.cwd() },
			at: AT_OPTION,
			env: ENV_OPTION,
			label: LABEL_OPTION,
		},
		run({ env, cwd = process.cwd(), ...rest }) {
			// Malformed pairs are refused before anything else runs — no pane, no backend query.
			const opts = { ...rest, cwd, env: parseEnv(env), at: rest.at as MuxPlacement | undefined }
			// Refuse `--at pane:float` on a backend with no floating pane up front — the library's
			// decision, read off the same declaration `open` re-checks, surfaced here as
			// backend-unsupported. Checked BEFORE the template is resolved and before any backend is
			// touched, so a float asked of wezterm/herdr opens nothing and writes nothing, and the
			// refusal outranks a template name that would also have failed.
			if (opts.at === 'pane:float') {
				const backend = adapter(deps)
				if (!canFloatPanes(backend)) throw floatingUnsupported(new FloatingPanesUnsupportedError(backend.name))
			}
			if (opts.template) {
				return openNamedTemplate(deps, resolveTemplate(deps, { name: opts.template }), {
					cwd: opts.cwd,
					at: opts.at,
					label: opts.label,
					allowRepoCommands: rest['allow-repo-commands'],
				})
			}
			const a = adapter(deps)
			const t = a.open(deps.exec, {
				cwd: opts.cwd,
				launch: opts.launch,
				at: opts.at,
				env: opts.env,
				label: opts.label,
				from: callerPane(a, deps.env),
			})
			// The workspace rides in on the open itself — the backend answered when the pane was born, so
			// reporting it asks nothing extra; hiding it would discard a fact already in hand. `?? null`
			// on the JSON side only, matching `openedWorktreeAnswer`: absent is the seam's meaning, null
			// is its spelling at the machine-readable boundary.
			return answer({ pane: t.id, workspace: t.workspace ?? null }, (v) =>
				fields({ pane: v.pane, workspace: v.workspace }),
			)
		},
	})
}

/** The `send` group: drive a pane's input WITHOUT taking its turn. Neither subcommand presses an
 * Enter the caller did not write — supplying one is `submit`'s job. Bare `cyber-mux send` is
 * incomplete input, not a content request: it is answered with help on stdout and exit 2 (a usage
 * error — a missing required parameter; see the AXI note in `.agents/spec/axi/README.md`). */
function sendCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'send',
		description: 'Drive a pane without taking its turn (text | keys)',
		commands: [
			muxCommand({
				name: 'text',
				examples: [
					{ command: 'cyber-mux send text %3 "hello"', description: 'Type text into pane %3 without pressing Enter' },
				],
				description: 'Type literal text into a pane, pressing no Enter (a key-named word is typed, not pressed)',
				arguments: [
					{ name: 'pane', description: 'Target pane id', type: ct.string().optional() },
					{ name: 'text', description: 'Literal text to type', type: ct.string().optional() },
				],
				run({ pane, text }) {
					paneVerb(pane, () => {
						const a = adapter(deps)
						// A missing pane resolves to a candidate listing here (exit 2); an absent text with a pane
						// given is its own usage error, caught after resolution so the pane check outranks it.
						const target = resolveTarget(deps, a, pane)
						if (text === undefined) throw missingSendPayload('text')
						a.sendText(deps.exec, target, text)
					})
				},
			}),
			muxCommand({
				name: 'keys',
				examples: [{ command: 'cyber-mux send keys %3 Up Enter', description: 'Press Up then Enter in pane %3' }],
				description: 'Press named keys in a pane, typing nothing (Up, Enter, Escape, C-c, F1 …)',
				arguments: [
					{ name: 'pane', description: 'Target pane id', type: ct.string().optional() },
					{
						name: 'keys',
						description:
							'Key names, in order — core vocabulary is portable, anything else is passed to the backend as-is',
						type: ct.array(ct.string()).optional(),
					},
				],
				run({ pane, keys = [] }) {
					paneVerb(pane, () => {
						const a = adapter(deps)
						const target = resolveTarget(deps, a, pane)
						if (keys.length === 0) throw missingSendPayload('keys')
						a.sendKeys(deps.exec, target, keys)
					})
				},
			}),
		],
	})
}

function submitCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'submit',
		examples: [
			{ command: 'cyber-mux submit %3 "run the tests"', description: 'Type the text into pane %3, then press Enter' },
			{ command: 'cyber-mux submit %3', description: 'Flush an already-staged buffer with a bare Enter' },
		],
		description: "Take a pane's turn: type the text if given, then always press Enter (no text = bare-Enter flush)",
		arguments: [
			{ name: 'pane', description: 'Target pane id', type: ct.string().optional() },
			{
				name: 'text',
				description: 'Text to type before Enter; omit to flush an already-staged buffer without retyping it',
				type: ct.string().optional(),
			},
		],
		run({ pane, text }) {
			paneVerb(pane, () => {
				const a = adapter(deps)
				a.submit(deps.exec, resolveTarget(deps, a, pane), text)
			})
		},
	})
}

/**
 * The `read` verb: capture a pane's output.
 *
 * **One truncation, one knob, one escape hatch.** There were nearly two of each here: AXI #3's
 * truncation (a long body cut down, `--full` restoring it) and the backend's truncation (scrollback
 * dropped above the captured window). Carrying both would have meant two flags a caller has to tell
 * apart, and a `truncated` in the payload that answers for whichever one the reader had in mind. They
 * are the same question asked of different layers — *am I seeing everything, and how do I get the
 * rest?* — so this verb carries one of each:
 *
 * - **`--lines <n>`** bounds the window. It IS the truncation knob; a `--truncate <n>` beside it would
 *   be the same number under a second name.
 * - **`--full`** unbinds it — the whole scrollback, AXI #3's universal escape hatch, reaching the seam
 *   as `lines: 'all'`. Mutually exclusive with `--lines`, refused as a usage error rather than settled
 *   by a precedence rule nobody asked for (`wait`'s `--match`/`--regex` is the precedent).
 * - **`truncated`** reports whether that window left rows behind, and the `help:` entry names `--full`
 *   as the fix — so the report and its remedy are one pair rather than two vocabularies.
 *
 * Reported ALWAYS, not behind a flag of its own. The seam makes it opt-in because `read` is its
 * hottest verb (`pollForOutput` runs it once per poll tick); one extra query per *CLI invocation* is
 * nothing, and an agent should not have to know to ask whether the snapshot it just took was whole.
 * `--full` pays nothing for it either: an unbounded window omitted nothing by construction.
 *
 * **The answer is on stdout in every format**, which is AXI #6 read literally: stdout carries the data,
 * errors and suggestions "so the agent can read and act on them", while stderr is debug/progress that
 * "agents do not read" — an agent-facing report on stderr is a report its own reader never sees. It is
 * never on stderr, and never json-only.
 *
 * **In the text and agent formats it is printed only when there IS something above the window**, after
 * the capture — AXI #3's own shape (`… +240 lines — rerun with --full` appears on a truncated body and
 * on no other). A complete capture stays exactly what `lookup-read-writes-raw-bytes` freezes: the
 * pane's raw bytes and nothing else, so `read | grep` is unchanged for the ordinary case. Silence is
 * not an inference here — the check is unconditional, so "no hint" means "asked, nothing omitted", and
 * a caller that wants the boolean spelled out either way reads the `--format json` payload, which
 * always carries it (a structured envelope owes an explicit field where a byte stream owes silence).
 */
function readCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'read',
		examples: [
			{ command: 'cyber-mux read %3 --lines 50', description: 'Capture the last 50 lines of pane %3' },
			{ command: 'cyber-mux read %3 --full', description: 'Capture the whole scrollback' },
		],
		description: "Capture a pane's output",
		arguments: [{ name: 'pane', description: 'Target pane id', type: ct.string().optional() }],
		options: {
			lines: { description: 'Trailing lines to capture', type: ct.int().optional() },
			full: { description: "Capture the pane's whole scrollback, however long", conflicts: ['lines'] },
		},
		run({ pane, ...opts }) {
			const window = readWindow(opts)
			return paneVerb(pane, () => {
				const a = adapter(deps)
				const t = resolveTarget(deps, a, pane)
				// A failed read captures nothing — there are no bytes for an error to land amid, so `paneVerb`
				// throwing here means stdout is the structured error alone, with no partial pane output before it.
				const result = a.read(deps.exec, t, { ...(window != null ? { lines: window } : {}), truncation: true })
				// #9 contextual disclosure: suggested only when there IS something above the window to go
				// back for, and spelled with the caller's OWN locator rather than a guessed id. A complete
				// capture is self-contained and owes no suggestion.
				const help = result.truncated
					? [step('older rows sit above this capture', `cyber-mux read ${pane ?? t.id} --full`)]
					: []
				// The text form is the pane's raw bytes. Only a truncated capture adds to them, so a complete
				// one is the bytes alone; the `truncated` line keeps a stable key beside the prose hint, for a
				// caller parsing the text stream.
				return answer(
					{ pane: t.id, text: result.text, truncated: result.truncated },
					(v) => {
						if (!v.truncated) return v.text
						return `${v.text.endsWith('\n') ? v.text : `${v.text}\n`}${fields({ truncated: 'true' })}`
					},
					help,
				)
			})
		},
	})
}

/** `--lines <n>` or `--full`, never both — the read window as the seam spells it. Refused HERE so the
 * caller gets this CLI's coded usage error (exit 2, the fix is a different invocation) rather than a
 * silent precedence rule, exactly as `waitPattern` refuses `--match` plus `--regex`. */
function readWindow(opts: { lines?: number | undefined; full?: boolean | undefined }): number | 'all' | undefined {
	if (opts.full && opts.lines != null) {
		throw new CliError({
			code: 'conflicting-options',
			message: '--lines and --full are mutually exclusive',
			help: 'bound the window: cyber-mux read <pane> --lines <n> — or take all of it: cyber-mux read <pane> --full',
			exitCode: exitCodes.usage,
		})
	}
	return opts.full ? 'all' : opts.lines
}

/** The default deadline a bare `wait` takes. Named, not spelled inline, so the help text and the value
 * cannot drift. Chosen to be long enough for a harness to boot and print, short enough that an agent
 * that guessed the wrong pattern gets its answer back inside one turn. */
const DEFAULT_WAIT_TIMEOUT_MS = 30_000

/**
 * The `wait` verb: block until a pane PRINTS something, or the deadline passes.
 *
 * Agent-first in the two ways that matter here. First, the verdict is in the EXIT CODE — 0 matched, 1
 * timed out — so a shell caller branches without parsing anything, exactly as `exists` separates live
 * from gone. Second, a timeout is a normal answer and prints the same `{matched, output}` payload a
 * match does, so an agent that guessed wrong sees what the pane actually said instead of an error with
 * the evidence thrown away.
 *
 * It is its own verb rather than `read --wait <pattern>` because the two answer different questions —
 * `read` reports a snapshot and always succeeds; this one asserts a condition and can fail — and folding
 * them would make `read`'s exit code depend on a flag.
 *
 * The PATTERN is validated before the pane is resolved, which is the one place this verb orders its two
 * usage errors: a missing pattern is answered without a `listPanes` round trip, and candidate panes are
 * no use to a caller that has not said what it is waiting for. A missing PANE then takes the same
 * `MissingPaneError` (candidates listed) every other pane verb takes, from the one chokepoint that owns
 * it — which is why `[pane]` is optional at the parser and required in fact.
 */
function waitCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'wait',
		examples: [
			{
				command: 'cyber-mux wait %3 --match "done" --timeout 30000',
				description: 'Wait up to 30s for the pane to print done',
			},
			{
				command: 'cyber-mux wait %3 --regex "pass(ed)?" --lines 20',
				description: 'Wait for a pattern in the last 20 lines',
			},
		],
		description: "Block until a pane's output matches, or the timeout elapses (exit 0 = matched, 1 = timed out)",
		arguments: [{ name: 'pane', description: 'Target pane id', type: ct.string().optional() }],
		options: {
			match: { description: 'Literal substring to wait for', type: ct.string().optional() },
			regex: {
				description: 'Regular expression to wait for (backend dialect; prefer --match)',
				type: ct.string().optional(),
				conflicts: ['match'],
			},
			timeout: {
				description: 'Give up after this many milliseconds',
				type: ct.number().optional(),
				default: DEFAULT_WAIT_TIMEOUT_MS,
			},
			lines: {
				description: 'Restrict the searched snapshot to this many trailing lines',
				type: ct.int().optional(),
			},
		},
		async run({ pane, timeout = DEFAULT_WAIT_TIMEOUT_MS, ...rest }) {
			const opts = { ...rest, timeout }
			const pattern = waitPattern(opts)
			if (!Number.isFinite(opts.timeout) || opts.timeout < 0) throw invalidWaitTimeout(opts.timeout)
			const a = adapter(deps)
			// Resolution runs BEFORE the wait: an ambiguous locator must not consume the whole timeout
			// before reporting that the question had no single pane to be about.
			const t = resolveTarget(deps, a, pane)
			const result = await a
				.waitForOutput(deps.exec, t, {
					...pattern,
					timeoutMs: opts.timeout,
					...(opts.lines != null ? { lines: opts.lines } : {}),
				})
				// A gone pane throws out of the seam; it is this CLI's `pane-not-found`, not a raw backend
				// diagnostic — `paneVerb`'s translation, applied to an async body.
				.catch((err) => {
					if (err instanceof CliError) throw err
					// A missing locator never reaches here — `resolveTarget` already threw its
					// `MissingPaneError` above — so this is `paneVerb`'s translation applied to an async
					// body: a backend throw becomes this CLI's own coded not-found.
					throw paneNotFound(pane ?? '')
				})
			// A timeout is an answer, not an error: the same payload, and the exit status carries the verdict.
			if (!result.matched) process.exitCode = exitCodes.error
			return answer({ pane: t.id, ...result }, (v) =>
				fields({ pane: v.pane, matched: String(v.matched), line: v.matchedLine ?? null }),
			)
		},
	})
}

/** Exactly one of `--match`/`--regex`, as the seam requires — refused HERE so the caller gets this CLI's
 * coded usage error (exit 2, the fix is a different invocation) rather than the seam's bare throw. */
function waitPattern(opts: { match?: string | undefined; regex?: string | undefined }): {
	match?: string
	regex?: string
} {
	if (opts.match != null && opts.regex != null) {
		throw new CliError({
			code: 'conflicting-options',
			message: '--match and --regex are mutually exclusive',
			help: 'pass one pattern: cyber-mux wait <pane> --match <text>',
			exitCode: exitCodes.usage,
		})
	}
	if (opts.match != null) return { match: opts.match }
	if (opts.regex != null) {
		try {
			new RegExp(opts.regex)
		} catch {
			throw new CliError({
				code: 'invalid-value',
				message: `--regex is not a valid expression: ${opts.regex}`,
				help: 'pass a valid pattern, or a literal with --match instead',
				exitCode: exitCodes.usage,
			})
		}
		return { regex: opts.regex }
	}
	throw new CliError({
		code: 'missing-argument',
		message: 'wait needs a pattern — pass --match or --regex',
		help: 'wait for a literal: cyber-mux wait <pane> --match <text>',
		exitCode: exitCodes.usage,
	})
}

/** A `--timeout` that is not a non-negative number — a usage error: nothing was attempted, and the fix
 * is a different invocation. */
function invalidWaitTimeout(timeout: number): CliError {
	return new CliError({
		code: 'invalid-value',
		message: `--timeout must be a non-negative number of milliseconds — got ${timeout}`,
		help: 'pass milliseconds: cyber-mux wait <pane> --match <text> --timeout 30000',
		exitCode: exitCodes.usage,
	})
}

function focusCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'focus',
		examples: [
			{ command: 'cyber-mux focus %3', description: 'Beam the attached client to pane %3' },
			{ command: 'cyber-mux focus --back', description: 'Return to the pane this one was jumped into from' },
			{
				command: 'cyber-mux focus %3 --record-only --from %1',
				description: 'Record that %3 was entered from %1 without moving focus',
			},
		],
		description: 'Beam the attached client to a pane, or back to where it came from',
		arguments: [{ name: 'pane', description: 'Target pane id', type: ct.string().optional() }],
		options: {
			back: { description: 'Return to the pane the pane this runs in was jumped into from' },
			'record-only': {
				description: 'Record the jump into the pane in the jump history and move nothing (for a focus-change hook)',
			},
			from: {
				description: 'With --record-only: the pane the jump came from (default: the pane this runs in)',
				type: ct.string().optional(),
			},
		},
		run({ pane, back, 'record-only': recordOnlyFlag, from }) {
			const jumps = { env: deps.env, store: deps.jumps }
			if (from != null && !recordOnlyFlag) {
				throw new CliError({
					code: 'conflicting-options',
					message: '--from needs --record-only',
					help: 'record a jump without moving: cyber-mux focus <pane> --record-only --from <pane>',
					exitCode: exitCodes.usage,
				})
			}
			if (recordOnlyFlag && back) {
				throw new CliError({
					code: 'conflicting-options',
					message: 'focus --record-only cannot be combined with --back: back moves focus',
					help: 'record a jump without moving: cyber-mux focus <pane> --record-only --from <pane>',
					exitCode: exitCodes.usage,
				})
			}
			if (recordOnlyFlag) {
				paneVerb(pane, () => {
					const a = adapter(deps)
					recordOnly(a.name, resolveTarget(deps, a, pane), from, jumps)
				})
				return
			}
			if (back) {
				if (pane != null) {
					throw new CliError({
						code: 'conflicting-options',
						message: 'focus --back takes no pane: it follows the link for the pane it runs in',
						help: 'run it in the pane you jumped into: cyber-mux focus --back',
						exitCode: exitCodes.usage,
					})
				}
				focusBackVerb(adapter(deps), deps.exec, jumps)
				return
			}
			paneVerb(pane, () => {
				const a = adapter(deps)
				// Every focus records target ← the pane it runs in, so `focus --back` can return along it.
				focusAndRecord(a, deps.exec, resolveTarget(deps, a, pane), jumps)
			})
		},
	})
}

/** `focus --back`, its `JumpBackError`s translated into this CLI's coded errors. */
function focusBackVerb(a: MuxAdapter, exec: Exec, ctx: JumpContext): void {
	try {
		focusBack(a, exec, ctx)
	} catch (err) {
		if (!(err instanceof JumpBackError)) {
			throw new CliError({
				code: 'focus-failed',
				message: 'the pane back could not be focused',
				help: 'list the live panes with: cyber-mux list',
				exitCode: exitCodes.error,
			})
		}
		if (err.code === 'no-caller-pane') {
			throw new CliError({
				code: 'no-caller-pane',
				message: err.message,
				help: 'run it in the pane you jumped into, or name that pane in CYBER_MUX_PANE',
				exitCode: exitCodes.error,
			})
		}
		if (err.code === 'no-jump') {
			throw new CliError({
				code: 'no-jump',
				message: err.message,
				help:
					err.lastOrigin != null
						? `the last jump came from ${err.lastOrigin}; go there with: cyber-mux focus ${err.lastOrigin}`
						: 'no jump is recorded yet; jump with: cyber-mux focus <pane>',
				exitCode: exitCodes.error,
				details: { pane: err.pane ?? null, lastOrigin: err.lastOrigin ?? null },
			})
		}
		throw new CliError({
			code: 'jump-chain-gone',
			message: err.message,
			help: 'list the live panes with: cyber-mux list',
			exitCode: exitCodes.error,
			details: {
				pane: err.pane ?? null,
			},
		})
	}
}

function closeCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'close',
		examples: [{ command: 'cyber-mux close %3', description: 'Close pane %3' }],
		description: 'Close a pane',
		arguments: [{ name: 'pane', description: 'Target pane id', type: ct.string().optional() }],
		run({ pane }) {
			paneVerb(pane, () => {
				const a = adapter(deps)
				a.teardown(deps.exec, resolveTarget(deps, a, pane))
			})
		},
	})
}

function listCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'list',
		examples: [{ command: 'cyber-mux list', description: 'Enumerate every live pane' }],
		description: 'Enumerate every live pane the current backend can see',
		run() {
			const panes = adapter(deps).listPanes(deps.exec)
			// The agent-status column earns its slot only when a pane actually carries the field — true on
			// herdr (the one backend with a per-pane agent-state feed), constant-absent on tmux/wezterm/
			// zellij. A constant-absent column discriminates nothing (axi.md #2, the same rule that drops
			// the constant `mux` column), so it is suppressed on those backends rather than printed empty.
			// The JSON payload keeps `agentStatus` per pane regardless — column suppression is a
			// human-table concern, and a structured consumer reads the field straight off the pane.
			const hasAgent = panes.some((p) => p.agentStatus !== undefined)
			const cols: { label: string; get: (p: LivePane) => string }[] = [
				{ label: 'pane', get: (p) => p.id },
				// `label` takes the slot `mux` held. Every row of one listing reports the same mux — one
				// adapter is selected per session, so the column is constant by construction and
				// discriminates nothing. The label is what a caller now types INSTEAD of the id, so it is
				// the fact this row exists to carry. `doctor` is where the backend is a live question.
				{ label: 'label', get: (p) => p.label ?? '' },
				{ label: 'harness', get: (p) => p.harness ?? '' },
				{ label: 'cwd', get: (p) => p.cwd ?? '' },
			]
			if (hasAgent) cols.push({ label: 'agent', get: (p) => p.agentStatus ?? '' })
			return answer({ panes }, (v) => table(v.panes, cols))
		},
	})
}

function existsCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'exists',
		examples: [{ command: 'cyber-mux exists %3', description: 'Exit 0 if pane %3 is live, 1 if gone' }],
		description: 'Probe whether a single pane is still live (exit 0 = live, 1 = gone)',
		arguments: [{ name: 'pane', description: 'Target pane id', type: ct.string().optional() }],
		run({ pane }) {
			const a = adapter(deps)
			// Resolution runs BEFORE any output: an ambiguous locator throws out of here, so `live`/`gone`
			// is never printed for a question that has no single pane to be about.
			const t = resolveTarget(deps, a, pane)
			const live = a.paneExists(deps.exec, t)
			// `gone` is the answer to the question, so it is printed like `live`, and exit 1 carries it.
			if (!live) process.exitCode = exitCodes.error
			return answer({ pane, live }, (v) => (v.live ? 'live' : 'gone'))
		},
	})
}

/**
 * The CLI surface of the library's agent-wait refusal: exit 1 (a genuine operation failure, not a
 * usage error), naming the backend, with a fix hint pointing at the two backends that have the wait. The
 * DECISION to refuse is the orchestrator's (`AgentLifecycleUnsupportedError`); this composes only the
 * presentation, so the sentence lives in one place — the exact mirror of how `backendUnsupported`
 * surfaces `CaptureUnsupportedError` for `template save`.
 */
/**
 * The CLI surface of the library's floating-pane refusal: exit 1 (a genuine operation failure — the
 * invocation was well-formed and `--at pane:float` is a legal value on every backend), naming the
 * backend, with a fix hint pointing at the two backends that can. The DECISION to refuse is the
 * library's (`FloatingPanesUnsupportedError`, thrown by the adapter's own `open`); this composes only
 * the presentation, so the sentence lives in one place — the same shape `agentUnsupported` and
 * `backendUnsupported` already take.
 */
function floatingUnsupported(err: FloatingPanesUnsupportedError): CliError {
	return new CliError({
		code: 'backend-unsupported',
		message: `${err.backend} cannot open a floating pane — --at pane:float needs a backend with a native floating pane (tmux 3.7+ or zellij)`,
		help: 'drop --at pane:float, or run it on tmux 3.7+ or zellij',
		exitCode: exitCodes.error,
	})
}

function agentUnsupported(err: AgentLifecycleUnsupportedError): CliError {
	return new CliError({
		code: 'backend-unsupported',
		message: `${err.backend} cannot wait on agent-lifecycle state — agent wait needs a backend with a native per-pane agent-state wait (herdr, otty)`,
		help: 'run agent wait on herdr or otty, the backends with a native agent-state wait',
		exitCode: exitCodes.error,
	})
}

/**
 * The CLI surface of a `--until` a backend's native wait cannot express (otty, whose `pane wait` ends
 * on `idle` alone). `backend-unsupported` like its sibling above, because the invocation is well-formed
 * and every value in `--until` is a legal `AgentStatus` — what is missing is the backend's ability to
 * end a wait there. Kept SEPARATE from `agentUnsupported` so the fix hint is the real one: drop the
 * states this backend cannot reach, not "go run it on herdr".
 */
function agentStatesUnsupported(err: AgentWaitStatesUnsupportedError): CliError {
	return new CliError({
		code: 'backend-unsupported',
		message: err.message,
		help: `pass --until ${err.supported.join(' ')}, or omit --until to take ${err.backend}'s own default`,
		exitCode: exitCodes.error,
	})
}

/**
 * `agent status <pane>` — a SNAPSHOT that degrades, never refuses. It resolves a pane through the
 * shared ladder and prints its `agentStatus`, a fact independent of whether the backend can WAIT on it
 * (that is `agent wait`'s capability, which herdr and otty have). A backend with no agent-state feed still answers
 * truthfully — the pane, with no status — and exits 0: refusing here would turn a caller away from a
 * fact the backend CAN answer (which pane this is) because of one it can't (what its agent is doing),
 * and the two are independent.
 */
function agentStatusCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'status',
		examples: [{ command: 'cyber-mux agent status %3', description: 'Print the agent-lifecycle status of pane %3' }],
		description: "Print a pane's agent-lifecycle status (herdr); degrades to no status on a backend with no feed",
		arguments: [{ name: 'pane', description: 'Target pane id or label', type: ct.string().optional() }],
		run({ pane }) {
			const a = adapter(deps)
			const target = resolveTarget(deps, a, pane)
			// The status rides on the same live listing a name resolves from. A listing that cannot be
			// read degrades to "no status" rather than failing the snapshot — the pane is still named.
			let agentStatus: AgentStatus | undefined
			try {
				agentStatus = a.listPanes(deps.exec).find((p) => p.id === target.id)?.agentStatus
			} catch {
				agentStatus = undefined
			}
			return answer({ pane: target.id, agentStatus: agentStatus ?? null }, (v) =>
				fields({ pane: v.pane, agentStatus: v.agentStatus }),
			)
		},
	})
}

/**
 * `agent wait <pane>` — a blocking DRIVE of the backend's native wait (`herdr agent wait`, `otty pane wait`), or a refusal naming the
 * backend on one without the capability. Unlike `agent status`, waiting has no truthful degrade, so a
 * backend with no agent-lifecycle primitive is refused (`backend-unsupported`, exit 1) rather than
 * answered with a guess — the exact mirror of how `template save` refuses a geometry-incapable backend.
 *
 * The refusal is checked BEFORE the pane is resolved so a name that resolves nowhere never masks the
 * capability refusal; the orchestrator (`deriveAgentWait`) re-checks the same seam member, that check
 * being its own library contract. `--until` is repeatable (omit to take the backend's default set) and
 * `--timeout` is optional (omit for an indefinite wait). A backend whose native wait cannot name every
 * requested state refuses that too, separately — see `agentStatesUnsupported`.
 */
function agentWaitCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'wait',
		examples: [
			{
				command: 'cyber-mux agent wait %3 --until idle --until done',
				description: 'Block until the agent is idle or done',
			},
			{ command: 'cyber-mux agent wait %3 --until idle --timeout 60000', description: 'Wait up to 60s for idle' },
		],
		description:
			"Block until a pane's agent reaches a state (herdr, otty); refused on a backend with no native wait\n" +
			'\nagent wait drives a native per-pane agent-state wait, which only herdr and otty have — tmux,\n' +
			'rmux, wezterm, zellij and cmux are refused with backend-unsupported. otty ends a wait on idle\n' +
			'alone, so any other --until is refused there too. Use agent status for a snapshot that works\n' +
			'everywhere.',
		arguments: [{ name: 'pane', description: 'Target pane id or label', type: ct.string().optional() }],
		options: {
			until: {
				description:
					'Agent states any of which ends the wait (idle, working, blocked, done, unknown); omit for the backend’s default',
				type: ct.array(ct.string()).optional(),
			},
			timeout: {
				description: 'Milliseconds before the wait gives up; omit to wait indefinitely',
				type: ct.number().optional(),
			},
		},
		run({ pane, ...opts }) {
			const a = adapter(deps)
			// Refuse a backend with no agent-lifecycle capability up front — the library's decision,
			// surfaced here as backend-unsupported. Checked before the pane is resolved so it outranks any
			// resolution outcome, and kept out of the try below so it is never re-dressed as a wait failure.
			if (!a.agentLifecycle) throw agentUnsupported(new AgentLifecycleUnsupportedError(a.name))
			const target = resolveTarget(deps, a, pane)
			let reached: AgentStatus
			try {
				reached = deriveAgentWait(a, deps.exec, target, {
					until: opts.until as AgentStatus[] | undefined,
					timeoutMs: opts.timeout,
				})
			} catch (err) {
				if (err instanceof CliError) throw err
				// Belt-and-braces: the early guard already refused a capability-less backend, but the
				// orchestrator re-checks as its own contract, so honor its typed refusal here too.
				if (err instanceof AgentLifecycleUnsupportedError) throw agentUnsupported(err)
				// A backend that HAS the wait but cannot end it on every requested state — a different
				// refusal with a different fix, so it is not folded into the one above.
				if (err instanceof AgentWaitStatesUnsupportedError) throw agentStatesUnsupported(err)
				// A wait the backend accepted but could not complete (an unparseable envelope, a lost pane).
				throw new CliError({
					code: 'agent-wait-failed',
					message: err instanceof Error ? err.message : String(err),
					help: 'check the pane still exists with: cyber-mux exists <pane>',
					exitCode: exitCodes.error,
				})
			}
			// The text form is the bare state, so a shell reads it as is.
			return answer({ pane: target.id, agentStatus: reached }, (v) => v.agentStatus)
		},
	})
}

/**
 * The `agent` group reaches the agent-lifecycle capability: `status` (a snapshot that degrades
 * truthfully, and only herdr feeds it) and `wait` (a blocking drive of the backend's native wait —
 * herdr's `agent wait` or otty's `pane wait` — refused on every backend without one). The two halves
 * do not cover the same backends, which is the point of them being separate verbs.
 */
function agentCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'agent',
		description: "Inspect (herdr) and wait on (herdr, otty) a pane's agent-lifecycle state",
		commands: [agentStatusCommand(deps), agentWaitCommand(deps)],
	})
}

function worktreeAddCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'add',
		examples: [
			{ command: 'cyber-mux worktree add --branch feat/x', description: 'Create a worktree on a new branch' },
			{
				command: 'cyber-mux worktree add --branch feat/x --launch claude',
				description: 'Create it and open a workspace running claude',
			},
		],
		description: 'Create a git worktree, and open it when given a placement — grouped where the backend can',
		options: {
			branch: { description: 'Branch to create the worktree on (required)', type: ct.string().optional() },
			path: {
				description: 'Where to check out the worktree (default: a sibling of the primary checkout)',
				type: ct.string().optional(),
			},
			base: { description: 'Start point for the new branch (default: the current HEAD)', type: ct.string().optional() },
			launch: {
				description: 'Command to run in the opened pane; implies --at workspace',
				type: ct.string().optional(),
			},
			template: TEMPLATE_OPTION,
			'allow-repo-commands': ALLOW_REPO_COMMANDS_OPTION,
			at: AT_OPTION,
			env: ENV_OPTION,
			label: LABEL_OPTION,
		},
		async run({ branch, env, ...rest }) {
			try {
				// Both refused before anything runs — no checkout, no pane, no git query.
				const opts = {
					...rest,
					branch: requireOption(branch, 'branch', 'cyber-mux worktree add --branch <branch>'),
					env: parseEnv(env),
					at: rest.at as MuxPlacement | undefined,
				}
				const primaryRoot = await primaryCheckout(deps.exec)
				// The primary flow this feature exists for. Resolve and validate FIRST: a typo in a
				// template name, or a template that sets a cwd, must not leave a worktree behind.
				if (opts.template) {
					const resolved = resolveTemplate(deps, { name: opts.template })
					assertRepoTemplateAllowed(resolved, opts['allow-repo-commands'])
					const { template } = resolved
					const path = opts.path ?? (await nextSlotPath(deps.exec, primaryRoot))
					const a = adapter(deps)
					// No `launch`: the worktree's workspace opens blank and its root pane becomes the
					// tree's root region — not a wasted pane, the one the walk splits into. Its `env`
					// must ride in HERE, though: no split ever births that pane, so this is the only
					// call that can set it.
					const opened = addAndOpenWorktree(deps.exec, a, {
						primaryRoot,
						branch: opts.branch,
						path,
						base: opts.base,
						env: templateRootPane(template).env,
						at: 'workspace',
						label: opts.label ?? template.name,
						from: callerPane(a, deps.env),
					})
					const extra = { root: opened.worktree.root, branch: opened.worktree.branch }
					try {
						return manifestAnswer(
							applyTemplateToRegion(deps.exec, a, template, {
								root: opened.target,
								cwd: opened.worktree.root,
								workspace: opened.workspace ?? null,
								// The same label the workspace was just opened under — a tabs template carries
								// it into each later tab's name where the backend has no workspace tier.
								label: opts.label ?? template.name,
								// The route that opened the region is the only thing that knows whether it
								// could carry the root pane's env; the walk falls back to a prefix when not.
								rootEnvHonored: opened.envHonored,
								dirExists: deps.store.dirExists,
								newId: nodeNewId,
							}),
							extra,
						)
					} catch (err) {
						return applyFailure(err, extra)
					}
				}
				const path = opts.path ?? (await nextSlotPath(deps.exec, primaryRoot))
				// With no placement asked for AND nothing to put IN a pane, this IS a git operation: it
				// creates a checkout, opens nothing, and needs no multiplexer to be inside of. There is
				// nothing to group because nothing was opened — `worktree open` groups it later. `--env`
				// joins `--launch` in this guard: asking for something in a pane is asking for the pane,
				// so it can no longer be a bare add.
				if (!opts.at && !opts.launch && !opts.env) {
					const wt = gitWorktreeAdapter.add(deps.exec, { primaryRoot, path, branch: opts.branch, base: opts.base })
					return answer({ root: wt.root, branch: wt.branch, pane: null, workspace: null }, (v) =>
						fields({ root: v.root, branch: v.branch }),
					)
				}
				// A launch or an env with no placement wants its own space, not a pane crowding the
				// caller's — and `workspace` is the only placement a backend can bind a worktree to.
				const at = opts.at ?? 'workspace'
				const a = adapter(deps)
				return openedWorktreeAnswer(
					addAndOpenWorktree(deps.exec, a, {
						primaryRoot,
						branch: opts.branch,
						path,
						base: opts.base,
						launch: opts.launch,
						env: opts.env,
						at,
						label: opts.label,
						from: callerPane(a, deps.env),
					}),
					`cyber-mux worktree add --branch ${opts.branch} --at workspace`,
				)
			} catch (err) {
				throw worktreeFailure(err)
			}
		},
	})
}

/**
 * `worktree provision` — reuse an idle worktree or create one at the next free slot, the CLI wiring of
 * the library's `acquire` with its default gates and the lease given back. It offers NO flag to inject
 * an availability predicate or to choose the path: the library assigns slots, and a host that needs
 * either, or needs to hold the lease, calls `acquire` directly. It reports what it did
 * (`reused` | `created`), the worktree, and on reuse the recycled worktree's prior branch;
 * The text form drops the nullish reuse field on a create.
 */
function worktreeProvisionCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'provision',
		examples: [
			{
				command: 'cyber-mux worktree provision --branch feat/x',
				description: 'Reuse an idle worktree or create one on feat/x',
			},
		],
		description:
			'Reuse an idle worktree or create one at the next free slot — the library pool, with the lease given back. Reports whether it reused or created',
		options: {
			branch: {
				description: 'Branch the provisioned worktree ends up on (required)',
				type: ct.string().optional(),
			},
			base: {
				description: 'Start point for the fresh branch (default: the resolved default branch)',
				type: ct.string().optional(),
			},
		},
		async run({ branch, ...rest }) {
			try {
				const opts = {
					...rest,
					branch: requireOption(branch, 'branch', 'cyber-mux worktree provision --branch <branch>'),
				}
				const primaryRoot = await primaryCheckout(deps.exec)
				const result = await provisionWorktree(deps.exec, { primaryRoot, branch: opts.branch, base: opts.base })
				const action = result.reused ? 'reused' : 'created'
				const worktree = { root: result.worktree, branch: result.branch ?? opts.branch }
				const reused = result.reused ? { root: result.worktree, branch: result.previousBranch ?? null } : null
				return answer({ action, ...worktree, reused }, () =>
					fields({
						action,
						...worktree,
						'reused-from': reused ? (reused.branch ?? '(detached)') : undefined,
					}),
				)
			} catch (err) {
				throw worktreeFailure(err)
			}
		},
	})
}

function worktreeOpenCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'open',
		examples: [
			{ command: 'cyber-mux worktree open ../app.worktrees/feat-x', description: 'Open an existing worktree' },
			{
				command: 'cyber-mux worktree open ../app.worktrees/feat-x --launch claude',
				description: 'Open it and run claude',
			},
		],
		description: 'Open an existing git worktree — groups it with the repo where the backend can bind',
		arguments: [{ name: 'path', description: 'Worktree path to open' }],
		options: {
			launch: { description: 'Command to run in the opened pane', type: ct.string().optional() },
			at: AT_OPTION,
			env: ENV_OPTION,
			label: LABEL_OPTION,
		},
		async run({ path, env, ...rest }) {
			try {
				// Refused before anything runs — no git query, no pane.
				const opts = { ...rest, env: parseEnv(env), at: rest.at as MuxPlacement | undefined }
				const primaryRoot = await primaryCheckout(deps.exec)
				const a = adapter(deps)
				return openedWorktreeAnswer(
					await openExistingWorktree(deps.exec, a, {
						primaryRoot,
						path,
						launch: opts.launch,
						env: opts.env,
						at: opts.at,
						label: opts.label,
						from: callerPane(a, deps.env),
					}),
					`cyber-mux worktree open ${path} --at workspace`,
				)
			} catch (err) {
				throw worktreeFailure(err)
			}
		},
	})
}

function worktreeListCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'list',
		examples: [
			{ command: 'cyber-mux worktree list', description: 'List the worktrees of the repo and where each is open' },
		],
		description:
			'Every worktree of the repo, and the workspace each is open in — BRANCH is marked "(*)" for the primary checkout (every other row is a linked worktree) or "(removable)" when `worktree prune --force` would remove it (a slot worktree whose branch is merged into the default branch, whose checkout is clean, and that nothing is open in), and ROOT is marked "(gone)" when the checkout no longer exists on disk(git can prune it)',
		async run() {
			try {
				const primaryRoot = await primaryCheckout(deps.exec)
				const worktrees = await listWorktrees(deps.exec, optionalAdapter(deps), { primaryRoot })
				const outcomes = await pruneUnboundWorktrees(deps.exec, worktrees, { primaryRoot, apply: false })
				const removable = new Set(outcomes.filter((o) => o.status === 'candidate').map((o) => o.root))
				return answer({ worktrees }, () =>
					table(worktrees, [
						// `linked` is one BIT, so it does not earn a column: the primary checkout — the single
						// row where it is false — is marked in BRANCH instead. The field itself stays intact in
						// `--format json`, where a consumer reads the boolean rather than the marker.
						// `(removable)` is the disposability COMPOSITE — prune's own dry run, so the marker and
						// `worktree prune` can never disagree — compressed to one word, and it rides on BRANCH because
						// the branch is what carries the work that landed. Its inputs (`merged`, `dirty`) stay raw and
						// unmarked in `--format json`, where a consumer composes its own policy rather than inheriting
						// this one.
						{
							label: 'branch',
							get: (w) =>
								`${w.branch ?? '(detached)'}${w.linked ? (removable.has(w.root) ? ' (removable)' : '') : ' (*)'}`,
						},
						// `prunable` is likewise one bit, and a rarer one — the marker rides on ROOT because the
						// path is the thing that is actually gone. `(gone)` is git's own word for a target that
						// vanished (`branch -vv` prints it), where "stale" would read as merely out of date.
						{ label: 'root', get: (w) => `${tildify(w.root)}${w.prunable ? ' (gone)' : ''}` },
						{ label: 'workspace', get: (w) => w.workspace ?? '' },
					]),
				)
			} catch (err) {
				throw worktreeFailure(err)
			}
		},
	})
}

function worktreeRemoveCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'remove',
		examples: [
			{ command: 'cyber-mux worktree remove ../app.worktrees/feat-x', description: 'Remove a worktree' },
			{
				command: 'cyber-mux worktree remove ../app.worktrees/feat-x --force',
				description: 'Remove it, discarding uncommitted changes',
			},
		],
		description: 'Remove a git worktree — refuses the primary checkout and uncommitted changes unless --force',
		arguments: [{ name: 'path', description: 'Worktree path to remove' }],
		options: { force: { description: 'Discard uncommitted changes in the worktree' } },
		async run({ path, ...opts }) {
			try {
				const primaryRoot = await primaryCheckout(deps.exec)
				await removeWorktree(deps.exec, optionalAdapter(deps), path, { primaryRoot, force: opts.force })
			} catch (err) {
				throw worktreeFailure(err)
			}
		},
	})
}

/**
 * The bulk remove — every candidate `worktree list` already marks `(removable)`, gone in one call
 * instead of one `worktree remove` per path. The library's `pruneWorktrees` decides, over the worktrees
 * no workspace holds; it removes only its own slot worktrees that are unleased, idle, clean, and landed.
 *
 * **Bare form previews, `--force` applies.** The gate is destructive (it discards checkouts,
 * irreversibly), so the default has to be the side-effect-free one — a caller can run this to see
 * what WOULD go, exactly as `template edit`'s bare form lists rather than mutates. `--force` here is
 * "actually do it", not `removeWorktreeSafely`'s "discard uncommitted changes": prune's candidates
 * are already clean by construction, so there is nothing for that meaning to apply to.
 */
/** Why prune left a worktree in place, in this CLI's words. */
function pruneSkipProse(outcome: PruneOutcome): string {
	if (outcome.status === 'failed') return 'git refused the removal'
	switch (outcome.reason) {
		case 'foreign':
			return outcome.owner === 'self'
				? 'not at a slot path'
				: `owned by ${outcome.owner === 'unknown' ? 'another tool' : outcome.owner}`
		case 'leased':
			return 'leased — its holder must release it first'
		case 'prunable':
			return 'checkout already gone from disk — run `git worktree prune` to clear it'
		case 'busy':
			return 'a live agent session works in it'
		case 'unverified':
			return 'could not be checked for live agent sessions'
		case 'dirty':
			return 'has uncommitted changes'
		case 'dirty-unknown':
			return 'uncommitted changes could not be determined'
		case 'unmerged':
			return 'branch has not landed on the default branch — no ancestry, gone-upstream, or squash signal matched'
		case 'merge-unknown':
			return 'merge status could not be determined'
		default:
			return 'not removable'
	}
}

function worktreePruneCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'prune',
		examples: [
			{ command: 'cyber-mux worktree prune', description: 'Preview the disposable worktrees' },
			{ command: 'cyber-mux worktree prune --force', description: 'Remove them' },
		],
		description:
			'Remove every disposable worktree in one call — the same gate `worktree list` marks "(removable)" with. Bare form previews the candidates;pass --force to actually remove them',
		options: {
			force: { description: 'Remove the candidates instead of only previewing them' },
		},
		async run(opts) {
			try {
				const primaryRoot = await primaryCheckout(deps.exec)
				const worktrees = await listWorktrees(deps.exec, optionalAdapter(deps), { primaryRoot })
				const outcomes = await pruneUnboundWorktrees(deps.exec, worktrees, { primaryRoot, apply: Boolean(opts.force) })
				const removed = outcomes
					.filter((o) => o.status === 'candidate' || o.status === 'removed')
					.map((o) => ({ root: o.root, branch: o.branch ?? null }))
				const skipped = [
					// A worktree a workspace holds never reaches the library, which cannot see the binding.
					...worktrees
						.filter((w) => w.linked && w.workspace)
						.map((w) => ({ root: w.root, branch: w.branch ?? null, reason: `open in workspace ${w.workspace}` })),
					...outcomes
						.filter((o) => o.status === 'skipped' || o.status === 'failed')
						.map((o) => ({ root: o.root, branch: o.branch ?? null, reason: pruneSkipProse(o) })),
				]
				const help =
					!opts.force && removed.length > 0
						? [
								step(
									`${removed.length} worktree${removed.length === 1 ? '' : 's'} would be removed`,
									'cyber-mux worktree prune --force',
								),
							]
						: []
				return answer(
					{ applied: Boolean(opts.force), removed, skipped },
					() =>
						lines(
							table(removed, [
								{ label: opts.force ? 'removed' : 'would remove', get: (r) => tildify(r.root) },
								{ label: 'branch', get: (r) => r.branch ?? '(detached)' },
							]),
							skipped.length > 0
								? table(skipped, [
										{ label: 'skipped', get: (s) => tildify(s.root) },
										{ label: 'reason', get: (s) => s.reason },
									])
								: '',
						),
					help,
				)
			} catch (err) {
				throw worktreeFailure(err)
			}
		},
	})
}

function worktreeCommand(deps: Deps): MuxCommand {
	return muxCommand({
		name: 'worktree',
		description: 'Git worktree helpers for spawning/tearing down a session',
		commands: [
			worktreeAddCommand(deps),
			worktreeProvisionCommand(deps),
			worktreeOpenCommand(deps),
			worktreeListCommand(deps),
			worktreeRemoveCommand(deps),
			worktreePruneCommand(deps),
		],
	})
}

function resolveDeps(cliDeps: CliDeps): Deps {
	return {
		env: cliDeps.env,
		exec: cliDeps.exec,
		store: cliDeps.store ?? nodeTemplateStore,
		prompt: cliDeps.prompt ?? realPrompt,
		jumps: cliDeps.jumps ?? nodeJumpStore(jumpStatePath(cliDeps.env)),
	}
}

/**
 * Every verb, as one list — the single source both mounts are built from: the standalone `cyber-mux`
 * binary puts them at its root, and the `mux` plugin puts them under `mux` in a host CLI. Built fresh per
 * call because clibuilder links each command to the parent it is mounted under.
 */
export function muxCommands(cliDeps: CliDeps = DEFAULT_DEPS): MuxCommand[] {
	const deps = resolveDeps(cliDeps)
	return [
		doctorCommand(deps),
		modeCommand(deps),
		openCommand(deps),
		sendCommand(deps),
		submitCommand(deps),
		readCommand(deps),
		waitCommand(deps),
		focusCommand(deps),
		closeCommand(deps),
		listCommand(deps),
		existsCommand(deps),
		worktreeCommand(deps),
		templateCommand(deps),
		agentCommand(deps),
	]
}

const DESCRIPTION = 'Cross-multiplexer pane control — one contract over tmux and herdr'

/**
 * The home view (AXI #8, content first): a bare `cyber-mux` answers with the live panes, not a manual.
 * With no multiplexer around it still answers, with a definitive `panes: none` and how to get one — a
 * bare invocation is never an error. Core appends the root's commands as the last `help` line (AXI
 * change 2), so the view names no verbs of its own.
 */
function homeCommand(deps: Deps) {
	return {
		description: DESCRIPTION,
		examples: [{ command: 'cyber-mux', description: 'List the live panes and the available verbs' }],
		run() {
			let panes: LivePane[] = []
			let mux: string | null = null
			try {
				const a = adapter(deps)
				mux = a.name
				panes = a.listPanes(deps.exec)
			} catch {
				// no multiplexer: the home view reports the zero rather than failing
			}
			const header = homeHeader({ description: DESCRIPTION })
			const help = mux
				? ['run `cyber-mux read <pane>` to see a pane', "run `cyber-mux <verb> --help` for a verb's arguments"]
				: ['run cyber-mux inside tmux or herdr, or set CYBER_MUX to name one']
			return answer(
				{ ...header, mux, panes: panes.length === 0 ? 'none' : panes },
				() =>
					lines(
						`bin: ${header.bin}`,
						`description: ${header.description}`,
						`mux: ${mux ?? 'none'}`,
						panes.length === 0
							? 'panes: none'
							: table(panes, [
									{ label: 'pane', get: (p) => p.id },
									{ label: 'label', get: (p) => p.label ?? '' },
									{ label: 'cwd', get: (p) => p.cwd ?? '' },
								]),
					),
				help,
			)
		},
	}
}

/** The standalone CLI. */
export interface MuxCli {
	parse(argv: string[]): Promise<unknown>
}

/** Assembles the full CLI against the given deps (real env/exec in production, fakes in tests).
 *
 * clibuilder's `axi` output owns the surface: a command returns its answer and core prints it on
 * stdout in the caller's `--format`; a thrown `CliError` and a usage error are reported there too,
 * coded, and exit 1 or 2. A bare group (`cyber-mux send`) is a `missing-command` usage error that
 * lists the group's commands. `toon` is the default format (AXI #1, #273); `--format text` is the
 * aligned fields and tables a person reads. */
export function buildProgram(cliDeps: CliDeps = DEFAULT_DEPS): MuxCli {
	const program = cli({
		name: 'cyber-mux',
		version: pkg.version,
		description: DESCRIPTION,
		output: 'axi',
		format: 'toon',
	}).default({ ...homeCommand(resolveDeps(cliDeps)), commands: muxCommands(cliDeps) })
	return { parse: (argv) => program.parse(normalizeFormatArgv(argv)) }
}

/**
 * Spell the format flags the way clibuilder 12's global `--format <toon|json|text>` takes them. cyber-mux
 * documents `--format agent` (TOON) and keeps a hidden `--json` alias; neither is a value or flag the
 * global option knows, so they are rewritten here rather than rejected.
 */
export function normalizeFormatArgv(argv: string[]): string[] {
	return argv.flatMap((arg, i) => {
		if (arg === '--json') return ['--format', 'json']
		if (arg === '--format=agent') return ['--format=toon']
		if (arg === 'agent' && argv[i - 1] === '--format') return ['toon']
		return [arg]
	})
}

/** The command the `mux` plugin mounts its verbs under (`plugin.ts`). */
export const MUX_PLUGIN_COMMAND = 'mux'

/** The one-line summary both mounts show. */
export const MUX_DESCRIPTION: string = DESCRIPTION

/** The real CLI entry point — called explicitly by `bin/cyber-mux.mjs`, never as an import-time
 * side effect, so importing this module (e.g. from tests) never runs the real CLI. */
export async function main(): Promise<void> {
	try {
		await buildProgram().parse(process.argv)
	} catch (err) {
		// core reports every `CliError` itself, so what reaches here is a defect, not a coded failure.
		process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
		process.exit(1)
	}
}
