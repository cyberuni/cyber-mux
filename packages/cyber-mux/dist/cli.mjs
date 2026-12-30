import { basename, dirname, isAbsolute, join, normalize, posix, relative, resolve, sep, win32 } from "node:path";
import { inspect, styleText } from "node:util";
import { homedir } from "node:os";
import { execFile, execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { lstat, readFile, readdir, readlink, realpath, unlink, writeFile } from "node:fs/promises";
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/ref.js
/**
* Next-step references: `ref()` names another command, and the runner renders it as a command line.
* Imports nothing from the framework (axi-native RFC section 4.1; next-step-refs RFC).
*/
const refKey = Symbol.for("clibuilder.ref");
const placeholderKey = Symbol.for("clibuilder.placeholder");
function isRef(value) {
	return typeof value === "object" && value !== null && value[refKey] === true;
}
/** The words after the command path: each option as `--name value`, shell-quoted. */
function refArgs(ref) {
	const args = [];
	for (const [name, value] of Object.entries(ref.options)) for (const v of Array.isArray(value) ? value : [value]) {
		if (v === void 0 || v === false) continue;
		args.push(`--${name}`);
		if (v !== true) args.push(shellQuote$1(v));
	}
	return args;
}
/** The help line a ref renders as: ``Run `<run>` to <why>``. */
function refHelp(run, why) {
	return why ? `Run \`${run}\` to ${why}` : `Run \`${run}\``;
}
/**
* Splits help lines into the `help` strings and the `next` entries to print.
* A ref the resolver cannot run is dropped, never printed as a bare path.
*/
function renderHelp(lines, resolve = bareResolver, refs = "help") {
	const help = [];
	const next = [];
	for (const line of lines) {
		if (!isRef(line)) {
			help.push(line);
			continue;
		}
		const run = resolve(line);
		if (run === void 0) continue;
		if (refs === "next") next.push({
			run,
			why: line.why ?? ""
		});
		else help.push(refHelp(run, line.why));
	}
	return {
		help,
		next
	};
}
/** Renders a ref without a cli name, for a caller outside `cli()` and `runScript()`. */
function bareResolver(ref) {
	return [ref.path, ...refArgs(ref)].join(" ");
}
/** A word the shell reads as `value`: single-quoted when it has anything else than `[\w./:@%+=,-]`. A placeholder stays `<name>`. */
function shellQuote$1(value) {
	if (typeof value === "object" && value !== null && placeholderKey in value) return `<${value[placeholderKey]}>`;
	const s = String(value);
	return /^[\w./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/app/errors.js
var _a;
/**
* The exit codes a clibuilder cli uses, following the AXI convention so an agent
* can tell success, failure, and a wrongly called command apart.
*
* These three are the whole named set. A cli that needs more (such as 3 for an auth failure)
* sets `CliError`'s `exitCode`, any integer from 1 to 255, and names the failure with its `code`.
* The exit code says success, failure or usage error; `code` says which failure.
*/
const exitCodes = {
	/** The command did what was asked, including no-ops. */
	success: 0,
	/** The command was called correctly but could not complete. */
	error: 1,
	/** The command was called incorrectly (unknown option, missing argument, wrong type). Retrying cannot help. */
	usage: 2
};
const cliErrorBrand = Symbol.for("clibuilder.CliError");
const reportedBrand = Symbol.for("clibuilder.CliError.reported");
const helpLinesKey = Symbol.for("clibuilder.CliError.helpLines");
const reservedKeys = [
	"error",
	"code",
	"help"
];
/**
* Throw this from a command's `run()` to fail the cli with a structured report:
* `message`, `code`, `details`, `help` and `exitCode` (see `CliError.Options`).
*
* In the default `cli({ output: 'axi' })` the report is rendered once on stdout,
* in the cli's format, as `error`, `code`, the `details` fields, then `help`, and nothing is
* written to stderr for it. With `cli({ output: 'console' })` the message and the help lines
* are printed through the command's `ui`, on stderr.
*
* Either way the cli exits with `exitCode`, and `parse()` resolves to that `exitCode`
* instead of rejecting, so the failure is reported rather than surfacing
* as an unhandled rejection with a stack trace.
*
* @example
* ```ts
* run({ field }) {
* 	if (!fields.includes(field)) {
* 		throw new CliError(`unknown field "${field}"`, {
* 			code: 'unknown-field',
* 			exitCode: exitCodes.usage,
* 			details: { field },
* 			help: `valid fields: ${fields.join(', ')}`
* 		})
* 	}
* }
* ```
*/
var CliError = class CliError extends Error {
	/**
	* A `CliError` for a failure that was already reported, such as by
	* `@clibuilder/axi`'s `output.error()`.
	*
	* The cli exits with `exitCode`, and nothing is printed for it,
	* neither on stdout nor on stderr, so the failure is not reported twice.
	*
	* @param message kept on the error for a caller that reads it, never printed.
	*/
	static reported(exitCode = exitCodes.error, message = "the error was already reported") {
		const err = new CliError(message, { exitCode });
		err[reportedBrand] = true;
		return err;
	}
	constructor(messageOrReport, options) {
		const report = typeof messageOrReport === "string" ? {
			...options,
			message: messageOrReport
		} : messageOrReport;
		super(report.message);
		this.name = "CliError";
		this[_a] = true;
		this.exitCode = validateExitCode$1(report.exitCode ?? exitCodes.error);
		this.code = validateCode(report.code ?? "error");
		this.details = validateDetails(report.details ?? {});
		const lines = report.help === void 0 ? [] : Array.isArray(report.help) ? [...report.help] : [report.help];
		this[helpLinesKey] = lines;
		this.help = lines.map((h) => isRef(h) ? refHelp(bareResolver(h), h.why) : h);
		this.cause = report.cause;
	}
};
_a = cliErrorBrand;
function isCliError(err) {
	return !!err && typeof err === "object" && err[cliErrorBrand] === true;
}
/** The help lines of `err` as given, refs included. A `CliError` from an older copy of clibuilder has only `help`. */
function helpLinesOf(err) {
	return err[helpLinesKey] ?? err.help ?? [];
}
/** Whether `err` is a `CliError` from `CliError.reported()`, which renders nothing. */
function isReportedCliError(err) {
	return err[reportedBrand] === true;
}
function validateExitCode$1(exitCode) {
	if (Number.isInteger(exitCode) && exitCode >= 1 && exitCode <= 255) return exitCode;
	throw new RangeError(`CliError exitCode must be an integer from 1 to 255, received ${exitCode}`);
}
function validateCode(code) {
	if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code)) return code;
	throw new RangeError(`CliError code must be a kebab-case string such as "not-found", received "${code}"`);
}
function validateDetails(details) {
	for (const key of reservedKeys) if (key in details) throw new RangeError(`CliError details may not have the key "${key}"`);
	return { ...details };
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/command/define.js
/**
* Defines a command with its argument and option types inferred.
*
* @example
* ```ts
* const cmd = command({
* 	name: 'cmd',
* 	description: 'command description',
* 	options: {
* 		abc: { description: 'abc' }
* 	},
* 	run(args) {
* 		this.ui.info(args.abc)
* 	}
* })
* ```
*/
function command(cmd) {
	return cmd;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/descriptor.js
/** Whether a descriptor option takes a value, as `args-minus` decides: a boolean or boolean literal is a flag. */
function takesValue$1(data) {
	const d = data.kind === "array" ? data.element : data;
	return !(d.kind === "boolean" || d.kind === "literal" && typeof d.value === "boolean");
}
/**
* The short form of what a descriptor accepts: `int 1..65535`, `string /^v\d+$/`, `toon|text|json`.
* Help shows it as the value hint, and an `invalid-value` usage error carries it as `constraint`.
*/
function describeConstraint(data) {
	switch (data.kind) {
		case "string": return data.pattern ? `string ${data.pattern}` : "string";
		case "number":
		case "int": return `${data.kind}${describeRange(data.min, data.max)}`;
		case "boolean":
		case "json": return data.kind;
		case "literal": return String(data.value);
		case "enum": return data.values.join("|");
		case "custom": return "value";
		case "array": return describeConstraint(data.element);
	}
}
function describeRange(min, max) {
	if (min !== void 0 && max !== void 0) return ` ${min}..${max}`;
	if (min !== void 0) return ` >=${min}`;
	if (max !== void 0) return ` <=${max}`;
	return "";
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/props.js
/** The property `key` of `object` itself, or `undefined` when only its prototype has one. */
function getProp$1(object, key) {
	return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : void 0;
}
/** Sets `key` on `object` itself, even when the key is `__proto__`. */
function setProp(object, key, value) {
	Object.defineProperty(object, key, {
		value,
		enumerable: true,
		writable: true,
		configurable: true
	});
}
// ../../node_modules/.pnpm/args-minus@0.2.3/node_modules/args-minus/esm/t.js
const descriptorBrand = Symbol.for("args-minus.descriptor");
const descriptorVersion = 1;
const methods = {
	[descriptorBrand]: descriptorVersion,
	optional() {
		return create({
			...this,
			isOptional: true
		});
	},
	check(check) {
		const entry = typeof check === "function" ? {
			type: "fn",
			fn: check
		} : {
			type: "schema",
			schema: check
		};
		if (typeof check !== "function" && !isStandardSchema(check)) throw new TypeError("check() takes a function or a Standard Schema");
		return create({
			...this,
			checks: [...this.checks, entry]
		});
	}
};
function create(data) {
	return Object.freeze(Object.assign(Object.create(methods), data));
}
function make(data) {
	return create({
		...data,
		isOptional: false,
		checks: Object.freeze([])
	});
}
function isStandardSchema(value) {
	const props = value?.["~standard"];
	return typeof props === "object" && props !== null && typeof props.validate === "function";
}
function checkBounds(builder, options, integer) {
	const { min, max } = options ?? {};
	for (const [name, bound] of [["min", min], ["max", max]]) {
		if (bound === void 0) continue;
		if (typeof bound !== "number" || Number.isNaN(bound)) throw new TypeError(`${builder}: ${name} must be a number`);
		if (integer && Number.isFinite(bound) && !Number.isInteger(bound)) throw new RangeError(`${builder}: ${name} must be an integer, got ${bound}`);
	}
	if (min !== void 0 && max !== void 0 && min > max) throw new RangeError(`${builder}: min (${min}) is greater than max (${max})`);
	return {
		...min === void 0 ? {} : { min },
		...max === void 0 ? {} : { max }
	};
}
function string(options) {
	const pattern = options?.pattern;
	if (pattern !== void 0 && !(pattern instanceof RegExp)) throw new TypeError("t.string: pattern must be a RegExp");
	return make(pattern === void 0 ? { kind: "string" } : {
		kind: "string",
		pattern
	});
}
function json(schema) {
	if (schema === void 0) return make({ kind: "json" });
	if (!isStandardSchema(schema)) throw new TypeError("t.json: schema must be a Standard Schema");
	return make({
		kind: "json",
		schema
	});
}
/**
* Option type descriptors.
* Each converts the raw argv string to a typed value and carries its constraints as readable data.
*/
const t = {
	/**
	* A string, optionally matching `pattern`.
	* `t.string<T>({ pattern })` types the value as `T`: an author assertion, since a type cannot be checked against a regex.
	*/
	string,
	/**
	* A finite number. An empty string, `NaN`, `Infinity` or trailing text is an invalid value.
	*/
	number(options) {
		return make({
			kind: "number",
			...checkBounds("t.number", options, false)
		});
	},
	/**
	* An integer. `min` and `max` must be integers.
	*/
	int(options) {
		return make({
			kind: "int",
			...checkBounds("t.int", options, true)
		});
	},
	/**
	* `true` when the flag is present. It takes no value; `--flag=true` and `--flag=false` are accepted.
	*/
	boolean() {
		return make({ kind: "boolean" });
	},
	/**
	* Exactly `value`. A boolean literal is a flag and takes no value.
	*/
	literal(value) {
		const type = typeof value;
		if (!(type === "string" || type === "boolean" || type === "number" && Number.isFinite(value))) throw new TypeError(`t.literal: value must be a string, a finite number or a boolean, got ${String(value)}`);
		return make({
			kind: "literal",
			value
		});
	},
	/**
	* One string of a non-empty tuple.
	*/
	enum(values) {
		if (!Array.isArray(values) || values.length === 0) throw new TypeError("t.enum: values must be a non-empty array");
		for (const v of values) if (typeof v !== "string") throw new TypeError(`t.enum: values must be strings, got ${String(v)}`);
		return make({
			kind: "enum",
			values: Object.freeze([...values])
		});
	},
	/**
	* Every occurrence of the option, each converted and checked by `element`, in order.
	*/
	array(element) {
		const data = element;
		if (!isDescriptor(data)) throw new TypeError("t.array: element must be a descriptor");
		if (data.kind === "array") throw new TypeError("t.array: element cannot be an array");
		if (data.isOptional) throw new TypeError("t.array: element cannot be optional");
		return make({
			kind: "array",
			element
		});
	},
	/**
	* Converts the raw string with `convert`, which may be async.
	* Throwing (or rejecting with) a plain `Error` reports an invalid value with its message;
	* any other throw propagates.
	*/
	custom(convert) {
		if (typeof convert !== "function") throw new TypeError("t.custom: convert must be a function");
		return make({
			kind: "custom",
			convert
		});
	},
	/**
	* A JSON value parsed from the raw string.
	* `t.json()` is `unknown`, `t.json<T>()` asserts `T` (only the JSON syntax is checked),
	* and `t.json(schema)` validates with a Standard Schema and uses its output.
	*/
	json
};
/**
* Whether a value is a descriptor created by `t`,
* from this copy of args-minus or from any other copy with the same descriptor format.
*/
function isDescriptor(value) {
	return typeof value === "object" && value !== null && value[descriptorBrand] === descriptorVersion && typeof value.kind === "string";
}
String.prototype.charCodeAt;
const StringSlice = String.prototype.slice;
Array.prototype.forEach;
Array.prototype.map;
Array.prototype.reduce;
const ArraySlice = Array.prototype.slice;
const ArrayPush = Array.prototype.push;
// ../../node_modules/.pnpm/args-minus@0.2.3/node_modules/args-minus/esm/tokenize_args.js
const DEFAULT_GRAMMAR = {
	modifiers: "-",
	terminator: "--"
};
function resolveGrammar(grammar) {
	const modifiers = /* @__PURE__ */ new Set();
	const list = grammar?.modifiers ?? DEFAULT_GRAMMAR.modifiers;
	for (const m of typeof list === "string" ? Array.from(list) : list) {
		if (m.length !== 1 || m === "=") throw new Error(`Invalid modifier '${m}': a modifier must be a single character other than '='`);
		modifiers.add(m);
	}
	if (modifiers.size === 0) throw new Error("At least one modifier is required");
	const terminator = grammar?.terminator ?? DEFAULT_GRAMMAR.terminator;
	if (terminator === "") throw new Error("The terminator must not be empty");
	return {
		modifiers,
		terminator
	};
}
function trimModifiers(arg, modifiers) {
	let i = 0;
	while (i < arg.length && modifiers.has(arg[i])) i++;
	return [StringSlice.call(arg, i), i];
}
/**
* Split argv into tokens, in source order, without interpreting them.
* `grammar` customizes the option modifiers and the terminator.
*/
function tokenizeArgs(args, grammar) {
	const { modifiers, terminator } = resolveGrammar(grammar);
	const tokens = [];
	let index = 0;
	const remainingArgs = ArraySlice.call(args);
	while (remainingArgs.length > 0) {
		const raw = remainingArgs.shift();
		if (raw === terminator) {
			ArrayPush.call(tokens, {
				kind: "option-terminator",
				index
			});
			index++;
			ArrayPush.apply(tokens, remainingArgs.map((value, i) => ({
				kind: "positional",
				index: index + i,
				value
			})));
			break;
		}
		const [name, dashes] = trimModifiers(raw, modifiers);
		if (dashes === 0 || !name) ArrayPush.call(tokens, {
			kind: "positional",
			index,
			value: name || raw
		});
		else {
			const eq = name.indexOf("=");
			const [n, value] = eq === -1 ? [name, void 0] : [StringSlice.call(name, 0, eq), StringSlice.call(name, eq + 1)];
			ArrayPush.call(tokens, {
				kind: "option",
				index,
				name: n,
				dashes,
				raw,
				value
			});
		}
		index++;
	}
	return tokens;
}
// ../../node_modules/.pnpm/args-minus@0.2.3/node_modules/args-minus/esm/parse_args.js
/**
* Thrown when the input does not fit the declarations: a usage error the caller can fix.
*/
var ParseArgsError = class extends Error {
	constructor(message, option, input, details = {}) {
		super(message);
		Object.defineProperty(this, "option", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: option
		});
		Object.defineProperty(this, "input", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: input
		});
		/**
		* Which way the input was wrong.
		*/
		Object.defineProperty(this, "kind", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: void 0
		});
		/**
		* For an array option, the index of the element that failed.
		*/
		Object.defineProperty(this, "index", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: void 0
		});
		/**
		* The issues reported by a Standard Schema, when one failed.
		* The message never repeats their text.
		*/
		Object.defineProperty(this, "issues", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: void 0
		});
		/**
		* The raw value that failed, as typed. `undefined` when no value was given.
		*/
		Object.defineProperty(this, "value", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: void 0
		});
		/**
		* What was wrong, without the option and input framing of `message`:
		* what the descriptor expected, a check's own message, or a converter's error message.
		*/
		Object.defineProperty(this, "detail", {
			enumerable: true,
			configurable: true,
			writable: true,
			value: void 0
		});
		this.name = "ParseArgsError";
		this.kind = details.kind ?? "invalid-value";
		this.index = details.index;
		this.issues = details.issues;
		this.value = details.value;
		this.detail = details.detail ?? message;
	}
};
/**
* Parse command line input into options and positional arguments.
*
* Synchronous: if a converter or check returns a promise, it throws an `Error`
* asking for `parseArgsAsync()`.
*/
function parseArgs(config) {
	const steps = parse(config);
	let next = steps.next();
	while (!next.done) {
		const { value, option } = next.value;
		if (isThenable(value)) {
			value.then(void 0, () => {});
			steps.return(void 0);
			throw new Error(`Option '${option}' has an asynchronous converter or check: use parseArgsAsync() to parse it`);
		}
		next = steps.next(value);
	}
	return next.value;
}
/**
* Parse command line input into options and positional arguments,
* awaiting asynchronous converters and checks one at a time, in order.
*/
async function parseArgsAsync(config) {
	const steps = parse(config);
	let next = steps.next();
	while (!next.done) next = await Promise.resolve(next.value.value).then((value) => steps.next(value), (error) => steps.throw(error));
	return next.value;
}
function isThenable(value) {
	return (typeof value === "object" || typeof value === "function") && value !== null && typeof value.then === "function";
}
function* parse(config) {
	const tokens = tokenizeArgs(config.args, config.grammar);
	const declarations = config.options;
	checkDeclarations(declarations);
	const canonical = canonicalNames(declarations);
	const options = Object.create(null);
	const sources = Object.create(null);
	const _ = [];
	const __ = [];
	const remainingTokens = tokens.slice();
	while (remainingTokens.length > 0) {
		const token = remainingTokens.shift();
		switch (token.kind) {
			case "positional":
				checkPositional(config, token.value);
				_.push(token.value);
				break;
			case "option": {
				const names = token.dashes === 1 ? Array.from(token.name) : [token.name];
				for (let i = 0; i < names.length; i++) {
					const raw = names[i];
					const isLast = i === names.length - 1;
					const name = canonical.get(raw) ?? raw;
					const declaration = declarations && getProp(declarations, name);
					if (config.strict && !declaration) throw new ParseArgsError(`Unknown option '${raw}' (from '${token.raw}')`, raw, token.raw, { kind: "unknown-option" });
					if (!isLast && declaration && takesValue(declaration)) throw new ParseArgsError(`Invalid option group '${token.raw}': '${raw}' takes a value, so it can only be the last option in a group`, name, token.raw, {
						kind: "invalid-group",
						detail: "takes a value, so it can only be the last option in a group"
					});
					const value = isLast ? token.value ?? takeFollowingValue(declaration, remainingTokens) : void 0;
					if (declaration && isDescriptor(declaration.type)) {
						const d = declaration.type;
						if (d.kind === "array") {
							const list = options[name] ?? (options[name] = []);
							(sources[name] ?? (sources[name] = [])).push(token.raw);
							const at = {
								name,
								label: `${name}[${list.length}]`,
								index: list.length,
								token
							};
							list.push(yield* convertAndCheck(d.element, value, at));
						} else options[name] = yield* convertAndCheck(d, value, {
							name,
							label: name,
							index: void 0,
							token
						});
						continue;
					}
					const converted = convert$1(declaration, name, value, token);
					if (declaration?.multiple) (options[name] ?? (options[name] = [])).push(converted);
					else options[name] = converted;
				}
				break;
			}
			case "option-terminator":
				for (const rest of remainingTokens) checkPositional(config, rest.value);
				__.push(...remainingTokens.map((token) => token.value));
				remainingTokens.length = 0;
		}
	}
	for (const [name, declaration] of Object.entries(declarations ?? {})) {
		const descriptor = isDescriptor(declaration.type) ? declaration.type : void 0;
		if (options[name] !== void 0) {
			if (descriptor?.kind === "array") {
				const input = sources[name].join(" ");
				yield* runChecks(descriptor, options[name], name, (detail, issues) => usageError(name, name, input, detail, { issues }));
			}
			continue;
		}
		if (declaration.default !== void 0) {
			if (descriptor) yield* checkDefault(declaration, name);
			options[name] = Array.isArray(declaration.default) ? [...declaration.default] : declaration.default;
		} else if (descriptor && !descriptor.isOptional) throw new ParseArgsError(`Missing required option '${name}'`, name, "", {
			kind: "missing-option",
			detail: "a value is required"
		});
	}
	const result = {
		_,
		__,
		options
	};
	if (config.tokens) result.tokens = tokens;
	return result;
}
/** The property `key` of `object` itself, or `undefined` when only its prototype has one. */
function getProp(object, key) {
	return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : void 0;
}
function checkDeclarations(declarations) {
	for (const [name, declaration] of Object.entries(declarations ?? {})) {
		const type = declaration.type;
		if (typeof type === "object" && type !== null && !isDescriptor(type)) throw new TypeError(`Option '${name}' has a type that is neither a type name nor a descriptor from t`);
		if (isDescriptor(type) && declaration.multiple !== void 0) throw new TypeError(`Option '${name}' cannot set 'multiple' with a descriptor: use t.array(element)`);
	}
}
function checkPositional(config, value) {
	if (config.allowPositionals === false) throw new ParseArgsError(`Unexpected positional argument '${value}'`, void 0, value, { kind: "unexpected-positional" });
}
/**
* Maps every declared name and alias to its canonical name.
* Throws if two options claim the same name.
*/
function canonicalNames(declarations) {
	const map = /* @__PURE__ */ new Map();
	if (!declarations) return map;
	for (const name of Object.keys(declarations)) map.set(name, name);
	for (const [name, declaration] of Object.entries(declarations)) {
		const alias = declaration.alias;
		for (const a of alias === void 0 ? [] : Array.isArray(alias) ? alias : [alias]) {
			const owner = map.get(a);
			if (owner !== void 0 && owner !== name) throw new Error(`Alias '${a}' of option '${name}' is already used by option '${owner}'`);
			map.set(a, name);
		}
	}
	return map;
}
function elementOf(data) {
	return data.kind === "array" ? data.element : data;
}
function takesValue(declaration) {
	if (!isDescriptor(declaration.type)) return declaration.type !== "boolean";
	const data = elementOf(declaration.type);
	return !(data.kind === "boolean" || data.kind === "literal" && typeof data.value === "boolean");
}
function isNumeric(declaration) {
	if (!isDescriptor(declaration.type)) return declaration.type === "number";
	const data = elementOf(declaration.type);
	return data.kind === "number" || data.kind === "int" || data.kind === "literal" && typeof data.value === "number";
}
/**
* A declared option that takes a value consumes the next token as its value
* when it has no inline value.
* The next token is taken only when it is a positional,
* or (for a numeric option) an option-like token that is a valid number such as `-5`.
* Otherwise nothing is consumed and conversion reports the missing value.
*/
function takeFollowingValue(option, remaining) {
	if (!option || !takesValue(option)) return void 0;
	const next = remaining[0];
	if (!next) return void 0;
	if (next.kind === "positional") {
		remaining.shift();
		return next.value;
	}
	if (next.kind === "option" && isNumeric(option) && Number.isFinite(toNumber(next.raw))) {
		remaining.shift();
		return next.raw;
	}
}
function convert$1(option, name, value, token) {
	if (!option) return value ?? true;
	switch (option.type) {
		case "boolean": return convertBoolean(name, value, token);
		case "number": return convertNumber(name, value, token);
		default:
			if (value === void 0) throw invalid(name, "a value is required", token, "missing-value");
			return value;
	}
}
function invalid(name, detail, token, kind, value) {
	return new ParseArgsError(`Invalid value for option '${name}': ${detail} (from '${token.raw}')`, name, token.raw, {
		kind,
		value,
		detail
	});
}
function toNumber(value) {
	return value.trim() === "" ? NaN : Number(value);
}
function convertNumber(name, value, token) {
	if (value === void 0) throw invalid(name, "a number is required", token, "missing-value");
	const num = toNumber(value);
	if (!Number.isFinite(num)) throw invalid(name, value, token, "invalid-value", value);
	return num;
}
function convertBoolean(name, value, token) {
	if (value === void 0) return true;
	if (value === "false" || value === "f" || value === "0") return false;
	if (value === "true" || value === "t") return true;
	const num = toNumber(value);
	if (!Number.isNaN(num)) return num > 0;
	throw invalid(name, value, token, "invalid-value", value);
}
function usageError(name, label, input, detail, details, text = detail) {
	return new ParseArgsError(`Invalid value for option '${label}': ${text} (from '${input}')`, name, input, {
		...details,
		detail
	});
}
function* convertAndCheck(data, raw, site) {
	const fail = (detail, issues, text) => usageError(site.name, site.label, site.token.raw, detail, {
		index: site.index,
		issues,
		value: raw
	}, text);
	const value = yield* convertDescriptor(data, raw, site, fail);
	yield* runChecks(data, value, site.label, fail);
	return value;
}
function quote$1(raw) {
	return `'${raw}'`;
}
function describeExpected(data) {
	switch (data.kind) {
		case "string": return `a string matching ${data.pattern}`;
		case "number":
		case "int": {
			const noun = data.kind === "int" ? "an integer" : "a number";
			if (data.min !== void 0 && data.max !== void 0) return `${noun} from ${data.min} to ${data.max}`;
			if (data.min !== void 0) return `${noun} of at least ${data.min}`;
			if (data.max !== void 0) return `${noun} of at most ${data.max}`;
			return noun;
		}
		case "boolean": return "no value, true or false";
		case "literal": return typeof data.value === "string" ? quote$1(data.value) : String(data.value);
		case "enum": return `one of ${data.values.map(quote$1).join(", ")}`;
	}
}
function* convertDescriptor(data, raw, site, fail) {
	const expected = (data) => fail(`expected ${describeExpected(data)}`, void 0, `expected ${describeExpected(data)}, got ${quote$1(raw)}`);
	if (data.kind === "boolean" || data.kind === "literal" && typeof data.value === "boolean") {
		const value = raw === void 0 || raw === "true" ? true : raw === "false" ? false : void 0;
		if (value === void 0 || data.kind === "literal" && value !== data.value) throw raw === void 0 ? fail(`expected ${describeExpected(data)}`, void 0, `expected ${describeExpected(data)}, got no value`) : expected(data);
		return value;
	}
	if (raw === void 0) throw usageError(site.name, site.label, site.token.raw, "a value is required", {
		kind: "missing-value",
		index: site.index
	});
	switch (data.kind) {
		case "string":
			if (data.pattern) {
				data.pattern.lastIndex = 0;
				if (!data.pattern.test(raw)) throw expected(data);
			}
			return raw;
		case "number":
		case "int": {
			const num = toNumber(raw);
			if (!Number.isFinite(num) || data.kind === "int" && !Number.isInteger(num)) throw expected(data);
			if (data.min !== void 0 && num < data.min || data.max !== void 0 && num > data.max) throw expected(data);
			return num;
		}
		case "literal": {
			const value = typeof data.value === "number" ? toNumber(raw) : raw;
			if (value !== data.value) throw expected(data);
			return value;
		}
		case "enum":
			if (!data.values.includes(raw)) throw expected(data);
			return raw;
		case "custom": try {
			return yield {
				value: data.convert(raw),
				option: site.label
			};
		} catch (error) {
			throw usageFailure(error, fail);
		}
		case "json": {
			let value;
			try {
				value = JSON.parse(raw);
			} catch {
				throw fail("not valid JSON", void 0, `${quote$1(raw)} is not valid JSON`);
			}
			if (!data.schema) return value;
			const result = yield {
				value: data.schema["~standard"].validate(value),
				option: site.label
			};
			if (result.issues) throw fail("does not match the expected shape", result.issues);
			return result.value;
		}
	}
}
/**
* A plain `Error` (whose constructor is `Error` itself) from a converter is a usage error.
* Anything else is a runtime error and propagates.
*/
function usageFailure(error, fail) {
	if (error instanceof Error && error.constructor === Error) return fail(error.message);
	return error;
}
/**
* Runs the descriptor's checks in declaration order. The first failing check wins.
*/
function* runChecks(data, value, label, fail) {
	for (const check of data.checks) if (check.type === "fn") {
		const result = yield {
			value: check.fn(value),
			option: label
		};
		if (result === false) throw fail("failed a check");
		if (typeof result === "string") throw fail(result);
	} else {
		const result = yield {
			value: check.schema["~standard"].validate(value),
			option: label
		};
		if (result.issues) throw fail("failed a check", result.issues);
	}
}
const checkedDefaults = /* @__PURE__ */ new WeakMap();
/**
* Runs the checks of a descriptor option's `default` once, at the first parse that uses its declaration.
* A failure is a programmer error, not a usage error.
*/
function* checkDefault(declaration, name) {
	if (checkedDefaults.has(declaration)) return;
	const d = declaration.type;
	const failFor = (label) => (detail) => /* @__PURE__ */ new Error(`The default of option '${label}' failed a check${detail === "failed a check" ? "" : `: ${detail}`}`);
	if (d.kind === "array") {
		const values = declaration.default;
		for (let i = 0; i < values.length; i++) {
			const label = `${name}[${i}]`;
			yield* runChecks(d.element, values[i], label, failFor(label));
		}
	}
	yield* runChecks(d, declaration.default, name, failFor(name));
	checkedDefaults.set(declaration, true);
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/invocation/argv_occurrences.js
const optionOccurrences = /* @__PURE__ */ new WeakMap();
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/invocation/lookup.js
/**
* @param fallback a command whose options apply to every command (the global options).
* It decides how many following tokens such an option takes,
* and lets the option be given before the command path as well as after it.
*/
function lookupCommand(command, args, fallback) {
	const m = matchCommand(command, createPathCursor(args, fallback));
	const [rawArgs, occurrences] = assignOptionValues(args, m, fallback);
	return processCommand(m, rawArgs, occurrences);
}
function matchCommand(command, path) {
	if (command.commands) {
		const commands = command.commands;
		const token = path.peek(command);
		for (let i = commands.length - 1; i >= 0; i--) {
			const command = commands[i];
			if (!command.name) return command;
			if (token !== command.name && !command.alias?.includes(token)) continue;
			path.consume();
			return command.commands ? matchCommand(command, path) : command;
		}
	}
	return command;
}
/**
* Walks the tokens that may name the command path: the positionals before the first option, then the tokens
* after each global option that the option does not take as its value (#672).
* It stops at the first non-global option, since a command's own option is only valid after the command.
* Tokens after `--` are not walked.
*/
function createPathCursor(rawArgs, fallback) {
	const occurrences = optionOccurrences.get(rawArgs) ?? [];
	let current;
	let next = -1;
	let index = 0;
	return {
		peek(command) {
			current = void 0;
			if (next < 0) {
				if (index < rawArgs._.length) return (current = [rawArgs._, index])[0][index];
				next = 0;
				index = -1;
			}
			while (fallback && next < occurrences.length) {
				const o = occurrences[next];
				if (index < 0) {
					const global = lookupOptions(fallback, o.key)[1];
					if (!global) return;
					index = countFollowing(lookupOptions(command, o.key)[1] ?? global, o);
				}
				if (index < o.following.length) return (current = [o.following, index])[0][index];
				next++;
				index = -1;
			}
		},
		consume() {
			current[0].splice(current[1], 1);
		}
	};
}
/**
* Gives each option the following tokens its declared type takes, and the rest back to the positionals.
* The parser attaches every token after an option to it, as it does not know the type.
* An option the command does not declare keeps them all, so the invalid key is reported with what the caller passed.
*/
function assignOptionValues(rawArgs, command, fallback) {
	const occurrences = optionOccurrences.get(rawArgs);
	if (!occurrences) return [rawArgs, void 0];
	const values = {};
	const positionals = [];
	const descriptorOccurrences = [];
	for (const o of occurrences) {
		const declared = lookupOptions(command, o.key)[1];
		const count = countFollowing(declared ?? (fallback && lookupOptions(fallback, o.key)[1]), o);
		const taken = o.following.slice(0, count);
		if (declared) descriptorOccurrences.push({
			key: o.key,
			tokens: [o.raw, ...taken]
		});
		positionals.push(...o.following.slice(count));
		const own = o.inline.length + taken.length > 0 ? [...o.inline, ...taken] : ["true"];
		setProp(values, o.key, [...getProp$1(values, o.key) ?? [], ...own]);
	}
	const result = {
		...rawArgs,
		_: [...rawArgs._, ...positionals]
	};
	for (const key of Object.keys(values)) if (getProp$1(rawArgs, key)) setProp(result, key, values[key]);
	return [result, descriptorOccurrences];
}
function countFollowing(entry, o) {
	if (!entry) return o.following.length;
	return o.inline.length === 0 && takesValue$1(optionType(entry)) ? 1 : 0;
}
const flag = t.boolean().optional();
const text = t.string();
function optionType(entry) {
	return entry.type ?? flag;
}
function processCommand(command, rawArgs, occurrences) {
	return collectDescriptorOptions(checkConflicts(fillInputOptions(fillArguments({
		command,
		rawArgs,
		args: { _: [] },
		errors: [],
		descriptors: []
	}))), occurrences);
}
function fillArguments(state) {
	const command = state.command;
	const args = [...state.rawArgs._];
	const argSpecs = command.arguments || [];
	for (const s of argSpecs) {
		const type = s.type ?? text;
		if (args.length === 0) {
			if (!type.isOptional) state.errors.push({
				type: "missing-argument",
				name: s.name
			});
			continue;
		}
		const values = type.kind === "array" ? args.splice(0) : [args.shift()];
		state.descriptors.push({
			type: "argument",
			name: s.name,
			descriptor: type,
			values
		});
	}
	if (args.length > 0) state.errors.push({
		type: "extra-arguments",
		name: command.name,
		values: args
	});
	return state;
}
function fillInputOptions(state) {
	for (const key of Object.keys(state.rawArgs)) {
		if (key === "_") continue;
		if (/^-/.test(key)) {
			state.errors.push({
				type: "invalid-key",
				key
			});
			continue;
		}
		const [name, entry] = lookupOptions(state.command, key);
		if (!name) {
			state.errors.push({
				type: "invalid-key",
				key
			});
			continue;
		}
		const type = optionType(entry);
		const values = state.rawArgs[key];
		if (type.kind !== "array" && values.length > 1) state.errors.push({
			type: "expect-single",
			key,
			keyKind: type.kind,
			value: values
		});
	}
	return state;
}
function checkConflicts(state) {
	const options = state.command.options;
	if (!options) return state;
	const passed = /* @__PURE__ */ new Map();
	for (const key of Object.keys(state.rawArgs)) {
		const [name] = lookupOptions(state.command, key);
		if (name && !passed.has(name)) passed.set(name, key);
	}
	const names = [...passed.keys()];
	for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
		const [a, b] = [names[i], names[j]];
		if (!options[a].conflicts?.includes(b) && !options[b].conflicts?.includes(a)) continue;
		const [key, other] = options[a].conflicts?.includes(b) ? [a, b] : [b, a];
		state.errors.push({
			type: "conflicting-options",
			key: passed.get(key),
			conflictsWith: passed.get(other)
		});
	}
	return state;
}
function collectDescriptorOptions(state, occurrences) {
	const options = state.command.options ?? {};
	for (const name of Object.keys(options)) {
		const entry = options[name];
		const keys = Object.keys(state.rawArgs).filter((key) => key !== "_" && lookupOptions(state.command, key)[0] === name);
		if (state.errors.some((e) => e.type === "expect-single" && keys.includes(e.key))) continue;
		state.descriptors.push({
			type: "option",
			name,
			entry: {
				...entry,
				type: optionType(entry)
			},
			occurrences: occurrences ? occurrences.filter((o) => keys.includes(o.key)) : keys.flatMap((key) => state.rawArgs[key].map((v) => ({
				key,
				tokens: [`--${name}=${v}`]
			})))
		});
	}
	return state;
}
/** Finds the option a key refers to, by name or alias; an empty tuple when the command declares none. */
function lookupOptions(command, key) {
	const opts = command.options;
	if (!opts) return [];
	const options = getProp$1(opts, key);
	if (options) return [key, options];
	const optKey = Object.keys(opts).find((k) => {
		const opt = opts[k];
		if (!opt.alias) return false;
		return opt.alias.some((a) => a === key || a.alias === key);
	});
	return optKey ? [optKey, opts[optKey]] : [];
}
// ../../node_modules/.pnpm/@toon-format+toon@4.4.0/node_modules/@toon-format/toon/dist/index.mjs
const NULL_LITERAL = "null";
const DELIMITERS = {
	comma: ",",
	tab: "	",
	pipe: "|"
};
const DEFAULT_DELIMITER = DELIMITERS.comma;
/**
* Escapes special characters in a string for encoding.
*
* @remarks
* Control characters outside `\n`, `\r`, `\t`, `\\`, and `"` are emitted as `\uXXXX`.
*/
function escapeString(value) {
	return value.replace(/\\/g, `\\\\`).replace(/"/g, `\\"`).replace(/\n/g, `\\n`).replace(/\r/g, `\\r`).replace(/\t/g, `\\t`).replace(/[\u0000-\u001F]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
function isBooleanOrNullLiteral(token) {
	return token === "true" || token === "false" || token === "null";
}
/**
* Assigns an own data property without invoking inherited accessors.
*
* @remarks
* Plain assignment of `__proto__` would hit the `Object.prototype` setter and
* corrupt the prototype chain; `defineProperty` avoids that but is markedly
* slower, so every other key takes plain assignment.
*/
function setOwnProperty(target, key, value) {
	if (key === "__proto__") {
		Object.defineProperty(target, key, {
			value,
			enumerable: true,
			writable: true,
			configurable: true
		});
		return;
	}
	target[key] = value;
}
const COMMENT_LINE_PATTERN = new RegExp(`(?:^﻿?|\\n) *#`);
/**
* Pre-formatted string that the encoder emits verbatim at a primitive value
* position, bypassing quoting, escaping, and number/keyword detection.
*
* Returned from a replacer for an object or array value, it is ignored and
* the container is encoded normally.
*/
var RawString = class {
	constructor(value) {
		if (COMMENT_LINE_PATTERN.test(value)) throw new TypeError(`Raw string must not contain a line starting with "#": ${JSON.stringify(value)}`);
		this.value = value;
	}
};
/**
* Wraps a pre-formatted string for verbatim emission, typically returned from
* an encode `replacer`. Compose with `escapeString` to control quoting yourself.
*
* @param value The exact text to emit at the value position
* @returns A `RawString` marker honored at primitive value positions
*
* @example
* ```ts
* encode({ name: 'Ada', age: 30 }, {
*   replacer: (key, value) => rawString(`"${escapeString(String(value))}"`)
* })
* // name: "Ada"
* // age: "30"
* ```
*/
function rawString(value) {
	return new RawString(value);
}
function isRawString(value) {
	return value instanceof RawString;
}
const SURROGATE_PATTERN = /[\uD800-\uDFFF]/;
function normalizeValue(value) {
	if (value === null) return null;
	if (isRawString(value)) return value;
	if (typeof value === "object" && value !== null && "toJSON" in value && typeof value.toJSON === "function") {
		const next = value.toJSON();
		if (next !== value) return normalizeValue(next);
	}
	if (typeof value === "string") {
		assertNoLoneSurrogate(value, "string value");
		return value;
	}
	if (typeof value === "boolean") return value;
	if (typeof value === "number") {
		if (Object.is(value, -0)) return 0;
		if (!Number.isFinite(value)) return null;
		return value;
	}
	if (typeof value === "bigint") {
		if (value >= Number.MIN_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER) return Number(value);
		return value.toString();
	}
	if (value instanceof Date) return value.toISOString();
	if (Array.isArray(value)) return Array.from(value, normalizeValue);
	if (value instanceof Set) return Array.from(value).map(normalizeValue);
	if (value instanceof Map) return Object.fromEntries(Array.from(value, ([k, v]) => [String(k), normalizeValue(v)]));
	if (isPlainObject(value)) {
		const encodedValues = {};
		for (const key in value) if (Object.hasOwn(value, key)) {
			assertNoLoneSurrogate(key, "object key");
			setOwnProperty(encodedValues, key, normalizeValue(value[key]));
		}
		return encodedValues;
	}
	return null;
}
function assertNoLoneSurrogate(value, context) {
	if (!SURROGATE_PATTERN.test(value)) return;
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index);
		if (code < 55296 || code > 57343) continue;
		const isHighSurrogate = code <= 56319;
		const next = value.charCodeAt(index + 1);
		if (isHighSurrogate && next >= 56320 && next <= 57343) {
			index++;
			continue;
		}
		throw new TypeError(`Cannot encode ${context} containing an unpaired surrogate U+${code.toString(16).toUpperCase()} at index ${index}`);
	}
}
function isJsonPrimitive(value) {
	return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}
function isEncodablePrimitive(value) {
	return isJsonPrimitive(value) || isRawString(value);
}
function isJsonArray(value) {
	return Array.isArray(value);
}
function isJsonObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value) && !isRawString(value);
}
function isEmptyObject(value) {
	return Object.keys(value).length === 0;
}
function isPlainObject(value) {
	if (value === null || typeof value !== "object") return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === null || prototype === Object.prototype;
}
function isArrayOfPrimitives(value) {
	return value.length === 0 || value.every((item) => isEncodablePrimitive(item));
}
function isArrayOfArrays(value) {
	return value.length === 0 || value.every((item) => isJsonArray(item));
}
function isArrayOfObjects(value) {
	return value.length === 0 || value.every((item) => isJsonObject(item));
}
const NUMERIC_LIKE_PATTERN = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
/** Narrows an arbitrary delimiter option, shared by the library and the CLI so both report it alike. */
function assertValidDelimiter(delimiter) {
	if (!Object.values(DELIMITERS).includes(delimiter)) throw new TypeError(`Invalid delimiter ${JSON.stringify(delimiter)}. Valid delimiters are: comma (,), tab (\\t), pipe (|)`);
}
/**
* Checks if a key can be used without quotes.
*
* @remarks
* Valid unquoted keys must start with a letter or underscore,
* followed by letters, digits, underscores, or dots.
*/
function isValidUnquotedKey(key) {
	return /^[A-Z_][\w.]*$/i.test(key);
}
/** Determines if a string value can be safely encoded without quotes. */
function isSafeUnquoted(value, delimiter = DEFAULT_DELIMITER) {
	if (!value) return false;
	if (/^[ \t]|[ \t]$/.test(value)) return false;
	if (isBooleanOrNullLiteral(value) || isNumericLike(value)) return false;
	if (value.includes(":")) return false;
	if (value.includes("\"") || value.includes("\\")) return false;
	if (/[[\]{}]/.test(value)) return false;
	if (/[\u0000-\u001F]/.test(value)) return false;
	if (value.includes(delimiter)) return false;
	if (value.startsWith("-")) return false;
	if (value.startsWith("#")) return false;
	return true;
}
function isNumericLike(value) {
	return NUMERIC_LIKE_PATTERN.test(value);
}
function encodePrimitive(value, delimiter) {
	if (isRawString(value)) return value.value;
	if (value === null) return NULL_LITERAL;
	if (typeof value === "boolean") return String(value);
	if (typeof value === "number") return String(value);
	return encodeStringLiteral(value, delimiter);
}
function encodeStringLiteral(value, delimiter = DEFAULT_DELIMITER) {
	if (isSafeUnquoted(value, delimiter)) return value;
	return `"${escapeString(value)}"`;
}
function encodeKey(key) {
	if (isValidUnquotedKey(key)) return key;
	return `"${escapeString(key)}"`;
}
function encodeAndJoinPrimitives(values, delimiter = DEFAULT_DELIMITER) {
	return values.map((v) => encodePrimitive(v, delimiter)).join(delimiter);
}
function formatHeader(length, options) {
	const key = options?.key;
	const fields = options?.fields;
	const delimiter = options?.delimiter ?? ",";
	let header = "";
	if (key != null) header += encodeKey(key);
	header += `[${length}${options?.keyed ? ":" : ""}${delimiter !== DEFAULT_DELIMITER ? delimiter : ""}]`;
	if (fields) header += `{${formatFieldSegment(fields, delimiter)}}`;
	header += ":";
	return header;
}
function formatFieldSegment(fields, delimiter) {
	return fields.map((field) => encodeKey(field.name) + (field.children ? `{${formatFieldSegment(field.children, delimiter)}}` : "")).join(delimiter);
}
/** Classifies rows into a tabular field list, or undefined when they are not uniformly tabular. */
function extractTabularFields(rows) {
	if (rows.length === 0) return;
	const firstKeys = Object.keys(rows[0]);
	if (firstKeys.length === 0) return;
	for (const row of rows) {
		if (Object.keys(row).length !== firstKeys.length) return;
		for (const key of firstKeys) if (!Object.hasOwn(row, key)) return;
	}
	const fieldNodes = [];
	for (const key of firstKeys) {
		const fieldNode = classifyColumn(key, rows.map((row) => row[key]));
		if (!fieldNode) return;
		fieldNodes.push(fieldNode);
	}
	return fieldNodes;
}
/** Classifies an object's values as a keyed tabular field list (>=2 uniform non-empty object entries), or undefined. */
function extractKeyedTabularFields(value) {
	const entryValues = Object.values(value);
	if (entryValues.length < 2) return;
	if (!entryValues.every((entryValue) => isJsonObject(entryValue) && !isEmptyObject(entryValue))) return;
	return extractTabularFields(entryValues);
}
/** Reads one row's leaf cells in the field order `extractTabularFields` produced. */
function collectRowLeaves(row, fields) {
	const leaves = [];
	collectLeafValues(row, fields, leaves);
	return leaves;
}
function classifyColumn(name, values) {
	if (values.every((value) => isEncodablePrimitive(value))) return { name };
	if (!values.every((value) => isJsonObject(value) && !isEmptyObject(value))) return;
	const children = extractTabularFields(values);
	if (!children) return;
	return {
		name,
		children
	};
}
function collectLeafValues(row, fields, leaves) {
	for (const field of fields) {
		const value = row[field.name];
		if (field.children) collectLeafValues(value, field.children, leaves);
		else leaves.push(value);
	}
}
function* encodeJsonValue(value, options, depth) {
	if (isEncodablePrimitive(value)) {
		const encodedPrimitive = typeof value === "string" && value.startsWith("﻿") ? `"${escapeString(value)}"` : encodePrimitive(value, options.delimiter);
		if (encodedPrimitive !== "") yield encodedPrimitive;
		return;
	}
	if (isJsonArray(value)) yield* encodeArrayLines(void 0, value, depth, options);
	else if (isJsonObject(value)) {
		const keyedFields = extractKeyedTabularFields(value);
		if (keyedFields) {
			yield* encodeKeyedObjectLines(void 0, value, keyedFields, depth, options);
			return;
		}
		yield* encodeObjectLines(value, depth, options);
	}
}
function* encodeObjectLines(value, depth, options) {
	for (const [key, val] of Object.entries(value)) yield* encodeKeyValuePairLines(key, val, depth, options);
}
function* encodeKeyValuePairLines(key, value, depth, options) {
	const encodedKey = encodeKey(key);
	if (isEncodablePrimitive(value)) yield indentedLine(depth, `${encodedKey}: ${encodePrimitive(value, options.delimiter)}`, options.indentSize);
	else if (isJsonArray(value)) yield* encodeArrayLines(key, value, depth, options);
	else if (isJsonObject(value)) {
		const keyedFields = extractKeyedTabularFields(value);
		if (keyedFields) {
			yield* encodeKeyedObjectLines(key, value, keyedFields, depth, options);
			return;
		}
		yield indentedLine(depth, `${encodedKey}:`, options.indentSize);
		if (!isEmptyObject(value)) yield* encodeObjectLines(value, depth + 1, options);
	}
}
function* encodeKeyedObjectLines(key, value, fields, depth, options) {
	const entries = Object.entries(value);
	yield indentedLine(depth, formatHeader(entries.length, {
		key,
		fields,
		delimiter: options.delimiter,
		keyed: true
	}), options.indentSize);
	yield* encodeKeyedEntryRowsLines(entries, fields, depth + 1, options);
}
function* encodeKeyedEntryRowsLines(entries, fields, depth, options) {
	for (const [entryKey, entryValue] of entries) {
		const leaves = collectRowLeaves(entryValue, fields);
		yield indentedLine(depth, `${encodeKey(entryKey)}: ${encodeAndJoinPrimitives(leaves, options.delimiter)}`, options.indentSize);
	}
}
function* encodeArrayLines(key, value, depth, options) {
	if (value.length === 0) {
		yield indentedLine(depth, key != null ? `${encodeKey(key)}: []` : "[]", options.indentSize);
		return;
	}
	if (isArrayOfPrimitives(value)) {
		yield indentedLine(depth, encodeInlineArrayLine(value, options.delimiter, key), options.indentSize);
		return;
	}
	if (isArrayOfArrays(value)) {
		if (value.every((arr) => isArrayOfPrimitives(arr))) {
			yield* encodeArrayOfArraysAsListItemsLines(key, value, depth, options);
			return;
		}
	}
	if (isArrayOfObjects(value)) {
		const fields = extractTabularFields(value);
		if (fields) yield* encodeArrayOfObjectsAsTabularLines(key, value, fields, depth, options);
		else yield* encodeMixedArrayAsListItemsLines(key, value, depth, options);
		return;
	}
	yield* encodeMixedArrayAsListItemsLines(key, value, depth, options);
}
function* encodeArrayOfArraysAsListItemsLines(prefix, values, depth, options) {
	yield indentedLine(depth, formatHeader(values.length, {
		key: prefix,
		delimiter: options.delimiter
	}), options.indentSize);
	for (const arr of values) if (isArrayOfPrimitives(arr)) {
		const arrayLine = encodeInlineArrayLine(arr, options.delimiter);
		yield indentedListItem(depth + 1, arrayLine, options.indentSize);
	}
}
function encodeInlineArrayLine(values, delimiter, prefix) {
	const header = formatHeader(values.length, {
		key: prefix,
		delimiter
	});
	const joinedValue = encodeAndJoinPrimitives(values, delimiter);
	if (values.length === 0) return header;
	return `${header} ${joinedValue}`;
}
function* encodeArrayOfObjectsAsTabularLines(prefix, rows, fields, depth, options) {
	yield indentedLine(depth, formatHeader(rows.length, {
		key: prefix,
		fields,
		delimiter: options.delimiter
	}), options.indentSize);
	yield* writeTabularRowsLines(rows, fields, depth + 1, options);
}
function* writeTabularRowsLines(rows, fields, depth, options) {
	for (const row of rows) yield indentedLine(depth, encodeAndJoinPrimitives(collectRowLeaves(row, fields), options.delimiter), options.indentSize);
}
function* encodeMixedArrayAsListItemsLines(prefix, items, depth, options) {
	yield indentedLine(depth, formatHeader(items.length, {
		key: prefix,
		delimiter: options.delimiter
	}), options.indentSize);
	for (const item of items) yield* encodeListItemValueLines(item, depth + 1, options);
}
function* encodeObjectAsListItemLines(obj, depth, options) {
	if (isEmptyObject(obj)) {
		yield indentedLine(depth, "-", options.indentSize);
		return;
	}
	const entries = Object.entries(obj);
	const [firstKey, firstValue] = entries[0];
	const restEntries = entries.slice(1);
	if (isJsonArray(firstValue) && isArrayOfObjects(firstValue)) {
		const fields = extractTabularFields(firstValue);
		if (fields) {
			yield indentedListItem(depth, formatHeader(firstValue.length, {
				key: firstKey,
				fields,
				delimiter: options.delimiter
			}), options.indentSize);
			yield* writeTabularRowsLines(firstValue, fields, depth + 2, options);
			if (restEntries.length > 0) yield* encodeObjectLines(Object.fromEntries(restEntries), depth + 1, options);
			return;
		}
	}
	if (isJsonObject(firstValue)) {
		const keyedFields = extractKeyedTabularFields(firstValue);
		if (keyedFields) {
			const keyedEntries = Object.entries(firstValue);
			yield indentedListItem(depth, formatHeader(keyedEntries.length, {
				key: firstKey,
				fields: keyedFields,
				delimiter: options.delimiter,
				keyed: true
			}), options.indentSize);
			yield* encodeKeyedEntryRowsLines(keyedEntries, keyedFields, depth + 2, options);
			if (restEntries.length > 0) yield* encodeObjectLines(Object.fromEntries(restEntries), depth + 1, options);
			return;
		}
	}
	const encodedKey = encodeKey(firstKey);
	if (isEncodablePrimitive(firstValue)) yield indentedListItem(depth, `${encodedKey}: ${encodePrimitive(firstValue, options.delimiter)}`, options.indentSize);
	else if (isJsonArray(firstValue)) {
		if (firstValue.length === 0) yield indentedListItem(depth, `${encodedKey}: []`, options.indentSize);
		else if (isArrayOfPrimitives(firstValue)) yield indentedListItem(depth, `${encodedKey}${encodeInlineArrayLine(firstValue, options.delimiter)}`, options.indentSize);
		else {
			yield indentedListItem(depth, `${encodedKey}${formatHeader(firstValue.length, { delimiter: options.delimiter })}`, options.indentSize);
			for (const item of firstValue) yield* encodeListItemValueLines(item, depth + 2, options);
		}
	} else if (isJsonObject(firstValue)) {
		yield indentedListItem(depth, `${encodedKey}:`, options.indentSize);
		if (!isEmptyObject(firstValue)) yield* encodeObjectLines(firstValue, depth + 2, options);
	}
	if (restEntries.length > 0) yield* encodeObjectLines(Object.fromEntries(restEntries), depth + 1, options);
}
function* encodeListItemValueLines(value, depth, options) {
	if (isEncodablePrimitive(value)) yield indentedListItem(depth, encodePrimitive(value, options.delimiter), options.indentSize);
	else if (isJsonArray(value)) {
		if (isArrayOfPrimitives(value)) yield indentedListItem(depth, encodeInlineArrayLine(value, options.delimiter), options.indentSize);
		else {
			yield indentedListItem(depth, formatHeader(value.length, { delimiter: options.delimiter }), options.indentSize);
			for (const item of value) yield* encodeListItemValueLines(item, depth + 1, options);
		}
	} else if (isJsonObject(value)) yield* encodeObjectAsListItemLines(value, depth, options);
}
function indentedLine(depth, content, indentSize) {
	return " ".repeat(indentSize * depth) + content;
}
function indentedListItem(depth, content, indentSize) {
	return indentedLine(depth, "- " + content, indentSize);
}
/**
* Applies a replacer function to a `JsonValue` and all its descendants.
*
* The replacer is called for the root (key='', path=[]), every object property
* (key = property name), and every array element (key = string index).
*/
function applyReplacer(root, replacer) {
	const replacedRoot = replacer("", root, []);
	if (replacedRoot === void 0) return transformChildren(root, replacer, []);
	return transformReplaced(root, replacedRoot, replacer, []);
}
/**
* Resolves a replacer's (non-`undefined`) return value at a single position.
*
* A `RawString` only stands in for a primitive: returned for an object or
* array value, it is ignored and the original container is traversed normally.
*/
function transformReplaced(original, replaced, replacer, path) {
	if (isRawString(replaced) && !isEncodablePrimitive(original)) return transformChildren(original, replacer, path);
	return transformChildren(normalizeValue(replaced), replacer, path);
}
function transformChildren(value, replacer, path) {
	if (isJsonObject(value)) return transformObject(value, replacer, path);
	if (isJsonArray(value)) return transformArray(value, replacer, path);
	return value;
}
function transformObject(obj, replacer, path) {
	const result = {};
	for (const [key, value] of Object.entries(obj)) {
		const childPath = [...path, key];
		const replacedValue = replacer(key, value, childPath);
		if (replacedValue === void 0) continue;
		setOwnProperty(result, key, transformReplaced(value, replacedValue, replacer, childPath));
	}
	return result;
}
function transformArray(arr, replacer, path) {
	const result = [];
	for (let i = 0; i < arr.length; i++) {
		const value = arr[i];
		const childPath = [...path, i];
		const replacedValue = replacer(String(i), value, childPath);
		if (replacedValue === void 0) continue;
		result.push(transformReplaced(value, replacedValue, replacer, childPath));
	}
	return result;
}
/**
* Encodes a JavaScript value into TOON format string.
*
* @example
* ```ts
* encode({ name: 'Ada', age: 30 })
* // name: Ada
* // age: 30
*
* encode({ users: [{ id: 1 }, { id: 2 }] })
* // users[2]{id}:
* //   1
* //   2
*
* encode({ tags: [] })
* // tags: []
*
* encode(data, { indentSize: 4 })
* ```
*/
function encode$1(input, options) {
	return Array.from(encodeLines(input, options)).join("\n");
}
/**
* Encodes a JavaScript value into TOON format as a sequence of lines.
*
* This function yields TOON lines one at a time without building the full string,
* making it suitable for streaming large outputs to files, HTTP responses, or process stdout.
*
* @example
* ```ts
* // Stream to stdout
* for (const line of encodeLines({ name: 'Ada', age: 30 })) {
*   console.log(line)
* }
*
* // Collect to array
* const lines = Array.from(encodeLines(data))
*
* // Equivalent to encode()
* const toonString = Array.from(encodeLines(data, options)).join('\n')
* ```
*/
function encodeLines(input, options) {
	const normalizedValue = normalizeValue(input);
	const resolvedOptions = resolveOptions(options);
	return encodeJsonValue(resolvedOptions.replacer ? applyReplacer(normalizedValue, resolvedOptions.replacer) : normalizedValue, resolvedOptions, 0);
}
function resolveOptions(options) {
	const delimiter = options?.delimiter ?? DEFAULT_DELIMITER;
	assertValidDelimiter(delimiter);
	return {
		indentSize: options?.indentSize ?? options?.indent ?? 2,
		delimiter,
		replacer: options?.replacer
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/text.js
/**
* The `text` encoder, the same rendering as `@clibuilder/axi`'s `renderText`.
* Imports nothing from the framework (axi-native RFC section 4.1).
*/
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function cell$1(value) {
	return value === void 0 ? "" : String(value);
}
function table$1(rows) {
	const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
	const widths = columns.map((column) => Math.max(column.length, ...rows.map((row) => cell$1(row[column]).length)));
	const line = (values) => `  ${values.map((value, index) => value.padEnd(widths[index])).join("  ")}`.trimEnd();
	return [line(columns), ...rows.map((row) => line(columns.map((column) => cell$1(row[column]))))];
}
/**
* Renders a value for a person: a key per line, a list of records as an aligned table, a list of values as bullets,
* an empty list as `(none)`. A key whose value is `undefined` is skipped, as `toon` and `json` skip it.
*/
function renderText(value) {
	const blocks = Object.entries(value).filter(([, item]) => item !== void 0).map(([key, item]) => {
		if (!Array.isArray(item)) return [`${key}: ${isRecord(item) ? JSON.stringify(item) : String(item)}`];
		if (!item.length) return [`${key}: (none)`];
		const body = item.every(isRecord) ? table$1(item) : item.map((entry) => `  - ${String(entry)}`);
		return [`${key}:`, ...body];
	});
	return blocks.flatMap((block, index) => {
		const previous = blocks[index - 1];
		return previous && (previous.length > 1 || block.length > 1) ? ["", ...block] : block;
	}).join("\n");
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/encode.js
/**
* The single place an answer is turned into text.
* Imports nothing from the framework (axi-native RFC section 4.1).
*/
const formats = [
	"toon",
	"json",
	"text"
];
/**
* Encodes `value` in `format`, without a trailing newline.
*
* `toon` uses TOON only for collections (change 1 of the AXI conventions): an array, at any depth, is encoded
* by the official `@toon-format/toon` encoder, and a string field outside any array is a plain `key: value` line.
* The output is still TOON: a TOON decoder reads it back to the same value.
*/
function encode(value, format) {
	if (format === "json") return JSON.stringify(value);
	if (format === "text") return renderText(value);
	return encode$1(value, { replacer: plainLine });
}
function plainLine(_key, value, path) {
	if (typeof value !== "string" || path.length === 0 || path.some((p) => typeof p === "number")) return value;
	return readsBackAsIs(value) ? rawString(value) : value;
}
/**
* Whether a TOON decoder reads `value`, written unquoted after `key: `, back as the same string.
* Quoted are: the empty string, edge whitespace, control characters such as a newline, a leading `"`,
* a leading `#` (the encoder keeps it for comments), and what reads as another type:
* `true`, `false`, `null`, a number and `[]`.
*/
function readsBackAsIs(value) {
	if (value === "" || value === "[]" || value.startsWith("\"") || value.startsWith("#")) return false;
	if (/^\s|\s$/.test(value) || hasControlCharacter(value)) return false;
	if (value === "true" || value === "false" || value === "null") return false;
	return !/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value);
}
function hasControlCharacter(value) {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code < 32 || code === 127) return true;
	}
	return false;
}
/** The error as a flat value: `error`, `code`, the `details` fields, then `help` (left out when empty). Keys match `@clibuilder/axi`'s `errorOutput` and axi-sdk-js. */
function errorOutput({ message, code, details, help }) {
	const output = {
		error: message,
		code,
		...details
	};
	if (help && help.length > 0) output.help = [...help];
	return output;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/builtin/base_command.js
const globalFormat = Symbol.for("clibuilder.global-format");
/**
* Marks a command's own `format` option that gives way to the global `--format`:
* the option is dropped and `run()` reads `this.format`.
* A `Symbol.for` key, so a copy of `@clibuilder/plugins` built against another clibuilder still matches.
*/
const defersToGlobalFormat = Symbol.for("clibuilder.defers-to-global-format");
/** `options.options` are the global options extensions added; they are listed before `--format`. */
function getBaseCommand(description, options) {
	return command({
		name: "",
		description,
		options: {
			help: {
				type: t.boolean().optional(),
				description: "Print help message",
				alias: ["h"]
			},
			version: {
				type: t.boolean().optional(),
				description: "Print the CLI version",
				alias: ["v"]
			},
			verbose: {
				type: t.boolean().optional(),
				description: "Turn on verbose logging",
				alias: ["V"]
			},
			silent: {
				type: t.boolean().optional(),
				description: "Turn off logging"
			},
			"debug-cli": {
				type: t.boolean().optional(),
				description: "Display clibuilder debug messages"
			},
			...options?.options,
			format: formatEntry(options?.format ?? "toon")
		},
		commands: []
	});
}
function formatEntry(defaultFormat) {
	return Object.defineProperty({
		type: t.enum(formats),
		description: "Output format: 'toon' for agents, 'json' to pipe, 'text' for humans",
		default: defaultFormat
	}, globalFormat, { value: true });
}
function isGlobalFormatEntry(entry) {
	return !!entry && entry[globalFormat] === true;
}
/**
* Drops, on a copy, a command's own `format` option that defers to the global `--format`.
* Any other is a startup error: two options named `format` would shadow each other
* (axi-native RFC section 3.4).
*/
function yieldToGlobalFormat(command) {
	const [name, entry] = lookupOptions(command, "format");
	if (!name || isGlobalFormatEntry(entry)) return command;
	if (!entry[defersToGlobalFormat]) {
		const label = command.name ? `command '${command.name}'` : "the default command";
		throw new Error(`${label} declares its own option '${name}', which conflicts with the global --format option. Delete the local declaration and read this.format in run() instead. See docs/rfcs/axi-native.md section 3.4: https://github.com/clibuilder/clibuilder/blob/main/docs/rfcs/axi-native.md#34---format-is-not-first-class-6394`);
	}
	const { [name]: _, ...options } = command.options;
	return {
		...command,
		options
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/plugins/registry.js
/** Creates a key for a single value. `id` must be unique across extensions. */
function defineKey(id) {
	return {
		id,
		kind: "value"
	};
}
/** Creates an empty registry. The cli creates its own, so a caller only needs this in tests. */
function createRegistry() {
	const values = /* @__PURE__ */ new Map();
	const collections = /* @__PURE__ */ new Map();
	function get(key) {
		if (key.kind === "collection") return collections.get(key.id) ?? [];
		return values.get(key.id)?.value;
	}
	return {
		register(source, key, value) {
			if (key.kind === "collection") {
				const contributions = collections.get(key.id) ?? [];
				contributions.push({
					source,
					value
				});
				collections.set(key.id, contributions);
				return { accepted: true };
			}
			const existing = values.get(key.id);
			if (existing) return {
				accepted: false,
				source: existing.source
			};
			values.set(key.id, {
				source,
				value
			});
			return { accepted: true };
		},
		get,
		has(key) {
			return key.kind === "collection" ? collections.has(key.id) : values.has(key.id);
		},
		describe(key) {
			if (key.kind === "collection") return (collections.get(key.id) ?? []).map(({ source }) => source);
			const source = values.get(key.id)?.source;
			return source ? [source] : [];
		}
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/config/key.js
/**
* The shared-state key the `clibuilder/config` extension stores the resolved config under.
*
* Core reads it for `ExtensionContext.resolveConfig()` and the unloaded-plugins warning,
* so it lives apart from the loader: a cli without `.use(config())` never imports `config.ts`.
*/
const configKey = defineKey("clibuilder.config");
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/invocation/argv.js
function parseArgv(argv) {
	const occurrences = [];
	const result = argv.slice(2).reduce((result, v) => {
		if (result.args.__) result.args.__.push(v);
		else if (isOption(v)) {
			if (isInOptionState(result)) result = endOption(result);
			result = startOption(result, v, occurrences);
		} else if (isInOptionState(result)) {
			result.values.push(v);
			occurrences[occurrences.length - 1].following.push(v);
		} else if (v === "--") result.args.__ = [];
		else result.args._.push(v);
		return result;
	}, {
		args: { _: [] },
		key: "",
		values: []
	});
	const args = (isInOptionState(result) ? endOption(result) : result).args;
	optionOccurrences.set(args, occurrences);
	return args;
}
function isInOptionState(result) {
	return !!result.key;
}
function isOption(value) {
	return value.startsWith("-") && /\w+/.test(value);
}
function startOption(result, value, occurrences) {
	result = /^-\w+/.test(value) ? startSingleCharacterOptions(result, value, occurrences) : startMultiCharacterOptions(result, value);
	occurrences.push({
		key: result.key,
		raw: value,
		inline: [...result.values],
		following: []
	});
	return result;
}
function startSingleCharacterOptions(result, value, occurrences) {
	const eqIndex = value.indexOf("=");
	const [keyString, lastValues] = eqIndex > 0 ? [value.slice(1, eqIndex), [value.slice(eqIndex + 1)]] : [value.slice(1), []];
	const keys = keyString.split("");
	const lastKey = keys.pop();
	for (const key of keys) occurrences.push({
		key,
		raw: value,
		inline: ["true"],
		following: []
	});
	result = addBooleanOptions(result, keys);
	result.key = lastKey;
	result.values = lastValues;
	return result;
}
function addBooleanOptions(result, keys) {
	if (keys.length <= 0) return result;
	result.key = keys.pop();
	result.values = ["true"];
	return addBooleanOptions(endOption(result), keys);
}
function startMultiCharacterOptions(result, value) {
	const eqIndex = value.indexOf("=");
	if (eqIndex > 0) {
		result.key = value.slice(2, eqIndex);
		result.values = [value.slice(eqIndex + 1)];
	} else {
		result.key = value.slice(2);
		result.values = [];
	}
	return result;
}
function endOption(state) {
	const { key, values } = state;
	const args = { ...state.args };
	const list = getProp$1(args, key) ?? [];
	if (values.length === 0) list.push("true");
	else list.push(...values);
	setProp(args, key, list);
	return {
		args,
		key: "",
		values: []
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/invocation/descriptors.js
const declarations = /* @__PURE__ */ new WeakMap();
/**
* Converts and checks every declaration of the matched command through `args-minus`,
* filling `result.args` and adding a usage error to `result.errors` for each one that fails.
* Declarations run one at a time, in order, because a converter or check may be async.
*
* A converter that throws anything but a plain `Error`, a check that throws,
* and a `default` that fails its checks are not usage errors: they reject.
*/
async function convertDescriptors(result) {
	for (const input of result.descriptors) try {
		assign(result, input, await parseArgsAsync(configOf(input)));
	} catch (e) {
		report$1(result, input, e);
	}
}
/**
* `convertDescriptors()`, synchronously: for declarations known to take no async converter or check,
* such as the base command's global options. A converter or check that returns a promise throws.
*/
function convertDescriptorsSync(result) {
	for (const input of result.descriptors) try {
		assign(result, input, parseArgs(configOf(input)));
	} catch (e) {
		report$1(result, input, e);
	}
}
/**
* The values of the matched command's own flags named `names` (`help`, `version`), converted ahead of the others
* so they are answered before any async converter or check runs. A flag with a check is left for `convertDescriptors()`.
*/
function peekFlags(result, names) {
	const peek = {
		...result,
		args: { ...result.args },
		errors: [],
		descriptors: result.descriptors.filter((d) => d.type === "option" && names.includes(d.name) && d.entry.type.kind === "boolean" && d.entry.type.checks.length === 0)
	};
	convertDescriptorsSync(peek);
	return peek.args;
}
function configOf(input) {
	return input.type === "option" ? {
		args: input.occurrences.flatMap((o) => o.tokens),
		options: { [input.name]: declarationOf(input.entry) }
	} : {
		args: input.values.map((v) => `--${input.name}=${v}`),
		options: { [input.name]: { type: input.descriptor } }
	};
}
function assign(result, input, { options }) {
	if (options[input.name] !== void 0) setProp(result.args, input.name, options[input.name]);
}
function report$1(result, input, e) {
	if (!(e instanceof ParseArgsError)) throw e;
	result.errors.push(toUsageError(e, input));
}
function declarationOf(entry) {
	let declaration = declarations.get(entry);
	if (!declaration) {
		const alias = entry.alias?.map((a) => typeof a === "string" ? a : a.alias);
		declaration = {
			type: entry.type,
			...alias ? { alias } : {},
			...entry.default === void 0 ? {} : { default: entry.default }
		};
		declarations.set(entry, declaration);
	}
	return declaration;
}
function toUsageError(e, input) {
	if (e.kind === "missing-option") return {
		type: "missing-argument",
		name: input.name
	};
	const descriptor = input.type === "option" ? input.entry.type : input.descriptor;
	const element = descriptor.kind === "array" ? descriptor.element : descriptor;
	return {
		type: "invalid-value",
		key: keyOf(e, input),
		message: e.detail,
		value: e.value ?? (e.kind === "invalid-value" ? rawValues(input) : void 0),
		keyKind: descriptor.kind,
		constraint: describeConstraint(element),
		...element.kind === "enum" ? { allowed: element.values } : {},
		...e.index === void 0 ? {} : { index: e.index }
	};
}
function keyOf(e, input) {
	if (input.type === "argument") return input.name;
	const o = input.occurrences;
	return (e.index === void 0 ? o[o.length - 1] : o[e.index])?.key ?? input.name;
}
function rawValues(input) {
	if (input.type === "argument") return input.values;
	return input.occurrences.map((o) => o.tokens.join(" "));
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/answer.js
/**
* The result channel: what `run()` returns, and how it is printed under `output: 'axi'`.
* Imports nothing from the framework (axi-native RFC section 4.1).
*/
const answerKey = Symbol.for("clibuilder.answer");
/**
* Marks `value` as the result of `run()`, with next-step suggestions and per-format renderers.
*
* Under `output: 'axi'` the result is encoded in `this.format` on stdout, with `help` as a `help[N]` list
* inside it. A renderer for the format replaces the encoder: its string is written verbatim, and the
* `help` follows it, encoded. `parse()` resolves to `value`.
*
* The cli exits with `exitCode`, 0 by default, in either output mode.
* A non-zero one returns an answer that is also a failure, printed as a result rather than as an error.
*
* @example
* ```ts
* run() {
* 	return result({ items }, { help: 'Run `my-cli show <id>` for one', render: { text: (v) => table(v.items) } })
* }
* ```
*
* @example
* ```ts
* run({ name }) {
* 	const exists = panes.has(name)
* 	return result({ exists }, { exitCode: exists ? exitCodes.success : exitCodes.error })
* }
* ```
*/
function result(value, options = {}) {
	return {
		[answerKey]: "result",
		value,
		help: helpLines(options.help),
		render: options.render,
		exitCode: validateExitCode(options.exitCode)
	};
}
/**
* Marks `content` as a document: under `output: 'axi'` it is written on stdout exactly as given,
* whatever the format, ending on a newline. `parse()` resolves to `content`.
*
* For output that is already the answer, such as Markdown, a diff or a file.
* The cli exits with `exitCode`, 0 by default, in either output mode.
*/
function document(content, options = {}) {
	return {
		[answerKey]: "document",
		value: String(content),
		exitCode: validateExitCode(options.exitCode)
	};
}
function isAnswer(value) {
	return typeof value === "object" && value !== null && typeof value[answerKey] === "string";
}
function answerValue(returned) {
	return isAnswer(returned) ? returned.value : returned;
}
/**
* The code the cli exits with for what `run()` returned: the `exitCode` of a `result()` or `document()`, otherwise 0.
* Read field by field: an answer from an older copy of clibuilder has no `exitCode`.
*/
function answerExitCode(returned) {
	if (!isAnswer(returned)) return 0;
	const code = returned.exitCode;
	return typeof code === "number" ? code : 0;
}
/**
* The text written on stdout for what `run()` returned, ending on one newline, or `undefined` when nothing is printed.
* A string is written verbatim, an object is encoded, and an array or scalar is encoded under the `result` key
* so `help` has a place beside it.
*/
function printAnswer(returned, format, options = {}) {
	if (returned === void 0) return void 0;
	const tail = (lines) => renderHelp(lines, options.resolve, options.refs);
	const withVerbs = (value, lines) => options.verbs && !hasOwnCommands(value) ? [...lines, options.verbs] : lines;
	if (!isAnswer(returned)) return print(returned, tail([]), format);
	switch (returned[answerKey]) {
		case "written": return;
		case "document": return line(returned.value);
		case "empty": return line(encode(withHelp({ empty: returned.value }, tail(withVerbs(returned.value, returned.help))), format));
		case "result": {
			const render = returned.render?.[format];
			if (render) return withRenderedHelp(render(returned.value), tail(withVerbs(returned.value, returned.help)), format);
			return print(returned.value, tail(withVerbs(returned.value, returned.help)), format);
		}
	}
}
function hasOwnCommands(value) {
	return typeof value === "object" && value !== null && "commands" in value;
}
function print(value, tail, format) {
	if (typeof value === "string") return withRenderedHelp(value, tail, format);
	return line(encode(withHelp(toRecord(value), tail), format));
}
function withRenderedHelp(body, tail, format) {
	const rest = withHelp({}, tail);
	if (Object.keys(rest).length === 0) return line(body);
	return line(`${body}${body.endsWith("\n") ? "\n" : "\n\n"}${encode(rest, format)}`);
}
function toRecord(value) {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) return value;
	return { result: value };
}
function withHelp(value, { help, next }) {
	if (help.length === 0 && next.length === 0) return value;
	const out = { ...value };
	if (help.length > 0) {
		delete out.help;
		out.help = help;
	}
	if (next.length > 0) {
		delete out.next;
		out.next = next;
	}
	return out;
}
function helpLines(help) {
	if (help === void 0) return [];
	return Array.isArray(help) ? [...help] : [help];
}
function validateExitCode(exitCode) {
	if (exitCode === void 0) return 0;
	if (Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255) return exitCode;
	throw new RangeError(`an answer's exitCode must be an integer from 0 to 255, received ${exitCode}`);
}
function line(text) {
	return text.endsWith("\n") ? text : `${text}\n`;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/error.js
/** Describes one `lookupCommand` error in the terms the caller used. `command` tells an argument name from an option name. */
function formatLookupError(error, command) {
	switch (error.type) {
		case "invalid-key": return `unknown option ${formatOption(error.key)}`;
		case "missing-argument": return `missing required ${formatKey(error.name, command, "argument")}`;
		case "extra-arguments": return `unexpected argument${error.values.length > 1 ? "s" : ""}: ${error.values.join(", ")}`;
		case "invalid-value": {
			const at = error.index === void 0 ? "" : `[${error.index}]`;
			const received = error.value === void 0 ? "" : `, received "${error.value}"`;
			return `invalid value for ${formatKey(error.key, command)}${at}: ${error.message}${received}`;
		}
		case "conflicting-options": return `option ${formatOption(error.key)} cannot be used with option ${formatOption(error.conflictsWith)}`;
		case "expect-single": return `${formatKey(error.key, command)} expects a single value, received: ${toArray$1(error.value).join(", ")}`;
	}
}
function formatKey(key, command, fallback = "option") {
	if (command.arguments?.some((a) => a.name === key)) return `argument <${key}>`;
	if (fallback === "argument" && !command.options?.[key]) return `argument <${key}>`;
	return `option ${formatOption(key)}`;
}
function formatOption(key) {
	return key.length === 1 ? `-${key}` : `--${key}`;
}
function toArray$1(value) {
	return Array.isArray(value) ? value : [value];
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/wrap.js
/**
* Wraps `text` at `width` columns, breaking only between words; a longer word stays whole.
* A tab counts as four spaces.
*/
function wrap(text, width) {
	const lines = [""];
	for (const raw of text.split(/(\S+\s+)/)) {
		if (raw === "") continue;
		const chunk = raw.replace(/\t/g, "    ");
		const i = lines.length - 1;
		if (lines[i].length + chunk.length > width) {
			lines[i] = lines[i].replace(/\s+$/, "");
			for (const c of chunk.split("\n")) lines.push(c.replace(/^\s+/, ""));
		} else if (chunk.includes("\n")) {
			const [first, ...rest] = chunk.split("\n");
			lines[i] += first;
			for (const c of rest) lines.push(c.replace(/^\s+/, ""));
		} else lines[i] += chunk;
	}
	return lines.join("\n");
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/help.js
const RIGHT_PADDING = 2;
const MIN_LHS_WIDTH = 25;
/**
* `signatures` lists a group's sub-commands with their full signatures (AXI change 2).
* Left off, the list is names only, as `output: 'console'` has always printed it.
*/
function generateHelpMessage(cliName, command, options) {
	return `
${[
		generateUsageSection(cliName, command),
		generateDescriptionSection(command),
		generateCommandsSection(command, options?.signatures ?? false),
		generateArgumentsSection(command),
		generateOptionsSection(command),
		generateAliasSection(command),
		generateConfigSection(command),
		generateExamplesSection(command)
	].filter((m) => !!m).join("\n\n")}
`;
}
function generateUsageSection(cliName, command) {
	const nameChain = getCommandNameChain(cliName, command);
	const hasCommand = command.commands && command.commands.length > 0;
	let message = `Usage: ${nameChain.join(" ")}${hasCommand ? " <command>" : ""}`;
	if (command.arguments) message += command.arguments.some((a) => isRequired(a, true)) ? " <arguments>" : " [arguments]";
	if (hasOptions(command)) {
		const options = command.options;
		message += Object.keys(options).some((k) => isRequired(options[k], false)) ? " <options>" : " [options]";
	}
	return message;
}
function hasOptions(command) {
	return !!command.options && Object.keys(command.options).length > 0;
}
/**
* A sub-command as a bare group lists it: its name and its required arguments, such as `get <id>`
* (AXI change 2: names and required arguments only).
*/
function commandSignature(command) {
	const required = (command.arguments ?? []).filter((a) => isRequired(a, true)).map((a) => `<${a.name}>`);
	return [command.name, ...required].join(" ");
}
function isRequired({ type, default: d }, defaultValue) {
	if (!type) return defaultValue;
	return !type.isOptional && d === void 0;
}
function generateDescriptionSection(command) {
	return command.description ? `  ${command.description}` : "";
}
function getCommandNameChain(cliName, command) {
	const commands = [command];
	while (command.parent) {
		commands.unshift(command.parent);
		command = command.parent;
	}
	return [cliName, ...commands.map((c) => c.name).filter((x) => x)];
}
/**
* A sub-command as its group's `--help` lists it: name, alias, and the full signature of its
* arguments and options, such as `add <name: string> [--force]` (AXI change 2: a node's --help is its schema).
*/
function commandFullSignature(command) {
	const parts = [command.alias?.length ? `${command.name} (${command.alias.join("|")})` : command.name];
	if (command.commands && command.commands.length > 0) parts.push("<command>");
	for (const a of command.arguments ?? []) parts.push(a.type ? formatArgumentDescriptor(a.name, a.type) : `<${a.name}>`);
	if (hasOptions(command)) {
		const options = command.options;
		for (const key in options) parts.push(formatKeyValue(key, options[key]));
	}
	return parts.join(" ");
}
function generateCommandsSection(command, signatures) {
	const commands = command.commands ?? [];
	if (commands.length === 0) return "";
	if (!signatures) return `Commands:
  ${wrap(commands.map((c) => c.alias ? `${c.name} (${c.alias.join("|")})` : c.name).join(", "), 80)}

${(command.name ? `${command.name} <command> -h` : "  <command> -h").padEnd(MIN_LHS_WIDTH)}Get help for <command>`;
	const sigs = commands.map(commandFullSignature);
	const width = Math.max(23, ...sigs.map((x) => x.length + RIGHT_PADDING));
	return `Commands:
${commands.map((c, i) => {
		const line = c.description?.split("\n")[0] ?? "";
		return `  ${sigs[i].padEnd(width)}${line}`.trimEnd();
	}).join("\n")}

${(command.name ? `${command.name} <command> -h` : "  <command> -h").padEnd(MIN_LHS_WIDTH)}Get help for <command>`;
}
function generateArgumentsSection(command) {
	if (!command.arguments) return "";
	let message = "Arguments:\n";
	const entries = [];
	let maxWidth = 0;
	command.arguments.forEach((a) => {
		const argStr = a.type ? formatArgumentDescriptor(a.name, a.type) : `<${a.name}>`;
		maxWidth = Math.max(maxWidth, argStr.length);
		entries.push([argStr, a.description || ""]);
	});
	const alignedWidth = Math.max(23, maxWidth + RIGHT_PADDING);
	message += entries.map((e) => `  ${e[0].padEnd(alignedWidth)}${e[1]}`.trimEnd()).join("\n");
	return message;
}
function generateOptionsSection(command) {
	if (!hasOptions(command)) return "";
	let message = "Options:\n";
	const entries = [];
	let maxOptionStrWidth = 0;
	const options = command.options;
	for (const key in options) {
		const value = options[key];
		const optionStr = formatKeyValue(key, value);
		const description = formatDescription(value, conflictsOf(key, options));
		entries.push([optionStr, description]);
		maxOptionStrWidth = Math.max(maxOptionStrWidth, optionStr.length);
	}
	const alignedWidth = Math.max(23, maxOptionStrWidth + RIGHT_PADDING);
	message += entries.map((e) => `  ${e[0].padEnd(alignedWidth)}${e[1]}`).join("\n");
	return message;
}
function formatKeyValue(key, value) {
	const keyString = [...value.alias ? value.alias.map((a) => typeof a === "string" ? a : a.hidden ? void 0 : a.alias).filter((a) => a) : [], key].sort((a, b) => a.length - b.length).map((v) => v.length === 1 ? `-${v}` : `--${v}`).join("|");
	if (!value.type) return `[${keyString}]`;
	return formatOptionDescriptor(keyString, value.type, isRequired(value, false));
}
function formatOptionDescriptor(keys, descriptor, required) {
	const body = `${keys}${takesValue$1(descriptor) ? ` <${describeConstraint(descriptor)}>` : ""}${descriptor.kind === "array" ? "..." : ""}`;
	return required ? body : `[${body}]`;
}
function formatArgumentDescriptor(name, descriptor) {
	const body = `${name}: ${describeConstraint(descriptor)}${descriptor.kind === "array" ? "..." : ""}`;
	return descriptor.isOptional ? `[${body}]` : `<${body}>`;
}
function formatDescription(value, conflicts) {
	const d = typeof value.default === "string" ? `'${value.default}'` : value.default;
	const description = value.default ? `${value.description} (default ${d})` : value.description;
	if (conflicts.length === 0) return description;
	return `${description} (conflicts with ${conflicts.map((c) => c.length === 1 ? `-${c}` : `--${c}`).join(", ")})`;
}
function conflictsOf(key, options) {
	return Object.keys(options).filter((k) => k !== key && (options[key].conflicts?.includes(k) || options[k].conflicts?.includes(key)));
}
function generateAliasSection(command) {
	if (!command.alias) return "";
	return `Alias:
  ${wrap(command.alias.join(", "), 80)}`;
}
function generateConfigSection(command) {
	const type = describeConfig(command);
	if (type === void 0) return "";
	return `Config:
${type}`;
}
function describeConfig(command) {
	if (!command.config) return void 0;
	return describeStandardConfig(command.config);
}
function generateExamplesSection(command) {
	if (!command.examples || command.examples.length === 0) return "";
	return `Examples:
${command.examples.map((e) => `  ${e.description}\n    ${e.command}`).join("\n")}`;
}
function describeStandardConfig(schema) {
	const jsonSchema = schema["~standard"]?.jsonSchema;
	if (!jsonSchema) return void 0;
	try {
		return describeJsonSchema(jsonSchema.input({ target: "draft-2020-12" }));
	} catch {
		return;
	}
}
function describeJsonSchema(schema) {
	if (Array.isArray(schema.enum)) return schema.enum.map((v) => JSON.stringify(v)).join(" | ");
	if ("const" in schema) return JSON.stringify(schema.const);
	const union = schema.anyOf ?? schema.oneOf;
	if (Array.isArray(union)) return union.map(describeJsonSchema).join(" | ");
	switch (schema.type) {
		case "object": {
			const properties = schema.properties ?? {};
			const required = schema.required ?? [];
			const entries = Object.keys(properties).map((k) => `${k}${required.includes(k) ? "" : "?"}: ${describeJsonSchema(properties[k])}`);
			return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
		}
		case "array": {
			const items = schema.items && typeof schema.items === "object" ? schema.items : {};
			if (items.type === "object") return `Array<${describeJsonSchema(items)}>`;
			return `${describeJsonSchema(items)}[]`;
		}
		case "string":
		case "boolean":
		case "number":
		case "null": return schema.type;
		case "integer": return "number";
		default: return "unknown";
	}
}
/**
* Builds the structured help of `command`.
* `globalOptions` are the base command's options, listed once under `globalOptions` and left out of the root's `options`.
*/
function generateHelpModel(cliName, command, globalOptions) {
	const model = {
		name: getCommandNameChain(cliName, command).join(" "),
		usage: generateUsageSection(cliName, command).slice(7)
	};
	if (command.description) model.description = command.description;
	if (command.alias && command.alias.length > 0) model.aliases = [...command.alias];
	if (command.commands && command.commands.length > 0) model.commands = command.commands.map((c) => {
		const summary = {
			name: c.name,
			usage: commandFullSignature({
				...c,
				alias: void 0
			})
		};
		if (c.alias && c.alias.length > 0) summary.aliases = [...c.alias];
		const line = c.description?.split("\n")[0];
		if (line) summary.description = line;
		return summary;
	});
	if (command.arguments && command.arguments.length > 0) model.arguments = command.arguments.map((a) => {
		const argument = {
			name: a.name,
			required: isRequired(a, true),
			...describeType(a.type)
		};
		if (a.description) argument.description = a.description;
		return argument;
	});
	const isRoot = !command.parent && !command.name;
	const options = optionModels(command.options, isRoot ? Object.keys(globalOptions) : []);
	if (options.length > 0) model.options = options;
	const config = describeConfig(command);
	if (config !== void 0) model.config = config;
	if (command.examples && command.examples.length > 0) model.examples = command.examples.map(({ command, description }) => ({
		command,
		description
	}));
	if (isRoot) model.globalOptions = optionModels(globalOptions, []);
	else {
		const others = Object.keys(globalOptions).filter((k) => k !== "help" && k !== "format");
		model.globalOptions = optionModels(globalOptions, others);
		if (others.length > 0) model.otherGlobalOptions = others;
	}
	return model;
}
function optionModels(options, exclude) {
	if (!options) return [];
	return Object.keys(options).filter((key) => !exclude.includes(key)).map((key) => {
		const entry = options[key];
		const option = { name: key };
		const aliases = (entry.alias ?? []).map((a) => typeof a === "string" ? a : a.hidden ? void 0 : a.alias).filter((a) => !!a);
		if (aliases.length > 0) option.aliases = aliases;
		Object.assign(option, describeType(entry.type));
		option.required = isRequired(entry, false);
		if (entry.default !== void 0) option.default = entry.default;
		if (entry.description) option.description = entry.description;
		const conflicts = conflictsOf(key, options);
		if (conflicts.length > 0) option.conflicts = conflicts;
		return option;
	});
}
function describeType(type) {
	return type ? describeData(type) : {};
}
function describeData(data) {
	switch (data.kind) {
		case "string": return data.pattern ? {
			type: "string",
			pattern: String(data.pattern)
		} : { type: "string" };
		case "number":
		case "int": {
			const result = { type: data.kind };
			if (data.min !== void 0) result.min = data.min;
			if (data.max !== void 0) result.max = data.max;
			return result;
		}
		case "literal": return {
			type: "literal",
			values: [data.value]
		};
		case "enum": return {
			type: "enum",
			values: [...data.values]
		};
		case "array": return {
			...describeData(data.element),
			array: true
		};
		default: return { type: data.kind };
	}
}
/**
* The structured help shaped for `toon`: each collection of rows becomes a uniform table.
*
* TOON writes an array as a table only when every row has the same keys and every cell is a scalar.
* A row of the help model leaves out a key with nothing to say, and some keys hold an array,
* so the collections fell back to list form. Here every row of a collection carries the union of its keys,
* a missing one as `null`, and an array of scalars as one comma-joined string.
* The `json` shape is unchanged: this is applied for `toon` only.
*/
function tabularHelpModel(model) {
	const shaped = { ...model };
	for (const key of [
		"commands",
		"arguments",
		"options",
		"examples",
		"globalOptions"
	]) {
		const rows = model[key];
		if (rows) shaped[key] = uniformRows(rows);
	}
	return shaped;
}
function uniformRows(rows) {
	const keys = [];
	for (const row of rows) for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key);
	return rows.map((row) => Object.fromEntries(keys.map((key) => [key, cell(row[key])])));
}
function cell(value) {
	if (value === void 0) return null;
	if (Array.isArray(value)) return value.map(String).join(",");
	if (typeof value === "object" && value !== null) return JSON.stringify(value);
	return value;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/render/usage_error.js
const rank = {
	"invalid-key": 0,
	"conflicting-options": 1,
	"invalid-value": 2,
	"expect-single": 3,
	"missing-argument": 4,
	"extra-arguments": 5
};
/** The usage error to report: the first of the highest rank, in the order they were found. */
function topUsageError(errors) {
	return errors.reduce((top, e) => !top || rank[e.type] < rank[top.type] ? e : top, void 0);
}
const codes = {
	"invalid-key": "unknown-option",
	"conflicting-options": "conflicting-options",
	"invalid-value": "invalid-value",
	"expect-single": "expect-single",
	"missing-argument": "missing-argument",
	"extra-arguments": "extra-arguments"
};
/** The stable kebab-case code of a usage error. */
function usageErrorCode(error) {
	return codes[error.type];
}
/**
* One usage error as an agent reads it: message, `code`, the offending option or argument in `details`,
* and `help` with the usage line and, where it fixes the mistake, what is valid.
* `hasHelp` is false for `runScript()`, which takes no `--help`, so the valid options do not offer it.
*/
function describeUsageError(error, command, cliName, hasHelp = true) {
	const usage = generateUsageSection(cliName, command);
	const message = formatLookupError(error, command);
	const code = usageErrorCode(error);
	switch (error.type) {
		case "invalid-key": return {
			message,
			code,
			details: { option: optionName(error.key) },
			help: [usage, optionsHelp(command, cliName, hasHelp)]
		};
		case "conflicting-options": return {
			message,
			code,
			details: {
				option: optionName(error.key),
				conflictsWith: optionName(error.conflictsWith)
			},
			help: [usage]
		};
		case "invalid-value": {
			const name = keyName(error.key, command);
			return {
				message,
				code,
				details: {
					...name.details,
					...error.value === void 0 ? {} : { value: rawValue(error.value) }
				},
				help: [usage, ...valueHelp(error, name.label)]
			};
		}
		case "expect-single": return {
			message,
			code,
			details: {
				...keyName(error.key, command).details,
				value: toArray(error.value).map(String)
			},
			help: [usage]
		};
		case "missing-argument": return !command.arguments?.some((a) => a.name === error.name) && !!command.options?.[error.name] ? {
			message,
			code,
			details: { option: optionName(error.name) },
			help: [usage, optionsHelp(command, cliName, hasHelp)]
		} : {
			message,
			code,
			details: { argument: error.name },
			help: [usage, argumentsHelp(command, cliName)]
		};
		case "extra-arguments": return {
			message,
			code,
			details: { arguments: error.values },
			help: [usage, argumentsHelp(command, cliName)]
		};
	}
}
/** A command group invoked without its sub-command (#609): `missing-command`, with the valid sub-commands in `help`. */
function describeMissingCommand(command, cliName) {
	const name = commandName(command, cliName);
	const commands = (command.commands ?? []).map(commandSignature);
	return {
		message: `missing command for \`${name}\``,
		code: "missing-command",
		details: { command: name },
		help: [generateUsageSection(cliName, command), commands.length > 0 ? `valid commands for \`${name}\`: ${commands.join(", ")}` : `\`${name}\` has no commands (--help always allowed)`]
	};
}
function optionName(key) {
	return key.length === 1 ? `-${key}` : `--${key}`;
}
function keyName(key, command) {
	return command.arguments?.some((a) => a.name === key) ? {
		label: `<${key}>`,
		details: { argument: key }
	} : {
		label: optionName(key),
		details: { option: optionName(key) }
	};
}
function commandName(command, cliName) {
	const names = [];
	for (let c = command; c; c = c.parent) if (c.name) names.unshift(c.name);
	return [cliName, ...names].join(" ");
}
function isOptional(type) {
	return !!type?.isOptional;
}
function argumentsHelp(command, cliName) {
	const name = command.name || cliName;
	const commands = (command.commands ?? []).map(commandSignature);
	if (!command.arguments?.length && commands.length > 0) return `valid commands for \`${name}\`: ${commands.join(", ")}`;
	const args = (command.arguments ?? []).map((a) => isOptional(a.type) ? `[${a.name}]` : `<${a.name}>`);
	return args.length > 0 ? `\`${name}\` takes: ${args.join(" ")}` : `\`${name}\` takes no arguments`;
}
function optionsHelp(command, cliName, hasHelp) {
	const name = command.name || cliName;
	const options = Object.keys(command.options ?? {}).map(optionName);
	const help = hasHelp ? " (--help always allowed)" : "";
	return options.length > 0 ? `valid options for \`${name}\`: ${options.join(", ")}${help}` : `\`${name}\` takes no options${help}`;
}
function valueHelp(error, label) {
	const at = error.index === void 0 ? "" : `[${error.index}]`;
	const received = error.value === void 0 ? "" : ` (received ${toArray(error.value).map(quote).join(", ")})`;
	if (error.allowed?.length) return [`allowed for ${label}${at}: ${error.allowed.join(", ")}${received}`];
	if (error.constraint) return [`expected for ${label}${at}: ${error.constraint}${received}`];
	return [];
}
function rawValue(value) {
	return Array.isArray(value) ? value.map(String) : String(value);
}
function quote(value) {
	return `"${String(value)}"`;
}
function toArray(value) {
	return Array.isArray(value) ? value : [value];
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/app/state.js
function state(options) {
	const { name, description = "", version } = options;
	return {
		name,
		description,
		version,
		displayLevel: "info",
		command: getBaseCommand(description, { format: options.format })
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/app/usage_errors.js
/**
* Looks the invocation up on the base command, the single source of truth for the global options.
* A bad `--format` value falls back to `format`, so its usage error is reported in a valid format and cannot loop.
*/
function resolveGlobalOptions(baseCommand, rawArgs, format) {
	const r = lookupCommand(baseCommand, rawArgs);
	convertDescriptorsSync(r);
	const { args, errors } = r;
	const globalErrors = errors.filter((e) => "key" in e && isDeclared(baseCommand, e.key)).map(withAllowedFormats(baseCommand));
	const formatValid = !globalErrors.some((e) => "key" in e && isGlobalFormatKey(baseCommand, e.key));
	return {
		help: args.help,
		version: args.version,
		verbose: args.verbose,
		silent: args.silent,
		"debug-cli": args["debug-cli"],
		values: args,
		format: formatValid && args.format || format,
		errors: globalErrors
	};
}
/**
* The usage errors to report for the matched command, each with its `code`.
*
* Base errors win for a key only the base command declares (#614): a well-formed global flag
* is not unknown under a sub-command, and a malformed one is reported as on the root.
* A key the matched command declares itself is its own option, except the root's global `--format`.
*/
function resolveUsageErrors(errors, command, baseCommand, globals) {
	return errors.flatMap((e) => {
		if (!("key" in e) || !isDeclared(baseCommand, e.key) || isOwn(command, e.key)) return [e];
		return globals.errors.filter((g) => "key" in g && g.key === e.key);
	}).map(withCode);
}
function withCode(error) {
	return Object.defineProperty(error, "code", {
		value: usageErrorCode(error),
		enumerable: false,
		configurable: true
	});
}
function isDeclared(command, key) {
	return lookupOptions(command, key).length > 0;
}
function isOwn(command, key) {
	const [name, entry] = lookupOptions(command, key);
	return !!name && !isGlobalFormatEntry(entry);
}
function isGlobalFormatKey(baseCommand, key) {
	return isGlobalFormatEntry(lookupOptions(baseCommand, key)[1]);
}
function withAllowedFormats(baseCommand) {
	return (e) => e.type === "invalid-value" && isGlobalFormatKey(baseCommand, e.key) ? {
		...e,
		allowed: formats
	} : e;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/app/builder.js
function builder(context, options) {
	const s = state(options);
	const format = options.format ?? "toon";
	const output = options.output ?? "axi";
	const refs = options.refs ?? "help";
	if (refs !== "help" && refs !== "next") throw new TypeError(`cli({ refs }) must be 'help' or 'next', received ${String(refs)}`);
	if (!formats.includes(format)) throw new TypeError(`cli({ format }) must be one of ${formats.join(", ")}, received ${String(format)}`);
	const description = s.description;
	const registry = createRegistry();
	const shared = /* @__PURE__ */ new Map();
	const extensions = [];
	const globalOptions = {};
	const globalAnswers = {};
	const beforeRunHooks = [];
	const baseOptions = s.command.options;
	let extending;
	let configRead = false;
	return {
		name: s.name,
		version: s.version || "",
		description,
		default(command) {
			s.command = adjust(s.command, {
				...s.command,
				...command
			});
			delete this["default"];
			return {
				...this,
				parse
			};
		},
		command(command) {
			s.command.commands.push(adjust(s.command, command));
			return {
				...this,
				parse
			};
		},
		use(extension) {
			extensions.push(extension);
			return {
				...this,
				parse
			};
		}
	};
	function extend() {
		return extending ?? (extending = (async () => {
			const extensionContext = {
				host: {
					name: s.name,
					version: s.version || ""
				},
				cwd: context.cwd,
				ui: createExtensionUI(context, s),
				registry,
				shared: {
					get: (key) => shared.get(key.id),
					set(key, value) {
						shared.set(key.id, value);
					},
					has: (key) => shared.has(key.id)
				},
				addCommand(command) {
					s.command.commands.push(adjust(s.command, command));
				},
				addGlobalOption(name, entry, answer) {
					globalOptions[name] = entry;
					globalAnswers[name] = answer;
				},
				beforeRun(hook) {
					beforeRunHooks.push(hook);
				},
				async resolveConfig() {
					configRead = true;
					return shared.get(configKey.id) ?? {
						config: void 0,
						source: { type: "none" },
						candidates: []
					};
				}
			};
			for (const extension of extensions) await extension(extensionContext);
			listGlobalOptions();
			warnUnloadedPlugins();
		})());
	}
	function listGlobalOptions() {
		if (Object.keys(globalOptions).length === 0) return;
		const { format: formatOption, ...rest } = baseOptions;
		for (const key of Object.keys(baseOptions)) delete baseOptions[key];
		Object.assign(baseOptions, rest, globalOptions, { format: formatOption });
	}
	function warnUnloadedPlugins() {
		const plugins = shared.get(configKey.id)?.config?.plugins;
		if (configRead || !Array.isArray(plugins) || plugins.length === 0) return;
		context.ui.warn("the config lists plugins, but this cli loads none. Plugin loading moved out of clibuilder 12 into @clibuilder/plugins: add .use(plugins()) to the cli.");
	}
	async function parse(argv) {
		if (isBareVersion(argv)) {
			context.writeStdout(`${s.version || "not versioned"}\n`);
			return;
		}
		context.ui.debug("argv:", argv.join(" "));
		const rawArgs = parseArgv(argv);
		await extend();
		const baseCommand = getBaseCommand(s.description, {
			format,
			options: globalOptions
		});
		const globals = resolveGlobalOptions(baseCommand, rawArgs, format);
		if (globals.silent) {
			delete rawArgs.silent;
			s.displayLevel = "none";
		}
		if (globals.verbose) {
			delete rawArgs.verbose;
			s.displayLevel = "debug";
		}
		if (globals["debug-cli"]) {
			delete rawArgs["debug-cli"];
			s.displayLevel = "trace";
		}
		context.ui.displayLevel = s.displayLevel;
		context.ui.dump();
		for (const name of Object.keys(globalAnswers)) {
			const value = globals.values[name];
			if (value === void 0) continue;
			const ui = createCommandUI(context, s, s.command);
			return answer(await globalAnswers[name]({
				value,
				format: globals.format,
				output,
				ui
			}), globals.format);
		}
		const r = lookupCommand(s.command, rawArgs, baseCommand);
		const { args, command } = r;
		const flags = peekFlags(r, ["help", "version"]);
		if (globals.version || flags.version) {
			if (output === "axi") return writeVersion();
			return createCommandInstance(context, s, r.command, registry).ui.showVersion();
		}
		if (globals.help || flags.help) {
			if (output === "axi") return writeHelp(r.command, baseCommand, globals.format);
			return createCommandInstance(context, s, r.command, registry).ui.showHelp();
		}
		await convertDescriptors(r);
		const errors = resolveUsageErrors(r.errors, command, baseCommand, globals);
		if (errors.length > 0) {
			const ui = createCommandInstance(context, s, r.command, registry).ui;
			const onUsageError = findUsageErrorHandler(command) ?? options.onUsageError;
			if (onUsageError) {
				const code = await onUsageError(errors, {
					command,
					ui,
					format: globals.format,
					exitCode: exitCodes.usage
				});
				return exit(typeof code === "number" ? code : exitCodes.usage);
			}
			if (output === "axi") {
				writeReport(describeUsageError(topUsageError(errors), command, s.name), globals.format);
				return exit(exitCodes.usage);
			}
			for (const e of errors) ui.error(formatLookupError(e, command));
			ui.showHelp();
			return exit(exitCodes.usage);
		}
		if (command.config && !shared.has(configKey.id)) {
			const label = command.name ? `command '${command.name}'` : "the default command";
			throw new Error(`${label} declares config, but the cli does not load config. Add .use(config()) from 'clibuilder/config' to the cli.`);
		}
		if (beforeRunHooks.length > 0) {
			const ui = createCommandInstance(context, s, r.command, registry).ui;
			const run = {
				command,
				config: s.config,
				format: globals.format,
				output,
				ui
			};
			try {
				for (const hook of beforeRunHooks) await hook(run);
			} catch (e) {
				if (!isCliError(e)) throw e;
				reportCliError(e, globals.format, ui, command);
				return exit(e.exitCode);
			}
			s.config = run.config;
		}
		const commandInstance = createCommandInstance(context, s, command, registry, globals.format, output);
		if (!commandInstance.run) {
			if (output === "axi") writeReport(describeMissingCommand(command, s.name), globals.format);
			else commandInstance.ui.showHelp();
			return exit(exitCodes.usage);
		}
		if (output === "axi") {
			commandInstance.ui.showHelp = () => writeHelp(command, baseCommand, globals.format);
			commandInstance.ui.showVersion = () => writeVersion();
		}
		try {
			return answer(await commandInstance.run(args), globals.format, command);
		} catch (e) {
			if (!isCliError(e)) throw e;
			reportCliError(e, globals.format, commandInstance.ui, command);
			return exit(e.exitCode);
		}
	}
	function reportCliError(e, format, ui, command) {
		if (isReportedCliError(e)) return;
		const { help } = renderHelp(helpLinesOf(e), (r) => resolveRef(r, command));
		if (output === "axi") {
			const report = errorOutput({
				message: e.message,
				code: e.code ?? "error",
				details: e.details,
				help
			});
			context.writeStdout(`${encode(report, format)}\n`);
			ui.debug(e);
			return;
		}
		ui.error(e.message);
		for (const h of help) ui.error(h);
	}
	function writeReport(report, format) {
		context.writeStdout(`${encode(errorOutput(report), format)}\n`);
	}
	function answer(returned, format, command) {
		if (output === "axi") {
			const verbs = command?.commands?.length ? `valid commands for \`${commandName(command, s.name)}\`: ${command.commands.map(commandSignature).join(", ")}` : void 0;
			const text = printAnswer(returned, format, {
				resolve: (r) => resolveRef(r, command),
				refs,
				verbs
			});
			if (text !== void 0) context.writeStdout(text);
		}
		const code = answerExitCode(returned);
		if (code !== exitCodes.success) context.exit(code);
		return answerValue(returned);
	}
	function helpModel(command, baseCommand, format) {
		const model = generateHelpModel(s.name, command, baseCommand.options);
		return format === "toon" ? tabularHelpModel(model) : model;
	}
	function writeHelp(command, baseCommand, format) {
		context.writeStdout(format === "text" ? `${generateHelpMessage(s.name, command, { signatures: true })}\n` : `${encode(helpModel(command, baseCommand, format), format)}\n`);
	}
	function resolveRef(ref, from) {
		const words = ref.path.split(" ");
		let found;
		for (const scope of scopesOf(from)) {
			const command = walk(scope, words);
			if (command) {
				found = {
					command,
					scope
				};
				break;
			}
		}
		if (!found) throw new TypeError(`ref('${ref.path}'): ${s.name} has no command "${ref.path}"`);
		const { command, scope } = found;
		for (const name of Object.keys(ref.options)) {
			if (command.options?.[name] || s.command.options?.[name]) continue;
			throw new TypeError(`ref('${ref.path}'): the command has no option "${name}"`);
		}
		return [
			s.name,
			...pathOf(scope),
			ref.path,
			...refArgs(ref)
		].join(" ");
	}
	function scopesOf(from) {
		const scopes = [];
		for (let c = from?.parent; c?.parent; c = c.parent) scopes.push(c);
		scopes.push(s.command);
		return scopes;
	}
	function walk(scope, words) {
		let command = scope;
		for (const word of words) {
			command = command.commands?.find((c) => c.name === word || c.alias?.includes(word));
			if (!command) return void 0;
		}
		return command;
	}
	function pathOf(command) {
		const words = [];
		for (let c = command; c?.parent; c = c.parent) words.unshift(c.name);
		return words;
	}
	function writeVersion() {
		context.writeStdout(`${s.version || "not versioned"}\n`);
	}
	function exit(code) {
		context.exit(code);
		return code;
	}
	function adjust(base, command) {
		return adjustCommand(base, command);
	}
}
function isBareVersion(argv) {
	const tokens = argv.slice(2);
	return tokens.length === 1 && (tokens[0] === "--version" || tokens[0] === "-v");
}
function createExtensionUI(ctx, state) {
	const ui = ctx.ui;
	return {
		get displayLevel() {
			return ui.displayLevel;
		},
		set displayLevel(level) {
			ui.displayLevel = level;
		},
		info: (...args) => ui.info(...args),
		warn: (...args) => ui.warn(...args),
		error: (...args) => ui.error(...args),
		debug: (...args) => ui.debug(...args),
		showHelp: () => ui.showHelp(state.name, state.command),
		showVersion: () => ui.showVersion(state.version)
	};
}
function findUsageErrorHandler(command) {
	for (let c = command; c; c = c.parent) if (c.onUsageError) return c.onUsageError;
}
function createCommandInstance(ctx, state, command, registry, format = "toon", output = "axi") {
	return {
		...command,
		run: command.run,
		ui: createCommandUI(ctx, state, command),
		format,
		output,
		config: state.config,
		cwd: ctx.cwd,
		registry
	};
}
function createCommandUI(ctx, state, command) {
	const ui = ctx.createCommandUI(command.name || state.name);
	ui.displayLevel = state.displayLevel;
	// istanbul ignore next
	return {
		...ui,
		showVersion: () => ui.showVersion(state.version),
		showHelp: () => ui.showHelp(state.name, command)
	};
}
function adjustCommand(base, command) {
	command = yieldToGlobalFormat(command);
	if (command.name) command.parent = base;
	if (command.commands) command.commands = command.commands.map((c) => adjustCommand(command, c));
	return command;
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/drivers/logger.js
function createBuilderUI(ui) {
	let pending = true;
	const entries = [];
	// istanbul ignore next
	return {
		...ui,
		get displayLevel() {
			return ui.displayLevel;
		},
		set displayLevel(level) {
			ui.displayLevel = level;
		},
		debug: (...args) => pending ? entries.push(["debug", args]) : ui.debug(...args),
		info: (...args) => pending ? entries.push(["info", args]) : ui.info(...args),
		warn: (...args) => pending ? entries.push(["warn", args]) : ui.warn(...args),
		error: (...args) => pending ? entries.push(["error", args]) : ui.error(...args),
		dump: () => {
			pending = false;
			for (const [m, args] of entries.splice(0)) ui[m](...args);
		}
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/drivers/stream_ui.js
/**
* Which stream each `ui` method writes to, per output mode. Internal: a cli picks a preset
* with `cli({ output })`, never a table (axi-native RFC section 3.10).
* `console` follows standard-log's console reporter; `axi` treats every `ui` call as a diagnostic.
* `answer` is `showHelp` and `showVersion`, which are answers on stdout in both.
*/
const routing = {
	console: {
		debug: "stdout",
		info: "stdout",
		warn: "stderr",
		error: "stderr",
		answer: "stdout"
	},
	axi: {
		debug: "stderr",
		info: "stderr",
		warn: "stderr",
		error: "stderr",
		answer: "stdout"
	}
};
const thresholds = {
	none: 0,
	info: 1,
	debug: 2,
	trace: 3
};
const levels = {
	error: 1,
	warn: 1,
	info: 1,
	answer: 1,
	debug: 2
};
const styles = {
	error: "red",
	warn: "yellow"
};
/**
* The built-in ui: one line per message, the arguments joined by spaces and objects through `util.inspect`,
* with no printf-style placeholders. `error` is red and `warn` yellow when the stream allows colour.
*/
function createStreamUI(sinks, output) {
	let displayLevel = "info";
	const route = routing[output];
	function write(method, args) {
		if (levels[method] > thresholds[displayLevel]) return;
		const sink = sinks[route[method]];
		const line = formatLine(args, sink.colour);
		const style = styles[method];
		sink.write(`${style && sink.colour ? styleText(style, line, { validateStream: false }) : line}\n`);
	}
	return {
		get displayLevel() {
			return displayLevel;
		},
		set displayLevel(level) {
			displayLevel = level;
		},
		debug: (...args) => write("debug", args),
		info: (...args) => write("info", args),
		warn: (...args) => write("warn", args),
		error: (...args) => write("error", args),
		showHelp(cliName, command) {
			write("answer", [generateHelpMessage(cliName, command)]);
		},
		showVersion(version) {
			write("answer", [version || "not versioned"]);
		}
	};
}
function formatLine(args, colors) {
	return args.map((v) => typeof v === "object" && v !== null ? inspect(v, { colors }) : v).join(" ");
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/drivers/streams.js
/**
* The stdout and stderr driver: where every byte the cli writes goes through.
*
* It owns the two things that depend on the stream rather than on the message:
* whether colour is allowed, and what happens when the reader goes away (EPIPE).
*/
/**
* Whether text written to `stream` may carry colour.
* A non-TTY is never coloured, so piped output stays plain. On a TTY: `FORCE_COLOR` (`0`/`false` is off),
* then a non-empty `NO_COLOR`, then `hasColors()`, the order Node applies.
*/
function shouldColour(stream, env = process.env) {
	if (!stream.isTTY) return false;
	const force = env.FORCE_COLOR;
	if (force !== void 0) return force !== "0" && force !== "false";
	if (env.NO_COLOR) return false;
	return typeof stream.hasColors === "function" ? stream.hasColors(env) : true;
}
function createSinks(streams, env = process.env) {
	if (streams.stdout === process.stdout) handleEpipe(process.stdout);
	return {
		stdout: createSink(streams.stdout, env),
		stderr: createSink(streams.stderr, env)
	};
}
function createSink(stream, env) {
	return {
		colour: shouldColour(stream, env),
		write(text) {
			if (closed.has(stream)) return;
			stream.write(text);
		}
	};
}
const watched = /* @__PURE__ */ new WeakSet();
const closed = /* @__PURE__ */ new WeakSet();
/**
* Ends output quietly when the reader of `stream` goes away, such as `cli | head -1`:
* on `EPIPE` later writes are dropped and the exit code is 0. Any other stream error is rethrown.
*
* Installed once per stream, and only on the process's own stdout.
* A stream passed through `cli({ streams })` is the embedder's to handle.
*/
function handleEpipe(stream) {
	if (watched.has(stream)) return;
	watched.add(stream);
	stream.on("error", (err) => {
		if (err?.code !== "EPIPE") throw err;
		closed.add(stream);
		process.exitCode = 0;
	});
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/drivers/context.js
/** Creates the app context: the built-in ui writing to `streams` as `output` routes it. */
function context$1(options = {}) {
	const cwd = process.cwd();
	const sinks = createSinks(options.streams ?? {
		stdout: process.stdout,
		stderr: process.stderr
	});
	const output = options.output ?? "axi";
	return {
		cwd,
		exit(code) {
			process.exitCode = code;
		},
		writeStdout(text) {
			sinks.stdout.write(text);
		},
		createCommandUI() {
			return createStreamUI(sinks, output);
		},
		ui: createBuilderUI(createStreamUI(sinks, output))
	};
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/cli.js
function cli(options) {
	return builder(context$1({
		streams: options.streams,
		output: options.output
	}), options);
}
// ../../node_modules/.pnpm/clibuilder@12.4.1_js-yaml@4.3.3/node_modules/clibuilder/esm/axi/home.js
/** Shortens a path under the home directory to `~/...`: fewer tokens, and no user name in the output. */
function collapseHome(path, home = homedir()) {
	const rest = path.slice(home.length);
	if (!home || !path.startsWith(home) || rest !== "" && rest[0] !== "/" && rest[0] !== "\\") return path;
	return `~${rest}`;
}
/**
* The first lines of a CLI's home view — what it prints when run with no arguments — so an agent
* knows which tool answered: `bin: ~/.local/bin/my-cli` and `description: ...`.
*
* Spread it in front of the live content the home view shows:
*
* @example
* ```ts
* return result({ ...homeHeader({ description: 'Manage plugins' }), plugins })
* ```
*/
function homeHeader(options) {
	return {
		bin: collapseHome(options.bin ?? process.argv[1] ?? "", options.home ?? homedir()),
		description: options.description
	};
}
// package.json
var version = "0.15.0";
// src/exec.ts
const nodeExec$1 = (cmd, args) => {
	try {
		const out = execFileSync(cmd, args, {
			encoding: "utf8",
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			]
		}).trim();
		nodeExec$1.lastError = void 0;
		return out;
	} catch (err) {
		const stderr = err.stderr;
		nodeExec$1.lastError = String(stderr ?? "").trim() || void 0;
		return null;
	}
};
/**
* A failure message carrying the runner's reason for it, when there is one. The backend's own words
* verbatim — never a paraphrase, and never a guess: a refused split may be a region too small, or a
* server that is simply gone, and only the backend knows which.
*/
function withReason(exec, message) {
	return exec.lastError ? `${message} — ${exec.lastError}` : message;
}
// src/mux-probe.ts
const KNOWN_MUX = [
	"tmux",
	"rmux",
	"herdr",
	"wezterm",
	"zellij",
	"cmux",
	"otty",
	"screen",
	"none"
];
function isKnownMux(v) {
	return v != null && KNOWN_MUX.includes(v);
}
/**
* The single source of the mux → per-pane-env-var mapping. tmux exports `$TMUX_PANE`; herdr exports
* `$HERDR_PANE_ID` (both in the same `wX:pY`-style namespace); WezTerm exports `$WEZTERM_PANE` in
* every pane (its own bare-integer id) — per the issue that requested that backend (#47), the same
* fast-path extension `$TMUX_PANE`/`$HERDR_PANE_ID` already get; Zellij exports `$ZELLIJ_PANE_ID` in
* every terminal pane (its own `terminal_N`/bare-`N` id) — per the issue that requested this backend
* (#46); cmux exports `$CMUX_SURFACE_ID` in every terminal (its surface ref, e.g. `surface:7`) — per
* the issue that requested this backend (#48); otty exports `$OTTY_PANE_ID` in every pane, which is
* also its only "inside otty" signal, so it doubles as the ancestry fallback's hint the way
* `$WEZTERM_PANE` does. screen carries no per-pane env var. Both the ancestry
* probe and the `currentPane` self-identity helper read the pane through this table so the two never
* diverge on which env var a given mux uses.
*
* **rmux is the one entry whose ORDER against another matters**, and the reason is not cosmetic: an
* rmux pane exports `$RMUX_PANE` AND `$TMUX_PANE`, both holding the same `%N` id, because rmux
* reimplements the tmux command language and keeps tmux's env contract for anything that reads it
* (probed live on rmux 0.10.0 — a pane's env carried `RMUX=<socket>,<pid>,<session>`,
* `RMUX_PANE=%1`, `TMUX=<the same triple>`, `TMUX_PANE=%1`, `TERM_PROGRAM=rmux`). So `$TMUX_PANE`
* is NOT evidence of tmux, and every read that walks this table must ask rmux BEFORE tmux, or an
* rmux session self-identifies as tmux and gets driven with the wrong binary. The table itself is
* unordered — `currentPane` and `discoverByAncestry` below each carry the ordering, and each says so.
*/
const PANE_ENV = {
	tmux: (env) => env["TMUX_PANE"],
	rmux: (env) => env["RMUX_PANE"],
	herdr: (env) => env["HERDR_PANE_ID"],
	wezterm: (env) => env["WEZTERM_PANE"],
	zellij: (env) => env["ZELLIJ_PANE_ID"],
	cmux: (env) => env["CMUX_SURFACE_ID"],
	otty: (env) => env["OTTY_PANE_ID"]
};
/**
* Resolve THIS session's own pane from env alone (no `ps` walk): the `$CYBER_MUX_PANE` fast-path a
* spawn propagates → `$RMUX_PANE` (rmux) → `$TMUX_PANE` (tmux) → `$HERDR_PANE_ID` (herdr) →
* `$WEZTERM_PANE` (wezterm) → `$ZELLIJ_PANE_ID` (zellij) → `$CMUX_SURFACE_ID` (cmux) →
* `$OTTY_PANE_ID` (otty). Returns the pane tagged with its multiplexer, or undefined when the
* session is in no pane-carrying multiplexer. This is the mux-agnostic self-identity key.
*
* **rmux is asked before tmux, and that order is load-bearing** — an rmux pane sets `$TMUX_PANE`
* too (see `PANE_ENV`), so the tmux question is not a question rmux answers `no` to. The reverse
* order would report every rmux pane as tmux and hand `resolveMuxAdapter` the wrong binary.
*/
function currentPane(env) {
	if (env["CYBER_MUX_PANE"]) return {
		mux: env["CYBER_MUX"] === "rmux" ? "rmux" : env["CYBER_MUX"] === "herdr" ? "herdr" : env["CYBER_MUX"] === "wezterm" ? "wezterm" : env["CYBER_MUX"] === "zellij" ? "zellij" : env["CYBER_MUX"] === "cmux" ? "cmux" : env["CYBER_MUX"] === "otty" ? "otty" : "tmux",
		pane: env["CYBER_MUX_PANE"]
	};
	const rmux = PANE_ENV.rmux(env);
	if (rmux) return {
		mux: "rmux",
		pane: rmux
	};
	const tmux = PANE_ENV.tmux(env);
	if (tmux) return {
		mux: "tmux",
		pane: tmux
	};
	const herdr = PANE_ENV.herdr(env);
	if (herdr) return {
		mux: "herdr",
		pane: herdr
	};
	const wezterm = PANE_ENV.wezterm(env);
	if (wezterm) return {
		mux: "wezterm",
		pane: wezterm
	};
	const zellij = PANE_ENV.zellij(env);
	if (zellij) return {
		mux: "zellij",
		pane: zellij
	};
	const cmux = PANE_ENV.cmux(env);
	if (cmux) return {
		mux: "cmux",
		pane: cmux
	};
	const otty = PANE_ENV.otty(env);
	if (otty) return {
		mux: "otty",
		pane: otty
	};
}
/**
* Two-mode multiplexer detection.
*
* Fast-path: `$CYBER_MUX` (tmux | rmux | herdr | wezterm | zellij | cmux | otty | screen | none) is
* trusted outright — this also serves as an OVERRIDE (`=none` forces no-mux even inside a real
* multiplexer).
* `$CYBER_MUX_PANE` carries the pane id alongside it. Detection RECOGNIZES `screen` (so an override
* pinning it, or a real screen ancestor, is reported truthfully rather than silently ignored), but
* `screen` is not a drivable backend — `resolveMuxAdapter` rejects it with a reason. Recognition is
* not support.
*
* Discovery (else): walk the process ancestry from `$$` via `ps -o ppid=,comm= -p <pid>`, since the
* tool's own shell may not be the human's pane. `$RMUX`/`$TMUX`/`$HERDR_ENV` are NOT trusted alone —
* they are used only as a fast-positive hint the ancestry walk falls back to when the walk itself is
* inconclusive (e.g. `ps` unavailable), never as a substitute for it.
*/
function probeMultiplexer(exec, env, opts = {}) {
	const prefix = opts.envPrefix ?? "CYBER_MUX";
	const override = env[prefix];
	const pane = env[`${prefix}_PANE`];
	if (isKnownMux(override)) return {
		mux: override,
		...pane ? { pane } : {},
		via: "env"
	};
	if (opts.discover === false) return {
		mux: "none",
		via: "ancestry"
	};
	return discoverByAncestry(exec, env);
}
const MUX_COMM = [
	{
		re: /^tmux(:|$)/,
		mux: "tmux"
	},
	{
		re: /^rmux(-daemon|-server)?(:|$)/,
		mux: "rmux"
	},
	{
		re: /^herdr(:|$)/,
		mux: "herdr"
	},
	{
		re: /^wezterm(-gui|-mux-server)?(:|$)/,
		mux: "wezterm"
	},
	{
		re: /^zellij(:|$)/,
		mux: "zellij"
	},
	{
		re: /^screen(:|$)/,
		mux: "screen"
	}
];
/** Narrows a `Mux` to a `PaneMux` by ASKING `PANE_ENV`, so membership has exactly one definition. */
function isPaneMux(mux) {
	return Object.hasOwn(PANE_ENV, mux);
}
/**
* The per-pane env var for a mux, via the shared `PANE_ENV` table; undefined for screen/none.
*
* The guard is "does `PANE_ENV` have a row for this mux?", NOT a second hand-written list of the
* muxes that have one. The hand-written list is what #169 was: `otty` had a `PANE_ENV` row and a
* `discoverByAncestry` hint, but was missing from the list here, so an ancestry-discovered otty
* session reported no pane while `$OTTY_PANE_ID` sat in its env, readable. `screen` and `none` still
* answer undefined — now because they are genuinely absent from the table, which is the same reason
* they were meant to answer undefined before.
*/
function paneFor(mux, env) {
	return isPaneMux(mux) ? PANE_ENV[mux](env) : void 0;
}
/**
* An ancestry-discovered probe, OMITTING `pane` when the mux carries none — never carrying it as an
* explicit `undefined`, so `MuxProbe.pane` stays an absent-or-present field (the same conditional
* shape the `$CYBER_MUX_PANE` fast-path uses above).
*/
function ancestryProbe(mux, env) {
	const pane = paneFor(mux, env);
	return {
		mux,
		...pane !== void 0 ? { pane } : {},
		via: "ancestry"
	};
}
const MAX_ANCESTORS = 32;
function walkAncestry(exec, env) {
	let pid = process.pid;
	const seen = /* @__PURE__ */ new Set();
	for (let i = 0; i < MAX_ANCESTORS; i++) {
		if (seen.has(pid)) break;
		seen.add(pid);
		const line = exec("ps", [
			"-o",
			"ppid=,comm=",
			"-p",
			String(pid)
		]);
		if (!line) break;
		const trimmed = line.trim();
		const spaceIdx = trimmed.indexOf(" ");
		const ppidStr = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
		const comm = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
		const ppid = Number.parseInt(ppidStr, 10);
		for (const entry of MUX_COMM) if (entry.re.test(comm)) return ancestryProbe(entry.mux, env);
		if (!Number.isFinite(ppid) || ppid <= 1) break;
		pid = ppid;
	}
}
function discoverByAncestry(exec, env) {
	const found = walkAncestry(exec, env);
	if (found) return found;
	if (env["RMUX"]) return ancestryProbe("rmux", env);
	if (env["TMUX"]) return ancestryProbe("tmux", env);
	if (env["HERDR_ENV"]) return ancestryProbe("herdr", env);
	if (env["WEZTERM_PANE"]) return ancestryProbe("wezterm", env);
	if (env["ZELLIJ"]) return ancestryProbe("zellij", env);
	if (env["CMUX_WORKSPACE_ID"]) return ancestryProbe("cmux", env);
	if (env["OTTY_PANE_ID"]) return ancestryProbe("otty", env);
	return {
		mux: "none",
		via: "ancestry"
	};
}
// src/jump-history.ts
/**
* Where the history lives: `$CYBER_MUX_STATE_DIR/jumps.json`, else `~/.agents/cyber-mux/jumps.json`.
* A state file of its own, kept apart from any settings file a person edits.
*/
function jumpStatePath(env) {
	return join(env["CYBER_MUX_STATE_DIR"] || join(homedir(), ".agents", "cyber-mux"), "jumps.json");
}
/**
* The history file on disk. A write goes to a temp file beside it and is renamed over it, so a reader
* never sees half a file and a crash mid-write leaves the old history whole.
*/
function nodeJumpStore(path) {
	return {
		read() {
			try {
				return readFileSync(path, "utf8");
			} catch {
				return null;
			}
		},
		write(contents) {
			mkdirSync(dirname(path), { recursive: true });
			const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
			writeFileSync(tmp, contents, "utf8");
			renameSync(tmp, path);
		}
	};
}
/**
* The server instance the caller's pane belongs to, read from the env its backend sets in every pane.
* tmux and rmux export `socket,pid,session` (`$TMUX`, `$RMUX`): the socket is the home and the pid is
* the run. zellij pane ids are per session, so the session is the home. wezterm's mux socket is the
* home. A backend whose panes carry no such var gets an empty instance: its links are still checked
* against the live panes on every read, but a restart that reuses a pane id is not detected.
*/
function jumpServer(mux, env) {
	const triple = (value) => {
		const [home = "", run = ""] = (value ?? "").split(",");
		return {
			mux,
			home,
			run
		};
	};
	if (mux === "tmux") return triple(env["TMUX"]);
	if (mux === "rmux") return triple(env["RMUX"]);
	if (mux === "zellij") return {
		mux,
		home: env["ZELLIJ_SESSION_NAME"] ?? "",
		run: ""
	};
	if (mux === "wezterm") return {
		mux,
		home: env["WEZTERM_UNIX_SOCKET"] ?? "",
		run: ""
	};
	return {
		mux,
		home: "",
		run: ""
	};
}
/** Parse the file, reading anything unreadable or of another shape as empty history — a broken file
* must never block a jump, and the next write replaces it. */
function load(store) {
	const raw = store.read();
	if (raw == null) return {
		version: 1,
		servers: []
	};
	try {
		const parsed = JSON.parse(raw);
		if (parsed.version !== 1 || !Array.isArray(parsed.servers)) return {
			version: 1,
			servers: []
		};
		return {
			version: 1,
			servers: parsed.servers.filter((s) => s != null && typeof s.mux === "string" && typeof s.home === "string" && typeof s.run === "string" && s.links != null && typeof s.links === "object")
		};
	} catch {
		return {
			version: 1,
			servers: []
		};
	}
}
function save(store, file) {
	store.write(`${JSON.stringify(file, null, "	")}\n`);
}
/** The history of `server`, after dropping any earlier run at the same home (S10). Creates it. */
function historyOf(file, server) {
	file.servers = file.servers.filter((s) => s.mux !== server.mux || s.home !== server.home || s.run === server.run);
	let history = file.servers.find((s) => s.mux === server.mux && s.home === server.home);
	if (!history) {
		history = {
			...server,
			links: {}
		};
		file.servers.push(history);
	}
	return history;
}
/**
* Record target ← the caller's pane. Records nothing when the caller is in no pane of `muxName`, or
* when it is the target itself (S6). The latest jump into a pane replaces the one before (S4, S11).
*/
function recordJump(muxName, target, ctx) {
	const self = currentPane(ctx.env);
	if (!self || self.mux !== muxName || self.pane === target.id) return;
	const file = load(ctx.store);
	historyOf(file, jumpServer(muxName, ctx.env)).links[target.id] = {
		from: self.pane,
		at: (ctx.now ?? Date.now)()
	};
	save(ctx.store, file);
}
/**
* Record target ← `from` without moving focus, for a recorder that sees a move it did not make.
* `from` defaults to the caller's pane; nothing is recorded when there is none, or it is the target.
* A call for the move a back just made consumes the back's marker and records nothing, so back keeps
* its meaning; any other call drops the marker, because that move was not the one back made.
*/
function recordOnly(muxName, target, from, ctx) {
	let source = from;
	if (source == null) {
		const self = currentPane(ctx.env);
		if (!self || self.mux !== muxName) return;
		source = self.pane;
	}
	const file = load(ctx.store);
	const history = historyOf(file, jumpServer(muxName, ctx.env));
	const marker = history.back;
	if (marker != null) {
		history.back = void 0;
		if (marker.from === source && marker.to === target.id) {
			save(ctx.store, file);
			return;
		}
	}
	if (source !== target.id) history.links[target.id] = {
		from: source,
		at: (ctx.now ?? Date.now)()
	};
	save(ctx.store, file);
}
/**
* Set (or clear) the one-shot marker for a move about to be made. It is written BEFORE the backend
* focus, because a focus-change hook can fire the moment the view moves: with the marker already in
* place, the hook's `recordOnly` finds it whether it runs before or after this process writes its own
* link, so the move is recorded once. Best-effort; returns whether the marker was written.
*/
function markMove(muxName, marker, ctx) {
	try {
		const file = load(ctx.store);
		const history = historyOf(file, jumpServer(muxName, ctx.env));
		history.back = marker;
		if (marker == null && Object.keys(history.links).length === 0) file.servers = file.servers.filter((x) => x !== history);
		save(ctx.store, file);
		return true;
	} catch {
		return false;
	}
}
/** Each wrapped adapter's unwrapped original, so a focus can run without being recorded (back). */
const unwrapped = /* @__PURE__ */ new WeakMap();
/** The adapter's focus without the recording `withJumpHistory` adds. */
function rawFocus(adapter) {
	return (unwrapped.get(adapter) ?? adapter).focus;
}
/**
* Focus `target`, then record target ← the caller's pane. A failed focus records nothing. A failed
* write never fails the focus: the view already moved, and reporting failure would be false.
*/
function focusAndRecord(adapter, exec, target, ctx) {
	const self = currentPane(ctx.env);
	const marker = self && self.mux === adapter.name && self.pane !== target.id ? {
		from: self.pane,
		to: target.id
	} : void 0;
	const marked = marker != null && markMove(adapter.name, marker, ctx);
	try {
		rawFocus(adapter)(exec, target);
	} catch (err) {
		if (marked) markMove(adapter.name, void 0, ctx);
		throw err;
	}
	try {
		recordJump(adapter.name, target, ctx);
	} catch {}
}
/**
* Give an adapter a `focus` that records each jump, reading the caller's pane from `process.env` and
* writing `jumpStatePath(process.env)`. Every adapter the library exports is wrapped, so a host that
* calls `adapter.focus` directly (cyberlegion's `unit focus`) records with no change of its own.
*/
function withJumpHistory(adapter) {
	const original = unwrapped.get(adapter) ?? adapter;
	const wrapped = {
		...original,
		focus(exec, target) {
			const env = process.env;
			focusAndRecord(original, exec, target, {
				env,
				store: nodeJumpStore(jumpStatePath(env))
			});
		}
	};
	unwrapped.set(wrapped, original);
	return wrapped;
}
var JumpBackError = class extends Error {
	code;
	pane;
	lastOrigin;
	constructor(code, message, pane, lastOrigin) {
		super(message);
		this.code = code;
		this.pane = pane;
		this.lastOrigin = lastOrigin;
		this.name = "JumpBackError";
	}
};
/**
* Follow the link for the caller's pane and focus where it leads. Records nothing (S9).
*
* A link to a closed pane is followed through that pane's own stored link to the first live pane
* (S8). Links to panes that no longer exist are removed on this read; a live pane whose origin
* closed is re-pointed to the first live pane up its chain, so the chain survives the removal.
*/
function focusBack(adapter, exec, ctx) {
	const self = currentPane(ctx.env);
	if (!self || self.mux !== adapter.name) throw new JumpBackError("no-caller-pane", `focus --back must run inside a ${adapter.name} pane`);
	const from = self.pane;
	const file = load(ctx.store);
	const before = JSON.stringify(file);
	const history = historyOf(file, jumpServer(adapter.name, ctx.env));
	const links = history.links;
	let listed;
	try {
		listed = new Set(adapter.listPanes(exec).map((p) => p.id));
	} catch {
		listed = void 0;
	}
	const isLive = (id) => listed ? listed.has(id) : adapter.paneExists(exec, { id });
	/** The first live pane up the chain from `start`'s link, and the closed panes passed on the way. */
	const resolve = (start) => {
		const skipped = [];
		const seen = /* @__PURE__ */ new Set([start]);
		let cur = links[start]?.from;
		while (cur != null && !seen.has(cur)) {
			if (isLive(cur)) return {
				to: cur,
				skipped
			};
			skipped.push(cur);
			seen.add(cur);
			cur = links[cur]?.from;
		}
		return { skipped };
	};
	const hasLink = links[from] != null;
	const found = hasLink ? resolve(from) : { skipped: [] };
	if (listed) {
		const pruned = {};
		for (const [target, link] of Object.entries(links)) {
			if (!listed.has(target)) continue;
			const origin = listed.has(link.from) ? link.from : resolve(target).to;
			if (origin != null) pruned[target] = {
				from: origin,
				at: link.at
			};
		}
		history.links = pruned;
	}
	if (Object.keys(history.links).length === 0 && history.back == null) file.servers = file.servers.filter((s) => s !== history);
	if (JSON.stringify(file) !== before) save(ctx.store, file);
	if (!hasLink) {
		const latest = Object.values(history.links).filter((link) => isLive(link.from)).sort((a, b) => b.at - a.at)[0];
		throw new JumpBackError("no-jump", `no jump into ${from}`, from, latest?.from);
	}
	if (found.to == null) throw new JumpBackError("chain-gone", `every pane back from ${from} is gone`, from);
	const marked = markMove(adapter.name, {
		from,
		to: found.to
	}, ctx);
	try {
		rawFocus(adapter)(exec, { id: found.to });
	} catch (err) {
		if (marked) markMove(adapter.name, void 0, ctx);
		throw err;
	}
	return {
		from,
		to: found.to,
		skipped: found.skipped
	};
}
// src/env-fallback.ts
/**
* The launch-line fallbacks — the compensations for what a creating route could not set natively.
*
* Two things a caller can ask for may have no native flag on the verb that opens a pane: the env the
* pane starts with, and the directory it starts in. Both are then delivered the only way left, by
* composing them onto the command line the pane runs — an `env K=V` prefix, a `cd <dir> &&` prefix,
* or both. They compose in ONE order (`cd '/x' && env K=V cmd`, the env INSIDE the `&&`), because the
* other order sets the variables on `cd` and leaves the command without them.
*
* The routes that lose env are herdr's worktree `create`/`open` (0.7.4 answers `--env` with `unknown
* option`) and every cmux and otty creating verb. The routes that lose cwd are cmux's `new-pane` and
* otty's `tab new`. Each adapter's header records what it found; this module only composes.
*
* The env prefix is a LAST resort — the values land in `ps` output and the pane's shell history — and
* it only works when there IS a command to ride; with none, the honest outcome is to warn, never to
* drop silently. A `cd` needs no command to ride, so a route with a cwd and no launch still lands in
* the right directory.
*
* This lives in one module, called by every route that can lose either, so the rule cannot be wired
* on one and forgotten on another — and so the ordering the two must agree about is written once.
* Only a route that actually lost the native flag may call it: prefixing over a natively-set value
* would push it into `ps` and shell history on every route, the exact cost these prefixes exist to
* pay only when they must.
*/
/**
* Single-quote a value for a shell command line. Everything is literal inside single quotes, so the
* only escape needed is for a single quote itself: end the quoting, emit an escaped `'`, reopen.
* Without this a value carrying a space or a quote would split into extra words, or unbalance the
* line outright.
*/
function shellQuote(value) {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}
/** `env K=V …` with a trailing space, ready to prepend to a command line. Values are shell-quoted. */
function envPrefix(env) {
	return `env ${Object.entries(env).map(([key, value]) => `${key}=${shellQuote(value)}`).join(" ")} `;
}
/**
* Given the env a route could not carry and the command (if any) that would run in the opened pane,
* decide how env rides in. With a command, env is prefixed onto it and the pane carries the value;
* with none, env is dropped and the caller warns. No env (or an empty map) is `carried` unchanged, so
* a caller on the losing route can call this unconditionally and get the right command back.
*/
function envFallback(env, command) {
	if (env === void 0 || Object.keys(env).length === 0) return {
		kind: "carried",
		command
	};
	if (command === void 0) return {
		kind: "dropped",
		variables: Object.keys(env)
	};
	return {
		kind: "carried",
		command: `${envPrefix(env)}${command}`
	};
}
/**
* Compose whatever a creating route could not set natively onto the command line for its new pane.
*
* Pass `env` and `cwd` ONLY when this route genuinely has no native flag for them; a route that sent
* `--cwd` must not also send a `cd`, which would push into shell history a directory the pane is
* already in. A route that carried both natively can still call this with both omitted and get its
* `launch` back unchanged.
*
* The env prefix goes INSIDE the `cd`'s `&&`, never outside it: `env K=V cd '/x' && cmd` sets the
* variables on `cd` and leaves `cmd` without them, and it fails SILENTLY — the command still runs.
*/
function launchFallback(env, launch, cwd) {
	const carried = envFallback(env, launch);
	const command = carried.kind === "dropped" ? void 0 : carried.command;
	const composed = cwd ? cdPrefixed(cwd, command) : command;
	if (carried.kind === "dropped") return {
		kind: "dropped",
		variables: carried.variables,
		command: composed
	};
	return {
		kind: "carried",
		command: composed
	};
}
/** `cd <dir>` on its own, or chained ahead of the command that must run in that directory. */
function cdPrefixed(cwd, command) {
	const cd = `cd ${shellQuote(cwd)}`;
	return command === void 0 ? cd : `${cd} && ${command}`;
}
// src/floating.ts
/**
* The floating-pane refusal — the `'pane:float'` placement's answer on a backend that has no
* floating-pane concept (wezterm, herdr).
*
* Its own module rather than a member of `mux.ts` for the reason every other seam type is not a
* class: `mux.ts` is the CONTRACT and carries no runtime value, so putting the one class the
* contract's refusal needs there would make every consumer of the types import a value too. It is
* the core-surface parallel of `CaptureUnsupportedError` (`template-capture.ts`) and
* `AgentLifecycleUnsupportedError` (`agent.ts`), and it rides the `.` barrel rather than a subpath
* because the verb it refuses — `open` — is on the surface everybody gets.
*/
/**
* A floating pane asked of a backend that cannot open one (`open` with `at: 'pane:float'` on wezterm
* or herdr). A refusal, never a substitution: the nearest thing those backends could open is a tiled
* split, which takes a share of the region and resizes its other panes — exactly the property a float
* exists to avoid — so a caller would get back a pane whose id satisfies them and whose behavior does
* not. There is no truthful degrade, so there is no degrade.
*
* PORTABLE and exit-code-free by design, the exact mirror of `AgentLifecycleUnsupportedError`. The
* DECISION to refuse is the library's, made inside each adapter's `open` — the one place that sees
* both the backend and the requested placement. How the refusal SURFACES (the exit code, the fix
* hint, the exact sentence) is the CLI's, which catches this and re-raises its own
* `backend-unsupported` error. `backend` names the backend so a caller composes the message without
* re-deriving it; the terse `message` is a factual log line.
*/
var FloatingPanesUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot open a floating pane`);
		this.backend = backend;
		this.name = "FloatingPanesUnsupportedError";
	}
};
/**
* Refuse a `'pane:float'` open on the backend named — the single spelling of the refusal, called by
* every adapter that lacks the capability so the two cannot drift into two different messages.
*
* Takes the NAME rather than the adapter: it is called from inside `open`, where the adapter object is
* still being constructed on some backends, and the name is the only thing the error carries anyway.
*/
function refuseFloatingPane(backend) {
	throw new FloatingPanesUnsupportedError(backend);
}
/**
* Whether `adapter` can open a floating pane — the declaration read, so a caller asking the question
* before opening spells it once rather than reaching into an optional member that may be `undefined`.
*
* The pre-flight check, not the enforcement: `open` re-checks as its own contract (the same
* belt-and-braces `agent wait` runs against `agentLifecycle`), so a caller that skips this is refused
* just as loudly — one exec later.
*/
function canFloatPanes(adapter) {
	return adapter.canFloatPanes === true;
}
// src/focus-on-open.ts
/**
* Run `open` with the caller's focus put back where it was — the one spelling of the `'restored'`
* behavior, so the four adapters that need it cannot drift into four subtly different dances.
*
* `read` names the pane the caller is on and is called BEFORE anything moves, which is the only
* moment it is the answer we want. `restore` is the backend's own focus verb. Both are the
* adapter's, because "which pane is the client on" and "put the client there" are the two things no
* two multiplexers spell alike.
*
* **`read` answering `undefined` means the restore is skipped, not guessed.** A session no client
* has attached to reports exactly that: nothing was stolen, so nothing is put back, and inventing a
* focus move to a pane picked by heuristic would be worse than the theft it exists to undo — it
* would move a user who was never moved.
*
* **The restore runs even when `open` throws**, via `finally`. A half-finished open is exactly the
* case where a caller is least equipped to notice their view has moved, and the alternative — a
* focus move left standing only on the failure path — is the kind of state that gets found weeks
* later. The throw still propagates; only the focus is cleaned up.
*
* Returns whatever `open` returned, so it wraps an existing route without changing its shape.
*/
function restoringFocus(io, open) {
	const restoreTo = io.read();
	try {
		return open();
	} finally {
		if (restoreTo !== void 0) io.restore(restoreTo);
	}
}
/**
* The pane the sole attached client is on, read out of a listing — the `read` half of
* `restoringFocus` for a backend whose focus authority is a per-row `focused` flag rather than a
* client listing.
*
* Presence-checked field by field, for `isPaneFocused`'s reason: a row that carries no focus field
* has said nothing, and folding that into "not focused" would let this pick the WRONG pane to
* restore to. It answers `undefined` unless exactly one row claims focus — more than one claimant
* means the listing is reporting focus per layer rather than per client (zellij's `is_focused` does
* exactly that), and a restore aimed at a guess is a focus move the caller never asked for.
*/
function soleFocusedPane(rows, focused, id) {
	const claimants = rows.filter((r) => focused(r) === true);
	return claimants.length === 1 ? id(claimants[0]) : void 0;
}
// src/move.ts
/**
* The pane-relocation refusals — `movePane`'s and `breakPane`'s answer on a backend that cannot
* render them (zellij and otty for both, cmux for the move alone).
*
* Its own module rather than a member of `mux.ts` for the reason every other seam refusal is:
* `mux.ts` is the CONTRACT and carries no runtime value, so putting the classes the contract's
* refusals need there would make every consumer of the types import a value too. It rides the `.`
* barrel beside `floating.ts`, `resize.ts` and `zoom.ts` because the verbs it refuses are core pane
* control, on the surface everybody gets.
*
* TWO errors and two capability reads rather than one of each, because these are two capabilities
* and one backend has exactly one of them: cmux can promote a surface into a space of its own
* (`break-pane`) and has nothing that puts one beside a NAMED pane on a NAMED side. A single
* `canRelocatePanes` would have to answer `false` there and lose the half cmux really has.
*/
/**
* A move asked of a backend that cannot put a pane beside another one. A refusal, never a
* substitution, for `PaneZoomUnsupportedError`'s reason: the nearest thing an incapable backend
* could do is open a NEW pane at the destination and tear the old one down, which loses the
* scrollback, the running process and the pane's identity — everything the caller was moving.
*
* The three refusers do NOT refuse for the same reason, and the distinction is kept in each
* adapter's own note rather than blurred here:
*
* - **zellij has no cross-container move at all.** Read off the pinned 0.45.0 binary's own command
*   inventory, not a docs page: `zellij action move-pane [-p <id>] [DIRECTION]` rotates a pane
*   WITHIN its tab, and no verb in `zellij action --help` names a destination tab or session.
* - **cmux has two container moves and neither is this one.** `move-surface --surface <s> --pane <p>`
*   moves a surface into another PANE CONTAINER, where it lands as a tab ordered by
*   `--before`/`--after`/`--index` — never beside a named pane on a named side; `split-off` /
*   `drag-surface-to-split --surface <s> <left|right|up|down>` splits a surface off inside its OWN
*   pane and takes no destination at all. cmux HAS moves; it has no destination this member can
*   render. (Source-read at `ae18c88`, never driven — see #128.)
* - **otty documents no move verb a program can drive.** Its CLI reference names `move` for the TAB
*   tier only, with no flag list anywhere in the 141-page corpus, and its pane relocation is
*   published as a mouse gesture ("drag a pane to the tab strip") and a right-click menu item. That
*   is `setPaneZoom`'s trap exactly.
*
* PORTABLE and exit-code-free by design, the exact mirror of `PaneZoomUnsupportedError`. The
* DECISION to refuse is the library's, made inside each adapter's `movePane` — the one place that
* sees the backend. How the refusal SURFACES (the exit code, the fix hint, the exact sentence) is
* the caller's.
*/
var PaneMoveUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot move a pane`);
		this.backend = backend;
		this.name = "PaneMoveUnsupportedError";
	}
};
/**
* A break-out asked of a backend that cannot promote a pane into a space of its own. Separate from
* `PaneMoveUnsupportedError` because the capabilities are separate — see the module note.
*
* Its two refusers, again for different reasons:
*
* - **zellij**, whose 0.45.0 command inventory carries no break verb under any spelling.
* - **otty**, whose only documented break-out is the GUI ("Move Tab to New Window" in the right-click
*   menu, and tearing a pane off by dragging it outside the window).
*/
var PaneBreakUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot break a pane out`);
		this.backend = backend;
		this.name = "PaneBreakUnsupportedError";
	}
};
/**
* Refuse a `movePane` on the backend named — the single spelling of the refusal, called by every
* adapter that lacks the capability so they cannot drift into three different messages.
*
* Takes the NAME rather than the adapter, for `refusePaneZoom`'s reason: it is called from inside an
* adapter method while the adapter object is still being constructed on some backends, and the name
* is the only thing the error carries anyway.
*/
function refusePaneMove(backend) {
	throw new PaneMoveUnsupportedError(backend);
}
/** Refuse a `breakPane` on the backend named — `refusePaneMove`'s twin, one member over. */
function refusePaneBreak(backend) {
	throw new PaneBreakUnsupportedError(backend);
}
/**
* The seam's own precondition on a wait pattern: EXACTLY ONE of `match`/`regex`, and a `regex` that
* compiles.
*
* Enforced here, at the seam, rather than per adapter, for `assertRatioInRange`'s reason — it is a
* universal property of what a wait pattern IS, true on every backend, not a per-backend policy. Both
* halves matter for portability in different ways: the one-of rule is refusable by herdr's CLI and by
* nothing at all on a polling backend, so leaving it to the backend would make the same call fail on
* one and silently pick a winner on another; and compiling the source turns a MALFORMED pattern into
* the same loud failure everywhere, instead of a herdr refusal on one backend and a poll that throws
* on its first read somewhere else.
*
* What it deliberately does NOT check is dialect: a pattern using ECMAScript-only syntax compiles here
* and is then herdr's own to accept or refuse (see `MuxWaitOptions.regex`). Validating against the
* intersection of two regex engines would mean shipping a third one.
*/
function assertWaitPattern(opts) {
	const hasMatch = opts.match != null;
	const hasRegex = opts.regex != null;
	if (hasMatch && hasRegex) throw new Error("wait pattern must be one of match or regex — got both");
	if (!hasMatch && !hasRegex) throw new Error("wait pattern must be one of match or regex — got neither");
	if (opts.match != null && opts.match === "") throw new Error("wait pattern match must not be empty");
	if (opts.regex != null) try {
		new RegExp(opts.regex);
	} catch (err) {
		throw new Error(`wait pattern regex is not a valid expression: ${opts.regex} — ${err.message}`);
	}
}
/**
* Whether `output` satisfies the pattern, and the single line to point at when it does.
*
* The match runs against the WHOLE snapshot, not line by line, so a regex that spans a newline still
* hits — that is why `matchedLine` is derived separately and left absent when no single line carries
* the match on its own. Pure, so the tricky half is testable with no multiplexer at all, exactly as
* `template-capture`'s geometry derivation is.
*/
function matchWaitPattern(output, opts) {
	assertWaitPattern(opts);
	const hit = (text) => opts.match != null ? text.includes(opts.match) : new RegExp(opts.regex).test(text);
	if (!hit(output)) return {
		matched: false,
		output
	};
	const line = output.split("\n").find(hit);
	return {
		matched: true,
		output,
		...line != null ? { matchedLine: line } : {}
	};
}
/**
* `waitForOutput` for a backend with NO native wait — poll its own `read` until the pattern matches or
* the deadline passes. tmux, WezTerm and Zellij all route their seam method straight through here, so
* the three share one cadence, one deadline rule and one liveness rule rather than three copies that
* can drift; herdr overrides it with its native primitive.
*
* **Reads first, sleeps second.** The snapshot on screen when the call arrives is searched before any
* sleeping, so a pattern already printed returns immediately — the seam's stated "existing output
* counts" rule, and the same order herdr's native wait documents for itself.
*
* **A gone pane throws instead of timing out**, which is `nudge`'s rule for the same reason: a dead
* pane and a quiet one both read back empty, so without the liveness probe every dead peer would be
* reported as a timeout — a shape the caller reads as "still working" — and the real cause would be
* buried. Probed BEFORE the first read (so a pane that was already gone fails at once rather than
* after the full timeout) and again after the deadline (so a pane that died mid-wait is not reported as
* one that merely stayed quiet). Never probed per poll: that would double every backend's query load
* for a fact that only changes the verdict at the end.
*/
async function pollForOutput(adapter, exec, target, opts) {
	assertWaitPattern(opts);
	const pollMs = opts.pollMs ?? 150;
	const now = opts.now ?? (() => Date.now());
	const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const readOpts = opts.lines != null ? { lines: opts.lines } : void 0;
	assertPaneLive(adapter, exec, target);
	const deadline = now() + opts.timeoutMs;
	let output = "";
	for (;;) {
		output = adapter.read(exec, target, readOpts).text;
		const result = matchWaitPattern(output, opts);
		if (result.matched) return result;
		if (now() >= deadline) break;
		await sleep(pollMs);
	}
	assertPaneLive(adapter, exec, target);
	return {
		matched: false,
		output
	};
}
/** The liveness probe both ends of a poll share, throwing `nudge`'s named failure rather than letting a
* dead pane be reported as a quiet one. */
function assertPaneLive(adapter, exec, target) {
	if (!adapter.paneExists(exec, target)) throw new Error(`wait failed: pane ${target.id} no longer exists — the pane is gone, not quiet.`);
}
// src/zoom.ts
/**
* The pane-zoom refusal — `setPaneZoom`'s answer on a backend that cannot render an absolute zoom
* (cmux, otty).
*
* Its own module rather than a member of `mux.ts` for the reason every other seam refusal is:
* `mux.ts` is the CONTRACT and carries no runtime value, so putting the one class the contract's
* refusal needs there would make every consumer of the types import a value too. It rides the `.`
* barrel beside `floating.ts` and `resize.ts` because the verb it refuses is core pane control, on
* the surface everybody gets.
*/
/**
* A zoom asked of a backend that cannot render one. A refusal, never a substitution: the nearest
* thing an incapable backend could do is resize the pane to fill its region, which permanently
* resizes the siblings and leaves no state to restore — so the caller would get back a pane that
* satisfies "big" and violates everything else they assumed. There is no truthful degrade, so there
* is no degrade.
*
* The two refusers do NOT refuse for the same reason, and the distinction is kept in each adapter's
* own note rather than blurred here:
*
* - **cmux has no pane-zoom verb at all.** Read from cmux's Swift source at HEAD `ae18c88`, not from
*   a live binary: no zoom/maximize verb in `CLI/cmux.swift` or `CMUXCLI+CommandSuggestions.swift`,
*   and the control socket's nine pane methods (`pane.break` `pane.create` `pane.focus` `pane.join`
*   `pane.last` `pane.list` `pane.resize` `pane.surfaces` `pane.swap`) carry no `pane.zoom`. The
*   capability exists only as a GUI keybinding (`ShortcutAction.toggleSplitZoom`, ⌘⇧↩), which is
*   exactly why `isPaneZoomed` answers `undefined` there rather than `false`. Its tmux-compat
*   `resize-pane` shim is the trap this refusal exists to avoid: `-Z` is not in its `boolFlags`, an
*   unrecognized short flag is pushed into `positional` rather than erroring, and the resize dispatch
*   has no final `else` — so `cmux resize-pane -Z -t <pane>` resolves the pane, does nothing, and
*   exits 0. Upstream PR #353 would add the verb and is still unmerged.
* - **otty has the verb and does not document how to drive it.** `otty pane zoom` is named once on
*   docs.otty.sh/reference/cli ("Panes additionally have `split`…, `zoom`, `resize`, …") with no flag
*   list, no example, and no `--on`/`--off`/`--toggle` anywhere on the page; its sibling verbs
*   `split` and `resize` DO get their flags spelled out in that same sentence. Nothing in the docs
*   reports zoom state back either, so neither half of an absolute set can be rendered: not the
*   write, whose vocabulary is unknown, and not the read the write would have to be guarded by. A
*   blind toggle is precisely what `setPaneZoom` refuses to be. One `otty pane zoom --help` on a
*   machine with otty settles it — see issue #128 for the missing real-boundary suite.
*
* PORTABLE and exit-code-free by design, the exact mirror of `FloatingPanesUnsupportedError` and
* `PaneResizeUnsupportedError`. The DECISION to refuse is the library's, made inside each adapter's
* `setPaneZoom` — the one place that sees the backend. How the refusal SURFACES (the exit code, the
* fix hint, the exact sentence) is the caller's. `backend` names the backend so a caller composes the
* message without re-deriving it; the terse `message` is a factual log line.
*/
var PaneZoomUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot zoom a pane`);
		this.backend = backend;
		this.name = "PaneZoomUnsupportedError";
	}
};
/**
* Refuse a `setPaneZoom` on the backend named — the single spelling of the refusal, called by every
* adapter that lacks the capability so the two cannot drift into two different messages.
*
* Takes the NAME rather than the adapter, for `refuseFloatingPane`'s reason: it is called from inside
* an adapter method while the adapter object is still being constructed on some backends, and the
* name is the only thing the error carries anyway.
*/
function refusePaneZoom(backend) {
	throw new PaneZoomUnsupportedError(backend);
}
// src/mux.cmux.ts
/**
* cmux backend — detected via `$CMUX_WORKSPACE_ID`. Drives cmux's CLI through `cmux <verb> …`
* (https://cmux.com/docs/api), the same synchronous-CLI shape tmux, herdr, wezterm, and zellij
* already give `Exec`.
*
* cmux is a Ghostty-based macOS terminal with vertical tabs and notifications for AI coding agents.
* Its hierarchy is Window → Workspace → Pane → Surface. A **Surface** is the terminal unit (a tab
* within a pane), which maps to cyber-mux's `LivePane`. The env variable `$CMUX_SURFACE_ID` carries
* the caller's surface identity — analogous to `$TMUX_PANE` or `$WEZTERM_PANE`.
*
* Probed from cmux's own Swift source (`manaflow-ai/cmux`, read at commit `71eb616d`) — the CLI's
* argument parser (`CLI/cmux.swift`), its own verb inventory
* (`CLI/CMUXCLI+CommandSuggestions.swift`), the server-side payload builders under
* `Packages/macOS/CmuxControlSocket/`, and `docs/cli-contract.md`. cmux is not installed in this
* sandbox (it is macOS-GUI-only), so nothing here carries the "verified against a live binary"
* claim `mux.tmux.ts`/`mux.herdr.ts` make; it makes the same honest disclaimer `mux.wezterm.ts` and
* `mux.zellij.ts` do, and issue #128 tracks the missing real-boundary suite that would settle it.
* A source read is materially stronger than the docs read this file used to rest on, and it is
* still not a verification.
*
* Prefer the source over https://cmux.com/docs/api when they disagree: that page documents 27 of
* cmux's 162 top-level commands and never claimed to be an inventory, so absence from it is not
* evidence a verb does not exist. That misreading is what issue #132 was originally filed on.
*
* Real capability shape that fell out of the probe:
*
* - **Surface is the terminal unit, not Pane.** cmux's "pane" holds multiple "surfaces" (tabs). The
*   terminal a command runs in is a surface, so `CMUX_SURFACE_ID` is the self-identity env var and
*   `LivePane.id` carries a surface id. `--at tab` maps to `cmux new-surface` (a new tab in the
*   current pane); `--at pane:*` maps to `cmux new-pane` (a split, which creates a pane with one
*   surface).
* - **Workspace is a real tier.** `cmux workspace create` creates a genuinely separate workspace,
*   reported as `OpenedPane.workspace`.
* - **And there is a real tier ABOVE it.** `workspace-group` groups multiple top-level WORKSPACES into
*   a named, collapsible sidebar section. This is the tier `MuxOpenOptions.workspaceGroup` targets, and
*   it is why `group` is NOT the no-op this header used to justify: the old reasoning ("cmux's workspace
*   tier already groups every surface in it, so there is nothing to add") is sound for Pane → Surface
*   and simply does not reach the tier the flag is about. See `group` for the mapping.
* - **Grouping OPENS a workspace, once per group id.** `workspace-group create` always mints a brand-new
*   ANCHOR workspace for the group, so the first `group` call for a given id adds a visible workspace to
*   the user's sidebar that the caller did not ask for. That is a real deviation from the seam's "as
*   read-only in its side effects as `rename`, it opens nothing", declared here rather than hidden: the
*   alternative was the silent drop this replaced, and cmux offers no membership-only create. It does
*   NOT steal focus (`selectAnchor: false`), and later calls for the same id open nothing.
* - **Env is native at the WORKSPACE tier only, and is not adopted yet.** `workspace create` takes
*   `--env KEY=VALUE` (repeatable) and `--env-file <path>` (`cmux.swift:10429`,
*   `parseWorkspaceEnvOptions`), and `docs/cli-contract.md` says that env is inherited by every pane,
*   surface and split created later in the workspace. `new-surface` and `new-pane` take no env flag
*   at all. This header used to claim "no `--env` on any route", which was wrong. Every route still
*   rides the `envFallback` compensation (an `env K=V` prefix on the launch command, or a stderr
*   warning when there is no command to ride): swapping a WORKING compensation for a native flag
*   changes behavior on source-only evidence, which is the half of issue #132 held for someone with
*   a Mac. The false claim is corrected here; the capability stays unclaimed until it is verified.
* - **Splits CANNOT be sized.** `new-pane` accepts only `--type --direction --url --profile
*   --placement --focus --workspace --window` (`cmux.swift:7263-7291`) — there is no `--size`, and it
*   validates no unknown flag, so the `--size` this adapter used to send was accepted and ignored.
*   The only sizing verb is `resize-pane`, which is cell-based rather than fractional and so cannot
*   render a `ratio` either. `canSizeSplits` is therefore omitted, zellij's answer exactly, and a
*   `ratio` is dropped to cmux's own even split.
* - **`new-pane` takes no `--cwd` either** — the same silent ignore, and the asymmetry is real:
*   `new-surface` DOES take `--cwd` (an alias of `--working-directory`, run through `resolvePath`,
*   `cmux.swift:7299`) and so does `workspace create`, so only the `pane:*` route loses it. Dropping
*   the flag alone would open the split in the wrong directory silently, so the route compensates the
*   way `envFallback` does: a `cd <dir>` that rides the launch command, or is sent alone when there is
*   none. That is a shell-level cd, not a native cwd — it lands in the surface's shell history, and it
*   only means anything in a shell surface.
* - **The listing verb is `list-panels`, not `list-panes`.** `list-panes` (`pane.list`) reports PANES
*   — `{"panes":[…]}`, one row per geometric container, carrying surface ids as flat arrays and no
*   title. `list-panels` (`surface.list`) reports SURFACES — `{"surfaces":[…]}` with per-row `ref`,
*   `title`, `type`, `focused`, `pane_ref`, `selected_in_pane` (`ControlCommandCoordinator+Surface.swift:150-186`)
*   — which is the tier `LivePane` maps to here. Note the key names: the id is `ref` (`surface_ref` is
*   the spelling in CREATION payloads, not list rows) and focus is `focused`, not `is_focused`.
* - **No live cwd anywhere in the listing.** The nearest field is `requested_working_directory`, on
*   terminal surfaces only, and it is the directory requested at CREATION — reporting it as
*   `LivePane.cwd` would become a quiet lie the moment the user `cd`s. So `cwd` is absent from a cmux
*   pane listing, and the `lookup-listing-reports-cwd` scenario no longer carries a cmux row.
* - **`new-pane` has no split-TARGET flag.** It splits the focused pane (or the biggest space); the
*   `--workspace` flag specifies which workspace, but not which pane within it. So `from` — which
*   pane a `pane:*` split lands beside — is honored by FOCUSING that surface first, the sole way to
*   choose the split target. That is a real focus move, and the honest cost of getting the RIGHT
*   pane split.
* - **No pane zoom at any CLI or socket layer.** cmux binds "Toggle Pane Zoom" to ⌘⇧↩ in the GUI and
*   exposes it nowhere a program can reach: no zoom verb in the CLI, no `pane.zoom` among the socket's
*   nine pane methods, and no zoom field in the pane listing. `setPaneZoom` refuses BY NAME and
*   `isPaneZoomed` answers `undefined` (never `false` — the user can zoom by hand). The tmux-compat
*   `resize-pane -Z` is the trap: it parses, does nothing, and exits 0. See `setPaneZoom`.
* - **No pane geometry adapter.** Neither `list-panes` nor `list-panels` reports position, so `regions`
*   (`describeRegion`/`describeWorkspace`) is not implementable. `template save` refuses on cmux by
*   naming the backend, the same optional-absence it handles for wezterm.
* - **No git-worktree concept in the CLI.** No `worktree` subcommand, so — like tmux, wezterm, and
*   zellij — this backend never binds a worktree to a workspace; callers fall back to plain git plus
*   `open()`.
* - **Naming is a TAB rename, and cmux's tab IS its surface.** `rename-surface` and `rename-pane`,
*   which this adapter used to run, appear nowhere in cmux — not in the dispatch, not in the help
*   text, not in `topLevelCommandNames`. The real verb is `rename-tab --surface <id> --title <text>`
*   (`cmux.swift:6985` → `runRenameTab` `:11541`), a documented alias for `tab-action --action
*   rename`, whose `--surface` is itself an alias for `--tab` and which accepts a `tab:<n>` or
*   `surface:<n>` handle. **No pane rename exists at any layer** — the only rename verbs cmux has are
*   `rename-tab`, `rename-window`, `rename-workspace`, and the socket API has no `pane.rename`,
*   because a cmux pane is a geometric container with no name to set. So the `pane` tier retargets
*   the pane's surface rather than refusing; see `rename`.
* - **A workspace is created by `workspace create`, not `new-workspace`.** Both reach the same
*   `workspace.create` method, but `new-workspace` hardcodes `honorJSONOutput: false`
*   (`cmux.swift:7155`) and the JSON print is gated on it (`:10491`), so `cmux --json new-workspace`
*   prints the human line `OK workspace:3` and never JSON — the adapter parsed `{}` out of it and
*   threw on every call. The namespaced `workspace create` (`:11166`) honors `--json` and answers
*   `{window_*, workspace_*, surface_*}` (`TerminalController+WorkspaceCreate.swift:156-198`). It also
*   takes `--name`, so a workspace is NAMED AT BIRTH here rather than renamed afterwards.
*   The payload carries **no `pane_ref`**, so a workspace open reports its own surface as
*   `OpenedPane.tab` — which `group`'s lookup resolves, since it accepts either handle kind.
* - **Closing an explicit surface needs its workspace.** With `--surface` given, `close-surface`
*   resolves the surface *within* a workspace and throws "close-surface requires --workspace or
*   --window with explicit --surface" when it has neither (`cmux.swift:7360-7377`). It falls back to
*   `$CMUX_WORKSPACE_ID` first (`:7351`), so the flagless form this adapter used to send works
*   whenever the caller is itself inside cmux — and fails for a library caller with no cmux env, and
*   resolves against the WRONG workspace for a surface outside the caller's own. `teardown` now names
*   the workspace whenever the adapter is bound to one.
*/
function createCmuxAdapter(deps) {
	const adapter = {
		name: "cmux",
		/**
		* `canBreakPanes` alone, and the split between the two flags is cmux's whole contribution to the
		* shape of this member: it HAS a break-out (`break-pane` → `pane.break`, which detaches a surface
		* into its own workspace) and has nothing that puts a surface beside a NAMED pane on a NAMED
		* side, so `canMovePanes` is omitted and `movePane` refuses by name. One `canRelocatePanes` would
		* have had to answer `false` here and throw away the half cmux really does.
		*
		* Declared on a SOURCE read at `ae18c88`, never on a live drive — the caveat every capability in
		* this file carries, and the reason it is stated here rather than assumed from the pattern the
		* other adapters set, where these flags are backed by a driven binary.
		*/
		canBreakPanes: true,
		/**
		* `false`, and cmux needs BOTH halves to be true to say otherwise. No creating verb documents a
		* suppress-focus flag, so a new pane activates; and `new-pane` has no split-TARGET flag, so
		* `from` is honored by focusing that surface first (see the header and `open` below) — a focus
		* move made before the open even runs. Suppressing only one would still move the user, which
		* the seam's own wording rules out.
		*
		* Read off cmux's documented CLI, NOT verified against a live binary — no cmux on the machine
		* this was written on, matching the rest of this header.
		*/
		/**
		* `'restored'`. The old `false` rested on two claims and only one of them survived: "no creating
		* verb documents a suppress-focus flag" is wrong — every creating verb takes `--focus
		* <true|false>` and `applyFocusOption` defaults it to FALSE (issue #167, read from cmux's Swift
		* source, never driven) — while "`new-pane` has no split-TARGET flag, so `from` is honored by
		* focusing that surface first" still holds, and that move happens before the open even runs.
		*
		* So this cannot be `'preserved'` on the `from` path whatever `--focus` does, and issue #152
		* asked the question that resolves it: undo the move. The restore is what this declaration
		* promises, and it is correct under BOTH readings of the unverified flag — if the new pane does
		* not take focus, re-focusing the caller's own surface is a no-op; if it does, it is the fix.
		*
		* The `--focus false` flag itself is deliberately NOT passed here. That is #167's change, it
		* needs a Mac to confirm, and passing an unverified flag would trade a behavior that is right
		* either way for one that depends on being right about the source read.
		*
		* SOURCE-READ, not live: cmux is macOS-GUI-only and `live-backends` cannot exercise it (#128).
		*/
		focusOnOpen: "restored",
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "pane:float") refuseFloatingPane(adapter.name);
			return restoringFocus({
				read: () => soleFocusedPane(listCmuxSurfaces(exec), (r) => r.focused, (r) => r.id),
				restore: (pane) => adapter.focus(exec, { id: pane })
			}, () => {
				if (at === "workspace") {
					const args = [
						"--json",
						"workspace",
						"create"
					];
					if (opts.cwd) args.push("--cwd", opts.cwd);
					if (opts.label) args.push("--name", opts.label);
					const out = exec("cmux", args);
					if (!out) throw new Error(withReason(exec, "cmux workspace create failed"));
					const parsed = parseCmuxOutput(out);
					if (!parsed.workspace_ref) throw new Error("cmux workspace create did not report the workspace ref");
					const surfaceId = parsed.surface_ref;
					if (!surfaceId) throw new Error("cmux workspace create did not report the initial surface ref");
					const opened = openedSurface(surfaceId, parsed.pane_ref, parsed.workspace_ref);
					if (opts.workspaceGroup != null) adapter.group(exec, { id: opened.tab }, opts.workspaceGroup);
					runLaunch$3(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (at === "tab") {
					const args = ["--json", "new-surface"];
					if (opts.within) args.push("--pane", opts.within);
					if (opts.cwd) args.push("--cwd", opts.cwd);
					const out = exec("cmux", args);
					if (!out) throw new Error(withReason(exec, "cmux new-surface failed"));
					const parsed = parseCmuxOutput(out);
					const surfaceId = parsed.surface_ref;
					if (!surfaceId) throw new Error("cmux new-surface did not report the surface ref");
					const opened = openedSurface(surfaceId, parsed.pane_ref, deps.workspace);
					if (opts.label) adapter.rename(exec, opened, "tab", opts.label);
					runLaunch$3(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (opts.from) adapter.focus(exec, opts.from);
				const out = exec("cmux", [
					"--json",
					"new-pane",
					"--direction",
					at === "pane:down" ? "down" : "right"
				]);
				if (!out) throw new Error(withReason(exec, "cmux new-pane failed"));
				const parsed = parseCmuxOutput(out);
				const surfaceId = parsed.surface_ref;
				if (!surfaceId) throw new Error("cmux new-pane did not report the surface ref");
				const opened = openedSurface(surfaceId, parsed.pane_ref, deps.workspace);
				if (opts.label) adapter.rename(exec, opened, "pane", opts.label);
				runLaunch$3(adapter, exec, opened, opts.env, opts.launch, opts.cwd);
				return opened;
			});
		},
		/**
		* One command for BOTH tiers, because cmux has one nameable space here: the surface.
		*
		* `rename-surface`/`rename-pane`, which this used to run, do not exist — no dispatch, no help
		* text, no entry in the CLI's own verb inventory. `rename-tab` is the real verb, and cmux's tab
		* IS its surface (`--surface` is a documented alias for `--tab`, and `$CMUX_TAB_ID` aliases
		* `$CMUX_SURFACE_ID`). The `pane` tier retargets rather than refusing, per the seam's rule that
		* `rename` is REQUIRED: a cmux pane is a geometric container with no name at any layer, so the
		* truthful realization of "name this pane" is to name the surface the user actually reads.
		*
		* `target.id` may be either handle kind and this never parses one to find out — the seam addresses
		* the `tab` tier by `OpenedPane.tab`, which is a pane ref on a split and a surface ref on a
		* workspace open, and under `--id-format uuids` neither kind is distinguishable by shape anyway.
		* `resolveSurface` answers with the listing instead, which costs the one extra exec that buys a
		* rename that works on both.
		*/
		rename(exec, target, _tier, name) {
			const surface = resolveSurface(exec, target.id);
			if (!surface) throw new Error(withReason(exec, `cmux could not resolve a surface to rename for ${target.id}`));
			exec("cmux", [
				"rename-tab",
				"--surface",
				surface,
				"--title",
				name
			]);
		},
		group(exec, target, group) {
			const workspace = paneToWorkspace(exec, target.id);
			if (!workspace) throw new Error(withReason(exec, `cmux could not resolve the workspace holding ${target.id}`));
			const out = exec("cmux", [
				"--json",
				"workspace-group",
				"create",
				"--name",
				group,
				"--idempotency-key",
				group
			]);
			if (!out) throw new Error(withReason(exec, "cmux workspace-group create failed"));
			const groupRef = parseGroupRef(out);
			if (!groupRef) throw new Error("cmux workspace-group create did not report the group ref");
			exec("cmux", [
				"workspace-group",
				"add",
				"--group",
				groupRef,
				"--workspace",
				workspace
			]);
		},
		sendText(exec, target, text) {
			exec("cmux", [
				"send",
				"--surface",
				target.id,
				text
			]);
		},
		sendKeys(exec, target, keys) {
			for (const key of keys) exec("cmux", [
				"send-key",
				"--surface",
				target.id,
				toCmuxKey(key)
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			adapter.sendText(exec, target, text);
			adapter.sendKeys(exec, target, ["Enter"]);
		},
		read(exec, target, opts) {
			const args = [
				"read-screen",
				"--surface",
				target.id
			];
			if (opts?.lines != null) args.push("--lines", String(opts.lines));
			return { text: exec("cmux", args) ?? "" };
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			exec("cmux", [
				"focus-panel",
				"--panel",
				target.id
			]);
		},
		teardown(exec, target) {
			const args = [
				"close-surface",
				"--surface",
				target.id
			];
			if (deps.workspace) args.push("--workspace", deps.workspace);
			exec("cmux", args);
		},
		paneExists(exec, target) {
			return listCmuxSurfaces(exec).some((s) => s.id === target.id);
		},
		isPaneFocused(exec, target) {
			const found = listCmuxSurfaces(exec).find((s) => s.id === target.id);
			if (!found) return void 0;
			return typeof found.focused === "boolean" ? found.focused : void 0;
		},
		/**
		* REFUSED BY NAME — cmux has no pane-zoom verb, so there is nothing to drive and nothing
		* truthful to substitute. No `canZoomPanes` above is the declaration; this is the enforcement,
		* the same pairing `'pane:float'` uses.
		*
		* Read from cmux's Swift source at HEAD `ae18c88`, NOT from a live binary, which is this whole
		* file's standing disclaimer — but the read here is exhaustive rather than a failure to find
		* something. A case-insensitive scan of `CLI/` for `zoom|maximi[sz]e|fullscreen` returns only
		* `cmux canvas zoom` (viewport magnification) and `cmux browser zoom` (web page zoom); the flat
		* verb table in `CMUXCLI+CommandSuggestions.swift` carries thirteen `*-pane` verbs and no zoom;
		* and the control socket's pane methods are exactly nine (`pane.break` `pane.create`
		* `pane.focus` `pane.join` `pane.last` `pane.list` `pane.resize` `pane.surfaces` `pane.swap`),
		* with no `pane.zoom` at any layer. The capability exists only as a GUI keybinding
		* (`ShortcutAction.toggleSplitZoom`, ⌘⇧↩) and a command-palette entry, neither of which the
		* socket exposes. Upstream issue #351 asked for the CLI verb and was closed on the keybinding
		* alone; PR #353, which would add it, is still unmerged, and issue #2100 is still open.
		*
		* **Emulating it through the tmux-compat shim is the specific trap this refusal exists for.**
		* `cmux resize-pane -Z -t <pane>` looks like it should work and is a SILENT NO-OP: `-Z` is not
		* in that verb's `boolFlags`, `parseTmuxArguments` pushes an unrecognized short flag into
		* `positional` rather than erroring, and the resize dispatch chain has no final `else`. So it
		* resolves the pane, does nothing, and exits 0 — a green that zoomed nothing. Refusing by name
		* is the only answer that tells the caller the truth.
		*/
		setPaneZoom() {
			refusePaneZoom("cmux");
		},
		/**
		* `undefined` — cmux cannot be ASKED, which is not the same as "not zoomed", and the difference
		* is real here rather than pedantic: a user can zoom a pane with ⌘⇧↩ this instant and no cmux
		* CLI or socket call would report it. `paneListPayload` emits `id ref index focused surface_ids
		* surface_refs selected_surface_id selected_surface_ref surface_count pixel_frame columns rows
		* cell_width_px cell_height_px cell_width_points cell_height_points dock_scope` and no zoom key;
		* `window_zoomed_flag` appears nowhere in the CLI or socket sources (its only hits are
		* `RemoteTmuxWindowMirror*`, where cmux CONSUMES a remote tmux server's zoom state as a tmux
		* client rather than exposing its own).
		*
		* So this answers `undefined` on every surface, `isPaneFocused`'s wezterm shape — never `false`,
		* which would be a confident lie about a pane the user has zoomed by hand. Contrast
		* `LivePane.floating`, which IS `false` by construction on the backends that cannot float,
		* because those backends genuinely have only tiled panes.
		*/
		isPaneZoomed() {},
		/**
		* Refused BY NAME, and NOT because cmux cannot move a pane — it has two container moves, and
		* neither one takes this member's destination.
		*
		* - `move-surface --surface <s> --pane <p>` moves a surface into another PANE CONTAINER, where it
		*   lands as one of that container's TABS, ordered by `--before`/`--after`/`--index`. There is no
		*   side, because nothing is split: the destination pane keeps its geometry and gains a tab.
		* - `split-off` / `drag-surface-to-split --surface <s> <left|right|up|down>` DOES split, and takes
		*   no destination at all — it splits the surface off inside its own pane, wherever that is.
		*
		* So "beside pane X, on side S" is the one thing cmux's move verbs cannot spell between them.
		* Substituting either would satisfy the caller's id and violate the placement they asked for,
		* which is the trade `MuxAdapter.movePane` refuses. Read from cmux's Swift source at HEAD
		* `ae18c88` (`CLI/cmux.swift`, `CLI/CMUXCLI+MoveTabToNewWorkspace.swift`), never driven — the
		* standing caveat this whole header carries.
		*
		* RECHECK TRIGGER: a cmux verb that names a destination surface AND a split direction. #128 is
		* the missing real-boundary suite.
		*/
		movePane() {
			refusePaneMove("cmux");
		},
		/**
		* `break-pane --surface <id> --focus false` → the socket's `pane.break`, which detaches a surface
		* into a NEW WORKSPACE (`sourceWorkspace.detachSurface(...)` then
		* `tabManager.addWorkspace(fromDetachedSurface:)`, with rollback on failure) and answers
		* `{window_*, workspace_*, pane_*, surface_*}` — every id this member needs.
		*
		* **`at` collapses UPWARD here, the mirror of tmux's downward collapse, and the seam's own
		* `open` already makes both kinds.** A cmux surface IS a tab, so there is no "give this surface
		* its own tab" to ask for; `pane.break` is the only break cmux has, and it always lands the
		* surface alone in a fresh workspace — which satisfies `'tab'` by over-delivering rather than by
		* failing. The returned `OpenedPane` reports the new workspace, so a caller that asked for a tab
		* sees exactly where it landed rather than being told a comfortable lie.
		*
		* `--surface` is passed ALWAYS and that is load-bearing: with neither `--pane` nor `--surface`,
		* `pane.break` breaks out the FOCUSED surface — a silent wrong-pane break for any library caller
		* whose focus is not where it thinks. `--workspace` is the SOURCE context (it is what `--surface`
		* is resolved within, not a destination), so it rides only when this adapter is bound to one,
		* exactly as `teardown` sends it.
		*
		* `--focus false` is explicit even though cmux's own default is `false`: `runTmuxCompatCommand`
		* validates no unknown flag, so nothing here would report a typo, and the explicit value is what
		* makes the intent auditable.
		*
		* Read from cmux's Swift source at `ae18c88` — the CLI dispatch (`cmux.swift:27398`), the
		* coordinator (`ControlCommandCoordinator+Pane.swift`, the `.broken` case) and the app path —
		* and NEVER DRIVEN, like every other cmux member. That is why `canBreakPanes` is declared on a
		* source read and says so, rather than on the live evidence the other four capable backends
		* carry.
		*/
		breakPane(exec, target, at) {
			const args = [
				"--json",
				"break-pane",
				"--surface",
				target.id,
				"--focus",
				"false"
			];
			if (deps.workspace) args.push("--workspace", deps.workspace);
			const out = exec("cmux", args);
			if (!out) throw new Error(withReason(exec, `cmux could not break out surface ${target.id} into its own ${at}`));
			const parsed = parseCmuxOutput(out);
			if (!parsed.surface_ref) throw new Error("cmux break-pane did not report the surface ref");
			return openedSurface(parsed.surface_ref, parsed.pane_ref, parsed.workspace_ref);
		},
		listPanes(exec) {
			return listCmuxSurfaces(exec).map((s) => {
				const pane = {
					id: s.id,
					mux: "cmux",
					floating: false
				};
				if (s.title) pane.label = s.title;
				return pane;
			});
		}
	};
	return withJumpHistory(adapter);
}
createCmuxAdapter({});
function parseCmuxOutput(out) {
	try {
		return JSON.parse(out);
	} catch {
		return {};
	}
}
/**
* The group ref `workspace-group create` reports, out of its `{ group, created }` envelope.
*
* `ref` first because cmux's DEFAULT `--id-format` is `refs`, which strips `id` from any object that
* carries a sibling `ref` — so under the plain `--json` this adapter sends, `workspace_group:N` is the
* only id present. `id` is read as a fallback rather than ignored: it is what an `--id-format uuids`
* or `both` response carries, and `workspace-group add --group` accepts either spelling.
*/
function parseGroupRef(out) {
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!parsed || typeof parsed !== "object") return void 0;
	const group = parsed.group;
	return group?.ref ?? group?.id;
}
/**
* The workspace holding a pane — the lookup `group` needs and no other member does.
*
* `cmux identify` cannot answer this. Its `--surface` flag does not DERIVE a workspace: the workspace
* comes from `--workspace` or `$CMUX_WORKSPACE_ID`, and `--surface` is only validated against it, so
* for a space outside the caller's own workspace `identify` reports `"caller": null` and exits 0 — a
* silent wrong answer, which is the one thing a lookup must never give. `list-panes` does not report
* an owning workspace either; it takes one as an input FILTER.
*
* So this goes through `rpc`, cmux's documented raw-socket verb (`docs/cli-contract.md`, which carries
* a worked `surface_id` example): `surface.list` resolves its target workspace FROM a `pane_id` or
* `surface_id` when given no workspace, and echoes it at the top level of the response. The
* first-class alternative is a sweep — `workspace list`, then `list-panels --workspace` per row — which
* is what cmux itself does internally, at one round trip per workspace instead of one total.
*
* `rpc` skips the id-format pass unless asked, so the response carries BOTH `workspace_ref` and
* `workspace_id`; the ref is preferred for the reason `parseGroupRef` prefers it.
*
* **The tab id is not always a PANE, and the answer is verified rather than assumed.** `group` takes a
* TAB id, which on this backend is a pane ref for a split (`pane.create` reports `pane_ref`) and a
* SURFACE ref for a workspace open (`workspace.create` reports no pane, so `openedSurface` falls back
* to the surface). The coordinator resolves a `kind:N` selector through a handle registry that is
* keyed by the ref STRING and not by kind, so a surface handle passed as `pane_id` resolves to a UUID
* that names no pane — and the routing then quietly falls back to the CALLER's own workspace, the
* silent wrong answer this lookup exists to avoid.
*
* So each attempt is checked against its own result: a correctly routed `surface.list` returns the
* workspace CONTAINING the handle, so its rows must carry that handle as a surface or as a pane. When
* they do not, the routing fell back and the answer is discarded; the surface spelling is tried next,
* and a second miss reports nothing rather than a workspace nobody asked about.
*
* Read off cmux's own Swift source, NOT verified against a live binary — see the header.
*/
function paneToWorkspace(exec, tabId) {
	return workspaceHolding(exec, { pane_id: tabId }, tabId) ?? workspaceHolding(exec, { surface_id: tabId }, tabId);
}
/** One `surface.list` routing attempt, kept only when its rows actually contain `tabId`. */
function workspaceHolding(exec, params, tabId) {
	const out = exec("cmux", [
		"rpc",
		"surface.list",
		JSON.stringify(params)
	]);
	if (!out) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!parsed || typeof parsed !== "object") return void 0;
	const shape = parsed;
	const workspace = shape.workspace_ref ?? shape.workspace_id;
	if (!workspace) return void 0;
	return (Array.isArray(shape.surfaces) ? shape.surfaces : []).some((row) => {
		if (!row || typeof row !== "object") return false;
		const item = row;
		return item.ref === tabId || item.id === tabId || item.pane_ref === tabId || item.pane_id === tabId;
	}) ? workspace : void 0;
}
/**
* Every surface in the caller's workspace — the one read `listPanes`, `paneExists`, `isPaneFocused`
* and `rename` all share.
*
* `list-panels` (`surface.list`), NOT `list-panes` (`pane.list`). The two verbs report different
* tiers and different shapes: `list-panes` answers `{"panes":[…]}`, one row per geometric container,
* carrying surface ids as flat arrays, no title and no focus per surface. This function used to read
* that verb and to require a top-level ARRAY of panes each holding an array of surface OBJECTS —
* a shape cmux never emits, so it returned `[]` for every real response and took all three members
* down with it: an always-empty listing, a `paneExists` that was always false, and an `isPaneFocused`
* that was always unknown.
*
* `ref` before `id` for the reason `parseGroupRef` gives: the default `--id-format refs` strips `id`
* from any object carrying a sibling `ref`, and `--id-format uuids` does the reverse, so reading both
* is what makes this work under either.
*/
function listCmuxSurfaces(exec) {
	const out = exec("cmux", ["--json", "list-panels"]);
	if (!out) return [];
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return [];
	}
	if (!parsed || typeof parsed !== "object") return [];
	const rows = parsed.surfaces;
	if (!Array.isArray(rows)) return [];
	const surfaces = [];
	for (const row of rows) {
		if (!row || typeof row !== "object") continue;
		const item = row;
		const id = item.ref ?? item.id;
		if (!id) continue;
		const surface = { id };
		if (item.title) surface.title = item.title;
		if (typeof item.focused === "boolean") surface.focused = item.focused;
		const pane = item.pane_ref ?? item.pane_id;
		if (pane) surface.pane = pane;
		if (item.selected_in_pane === true) surface.selected = true;
		surfaces.push(surface);
	}
	return surfaces;
}
/**
* The surface a `rename` names, given either a surface handle or a pane handle.
*
* A surface handle answers itself. A pane handle answers the surface that pane is SHOWING
* (`selected_in_pane`), falling back to its first — a pane with several tabs has no single name, and
* the one the user is looking at is the only defensible choice among them. Neither kind is parsed:
* the listing is what says which is which, so a UUID under `--id-format uuids` resolves exactly as a
* `surface:7` ref does.
*/
function resolveSurface(exec, id) {
	const surfaces = listCmuxSurfaces(exec);
	if (surfaces.some((s) => s.id === id)) return id;
	const inPane = surfaces.filter((s) => s.pane === id);
	if (inPane.length === 0) return void 0;
	return (inPane.find((s) => s.selected) ?? inPane[0])?.id;
}
function openedSurface(surfaceId, paneRef, workspace) {
	const opened = {
		id: surfaceId,
		tab: paneRef ?? surfaceId
	};
	if (workspace) opened.workspace = workspace;
	return opened;
}
/**
* Run the caller's launch command in the freshly opened surface, carrying whatever the route could
* not set natively.
*
* `cwd` is passed ONLY by the `pane:*` route, the one route with no `--cwd` flag to send. Both
* compensations — the env prefix and the `cd` — and the order they compose in are `launchFallback`'s
* (`env-fallback.ts`); this route hands it what it lost and submits what comes back. `mux.otty.ts`
* calls the same function for the same reason, which is why the rule lives there and not here.
*/
function runLaunch$3(adapter, exec, target, env, launch, cwd) {
	const fallback = launchFallback(env, launch, cwd);
	if (fallback.kind === "dropped") process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this cmux surface — cmux has no --env flag on new-pane/new-surface, and its workspace --env is not adopted yet
`);
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/**
* The core key vocabulary's cmux spelling. cmux uses lowercase key names: enter, tab, escape, etc.
*/
const CMUX_KEY_RENAMES = {
	Enter: "enter",
	Tab: "tab",
	Escape: "escape",
	Backspace: "backspace",
	Space: "space",
	Up: "up",
	Down: "down",
	Left: "left",
	Right: "right",
	"C-c": "ctrl+c"
};
function toCmuxKey(key) {
	return CMUX_KEY_RENAMES[key] ?? key.toLowerCase();
}
new Set("a an and are as at be by can do does for from has have how in into is it its of on or that the their this to what when which with without".split(" "));
/** The repository that holds the registry, its branch, and the folder of entries in it. */
const interfaceRegistry = {
	owner: "cyber-uni",
	repo: "cyber-agentkit",
	branch: "main",
	folder: "registry/interfaces"
};
interfaceRegistry.folder;
/** The web page of one registry folder. */
function registryFolderUrl(folder) {
	return `https://github.com/${interfaceRegistry.owner}/${interfaceRegistry.repo}/tree/${interfaceRegistry.branch}/${folder}`;
}
registryFolderUrl(interfaceRegistry.folder);
registryFolderUrl({
	folder: "registry/capabilities",
	noun: "capability reference",
	short: "capability reference",
	counted: ["system", "systems"],
	branch: "register-capabilities"
}.folder);
const harnessIds = [
	"claude-code",
	"cursor",
	"grok",
	"codex",
	"copilot-cli",
	"opencode",
	"kilo",
	"gemini-cli",
	"qwen-code",
	"vscode-copilot",
	"cline",
	"crush",
	"openhands",
	"augment"
];
[
	{
		extension: ".json",
		format: "json"
	},
	{
		extension: ".yaml",
		format: "yaml"
	},
	{
		extension: ".yml",
		format: "yaml"
	},
	{
		extension: ".toml",
		format: "toml"
	},
	{
		extension: ".txt",
		format: "txt"
	}
].map(({ extension }) => extension);
// ../../node_modules/.pnpm/cyber-agentkit@2.27.0_clibuilder@12.4.1_js-yaml@4.3.3_/node_modules/cyber-agentkit/dist/index.js
const claudeUsage = {
	event: "result",
	tokens: "usage",
	costUsd: "total_cost_usd",
	accumulate: "last"
};
const qwenUsage = {
	event: "result",
	tokens: "usage",
	accumulate: "last"
};
const unverified = "has a documented one-shot mode, but its flags were not read directly from a vendor page, so they are not encoded";
/**
* How to run a harness non-interactively on one prompt: the command, how to choose the model and
* permission mode, the output formats and where usage appears in them, the transcript location,
* and the exit codes.
*
* Returns `supported: false` for Copilot in VS Code, which documents no headless mode (E-VSC-H1).
* Returns `supported: 'unknown'` for OpenCode, Kilo Code, Cline, Crush, OpenHands, and the Auggie
* CLI: each has a one-shot mode, but the research read it only through a summarizing fetch or from
* source (E-OC-H1, E-KILO-H1, E-CLINE-H1, E-CRUSH-H1, E-OH-H1, E-AUG-H1). Grok Build's `grok -p` is
* supported (E-GROK-H1).
*/
function headlessInvocation(harness) {
	switch (harness) {
		case "claude-code": return {
			harness,
			supported: true,
			executable: "claude",
			oneShot: ["-p"],
			modelFlag: "--model",
			modelTiers: {
				low: "haiku",
				small: "haiku",
				mid: "sonnet",
				top: "opus",
				research: ["E-CC-H13"]
			},
			permission: {
				flag: "--permission-mode",
				values: [
					"acceptEdits",
					"auto",
					"bypassPermissions",
					"manual",
					"dontAsk",
					"plan"
				],
				unattended: ["--permission-mode", "bypassPermissions"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"],
					usage: claudeUsage
				},
				{
					name: "stream-json",
					args: [
						"--output-format",
						"stream-json",
						"--verbose"
					],
					usage: claudeUsage
				}
			],
			transcript: {
				path: "~/.claude/projects/<project>/<session-id>.jsonl",
				baseDirEnv: "CLAUDE_CONFIG_DIR",
				disable: ["--no-session-persistence"]
			},
			exitCodes: [{
				code: 0,
				meaning: "success"
			}, {
				code: 143,
				meaning: "terminated by SIGTERM"
			}],
			isolation: {
				configDir: {
					env: "CLAUDE_CONFIG_DIR",
					default: "~/.claude"
				},
				projectSkills: ".claude/skills",
				projectInstructions: "CLAUDE.md",
				pluginFlag: "--plugin-dir",
				login: {
					store: "separate",
					env: "CLAUDE_SECURESTORAGE_CONFIG_DIR",
					keychainOn: ["darwin"],
					passEnv: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
					status: ["auth", "status"]
				},
				env: {
					BASH_DEFAULT_TIMEOUT_MS: "30000",
					BASH_MAX_TIMEOUT_MS: "120000",
					CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
					ENABLE_CLAUDEAI_MCP_SERVERS: "false",
					CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1"
				},
				containment: {
					settings: "claude-code",
					fileTools: {
						Read: "read",
						Glob: "read",
						Grep: "read",
						Write: "write",
						Edit: "write",
						MultiEdit: "write",
						NotebookEdit: "write"
					},
					mountPoints: {
						files: [
							".mcp.json",
							".claude/launch.json",
							".claude/scheduled_tasks.json",
							".claude/loop.md",
							".claude/settings.json",
							".claude/settings.local.json"
						],
						folders: [
							".claude/workflows",
							".claude/routines",
							".claude/output-styles",
							".claude/skills",
							".claude/commands",
							".claude/agents",
							".claude/hooks"
						]
					},
					research: ["E-CC-D15", "E-CC-D20"]
				},
				slashCommandRecord: {
					folder: "projects",
					text: "<command-name>/<command></command-name>",
					research: ["E-CC-H14"]
				},
				subagents: {
					tool: "Agent",
					research: ["E-CC-H15"]
				},
				research: [
					"E-CC-D7",
					"E-CC-D11",
					"E-CC-D12",
					"E-CC-D13",
					"E-CC-D14",
					"E-CC-D16",
					"E-CC-D17",
					"E-CC-L1",
					"E-CC-H7",
					"E-CC-I1"
				]
			},
			research: [
				"E-CC-H1",
				"E-CC-H2",
				"E-CC-H3",
				"E-CC-H4",
				"E-CC-H5",
				"E-CC-H6"
			]
		};
		case "codex": return {
			harness,
			supported: true,
			executable: "codex",
			oneShot: ["exec"],
			modelFlag: "--model",
			permission: {
				flag: "--sandbox",
				values: [
					"read-only",
					"workspace-write",
					"danger-full-access"
				],
				unattended: ["--dangerously-bypass-approvals-and-sandbox"]
			},
			outputFormats: [{
				name: "text",
				args: []
			}, {
				name: "jsonl",
				args: ["--json"],
				usage: {
					event: "turn.completed",
					tokens: "usage",
					accumulate: "sum"
				}
			}],
			transcript: {
				path: "~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<timestamp>-<thread-id>.jsonl",
				baseDirEnv: "CODEX_HOME",
				disable: ["--ephemeral"]
			},
			exitCodes: [{
				code: 0,
				meaning: "success"
			}, {
				code: 1,
				meaning: "the run reported a fatal error, or the prompt or options were invalid"
			}],
			isolation: {
				configDir: {
					env: "CODEX_HOME",
					default: "~/.codex"
				},
				projectSkills: ".agents/skills",
				projectInstructions: "AGENTS.md",
				login: {
					store: "config-dir",
					args: ["--ignore-user-config", "--ignore-rules"],
					passEnv: ["OPENAI_API_KEY", "CODEX_API_KEY"]
				},
				leaks: "the global AGENTS.md in the Codex config folder (`$CODEX_HOME/AGENTS.md`)",
				subagents: {
					always: true,
					research: ["E-CODEX-H8"]
				},
				research: [
					"E-CODEX-D8",
					"E-CODEX-L1",
					"E-CODEX-H6",
					"E-CODEX-H7",
					"E-CODEX-I1"
				]
			},
			research: [
				"E-CODEX-H1",
				"E-CODEX-H2",
				"E-CODEX-H3",
				"E-CODEX-H4",
				"E-CODEX-H5"
			]
		};
		case "copilot-cli": return {
			harness,
			supported: true,
			executable: "copilot",
			oneShot: [],
			promptFlag: "-p",
			modelFlag: "--model",
			permission: {
				values: [],
				unattended: ["--allow-all"]
			},
			outputFormats: [{
				name: "text",
				args: []
			}, {
				name: "json",
				args: ["--output-format", "json"]
			}],
			transcript: {
				path: "~/.copilot/session-state/<session-id>/events.jsonl",
				baseDirEnv: "COPILOT_HOME"
			},
			exitCodes: [],
			research: [
				"E-COPILOT-H1",
				"E-COPILOT-H2",
				"E-COPILOT-H3"
			]
		};
		case "cursor": return {
			harness,
			supported: true,
			executable: "cursor-agent",
			oneShot: ["-p"],
			modelFlag: "--model",
			permission: {
				values: [],
				unattended: ["--force"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"]
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"]
				}
			],
			exitCodes: [{
				code: 0,
				meaning: "success"
			}, {
				code: 1,
				meaning: "failure"
			}],
			research: [
				"E-CUR-H1",
				"E-CUR-H2",
				"E-CUR-H3"
			]
		};
		case "grok": return {
			harness,
			supported: true,
			executable: "grok",
			oneShot: ["-p"],
			modelFlag: "--model",
			permission: {
				flag: "--permission-mode",
				values: [
					"default",
					"acceptEdits",
					"auto",
					"dontAsk",
					"bypassPermissions",
					"plan"
				],
				unattended: ["--permission-mode", "bypassPermissions"]
			},
			outputFormats: [
				{
					name: "plain",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"]
				},
				{
					name: "streaming-json",
					args: ["--output-format", "streaming-json"]
				},
				{
					name: "streaming-messages-json",
					args: ["--output-format", "streaming-messages-json"]
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"]
				}
			],
			exitCodes: [],
			research: ["E-GROK-H1"]
		};
		case "gemini-cli": return {
			harness,
			supported: true,
			executable: "gemini",
			oneShot: [],
			promptFlag: "-p",
			modelFlag: "--model",
			permission: {
				flag: "--approval-mode",
				values: [
					"default",
					"auto_edit",
					"yolo",
					"plan"
				],
				unattended: ["--approval-mode", "yolo"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"],
					usage: {
						tokens: "stats",
						accumulate: "last"
					}
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"],
					usage: {
						event: "result",
						tokens: "stats",
						accumulate: "last"
					}
				}
			],
			transcript: { path: "~/.gemini/tmp/<project_hash>/chats/" },
			exitCodes: [
				{
					code: 0,
					meaning: "success"
				},
				{
					code: 1,
					meaning: "general error or API failure"
				},
				{
					code: 42,
					meaning: "input error: an invalid prompt or arguments"
				},
				{
					code: 53,
					meaning: "turn limit exceeded"
				}
			],
			research: [
				"E-GEM-H1",
				"E-GEM-H2",
				"E-GEM-H3"
			]
		};
		case "qwen-code": return {
			harness,
			supported: true,
			executable: "qwen",
			oneShot: [],
			promptFlag: "-p",
			modelFlag: "--model",
			permission: {
				flag: "--approval-mode",
				values: [
					"plan",
					"default",
					"auto-edit",
					"auto",
					"yolo"
				],
				unattended: ["--approval-mode", "yolo"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"],
					usage: qwenUsage
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"],
					usage: qwenUsage
				}
			],
			transcript: { path: "~/.qwen/projects/<sanitized-cwd>/chats/" },
			exitCodes: [
				{
					code: 53,
					meaning: "turn limit exceeded"
				},
				{
					code: 55,
					meaning: "tool-call or wall-time budget exceeded"
				},
				{
					code: 130,
					meaning: "interrupted by SIGINT"
				}
			],
			research: ["E-QWEN-H1", "E-QWEN-H2"]
		};
		case "vscode-copilot": return {
			harness,
			supported: false,
			reason: "agent mode runs inside the editor; the docs point terminal use to the Copilot CLI",
			research: ["E-VSC-H1"]
		};
		case "opencode": return {
			harness,
			supported: "unknown",
			reason: `\`opencode run\` ${unverified}`,
			research: ["E-OC-H1"]
		};
		case "kilo": return {
			harness,
			supported: "unknown",
			reason: `\`kilo run\` ${unverified}`,
			research: ["E-KILO-H1"]
		};
		case "cline": return {
			harness,
			supported: "unknown",
			reason: `the Cline CLI ${unverified}`,
			research: ["E-CLINE-H1"]
		};
		case "crush": return {
			harness,
			supported: "unknown",
			reason: `\`crush run\` ${unverified}`,
			research: ["E-CRUSH-H1"]
		};
		case "openhands": return {
			harness,
			supported: "unknown",
			reason: `\`openhands --headless\` ${unverified}`,
			research: ["E-OH-H1"]
		};
		case "augment": return {
			harness,
			supported: "unknown",
			reason: `\`auggie --print\` ${unverified}`,
			research: ["E-AUG-H1"]
		};
	}
}
function isExecutable(path, platform) {
	try {
		if (!statSync(path).isFile()) return false;
		if (platform !== "win32") accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}
/** True when two PATH hits are the same inode (Grok's `cursor-agent` alias of `grok`, E-GROK-N1). */
function sameFile(left, right) {
	try {
		const a = statSync(realpathSync(left));
		const b = statSync(realpathSync(right));
		return a.dev === b.dev && a.ino === b.ino;
	} catch {
		return false;
	}
}
/**
* The harnesses installed on this machine: those whose verified headless executable (R9) is on `PATH`
* (`.research/harness-detection/conclusion.md`, R11). The executable is not run.
*
* A harness with no verified command is never reported. That includes the Cursor IDE without `cursor-agent`
* and Copilot in VS Code: every other signal for them, such as a `cursor` or `code` command or an app,
* user-data, or extension folder, was checked and rejected (E-CUR-N1, E-CUR-N2, E-VSC-N1–N5). `agent` on
* `PATH` is not accepted (E-GROK-N3). A `cursor-agent` that is the same file as `grok` is Grok's installer
* alias, not Cursor (E-GROK-N1).
*/
function installedHarnesses({ env = process.env, platform = process.platform } = {}) {
	const windows = platform === "win32";
	const dirs = (env["PATH"] ?? env["Path"] ?? "").split(windows ? win32.delimiter : posix.delimiter).filter(Boolean);
	const extensions = windows ? (env["PATHEXT"] || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
	const found = [];
	for (const harness of harnessIds) {
		const invocation = headlessInvocation(harness);
		if (invocation.supported !== true) continue;
		const { executable, research } = invocation;
		const path = dirs.flatMap((dir) => extensions.map((ext) => join(dir, `${executable}${ext}`))).find((candidate) => isExecutable(candidate, platform));
		if (path) found.push({
			harness,
			executable,
			path,
			evidence: [path],
			research
		});
	}
	const grok = found.find((entry) => entry.harness === "grok");
	return grok === void 0 ? found : found.filter((entry) => entry.harness !== "cursor" || !sameFile(entry.path, grok.path));
}
// src/ratio.ts
/**
* The seam's own precondition on `MuxOpenOptions.ratio`: a fraction STRICTLY between 0 and 1.
*
* `ratio` is the fraction kept by the ORIGINAL pane. Outside `0 < ratio < 1` there is no split it can
* name: `1 - ratio` goes negative above 1 (tmux `-l -50%` / wezterm `--percent -50`), and 0 or 1 hands
* one side the whole region and the other nothing — a mistake, never an intent worth honoring. Left
* unrendered these produce a silently broken split, not an error, which is the exact silent-wrong
* output this seam's loud-over-quiet preference exists to refuse.
*
* Enforced HERE, at the seam, rather than left to each caller, because the invariant is a universal
* property of what a ratio IS — true on every backend — not a per-caller policy. (The DEGRADE policy —
* what a caller does when a backend cannot size a split at all — genuinely stays the caller's, unchanged;
* range validity and degrade policy are different questions.) A caller cannot reach an adapter with an
* out-of-range ratio and have it silently rendered; `template`'s schema still refuses one earlier, per
* node, with a path-qualified message, so the two layers do different jobs and the seam is the backstop.
*
* The guard lives WITH the rendering: it is called by each backend's size render helper, so a backend
* that cannot size a split (zellij) renders no ratio and so never reaches this guard — a dropped value
* is never checked, valid or not, which is the same as the even-default degrade its callers already take.
*/
function assertRatioInRange(ratio) {
	if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) throw new Error(`ratio must be strictly between 0 and 1 — got ${ratio}`);
}
// src/read-window.ts
/**
* The READ WINDOW: how much of a pane a capture asks for, and whether rows sat above what came back.
*
* Both halves live here because they are one question. A capture is bounded — by the caller's `lines`,
* or by the backend's own default (the viewport on all four) — and "was anything dropped" is a
* property of that bound. Unbind the window (`lines: 'all'`) and the answer is `false` by
* construction, with no probe to spend.
*
* The truncation rule itself is shared by every adapter so the four backends answer
* `MuxReadResult.truncated` by one definition rather than four that can drift — the same reason
* `pollForOutput` owns one poll cadence for the three polling backends.
*
* Pure, and deliberately so: the tricky half of the answer is a row count, testable with no
* multiplexer at all (`template-capture`'s geometry derivation is the precedent). Each adapter owns
* only the one thing that genuinely differs — how its backend spells "one row deeper".
*/
/**
* How many terminal ROWS a capture carries.
*
* A trailing newline is a terminator, not an empty row: `capture-pane` and `dump-screen` both end
* their output with one, so counting it would make every capture look one row longer than the screen
* and — worse — would compare unequal against a probe that happened not to end with one. An empty
* capture is zero rows, not one.
*/
function capturedRows(text) {
	if (text === "") return 0;
	return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n").length;
}
/**
* Whether `capture` omitted older rows, judged against `deeper` — the SAME read taken one row further
* back.
*
* More rows in the deeper read means there was output above the captured window that the caller did
* not receive. An equal (or smaller) count means the deeper read had nothing more to give: the
* backend clamped at the top of what it holds, so the caller has everything there is.
*
* Row counts, not text equality, because the two reads are not required to render the shared rows
* identically — herdr's deeper probe reads a different `--source`, and a backend may re-wrap. What
* both reads DO agree on is how many rows they returned, and that is the whole question.
*/
function isReadTruncated(capture, deeper) {
	return capturedRows(deeper) > capturedRows(capture);
}
/**
* The row count that stands in for "the whole scrollback" on a backend whose read takes a NUMBER and
* has no all-history token of its own (WezTerm's `--start-line`, herdr's `--lines`) — tmux (`-S -`)
* and Zellij (`--full`) say it exactly and never reach for this.
*
* A million rows is past any real pane's history (tmux's own `history-limit` defaults to 2000) and
* both backends CLAMP an over-deep window to what they hold rather than failing, so this reads as
* "everything" without pretending to be a precise number. It stays under a u32, which is what herdr's
* CLI parses `--lines` as.
*/
const FULL_SCROLLBACK_LINES = 1e6;
// src/region-tree.ts
const right = (rect) => rect.x + rect.width;
const bottom = (rect) => rect.y + rect.height;
const HORIZONTAL = {
	direction: "right",
	start: (r) => r.x,
	end: right
};
const VERTICAL = {
	direction: "down",
	start: (r) => r.y,
	end: bottom
};
/**
* The lowest cut on this axis that separates the panes cleanly, or `undefined` if none does.
*
* Taking the LOWEST rather than any is what produces a right-comb for an n-ary row: three panes side
* by side cut first into `[a][b c]`, then `[b][c]` — the exact tree `desugar`'s `comb` emits for
* `arrange: even-horizontal`, reached from the opposite direction.
*
* A candidate is any pane's start edge. It separates cleanly when every pane lies wholly before it
* or wholly after it, and both sides have something in them.
*/
function findCut(panes, axis) {
	const candidates = [...new Set(panes.map((p) => axis.start(p.rect)))].sort((a, b) => a - b);
	for (const at of candidates) {
		const first = panes.filter((p) => axis.end(p.rect) <= at);
		const second = panes.filter((p) => axis.start(p.rect) >= at);
		if (first.length === 0 || second.length === 0) continue;
		if (first.length + second.length !== panes.length) continue;
		return {
			direction: axis.direction,
			ratio: ratioOf(panes, second, axis),
			first,
			second
		};
	}
}
/**
* The fraction of the split region kept by `first` — the schema's `ratio`.
*
* Measured as the COMPLEMENT of what `second` occupies, over the whole region: `1 - second/total`.
* The obvious `first / (first + second)` is subtly wrong on any backend that draws a divider, and
* the arithmetic says why — tmux splitting a 50-row region reports 34 + 15, with the 51st row eaten
* by the divider. `first / (first + second)` reads 34/49 = 0.69; the true split was 0.7, and the
* divider row belongs to neither pane's height while still costing the region a row.
*
* Taking the complement puts that row back where the backend's own arithmetic puts it: tmux's `-l`
* sizes the NEW pane, so `second` is exactly the fraction asked for and `first` keeps the rest,
* divider included. That reads 1 - 15/50 = 0.7 — the number the split was actually made with. On a
* backend with no divider (herdr) the two formulas agree, so nothing is traded for the fix.
*
* Both checked against live binaries: this recovers tmux's `-l 40%`/`-l 30%` splits as 0.6/0.7
* exactly, and reproduces herdr's to within the cell it rounds to.
*/
function ratioOf(all, second, axis) {
	const total = extent(all, axis);
	if (total <= 0) return .5;
	return 1 - extent(second, axis) / total;
}
/** How far a group of panes reaches along an axis — its bounding box on that axis. */
function extent(panes, axis) {
	const starts = panes.map((p) => axis.start(p.rect));
	const ends = panes.map((p) => axis.end(p.rect));
	return Math.max(...ends) - Math.min(...starts);
}
/**
* Cut the region into a binary tree, recursively.
*
* **`right` is tried before `down`, and the order is load-bearing on a grid.** A 2x2 is genuinely
* ambiguous — cutting it vertically first and horizontally first both describe the same screen, and
* neither is more true. Columns-then-rows is the tie-break because that is what `desugar`'s `tiled`
* emits, so a tiled pool exports back as the tree it was built from rather than its transpose.
*
* A region no cut separates cannot come out of a multiplexer: both backends build regions BY
* splitting, so every region they can report is guillotine-cuttable by construction. Reaching the
* throw means the geometry did not come from where we think it did — which is worth saying loudly
* rather than papering over with a tree that misplaces the user's panes.
*/
function partition(panes) {
	if (panes.length === 1) return {
		type: "pane",
		pane: panes[0]
	};
	const cut = findCut(panes, HORIZONTAL) ?? findCut(panes, VERTICAL);
	if (!cut) throw new Error(`this region's panes do not form a splittable tree (${panes.length} panes: ${panes.map((p) => p.id).join(", ")}) — export can only capture a region built by splitting`);
	return {
		type: "split",
		direction: cut.direction,
		ratio: cut.ratio,
		first: partition(cut.first),
		second: partition(cut.second)
	};
}
/**
* The split a pane sits DIRECTLY inside, with the numbers a resize needs — or `undefined` when the
* region has no split at all (a single-pane region: nothing to take a fraction of).
*
* **The target is always one WHOLE side of the split it encloses.** That falls out of the guillotine
* derivation rather than being asserted: a leaf's parent is the last cut before it, so whichever side
* of that cut the target lands on holds the target and nothing else. The OTHER side may be a group of
* panes, which is why it is reported as an extent rather than a pane — a backend sizes the target, and
* the group on the far side takes what is left.
*
* **Extents, not ratios alone, because the backends need different arithmetic.** tmux's
* `resize-pane -x/-y` takes CELLS, so it needs the split region's extent to turn a fraction into one;
* herdr's `pane resize --amount` takes a ratio DELTA, so it needs the fraction the split is at now.
* Reporting both raw facts keeps the per-backend conversion in the adapter that owns it — the same
* split `MuxOpenOptions.ratio` already makes, where the seam's number is one thing and each backend's
* rendering of it is another.
*
* **`extent` includes the divider a backend draws.** It is the split region's own span, so on tmux
* `targetExtent + otherExtent` falls one short of it and on herdr the two add up exactly. Neither
* adapter hard-codes which: the divider is `extent - targetExtent - otherExtent`, measured from the
* rects the backend just reported.
*/
function enclosingSplit(panes, paneId) {
	if (!panes.some((p) => p.id === paneId)) throw new Error(`pane ${paneId} is not in the region described (${panes.map((p) => p.id).join(", ")})`);
	let node = partition(panes);
	while (node.type === "split") {
		const split = node;
		const targetIsFirst = holds(split.first, paneId);
		const side = targetIsFirst ? split.first : split.second;
		const other = targetIsFirst ? split.second : split.first;
		if (side.type !== "pane") {
			node = side;
			continue;
		}
		const axis = split.direction === "right" ? HORIZONTAL : VERTICAL;
		return {
			direction: split.direction,
			targetIsFirst,
			firstRatio: split.ratio,
			extent: extent(leaves(split), axis),
			targetExtent: extent([side.pane], axis),
			otherExtent: extent(leaves(other), axis)
		};
	}
}
/** Whether `paneId` is somewhere under `node`. */
function holds(node, paneId) {
	return leaves(node).some((p) => p.id === paneId);
}
/** Every pane under `node`, in order. */
function leaves(node) {
	return node.type === "pane" ? [node.pane] : [...leaves(node.first), ...leaves(node.second)];
}
// src/worktree-path.ts
/**
* The synchronous twin of the library's `normalizeWorktreePath`, for the one caller that cannot await:
* a multiplexer adapter keying its worktree bindings inside the synchronous `Exec` convention. Both
* resolve through the native `realpath`, so a binding keyed here matches a root the library listed.
* Falls back to `resolve` for a path not on disk, where there is no link to follow.
*/
function normalizeWorktreePathSync(path) {
	try {
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
}
// src/mux.herdr.ts
/**
* herdr backend — detected via `$HERDR_ENV`. herdr (https://herdr.dev) is an agent-aware terminal
* multiplexer that also reports real busy-state (working / idle / blocked / done); this adapter
* only drives its pane lifecycle, not the state feed. Talks to herdr's own CLI (`herdr pane ...`)
* rather than its Unix-socket API, so it composes with this codebase's synchronous `Exec`
* convention exactly like the tmux adapter — no new client/transport needed.
*
* The pane lifecycle (split/run/read/close) is verified against a live herdr binary; `pane split`
* returns a JSON `pane_info` envelope whose id is extracted in `parsePaneId`.
*
* **Verified against 0.8.2** (protocol 20), re-probed against a live server by re-running
* `mux.herdr.integration.test.ts` — the real-boundary suite, not a hand check. Everything this
* adapter drives held: the split/read/run/send-keys lifecycle, `pane wait-output`'s success and
* error envelopes, `pane list`/`get`/`layout`, `workspace create`/`tab create`, and the `env` and
* worktree parameter sets below. The per-claim markers that follow name the version each was LAST
* established against — a claim still reading 0.7.4/0.7.5/0.8.0 is one a later release gave no
* occasion to re-measure (no attached client, or no live agent in the pane), not one that failed.
*
* What 0.8.2 did NOT re-establish, stated so the claim above is not read wider than it is: the two
* current-pane-context opens (`at:'tab'`, `at:'pane:right'`) skip when the suite runs INSIDE a herdr
* pane, and they are the only cases that exercise `--current`. 0.8.2 fixed `pane current`, `pane
* get`, and `pane layout --current` to resolve the CALLING pane rather than another client's focused
* pane (herdr #2297, #2298) — but that fix names none of `pane split`, which is where this file's one
* `--current` sits. So the 0.7.4 caveat on it below stands, unmeasured against 0.8.2 rather than
* re-confirmed.
*/
const herdrMuxAdapter = withJumpHistory({
	name: "herdr",
	canSizeSplits: true,
	/**
	* Every creating verb this adapter issues carries `--no-focus`, so no open moves the user.
	*
	* `workspace create` and `tab create` have carried it from the start. `pane split` did NOT, and
	* measuring it against a live 0.8.2 is what settled whether that was a hole: with the client
	* focused on the pane being split, a bare `herdr pane split` left focus exactly where it was, and
	* so did the same command with `--no-focus`. herdr's split simply does not activate what it
	* creates. So the flag added there is a measured NO-OP today, and it is passed anyway — the seam
	* now DECLARES this property, and a declaration backed by a backend default is one a future herdr
	* release can falsify without anything here having to be wrong first. Every route saying what it
	* wants is what makes the boolean above enforceable rather than incidental.
	*
	* No focus move to undo on top of that: `pane split <id>` names its target directly, so herdr
	* never has to VISIT a pane to choose which one gets split.
	*/
	/**
	* `true` — `herdr pane zoom <PANE_ID> --on|--off`, the one backend on this seam whose native verb is
	* already ABSOLUTE rather than a toggle. Driven live on 0.9.0, and pinned to the 0.8.0 CI pin from
	* that binary's OWN bundled schema rather than from a version guess: `herdr api schema --json` on
	* 0.8.0 (protocol 19) carries `pane.zoom` with `PaneZoomParams { mode, pane_id }`, and its
	* `PaneLayoutSnapshot` REQUIRES both `zoomed: boolean` and `focused_pane_id: string` — the two
	* fields `isPaneZoomed` composes. So neither half of this member depends on a herdr newer than the
	* one `pull-request.yml` drives. (0.8.0 could not be driven directly here: it answers a 0.9.0
	* server with `protocol_mismatch`, and herdr has no throwaway-server mode to start an old one
	* beside it.)
	*/
	canZoomPanes: true,
	/**
	* `true` for both, and herdr is the one backend that spells them as a SINGLE verb: `herdr pane
	* move <PANE_ID>`, whose own usage prints three mutually exclusive forms —
	* `--tab <id> --split right|down [--target-pane <id>]`, `--new-tab [--workspace <id>]`, and
	* `--new-workspace`. Driven live on 0.9.0 in a throwaway workspace for all three.
	*
	* Pinned to the 0.8.0 CI pin against that binary directly rather than by a version guess: the
	* v0.8.0 release binary's `pane move --help` lists exactly the same option set (`--tab --split
	* --target-pane --ratio --new-tab --workspace --new-workspace --label --tab-label
	* --focus --no-focus`), so neither member depends on a herdr newer than the one
	* `pull-request.yml` drives.
	*/
	canMovePanes: true,
	canBreakPanes: true,
	/**
	* `'preserved'`: `--no-focus` is a real flag on `workspace create`, `tab create` and `pane split`,
	* and every route passes it. `pane split --pane` names the anchor directly, so no route has to
	* focus a pane in order to choose one — there is nothing to undo on top of the suppression.
	*/
	focusOnOpen: "preserved",
	open(exec, opts) {
		const at = opts.at ?? "tab";
		const label = opts.label ? ["--label", opts.label] : [];
		const env = envFlags(opts.env);
		let opened;
		if (at === "workspace") {
			const out = exec("herdr", [
				"workspace",
				"create",
				"--cwd",
				opts.cwd,
				...label,
				...env,
				"--no-focus"
			]);
			if (!out) throw new Error(withReason(exec, "herdr workspace create failed"));
			opened = parseRootPaneId(out, "herdr workspace create");
		} else if (at === "tab") {
			const out = exec("herdr", [
				"tab",
				"create",
				...opts.within ? ["--workspace", opts.within] : [],
				"--cwd",
				opts.cwd,
				...label,
				...env,
				"--no-focus"
			]);
			if (!out) throw new Error(withReason(exec, "herdr tab create failed"));
			opened = parseRootPaneId(out, "herdr tab create");
		} else if (at === "pane:float") refuseFloatingPane(herdrMuxAdapter.name);
		else {
			const direction = at === "pane:down" ? "down" : "right";
			const from = opts.from ? [opts.from.id] : ["--current"];
			const size = opts.ratio != null ? ["--ratio", toHerdrRatio(opts.ratio)] : [];
			const out = exec("herdr", [
				"pane",
				"split",
				...from,
				"--direction",
				direction,
				"--cwd",
				opts.cwd,
				...size,
				...env,
				"--no-focus"
			]);
			if (!out) throw new Error(withReason(exec, "herdr pane split failed"));
			opened = parsePaneId(out);
			if (opts.label) herdrMuxAdapter.rename(exec, opened, "pane", opts.label);
		}
		if (opts.launch) herdrMuxAdapter.submit(exec, opened, opts.launch);
		return opened;
	},
	rename(exec, target, tier, name) {
		exec("herdr", [
			tier,
			"rename",
			target.id,
			name
		]);
	},
	group() {},
	worktree: herdrWorktreeCapability(),
	sendText(exec, target, text) {
		exec("herdr", [
			"pane",
			"send-text",
			target.id,
			text
		]);
	},
	sendKeys(exec, target, keys) {
		exec("herdr", [
			"pane",
			"send-keys",
			target.id,
			...keys
		]);
	},
	submit(exec, target, text) {
		if (!text) {
			exec("herdr", [
				"pane",
				"send-keys",
				target.id,
				"Enter"
			]);
			return;
		}
		exec("herdr", [
			"pane",
			"run",
			target.id,
			text
		]);
	},
	/**
	* 0.8.0 added a `truncated` boolean to the read result, and it is REQUIRED in the socket schema's
	* `PaneReadResult` — but it is not reachable from here, and that is a fact about the CLI rather than
	* a choice: `herdr pane read` prints the pane's bare TEXT, no envelope, and its only 0.8.0 additions
	* are `--format`/`--ansi`/`--raw`, which select the text's escaping. There is no `--json`. So the
	* flag rides the socket API this adapter deliberately does not speak, and the one CLI surface that
	* does hand back the envelope is `pane wait-output` (`.result.read.truncated` — seen live on 0.8.0).
	* Surfacing truncation therefore costs a return-shape change, not a flag; see issue #100, which owns
	* it across all four backends. Noted here so the next reader does not re-derive the dead end.
	*/
	read(exec, target, opts) {
		if (opts?.lines === "all") {
			const text = paneRead(exec, target, "recent", FULL_SCROLLBACK_LINES);
			return opts.truncation ? {
				text,
				truncated: false
			} : { text };
		}
		const text = paneRead(exec, target, "visible", opts?.lines);
		if (!opts?.truncation) return { text };
		return {
			text,
			truncated: isReadTruncated(text, paneRead(exec, target, "recent", capturedRows(text) + 1))
		};
	},
	/**
	* The one backend with a NATIVE wait: `pane wait-output` blocks in herdr itself (arrived in 0.7.5,
	* still native in 0.8.0), so no poll loop is run here and no snapshot is pulled across the CLI
	* boundary on every tick.
	*
	* `--source visible` is pinned rather than left to herdr's own default (`recent_unwrapped`, verified
	* against 0.7.5 — the help still says `recent` in 0.8.0). The seam's rule is that a wait searches exactly what
	* `read` returns, and `read` pins `visible` here; taking the default would make the same wait mean a
	* different snapshot on this backend than on every polling one.
	*
	* Telling a TIMEOUT (an answer) from a broken wait (a failure) is the whole difficulty, because herdr
	* spells both the same way: exit 1 with an error envelope on stderr, so `Exec` yields `null` for
	* either. Two tiers answer it, in order:
	*
	* 1. **The envelope's `code`**, when the runner captured stderr into `lastError` (re-verified against
	*    0.8.0: `{"error":{"code":"timeout",…}}` vs `{"error":{"code":"pane_not_found",…}}`). Exact.
	* 2. **A live pane that actually consumed the deadline**, when it did not. `Exec.lastError` is
	*    specified as a diagnostic and NEVER a control-flow signal — a runner that discards stderr must
	*    still work — so the code cannot be the only answer. Liveness alone is not enough either, and the
	*    reason is a whole released version of the backend: herdr 0.7.4 has no `pane wait-output` at all,
	*    so it answers with clap's usage text (not an envelope) INSTANTLY, and a liveness-only rule reads
	*    that as "timed out" — a silently wrong answer for a wait that never ran. Elapsed time is the fact
	*    that separates them and needs no stderr: a wait that returns in a fraction of its own timeout did
	*    not wait. Both must hold — the pane is live AND the deadline was spent — or this throws.
	*
	* A timeout costs ONE extra `read`, because herdr's timeout envelope carries no snapshot and the seam
	* promises the caller the evidence its verdict was reached on. It is taken at the deadline, so it is
	* the same "last look at the pane" a polling backend returns, one poll interval later.
	*/
	async waitForOutput(exec, target, opts) {
		assertWaitPattern(opts);
		const now = opts.now ?? (() => Date.now());
		const pattern = opts.match != null ? ["--match", opts.match] : ["--regex", opts.regex];
		const args = [
			"pane",
			"wait-output",
			target.id,
			"--source",
			"visible",
			"--timeout",
			String(opts.timeoutMs)
		];
		args.push(...pattern);
		if (opts.lines != null) args.push("--lines", String(opts.lines));
		const started = now();
		const out = exec("herdr", args);
		if (out == null) {
			if (!isHerdrWaitTimeout(exec, target, opts.timeoutMs, now() - started)) throw new Error(withReason(exec, `herdr pane wait-output failed for pane ${target.id}`));
			const readOpts = opts.lines != null ? { lines: opts.lines } : void 0;
			return {
				matched: false,
				output: herdrMuxAdapter.read(exec, target, readOpts).text
			};
		}
		return parseWaitOutput(out);
	},
	focus(exec, target) {
		if (exec(process.execPath, [
			"-e",
			HERDR_FOCUS_SCRIPT,
			target.id
		]) !== null) return;
		const { workspaceId, tabId } = parsePaneLocation$2(exec("herdr", [
			"pane",
			"get",
			target.id
		]), target.id);
		exec("herdr", [
			"workspace",
			"focus",
			workspaceId
		]);
		exec("herdr", [
			"tab",
			"focus",
			tabId
		]);
	},
	teardown(exec, target) {
		exec("herdr", [
			"pane",
			"close",
			target.id
		]);
	},
	paneExists(exec, target) {
		return exec("herdr", [
			"pane",
			"read",
			target.id,
			"--source",
			"visible"
		]) !== null;
	},
	isPaneFocused(exec, target) {
		const out = exec("herdr", [
			"pane",
			"get",
			target.id
		]);
		if (out == null) return void 0;
		try {
			const focused = JSON.parse(out)?.result?.pane?.focused;
			return typeof focused === "boolean" ? focused : void 0;
		} catch {
			return;
		}
	},
	/**
	* `pane zoom <id> --on|--off` — herdr is the only backend here whose own verb is absolute, so no
	* toggle has to be composed. It is idempotent too: a second `--on` on an already-zoomed pane
	* answered `{"changed":false,"focus_changed":false}` on a live 0.9.0.
	*
	* **The guard is still not optional, and this is the backend that proves why.** herdr's zoom is a
	* TAB-tier fact — `pane layout` reports one `zoomed` for the whole tab — and `--off` names the pane
	* to FOCUS, not the pane to unzoom. Measured on 0.9.0 in a throwaway workspace: with p2 zoomed,
	* `herdr pane zoom p3 --off` unzoomed **p2** and moved focus to p3. So an unguarded
	* `setPaneZoom(p3, false)` — a request that asks for nothing, since p3 was never zoomed — would
	* silently unzoom a pane the caller never named. Reading first turns that into the no-op the seam
	* promises.
	*
	* `--on` moves focus to the pane (`focus_changed: true` on the same probe), which
	* `MuxAdapter.setPaneZoom` declares rather than compensates; `--off` on the zoomed pane moves
	* nothing, since that pane already holds the focus.
	*/
	setPaneZoom(exec, target, zoomed) {
		if (herdrMuxAdapter.isPaneZoomed(exec, target) === zoomed) return;
		if (exec("herdr", [
			"pane",
			"zoom",
			target.id,
			zoomed ? "--on" : "--off"
		]) == null) throw new Error(withReason(exec, `herdr could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`));
	},
	/**
	* `pane layout --pane <id>`, whose payload carries `zoomed` for the TAB plus `focused_pane_id` —
	* so the per-pane answer the seam promises is the conjunction, tmux's shape under different key
	* names. Verified live on 0.9.0.
	*
	* `pane list` is deliberately NOT the source, and its absence is why `LivePane` grew no `zoomed`
	* column: a live 0.9.0 `herdr pane list` carries no zoom key on any record at all, so the only
	* read herdr has costs one call PER TAB. See `MuxAdapter.isPaneZoomed`.
	*
	* Parsed defensively, exactly as `isPaneFocused` is: null output, an error envelope, a missing or
	* non-boolean `zoomed`, or a parse failure all fold to `undefined` rather than a false `false`.
	*/
	isPaneZoomed(exec, target) {
		const out = exec("herdr", [
			"pane",
			"layout",
			"--pane",
			target.id
		]);
		if (out == null) return void 0;
		try {
			const layout = JSON.parse(out)?.result?.layout;
			if (typeof layout?.zoomed !== "boolean") return void 0;
			return layout.zoomed === true && layout.focused_pane_id === target.id;
		} catch {
			return;
		}
	},
	/**
	* `pane move <src> --tab <dst tab> --split <side> --target-pane <dst> --no-focus`.
	*
	* The DESTINATION PANE's tab has to be resolved first, because `--tab` is not optional: herdr
	* refuses the command outright without it (its usage line is `move <pane_id> --tab <tab_id>
	* --split right|down …`, and the flagless form printed usage and did nothing on 0.9.0). The seam's
	* destination is a pane, so `pane get <dst>` supplies the tab and the pane rides along as
	* `--target-pane` — which is what makes the placement the caller's rather than herdr's, since
	* `--tab` alone splits whichever pane that tab happens to have focused.
	*
	* `--no-focus` for the reason every other route here passes it: a driver moving a pane should not
	* drag the human's view along. Measured on 0.9.0 — the destination tab's own focused pane was
	* unchanged afterwards.
	*
	* herdr NO-OPS a move into the tab the pane is already in, `--target-pane` or not
	* (`{"changed":false}` on 0.9.0, with the pane left exactly where it was). That is reported as it
	* happened: the returned `OpenedPane` is the pane's real, unchanged location rather than the one
	* the caller asked for.
	*/
	movePane(exec, target, destination, side) {
		const { tabId } = parsePaneRecord(exec("herdr", [
			"pane",
			"get",
			destination.id
		]));
		if (!tabId) throw new Error(`herdr could not resolve the tab of destination pane ${destination.id}`);
		const out = exec("herdr", [
			"pane",
			"move",
			target.id,
			"--tab",
			tabId,
			"--split",
			side,
			"--target-pane",
			destination.id,
			"--no-focus"
		]);
		if (!out) throw new Error(withReason(exec, `herdr could not move pane ${target.id} to ${destination.id}`));
		return parseMovedPane(out, "herdr pane move");
	},
	/**
	* `pane move <src> --new-tab|--new-workspace --no-focus` — the same verb as `movePane`, a disjoint
	* flag set, which is why the seam keeps them as two members rather than one.
	*
	* **`--new-workspace` REWRITES THE PANE ID**, and this is the backend that forced `breakPane` to
	* return an `OpenedPane` at all: herdr ids are workspace-scoped, so on 0.9.0 `pane move wRT:p2
	* --new-workspace` answered with the same terminal carrying the id `wRV:p1`. The old id keeps
	* resolving as an alias and disappears from `pane list` — see `parseMovedPane`. `--new-tab` keeps
	* the id and changes only the tab.
	*
	* Both forms mint a fresh space even when the pane is ALREADY alone in its tab — measured, a
	* second `--new-tab` moved `wRD:t3` to `wRD:t4` — which is where herdr differs from tmux's no-op,
	* a difference `MuxAdapter.breakPane` declares rather than hides.
	*/
	breakPane(exec, target, at) {
		const out = exec("herdr", [
			"pane",
			"move",
			target.id,
			at === "workspace" ? "--new-workspace" : "--new-tab",
			"--no-focus"
		]);
		if (!out) throw new Error(withReason(exec, `herdr could not break out pane ${target.id} into its own ${at}`));
		return parseMovedPane(out, "herdr pane move");
	},
	listPanes(exec) {
		return listHerdrPanes(exec);
	},
	regions: {
		describeRegion(exec, target) {
			return herdrRegionPanes(exec, target.id, herdrPaneDetails(exec));
		},
		/**
		* `pane resize --direction <d> --amount <f>` — a signed DELTA on the enclosing split's ratio,
		* which is why the current ratio has to be read first. herdr's `--direction` names where the
		* DIVIDER moves, not which pane grows: `right`/`down` raise the split's ratio and `left`/`up`
		* lower it, whichever side of it the `--pane` sits on. So the target's side never enters the
		* direction — only the sign of the delta does.
		*
		* The current ratio is derived from the RECTS, not read off `layout.splits[].ratio`, for
		* `describeRegion`'s reason exactly: the splits array is flat and its parent links live only in
		* an undocumented id convention (`split_1_0`), so matching a pane to its split there would bet on
		* a spelling herdr never promised. The rects say the same thing in a fact it does promise.
		*
		* Verified against a live herdr 0.8.2 (`mux.herdr.integration.test.ts`), which is also where the
		* `--direction` semantics above were established: `--direction right --amount 0.1` moved a 0.5
		* split to 0.6 whether the `--pane` was the left one or the right one, and on a nested region
		* `--direction down` resized the enclosing stacked split rather than the outer one.
		*/
		resizePane(exec, target, ratio) {
			const split = enclosingSplit(herdrRegionPanes(exec, target.id, herdrPaneDetails(exec)), target.id);
			if (!split) throw new Error(`herdr pane ${target.id} is the only pane in its region — there is no split to resize`);
			const delta = toHerdrResizeDelta(split, ratio);
			if (delta === 0) return;
			const direction = herdrResizeDirection(split.direction, delta);
			if (exec("herdr", [
				"pane",
				"resize",
				"--pane",
				target.id,
				"--direction",
				direction,
				"--amount",
				String(Math.abs(delta))
			]) === null) throw new Error(withReason(exec, `herdr could not resize pane ${target.id}`));
		},
		/**
		* herdr HAS a workspace tier, so the workspace is a fact the backend holds rather than one
		* cyber-mux has to reconstruct: the caller's pane names its `workspace_id`, `tab list --workspace`
		* enumerates that workspace's tabs, and `pane list --workspace` hands back every pane already
		* stamped with the tab it sits in. No grouping tag is read here and none is written — the tier IS
		* the group, which is exactly why `open` ignores `workspaceGroup` on this backend.
		*
		* The one indirection: geometry is per-PANE (`pane layout --pane`), never per-tab, so each tab's
		* rects are fetched through any one pane that sits in it. That is safe and race-free, and both
		* halves were established against 0.7.4: `pane layout` reports live geometry for an UNFOCUSED tab
		* in a DIFFERENT workspace, so nothing has to be focused first and nothing moves while this runs.
		*
		* herdr's own native per-tab layout export would be the obvious road — it takes a `tab_id` — but
		* `layout` is still NOT a CLI verb in 0.8.0 (its top-level help lists no such subcommand); it is
		* socket-API-only, and this adapter speaks the CLI by design (so it composes with the synchronous
		* `Exec` seam). The road is closed, hence the pane indirection.
		*/
		describeWorkspace(exec, target) {
			const { workspaceId } = parsePaneRecord(exec("herdr", [
				"pane",
				"get",
				target.id
			]));
			if (!workspaceId) throw new Error(withReason(exec, `herdr could not resolve the workspace around pane ${target.id}`));
			const out = exec("herdr", [
				"tab",
				"list",
				"--workspace",
				workspaceId
			]);
			if (!out) throw new Error(withReason(exec, `herdr could not enumerate the tabs of workspace ${workspaceId}`));
			let reported;
			try {
				reported = JSON.parse(out)?.result?.tabs;
			} catch {
				throw new Error(`herdr tab list returned unparseable output: ${out.slice(0, 200)}`);
			}
			if (!Array.isArray(reported) || reported.length === 0) throw new Error(`herdr reported no tabs in workspace ${workspaceId}: ${out.slice(0, 200)}`);
			const details = herdrPaneDetails(exec, workspaceId);
			const tabs = [];
			for (const reportedTab of reported) {
				if (typeof reportedTab?.tab_id !== "string") continue;
				const tabId = reportedTab.tab_id;
				const anchor = [...details].find(([, detail]) => detail.tab === tabId)?.[0];
				if (!anchor) throw new Error(`herdr reported no panes in tab ${tabId} of workspace ${workspaceId}`);
				const tab = {
					id: tabId,
					panes: herdrRegionPanes(exec, anchor, details)
				};
				if (typeof reportedTab.label === "string" && reportedTab.label !== "") tab.label = reportedTab.label;
				tabs.push(tab);
			}
			if (tabs.length === 0) throw new Error(`herdr reported no usable tabs in workspace ${workspaceId}: ${out.slice(0, 200)}`);
			return tabs;
		}
	},
	agentLifecycle: { waitForState(exec, target, opts) {
		const until = opts.until ?? [];
		const status = parseReachedAgentStatus(exec("herdr", [
			"agent",
			"wait",
			target.id,
			...until.flatMap((state) => ["--until", state]),
			...opts.timeoutMs != null ? ["--timeout", String(opts.timeoutMs)] : []
		]));
		if (!status) throw new Error(withReason(exec, `herdr agent wait reported no reached agent_status for pane ${target.id}`));
		return status;
	} }
});
/**
* The set of `agent_status` values herdr reports — unchanged through 0.8.0, whose socket schema still
* declares `AgentStatus` as exactly this enum, and whose `agent wait --until` still lists exactly these
* five values. The runtime witness of the `AgentStatus`
* type, so a string read off a herdr envelope can be NARROWED to it rather than cast. A value outside
* this set is treated as absent (the feed said something this build does not model), never forced into
* the type.
*/
const AGENT_STATUSES = [
	"idle",
	"working",
	"blocked",
	"done",
	"unknown"
];
/** A value narrowed to `AgentStatus`, or `undefined` for anything else (a non-string, an empty string,
* or a status this build does not model) — the normalization both the listing and the wait share. */
function toAgentStatus(value) {
	return typeof value === "string" && AGENT_STATUSES.includes(value) ? value : void 0;
}
/**
* The `AgentStatus` a `herdr agent wait` run reached, read defensively from its JSON envelope —
* `{"result":{"agent":{…,"agent_status":"idle",…},"type":"agent_info"}}` (verified against 0.7.5), so
* the reached status lives at `.result.agent.agent_status`. Every unresolvable shape — `out` is null
* (an Exec failure), the JSON does not parse, or the field is missing/empty/unmodeled — folds to
* `undefined`, exactly as `parsePaneRecord`/`isPaneFocused` fold, so the caller states its own failure.
*/
function parseReachedAgentStatus(out) {
	if (out == null) return void 0;
	try {
		return toAgentStatus(JSON.parse(out)?.result?.agent?.agent_status);
	} catch {
		return;
	}
}
/**
* The rects of the region `paneId` sits in, joined with the cwd/label half.
*
* Two sources, because herdr splits the answer across two verbs: `pane layout` reports the region's
* rects (`layout.panes[].rect`) but carries no cwd and no label, while `pane list` carries both and
* no geometry. Neither alone can build a template — hence `details` is passed IN, so a caller reading
* many tabs pays for that list once rather than once per tab.
*
* `layout.splits[]` is deliberately ignored even though it reports `direction` and `ratio` outright.
* It is FLAT — `[{id:"split_0_root",...},{id:"split_1_0",...}]` — so the tree is recoverable only by
* parsing the parent out of that id string, a convention herdr's CLI help never documents and could
* respell without warning. The rects say the same thing in a fact herdr does promise, so the
* derivation runs off those; see `RegionInspector.describeRegion` in `mux.ts`.
*/
function herdrRegionPanes(exec, paneId, details) {
	const out = exec("herdr", [
		"pane",
		"layout",
		"--pane",
		paneId
	]);
	if (!out) throw new Error(withReason(exec, `herdr could not describe the region around pane ${paneId}`));
	let reported;
	try {
		reported = JSON.parse(out)?.result?.layout?.panes;
	} catch {
		throw new Error(`herdr pane layout returned unparseable output: ${out.slice(0, 200)}`);
	}
	if (!Array.isArray(reported) || reported.length === 0) throw new Error(`herdr pane layout reported no panes for ${paneId}: ${out.slice(0, 200)}`);
	return reported.filter((p) => typeof p?.pane_id === "string").map((p) => {
		const detail = details.get(p.pane_id);
		const pane = {
			id: p.pane_id,
			rect: {
				x: p.rect?.["x"] ?? 0,
				y: p.rect?.["y"] ?? 0,
				width: p.rect?.["width"] ?? 0,
				height: p.rect?.["height"] ?? 0
			}
		};
		if (detail?.cwd) pane.cwd = detail.cwd;
		if (detail?.label) pane.label = detail.label;
		return pane;
	});
}
/**
* Each pane's cwd, label and tab, keyed by pane id — the half `pane layout` does not report.
*
* `workspace` scopes the list to one workspace when the caller has one to scope by; omitting it lists
* every pane herdr can see, which is what a single-region read wants (it keys by pane id and never
* cares which workspace a pane came from).
*/
function herdrPaneDetails(exec, workspace) {
	const details = /* @__PURE__ */ new Map();
	const out = exec("herdr", [
		"pane",
		"list",
		...workspace ? ["--workspace", workspace] : []
	]);
	if (!out) return details;
	let panes;
	try {
		panes = JSON.parse(out)?.result?.panes;
	} catch {
		return details;
	}
	if (!Array.isArray(panes)) return details;
	for (const pane of panes) {
		if (typeof pane?.pane_id !== "string") continue;
		details.set(pane.pane_id, {
			cwd: pane.cwd,
			label: pane.label,
			tab: pane.tab_id
		});
	}
	return details;
}
/**
* herdr's repeatable `--env KEY=VALUE` — spelled the same way by exactly three verbs: `pane split`,
* `workspace create` and `tab create`, each backed by a native `env` Record in the socket schema
* (protocol 16).
*
* `worktree create`/`worktree open` are deliberately NOT in that list: their params are
* `[base, branch, cwd, focus, label, path, workspace_id]` and
* `[branch, cwd, focus, label, path, workspace_id]` — no `env` — and herdr rejects the flag with
* `unknown option: --env`. A caller needing env on that route uses the command-prefix fallback.
* Re-verified against 0.8.0: both param sets are unchanged in protocol 19's schema, and a live
* `worktree create --env` there still answers `unknown option: --env`.
*/
function envFlags(env) {
	return env ? Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]) : [];
}
/**
* The seam's `ratio` as the SIGNED delta `pane resize --amount` wants, in the same fraction-of-the-
* split-region units herdr's own `--ratio` uses at birth.
*
* Both numbers are the FIRST side's fraction, so the target's side is folded in here (`1 - ratio` when
* the target is the second side) and the direction below reads only the sign. Measured against the
* split's current ratio as `region-tree.ts` derives it, never against `layout.splits[].ratio` — one
* definition of "what this split is at" seam-wide is what makes a resize to the ratio a region was
* just described at a no-op.
*/
function toHerdrResizeDelta(split, ratio) {
	assertRatioInRange(ratio);
	const delta = (split.targetIsFirst ? ratio : 1 - ratio) - split.firstRatio;
	return Math.round(delta * 1e6) / 1e6;
}
/**
* Which way herdr moves the divider for a delta of this sign, on a split of this axis.
*
* `right`/`down` RAISE the enclosing split's ratio and `left`/`up` lower it — established against a
* live 0.8.2 rather than read off `--help`, which lists the four values and says nothing about what
* they move. The axis picks the pair because herdr resolves `--direction` against the nearest ancestor
* split on that axis: asking `right` of a pane inside a stacked split walks past it to the outer one,
* which would resize a split the caller never named.
*/
function herdrResizeDirection(axis, delta) {
	if (axis === "right") return delta > 0 ? "right" : "left";
	return delta > 0 ? "down" : "up";
}
/**
* `--ratio` takes the seam's number VERBATIM — herdr sizes the ORIGINAL pane, so no inversion, unlike
* tmux's `-l` and wezterm's `--percent`. The guard is the same one those two render helpers call: the
* seam refuses an out-of-range ratio here rather than pass `--ratio 5` (or `0`) through to a split herdr
* would then size wrong.
*/
function toHerdrRatio(ratio) {
	assertRatioInRange(ratio);
	return String(ratio);
}
/**
* Launch a command in a worktree's root pane, carrying env the worktree verb could not set at birth.
* The prefix-or-warn rule is the seam's (`env-fallback.ts`); this is the one route that invokes it,
* because it is the one route that loses env. With a command, env rides in as a prefix; with none and
* env asked for, it warns to stderr (stdout stays machine-readable) rather than dropping in silence.
*/
function carryLaunch(exec, target, env, launch) {
	const fallback = envFallback(env, launch);
	if (fallback.kind === "dropped") {
		process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this worktree's workspace and no command was given to carry it — herdr worktree create/open take no env parameter
`);
		return;
	}
	if (fallback.command !== void 0) herdrMuxAdapter.submit(exec, target, fallback.command);
}
/**
* `herdr pane split` emits a JSON envelope, not a bare id:
* `{"id":"cli:pane:split","result":{"pane":{"pane_id":"w3:pB", ...},"type":"pane_info"}}`.
* The pane id herdr's other `pane` subcommands accept lives at `.result.pane.pane_id`. Extract it —
* passing the whole blob downstream lands it in a filename and blows the path length limit.
*/
function parsePaneId(out) {
	return parseOpenedPane(out, "herdr pane split", "pane");
}
/**
* `herdr pane get <id>` emits `{"result":{"pane":{"workspace_id":...,"tab_id":...,...}}}`, or an
* error envelope when the id no longer names a live pane. Every unresolvable shape — `out` is null
* (an Exec failure), the JSON does not parse, or a field is missing/empty/not a string — folds to the
* field simply being absent, so each caller states its OWN failure rather than inheriting one
* phrased for somebody else's verb.
*/
function parsePaneRecord(out) {
	if (out == null) return {};
	try {
		const pane = JSON.parse(out)?.result?.pane;
		return {
			workspaceId: nonEmpty(pane?.workspace_id),
			tabId: nonEmpty(pane?.tab_id)
		};
	} catch {
		return {};
	}
}
function nonEmpty(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/**
* The `code` of a herdr error envelope, when the runner captured one — how a wait's TIMEOUT (an answer)
* is told from any other failure (a throw). Read from `Exec.lastError` because that is where herdr's
* envelope lands: it is written to stderr with exit 1, so stdout is `null` for every failure alike and
* the code is the only thing that separates them. Defensive throughout — no reason, unparseable JSON, or
* a missing/non-string code all answer `undefined`, which routes to the throw rather than to a silent
* "timed out" the backend never said.
*/
/**
* How much of its own timeout a wait must actually spend before a failure is believed to BE that
* timeout. A fraction rather than the whole, because process start-up and clock granularity make an
* exact-or-greater comparison flaky on a real runner; wide enough that the case it exists to catch — a
* herdr with no `wait-output` subcommand, which returns in milliseconds — is nowhere near it.
*/
const HERDR_WAIT_ELAPSED_RATIO = .9;
/**
* Whether a failed `pane wait-output` was the DEADLINE passing rather than the wait breaking — the
* two-tier rule `waitForOutput` documents, kept out of the method so the tiers read as one decision.
*
* The envelope's code answers when the runner captured one. Otherwise the answer needs two facts, and
* neither alone is enough: the pane must be LIVE (a gone pane is a failure, `pollForOutput`'s rule) and
* the call must have SPENT the deadline (a wait that returned instantly never ran — herdr 0.7.4, whose
* usage text for an unknown subcommand is not an envelope to read a code from).
*/
function isHerdrWaitTimeout(exec, target, timeoutMs, elapsedMs) {
	const code = herdrErrorCode(exec.lastError);
	if (code != null) return code === "timeout";
	if (elapsedMs < timeoutMs * HERDR_WAIT_ELAPSED_RATIO) return false;
	return herdrMuxAdapter.paneExists(exec, target);
}
function herdrErrorCode(reason) {
	if (!reason) return void 0;
	try {
		return nonEmpty(JSON.parse(reason)?.error?.code);
	} catch {
		return;
	}
}
/**
* A successful `pane wait-output` envelope: the snapshot it matched in, and the line it matched on.
*
* `matched` is `true` by construction — herdr exits 0 only on a match, so reaching here IS the match;
* the parse only fills in the evidence. Defensive for the same reason `parsePaneRecord` is: a herdr
* build that reshapes the envelope degrades to a match with no snapshot, never to a failed wait.
*/
function parseWaitOutput(out) {
	let text;
	let line;
	try {
		const result = JSON.parse(out)?.result;
		text = nonEmpty(result?.read?.text);
		line = nonEmpty(result?.matched_line);
	} catch {}
	return {
		matched: true,
		output: text ?? "",
		...line != null ? { matchedLine: line } : {}
	};
}
/**
* One-shot socket client for `pane.focus`, run as `node -e <script> <paneId>`. Resolves the socket the
* way the herdr CLI does without `--session` (`HERDR_SOCKET_PATH`, then `HERDR_SESSION`, then the
* default session, under `$XDG_CONFIG_HOME/herdr` or `~/.config/herdr`), sends one request, and exits 0 only on a `result` envelope — an `error` envelope,
* a refused connection, or silence for 5s exits 1 so `Exec` reports null.
*/
const HERDR_FOCUS_SCRIPT = `
const net = require('node:net'), os = require('node:os'), path = require('node:path')
const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'herdr')
const sock = process.env.HERDR_SOCKET_PATH ||
	(process.env.HERDR_SESSION ? path.join(dir, 'sessions', process.env.HERDR_SESSION, 'herdr.sock') : path.join(dir, 'herdr.sock'))
const c = net.connect(sock)
let buf = ''
const fail = (m) => { process.stderr.write(m + '\\n'); process.exit(1) }
setTimeout(() => fail('timed out waiting for herdr'), 5000)
c.on('error', (e) => fail(String(e.message)))
c.on('connect', () => c.write(JSON.stringify({ id: 'cyber-mux:focus', method: 'pane.focus', params: { pane_id: process.argv[1] } }) + '\\n'))
c.on('data', (d) => {
	buf += d
	const i = buf.indexOf('\\n')
	if (i < 0) return
	const r = JSON.parse(buf.slice(0, i))
	if (r.result) process.exit(0)
	fail(r.error ? r.error.code + ': ' + r.error.message : 'unexpected response')
})
`;
/**
* The pane's workspace and tab, or a throw — so `focus` never issues a workspace/tab switch against a
* pane it couldn't actually resolve.
*/
function parsePaneLocation$2(out, id) {
	const { workspaceId, tabId } = parsePaneRecord(out);
	if (!workspaceId || !tabId) throw new Error(`peer's pane ${id} could not be resolved to beam to`);
	return {
		workspaceId,
		tabId
	};
}
/**
* herdr binds a git worktree to a workspace as a first-class record, and that binding is what its UI
* groups a repo's checkouts by. Only `worktree create`/`worktree open` produce it: `git worktree add`
* followed by `workspace create --cwd <checkout>` yields a workspace herdr does not know is a
* worktree at all, left out of the group. Hence this capability — see `WorktreeWorkspaceCapability`
* for what it deliberately does not own.
*
* Every call pins the source repo with `--cwd <primaryRoot>` rather than relying on the caller's
* ambient process cwd (matching how the git adapter always passes `-C <primaryRoot>`), and opens
* with `--no-focus` so spawning never steals the caller's attention.
*/
function herdrWorktreeCapability() {
	return {
		createInWorkspace(exec, opts) {
			const args = [
				"worktree",
				"create",
				"--cwd",
				opts.primaryRoot,
				"--branch",
				opts.branch,
				"--path",
				opts.path
			];
			if (opts.base) args.push("--base", opts.base);
			if (opts.label) args.push("--label", opts.label);
			args.push("--no-focus");
			const out = exec("herdr", args);
			if (!out) throw new Error(withReason(exec, "herdr worktree create failed"));
			const created = parseWorktreeWorkspace(out, "herdr worktree create");
			carryLaunch(exec, created.target, opts.env, opts.launch);
			return created;
		},
		openInWorkspace(exec, opts) {
			const args = [
				"worktree",
				"open",
				"--cwd",
				opts.primaryRoot,
				"--path",
				opts.path
			];
			if (opts.label) args.push("--label", opts.label);
			args.push("--no-focus");
			const out = exec("herdr", args);
			if (!out) throw new Error(withReason(exec, "herdr worktree open failed"));
			const opened = parseWorktreeWorkspace(out, "herdr worktree open");
			carryLaunch(exec, opened.target, opts.env, opts.launch);
			return opened;
		},
		bindings(exec, opts) {
			return parseWorktreeBindings(exec("herdr", [
				"worktree",
				"list",
				"--cwd",
				opts.primaryRoot
			]));
		},
		releaseWorkspace(exec, workspace, opts) {
			if (opts?.group === false) {
				exec("herdr", [
					"workspace",
					"close",
					workspace
				]);
				return;
			}
			if (exec("herdr", [
				"workspace",
				"close",
				workspace,
				"--group"
			]) !== null) return;
			exec("herdr", [
				"workspace",
				"close",
				workspace
			]);
		}
	};
}
/**
* `herdr workspace create` and `herdr tab create` both emit their new root pane at
* `.result.root_pane.pane_id` (a different path than `pane split`'s `.result.pane.pane_id`).
* `label` names the command in error messages (e.g. "herdr workspace create").
*/
function parseRootPaneId(out, label) {
	return parseOpenedPane(out, label, "root_pane");
}
/**
* Every pane herdr emits carries its own `workspace_id` alongside its `pane_id`, on EVERY route —
* `workspace create` (which reports the workspace it just made), `tab create` (the workspace the tab
* was created in), and `pane split` (the workspace the split landed in, i.e. the caller's). Re-verified
* against herdr 0.8.0. That is why the workspace costs no extra call: it rides in on the same output
* the pane id is already read from, so probing for it separately would buy nothing and cost a round
* trip per open.
*
* The pane id is required — a route that cannot name its pane has failed. The workspace is NOT: it
* is read opportunistically and left absent when missing rather than throwing, so a herdr build that
* stops emitting it degrades to "cannot say" instead of breaking `open` outright. Absent is a
* meaning this seam already has (`OpenedPane.workspace`); a hard failure here would be inventing a
* new one for a field no caller is required to use.
*/
function parseOpenedPane(out, label, key) {
	let pane;
	try {
		pane = JSON.parse(out)?.result?.[key];
	} catch {
		throw new Error(`${label} returned unparseable output: ${out.slice(0, 200)}`);
	}
	return openedPaneFromRecord(pane, out, label, key);
}
/**
* The `OpenedPane` inside one herdr pane record, split out of `parseOpenedPane` so the relocation
* routes can reuse the validation without reusing the PATH: `pane move` reports its pane one level
* deeper (`result.move_result.pane`) than every creating route does. `path` names where the record
* came from so a failure says which field was missing, and `out` is carried only to quote the
* envelope back.
*/
function openedPaneFromRecord(pane, out, label, path) {
	const paneId = pane?.pane_id;
	if (typeof paneId !== "string" || paneId === "") throw new Error(`${label} output had no result.${path}.pane_id: ${out.slice(0, 200)}`);
	const tab = pane?.tab_id;
	if (typeof tab !== "string" || tab === "") throw new Error(`${label} output had no result.${path}.tab_id: ${out.slice(0, 200)}`);
	const workspace = pane?.workspace_id;
	return typeof workspace === "string" && workspace !== "" ? {
		id: paneId,
		tab,
		workspace
	} : {
		id: paneId,
		tab
	};
}
/**
* The pane a `herdr pane move` answers with, at `result.move_result.pane` — the relocated pane's
* CURRENT identity, which on herdr is not always the one that went in.
*
* Reading it is not bookkeeping: herdr pane ids are WORKSPACE-SCOPED, so a move that crosses a
* workspace boundary rewrites the id (measured live on 0.9.0 — `pane move wRE:p1 --tab wRD:t1`
* answered `wRD:p4`). The old id still RESOLVES afterwards, as an alias that reports the new one, so
* a caller holding it is not obviously broken — it is simply absent from `pane list` (measured),
* which is what makes a stale handle fail silently rather than loudly. This envelope is the only
* place the new id appears.
*/
function parseMovedPane(out, label) {
	let pane;
	try {
		pane = JSON.parse(out)?.result?.move_result?.pane;
	} catch {
		throw new Error(`${label} returned unparseable output: ${out.slice(0, 200)}`);
	}
	return openedPaneFromRecord(pane, out, label, "move_result.pane");
}
/**
* `herdr worktree create` and `herdr worktree open` emit the same envelope: the root pane at
* `.result.root_pane.pane_id` (as `workspace create` does), the checkout at
* `.result.worktree.{path,branch}`, and the bound workspace at `.result.workspace.workspace_id`.
* That workspace id IS the binding — the whole reason to route through these instead of plain git.
* `label` names the command in error messages (e.g. "herdr worktree create").
*
* The root pane is read through `parseOpenedPane`, NOT re-parsed here: `root_pane` is the same record
* `workspace create` emits, so it carries the same `tab_id`, and one spelling is what keeps the two
* routes from disagreeing about a field both report. That tab is the region's root tab — what lets a
* caller handed this workspace group or rename it without reaching for the pane id, which would be
* green on tmux and silently broken on herdr.
*/
function parseWorktreeWorkspace(out, label) {
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		throw new Error(`${label} returned unparseable output: ${out.slice(0, 200)}`);
	}
	const result = parsed?.result;
	const target = parseOpenedPane(out, label, "root_pane");
	const workspace = result?.workspace?.workspace_id;
	const path = result?.worktree?.path;
	const branch = result?.worktree?.branch;
	if (typeof path !== "string" || path === "" || typeof branch !== "string" || branch === "") throw new Error(`${label} output had no result.worktree.{path,branch}: ${out.slice(0, 200)}`);
	if (typeof workspace !== "string" || workspace === "") throw new Error(`${label} output had no result.workspace.workspace_id: ${out.slice(0, 200)}`);
	return {
		target,
		worktree: {
			root: resolve(path),
			branch
		},
		workspace
	};
}
/**
* `herdr worktree list` reports every worktree of the repo, each carrying `open_workspace_id` ONLY
* while a workspace is currently open on it. Everything else it reports (branch, linked, prunable)
* is herdr re-reading git — deliberately ignored here; git answers those for every backend.
* Defensive like `listPanes`: a query that cannot be read reports nothing rather than throwing.
*/
function parseWorktreeBindings(out) {
	const bindings = /* @__PURE__ */ new Map();
	if (!out) return bindings;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return bindings;
	}
	const worktrees = parsed?.result?.worktrees ?? [];
	if (!Array.isArray(worktrees)) return bindings;
	for (const entry of worktrees) {
		const path = entry?.path;
		const workspace = entry?.open_workspace_id;
		if (typeof path === "string" && path !== "" && typeof workspace === "string" && workspace !== "") bindings.set(normalizeWorktreePathSync(path), workspace);
	}
	return bindings;
}
/**
* One spelling of `pane read`, taken by `read` for the snapshot AND for its truncation probe — so the
* two differ only in the source and depth they are meant to differ in. `lines` omitted takes herdr's
* own default window for the source.
*/
function paneRead(exec, target, source, lines) {
	const args = [
		"pane",
		"read",
		target.id,
		"--source",
		source
	];
	if (lines != null) args.push("--lines", String(lines));
	return exec("herdr", args) ?? "";
}
/**
* Whether a pane herdr names `cursor` runs Grok Build, decided by cyber-agentkit, which owns harness
* detection. `installedHarnesses()` reports `grok` when the `grok` CLI is on `PATH`, and reports a
* `cursor-agent` only when it is a separate Cursor install: a `cursor-agent` that is the same file as
* `grok` is Grok's installer alias (E-GROK-N1), and `agent` on `PATH` is never accepted (E-GROK-N3).
* So `grok` present and no `cursor` entry is Grok Build; a separate `cursor-agent` keeps the pane
* `cursor`, and so does a machine without the `grok` CLI.
*/
function cursorPaneIsGrok(installed) {
	return installed.some((h) => h.harness === "grok") && !installed.some((h) => h.harness === "cursor");
}
/**
* `herdrMuxAdapter.listPanes`, with the installed-harness probe injectable so a test never scans the
* real `PATH`. The probe runs at most once per listing, and only when a pane reports `cursor`.
*/
function listHerdrPanes(exec, probe = installedHarnesses) {
	const out = exec("herdr", ["pane", "list"]);
	if (!out) return [];
	let panes;
	try {
		panes = JSON.parse(out)?.result?.panes;
	} catch {
		return [];
	}
	if (!Array.isArray(panes)) return [];
	let grok;
	const isGrok = () => grok ??= cursorPaneIsGrok(probe());
	return panes.filter((p) => typeof p?.pane_id === "string").map((p) => {
		const detected = p.agent || void 0;
		const harness = detected === "cursor" && isGrok() ? "grok" : detected;
		const harnessAlias = harness !== detected ? detected : void 0;
		const label = p.label || void 0;
		const agentStatus = toAgentStatus(p.agent_status);
		return {
			id: p.pane_id,
			mux: "herdr",
			floating: false,
			...harness !== void 0 ? { harness } : {},
			...harnessAlias !== void 0 ? { harnessAlias } : {},
			...agentStatus !== void 0 ? { agentStatus } : {},
			...p.cwd !== void 0 ? { cwd: p.cwd } : {},
			...label !== void 0 ? { label } : {}
		};
	});
}
// src/agent-states.ts
/**
* The agent-wait STATE-SET refusal — what an `AgentLifecycle` backend answers when it has the native
* wait but cannot express the state set the caller asked for.
*
* Its own module rather than a member of `agent.ts` for the reason `floating.ts`/`zoom.ts`/`resize.ts`
* are their own modules: the adapters throw it, and `agent.ts` imports `backend.ts`, which imports
* every adapter — so an adapter reaching into `agent.ts` for the class would close a cycle. The class
* lives here and RIDES OUT on the `cyber-mux/agent` subpath (re-exported by `agent.ts`), because the
* capability it belongs to is that subpath's and deliberately not on the core barrel.
*/
/**
* A wait asked for states the backend's native wait cannot name. Distinct from
* `AgentLifecycleUnsupportedError`, and the distinction is the whole point: that one says *this
* backend has no agent wait at all*; this one says *it has one, and its vocabulary is narrower than
* what you asked for*. Collapsing them would tell a caller on otty to "run it on herdr" when the fix
* is to drop one state from `until`.
*
* **Refused by NAME rather than silently narrowed**, which is the only honest answer available. A
* backend that waits on `idle` alone, handed `until: ['idle', 'blocked']`, has exactly three options:
* wait for `idle` only and return it (a wait that ends on a state the caller did not ask for — the
* plausible-wrong-answer shape), wait for all of them (impossible, there is no flag), or say so. It
* says so.
*
* PORTABLE and exit-code-free by design, the same shape every other seam refusal takes. `backend`
* names the backend, `requested` the set that was asked for, and `supported` the set the backend can
* actually end a wait on — so a caller composes the fix without re-deriving any of it.
*/
var AgentWaitStatesUnsupportedError = class extends Error {
	backend;
	requested;
	supported;
	constructor(backend, requested, supported) {
		super(`${backend} can only end an agent wait on ${supported.join(", ")} — asked for ${requested.join(", ")}`);
		this.backend = backend;
		this.requested = requested;
		this.supported = supported;
		this.name = "AgentWaitStatesUnsupportedError";
	}
};
/**
* Refuse an `until` set a backend's native wait cannot express — the single spelling of the refusal,
* so a second backend with a narrow vocabulary cannot drift into a second message.
*
* Takes the backend NAME rather than the adapter, for `refuseFloatingPane`/`refusePaneZoom`'s reason:
* it is called from inside an adapter method while the adapter object is still being constructed, and
* the name is the only thing the error carries anyway.
*/
function refuseAgentWaitStates(backend, requested, supported) {
	throw new AgentWaitStatesUnsupportedError(backend, requested, supported);
}
/**
* Whether `until` is satisfiable by a backend whose native wait ends on exactly `supported`.
*
* An EMPTY or omitted `until` is satisfiable by construction: the seam defines it as *take the
* backend's own default*, and a backend never restates that default in the command it runs — so there
* is nothing to check. A non-empty set is satisfiable only when every state in it is one the backend
* can end on; a set that names a state the backend cannot reach would otherwise end the wait on a
* state nobody asked for.
*/
function agentWaitStatesSatisfiable(until, supported) {
	if (!until || until.length === 0) return true;
	return until.every((state) => supported.includes(state));
}
// src/mux.otty.ts
/**
* otty backend — detected via `$OTTY_PANE_ID`. Drives otty's CLI through `otty pane <verb> …`
* (https://docs.otty.sh/reference/cli), the same synchronous-CLI shape the other backends use.
*
* otty is a native terminal-centric workspace app with integrated multiplexing (Windows > Tabs >
* Splits > Panes). Its hierarchy maps onto cyber-mux's placement tiers as:
* - **Workspace** → Window (a new window, spawned via `otty open`)
* - **Tab** → Tab (a new tab via `otty tab new`)
* - **Pane** → Pane (a split via `otty pane split`)
*
* The env variable `$OTTY_PANE_ID` carries the caller's pane identity — analogous to `$TMUX_PANE`
* or `$WEZTERM_PANE`. `$OTTY_SOCKET` is the IPC socket path (detection hint only).
*
* Probed from the otty docs only — otty is a GUI-only app not installed in this sandbox, so
* nothing here carries the "verified against a live binary" claim `mux.tmux.ts`/`mux.herdr.ts`
* make; it makes the same honest disclaimer the other GUI-based adapters do.
*
* Real capability shape from the docs:
*
* - **Pane is the terminal unit.** `OTTY_PANE_ID` is the self-identity env var and `LivePane.id`
*   carries a pane id. `--at tab` maps to `otty tab new`; `--at pane:*` maps to `otty pane split`.
* - **Window is the workspace tier.** `otty open` ALWAYS creates a genuinely separate window —
*   there is no `--new-window` flag on it — reported as `OpenedPane.workspace`. It names the window
*   at birth with the documented `--title`.
* - **No `--env` on any route.** Like wezterm/zellij/cmux, env is native at no tier, so every open
*   rides the `envFallback` compensation (an `env K=V` prefix on the launch command, or a stderr
*   warning when there is no command to ride).
* - **`--cwd` is REAL on `pane split` and unevidenced on `tab new`** (#163) — and the two halves rest
*   on different ground, which is the whole point of splitting them.
*   `/reference/cli` mentions `--cwd` nowhere, and #163 read that silence as a fabricated flag on
*   both routes. It is not: `/agents/orchestration` gives
*   `otty pane split --direction right --cwd "$PWD" --no-focus --json` as a hand-runnable command, so
*   the split route's `--cwd` is documented by otty itself and STAYS. That page also settles what the
*   reference is worth here — it demonstrates two flags (`--cwd`, `--no-focus`) the reference omits,
*   and the reference's window/tab/pane section is prose plus examples with no flag table at all, so
*   it enumerates nothing and its silence proves nothing. Measured 2026-09-08 over all 141 URLs in
*   `docs.otty.sh/sitemap.xml`: `--cwd` and `--no-focus` each occur on exactly ONE page, that one.
*   `tab new` gets no such rescue. Nothing on any of the 141 pages shows a working directory on it —
*   the only `tab new` with flags is `--command`/`--title` — and otty publishes no source to settle
*   it, so the flag is neither evidenced nor disproven. So this route takes the answer that is
*   CORRECT UNDER BOTH READINGS instead of betting on either: `--cwd` is dropped and the directory
*   rides a `cd` on the command line, which works whether or not the flag exists, where sending a
*   flag otty does not take fails EVERY `--at tab` open outright. That is the shape `mux.cmux.ts`
*   landed for the same wall (see `runLaunch`); it is a shell-level cd, so it lands in the tab's
*   shell history and only means anything in a shell pane. If someone with a Mac runs
*   `otty tab new --help` and finds `--cwd`, this route should go back to the native flag.
*   The WORKSPACE tier is unaffected either way: `otty open [path]` takes the directory as a
*   documented POSITIONAL and always did.
* - **Split direction is a VALUE, not a flag.** `otty pane split --direction <right|left|up|down>`;
*   `pane:right`/`pane:down` map to `right`/`down`. There is no `--bottom` in that vocabulary.
* - **Splits CAN be sized** — `otty pane split --size` is documented as the NEW pane's share, so
*   `ratio` (the fraction kept by the ORIGINAL) inverts to `1 - ratio`, the same inversion
*   `mux.cmux.ts` and `mux.wezterm.ts` document. otty's units are a WHOLE PERCENT over a documented
*   10-90 range, not cmux's 0-1 fraction. `canSizeSplits` is true.
* - **Naming a tab happens at birth.** `otty tab new --title` is documented, so `--at tab` names the
*   tab in the creating call instead of a follow-up `rename` — the same fix `open` at the window
*   tier already makes with its own `--title`.
* - **`send-keys` mixes text and key tokens.** `otty pane send-keys --pane <id> -- "text" key:Enter`
*   can do both in one call. We implement `sendText` and `sendKeys` separately per the contract.
* - **No pane-tier `rename`.** The reference scopes the shared verbs as "show, list, new, close,
*   focus, rename (window/tab), move (tab)" and then enumerates what panes have *additionally* —
*   "split, zoom, resize, send-keys, send-text, run, exec, wait, and capture". `rename` is in
*   neither list for `pane`, so this adapter names a tab and REFUSES to name a pane, exactly as
*   `mux.wezterm.ts` does for the same reason.
* - **`otty pane zoom` exists and cannot be driven from the docs.** The reference names the verb once
*   and gives it no flags, no example, and no read-back field, while spelling out the flags of its
*   neighbours `split` and `resize`. An absolute zoom needs a write vocabulary and a state read and
*   the docs supply neither, so `setPaneZoom` refuses BY NAME rather than guessing a flag otty may
*   silently ignore. `otty pane zoom --help` on a real machine settles it; see `setPaneZoom`.
* - **No pane geometry adapter.** `otty panes --json` does not report position, so `regions` is not
*   implementable. `template save` refuses on otty by naming the backend.
* - **A NATIVE agent-lifecycle wait exists, and it is `otty pane wait`** — not the `otty watch:<agent>`
*   issue #134 proposed, whose positional is an agent session id no documented pane read can produce.
*   `pane wait` is pane-selected, blocking, and on an agent pane blocks on what the agent itself
*   reports, so `agentLifecycle` is PRESENT here — otty is the second backend with the capability
*   after herdr. It ends on `idle` alone; see `agentLifecycle` below for the three named limits.
* - **No git-worktree concept in the CLI.** No `worktree` subcommand, so — like tmux, wezterm,
*   zellij, and cmux — this backend never binds a worktree to a workspace; callers fall back to
*   plain git plus `open()`.
*/
function createOttyAdapter(deps) {
	const adapter = {
		name: "otty",
		/**
		* `true`. otty's `pane split` documents `--size`, and unlike its sibling `pane resize` (which
		* counts CELLS, and is why `resizePane` stays refused) `--size` is a SHARE of the split region —
		* a unit the seam's `ratio` can be converted into without knowing the region's extent, which is
		* the one thing otty cannot report.
		*
		* The conversion is not the identity, and the direction of it is the whole risk here: `--size` is
		* the NEW pane's share while `ratio` is the fraction kept by the ORIGINAL, so it inverts —
		* see `toOttySize`.
		*
		* Read off otty's documented CLI, NOT verified against a live binary — no otty on the machine
		* this was written on, matching the rest of this header.
		*/
		canSizeSplits: true,
		/**
		* `false`, and this is an ADAPTER-WIDE floor: the declaration is one bit covering every tier, so
		* it can only be `true` when no tier steals focus. `tab new` and `open` document no
		* suppress-focus flag, and `from` is honored by focusing the target pane first (`open` below),
		* so an open moves the user twice over.
		*
		* The `pane split` half of that reason is now known to be WRONG and is left standing only
		* because it does not move this bit: `--no-focus` IS real on `pane split` — otty's
		* `/agents/orchestration` runs `otty pane split --direction right --cwd "$PWD" --no-focus
		* --json` — and this adapter does not pass it. Found while settling #163's `--cwd`; acting on it
		* is a behavior change on a different seam member and belongs to its own unit of work (#133 is
		* where this declaration was set).
		*
		* Read off otty's documented CLI, NOT verified against a live binary — no otty on the machine
		* this was written on, matching the rest of this header.
		*/
		/**
		* `'restored'`. The old `false` gave two reasons and one of them is gone: `pane split` DOES take
		* `--no-focus` — otty's own `/agents/orchestration` page runs `otty pane split --direction right
		* --cwd "$PWD" --no-focus --json` (issue #172) — while `tab new` and `open` still document none,
		* and `from` is still honored by FOCUSING the anchor pane first because otty's split has no
		* target flag. That anchor move happens before the open runs, so no flag on the open can
		* suppress it.
		*
		* Undoing it is what issue #152 asked for and what this declares. The restore is right whether
		* or not the documented flag behaves as documented: if the new pane does not take focus,
		* re-focusing the caller's own pane is a no-op; if it does, it is the fix.
		*
		* `--no-focus` itself is deliberately NOT passed here — that is #172's change, it needs a Mac to
		* confirm, and an unverified flag would make the outcome depend on being right about a docs
		* read that this behavior does not need.
		*
		* DOCS-READ, not live: otty is macOS/Windows-GUI-only and `live-backends` cannot exercise it
		* (#128).
		*/
		focusOnOpen: "restored",
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "pane:float") refuseFloatingPane(adapter.name);
			if (opts.ratio != null) assertRatioInRange(opts.ratio);
			return restoringFocus({
				read: () => soleFocusedPane(listOttyPanes(exec), (r) => r.is_focused, (r) => r.id),
				restore: (pane) => adapter.focus(exec, { id: pane })
			}, () => {
				if (at === "workspace") {
					const args = ["open"];
					if (opts.label) args.push("--title", opts.label);
					if (opts.cwd) args.push(opts.cwd);
					const out = exec("otty", args);
					if (!out) throw new Error(withReason(exec, "otty open failed"));
					const parsed = parseOttyOutput(out);
					if (!parsed.window_id) throw new Error("otty open did not report the window id");
					const paneId = parsed.pane_id;
					if (!paneId) throw new Error("otty open did not report the initial pane id");
					const opened = openedPane$1(paneId, parsed.tab_id, parsed.window_id);
					runLaunch$2(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (at === "tab") {
					const args = ["tab", "new"];
					if (opts.label) args.push("--title", opts.label);
					const out = exec("otty", args);
					if (!out) throw new Error(withReason(exec, "otty tab new failed"));
					const parsed = parseOttyOutput(out);
					const paneId = parsed.pane_id;
					if (!paneId) throw new Error("otty tab new did not report the pane id");
					const opened = openedPane$1(paneId, parsed.tab_id, deps.window);
					runLaunch$2(adapter, exec, opened, opts.env, opts.launch, opts.cwd);
					return opened;
				}
				if (opts.from) adapter.focus(exec, opts.from);
				const args = [
					"pane",
					"split",
					"--direction",
					at === "pane:down" ? "down" : "right"
				];
				if (opts.cwd) args.push("--cwd", opts.cwd);
				if (opts.ratio != null) {
					const { size, requested } = toOttySize(opts.ratio);
					if (size !== requested) process.stderr.write(`otty sizes a split between 10% and 90% — ratio ${opts.ratio} asked for a ${requested}% new pane, so ${size}% was used instead\n`);
					args.push("--size", String(size));
				}
				const out = exec("otty", args);
				if (!out) throw new Error(withReason(exec, "otty pane split failed"));
				const parsed = parseOttyOutput(out);
				const paneId = parsed.pane_id;
				if (!paneId) throw new Error("otty pane split did not report the pane id");
				const opened = openedPane$1(paneId, parsed.tab_id, deps.window);
				if (opts.label) process.stderr.write(`otty cannot name a pane — "${opts.label}" was not set on pane ${opened.id}\n`);
				runLaunch$2(adapter, exec, opened, opts.env, opts.launch);
				return opened;
			});
		},
		rename(exec, target, tier, name) {
			if (tier === "tab") {
				exec("otty", [
					"tab",
					"rename",
					"--tab",
					target.id,
					"--title",
					name
				]);
				return;
			}
			throw new Error(`otty cannot name a pane (only a window or tab) — asked to rename ${target.id}`);
		},
		group() {},
		sendText(exec, target, text) {
			exec("otty", [
				"pane",
				"send-keys",
				"--pane",
				target.id,
				"--",
				text
			]);
		},
		sendKeys(exec, target, keys) {
			const keyTokens = keys.map((k) => `key:${toOttyKey(k)}`);
			exec("otty", [
				"pane",
				"send-keys",
				"--pane",
				target.id,
				"--",
				...keyTokens
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			exec("otty", [
				"pane",
				"send-keys",
				"--pane",
				target.id,
				"--",
				text,
				"key:Enter"
			]);
		},
		read(exec, target, opts) {
			const args = [
				"pane",
				"capture",
				"--pane",
				target.id
			];
			if (opts?.lines != null) args.push("--lines", String(opts.lines));
			return { text: exec("otty", args) ?? "" };
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			exec("otty", [
				"pane",
				"focus",
				"--pane",
				target.id
			]);
		},
		teardown(exec, target) {
			exec("otty", [
				"pane",
				"close",
				"--pane",
				target.id
			]);
		},
		paneExists(exec, target) {
			return listOttyPanes(exec).some((p) => p.id === target.id);
		},
		isPaneFocused(exec, target) {
			const found = listOttyPanes(exec).find((p) => p.id === target.id);
			if (!found) return void 0;
			return typeof found.is_focused === "boolean" ? found.is_focused : void 0;
		},
		/**
		* REFUSED BY NAME — and for a DIFFERENT reason from cmux's, which is why the two are not
		* collapsed into one note. otty HAS the verb; what it does not have is any documented way to
		* drive it absolutely. No `canZoomPanes` above is the declaration; this is the enforcement.
		*
		* **And the reference is not the whole corpus, which is the first thing #163 established here** —
		* `/agents/orchestration` demonstrates `--cwd` and `--no-focus` on `pane split`, two flags
		* `/reference/cli` omits entirely. So that page was checked for this member too, and it does not
		* mention zoom at ALL: the word appears nowhere on it, and the `otty pane …` commands it runs by
		* hand are `list`, `split`, `run`, `exec`, `capture`, `wait` and `close`. The one page that has
		* been shown to carry flags the reference drops carries nothing for `zoom`.
		*
		* `zoom` is named exactly once on the whole CLI reference — "Panes additionally have `split`
		* (`--direction right|left|up|down`), `zoom`, `resize`, `send-keys`, `send-text`, `run`, `exec`,
		* `wait`, and `capture`" — with no flag list, no example, and no `--on`/`--off`/`--toggle`
		* anywhere on the page. Its neighbors `split` and `resize` get their flags spelled out in that
		* same sentence, so the omission is the docs' own, not a reading failure. Nothing in the docs
		* reports zoom state back either: `otty panes --json` is documented but its row fields never
		* are, and `/reference/keybindings` gives one binding, "Zoom / unzoom split ⌘⇧↩", doing both
		* directions — which HINTS a toggle and settles nothing about the CLI.
		*
		* Both halves of an absolute set are therefore missing: the write, whose vocabulary is unknown,
		* and the read that write would have to be guarded by. Guessing a spelling would ship a flag
		* otty may silently ignore — the exact silent-success failure `mux.cmux.ts` documents on its
		* `resize-pane -Z` shim — and a bare `otty pane zoom` fired blind is the toggle
		* `MuxAdapter.setPaneZoom` exists to refuse to be: it could be asked for "big" and deliver
		* "small". This is `resizePane`'s refusal shape exactly: a backend with the neighbouring
		* primitive but not the fact the seam's verb needs does not get the verb.
		*
		* **One command settles it** on a machine with otty: `otty pane zoom --help`. If it takes an
		* absolute on/off, this becomes a two-line implementation and the declaration flips; if it is a
		* bare toggle, the refusal stands until `otty panes --json` is shown to carry a zoom field. See
		* issue #128 for the missing real-boundary suite that would run it.
		*/
		setPaneZoom() {
			refusePaneZoom("otty");
		},
		/**
		* `undefined` — no documented zoom field on any otty listing, so the backend cannot be asked.
		* Never `false`: otty's own keybinding reference shows a user can zoom a split with ⌘⇧↩, so a
		* `false` here would be a confident lie about a pane they just zoomed. `isPaneFocused`'s wezterm
		* shape, and the same distinction `mux.cmux.ts` draws.
		*
		* This is a docs-read answer like the rest of this file, and it is the half that would change
		* first: if `otty panes --json` turns out to carry a zoom column, this member can answer for
		* real even while `setPaneZoom` stays refused, because a read needs no flag vocabulary.
		*/
		isPaneZoomed() {},
		/**
		* Refused BY NAME, and this is `setPaneZoom`'s refusal one member over rather than a claim that
		* otty cannot relocate panes. It plainly can — the docs publish it as a MOUSE GESTURE ("drag a
		* pane onto the tab strip to move it out into its own new tab", "drag it outside the window to
		* tear it off") and as a right-click menu item ("Move Tab to New Window"). What they do not
		* publish is a way for a program to ask.
		*
		* The CLI reference names `move` for the TAB tier only — "Common subcommands across the three:
		* `show`, `list`, `new`, `close`, `focus`, `rename` (window/tab), `move` (tab)" — with no flag
		* list, no example, and no destination grammar anywhere in the corpus; `/agents/orchestration`,
		* the one page that carries flags the reference drops (`--cwd`, `--no-focus`), names neither
		* verb. So the write vocabulary is unknown and there is no read to verify a guess landed
		* against. A blind guess at a destination flag is exactly what a refusal is for: otty's parser
		* would either fail or, worse, ignore it.
		*
		* RECHECK TRIGGER: `otty tab move --help` and `otty pane --help` on a machine with otty — see
		* issue #128 for the missing real-boundary suite. Absence from a docs page is not evidence a
		* verb does not exist, and this refusal claims only that nothing publishes how to drive one.
		*/
		movePane() {
			refusePaneMove("otty");
		},
		/** Refused BY NAME, for `movePane`'s reason: the break-out is a GUI gesture with no CLI spelling. */
		breakPane() {
			refusePaneBreak("otty");
		},
		listPanes(exec) {
			return listOttyPanes(exec).map((p) => {
				const pane = {
					id: p.id,
					mux: "otty",
					floating: false
				};
				if (p.cwd) pane.cwd = p.cwd;
				if (p.title) pane.label = p.title;
				return pane;
			});
		},
		/**
		* The native agent-lifecycle wait — otty is the SECOND backend to have one, after herdr, and it
		* is a different primitive from the one issue #134 named.
		*
		* **Not `otty watch:<agent> <id>`, which is what #134 proposed and what the earlier verdict on it
		* measured.** That command's positional is an AGENT SESSION id ("the one from Agent History" —
		* `/workflows/cli-usage`), not a pane id; its whole flag table is `--interval-ms`,
		* `--timeout-secs`, `--unknown-timeout-secs`, `-v` with no pane selector; the agent KIND is baked
		* into the verb (`watch:claude` / `watch:codex` / `watch:opencode`); and no documented CLI read
		* maps a pane id to either fact — otty binds them the other way, internally, by process tree
		* (`/agents/supported-agents`). All of that still holds, and it is why `watch:` is not used here.
		*
		* **`otty pane wait` is the one that fits, and it was missed the first time round.** It is
		* pane-selected with the same `--pane <id|index>` every other pane verb takes, it blocks, and on
		* an agent pane the state it blocks on is the AGENT's own:
		*
		* > It exits 0 as soon as the pane is idle. For a pane running a coding agent, idle is what the
		* > agent reports — an agent owns its terminal for its whole life, so "back at a shell prompt"
		* > never happens there. […] A pane that can report neither exits 6 and says so; a timeout exits
		* > 9 naming the panes still busy. — `/workflows/cli-usage`
		*
		* `/agents/orchestration` lists it beside `watch:` for the same job ("Block until a build, a
		* pane, a tab or another agent is idle — `otty pane wait` / `otty watch:<agent>`") and
		* `/agents/skills` says the same in prose. That is `AgentLifecycle`'s contract exactly: native,
		* blocking, per-pane, on a state the backend derives itself — so this capability is PRESENT
		* rather than absent, and no `read()`-polling lookalike is involved.
		*
		* **Three things this cannot do, each named rather than papered over:**
		*
		* 1. **It ends on `idle` and nothing else**, so any `until` naming another state is refused BY
		*    NAME (`refuseAgentWaitStates`). Narrowing it silently would end the wait on a state the
		*    caller did not ask for.
		* 2. **Exit codes are invisible through the `Exec` seam.** otty distinguishes satisfied (0) from
		*    no-reportable-state (6), no-such-pane (4) and timeout (9) by exit code alone, and `Exec`
		*    returns `string | null` with no code. So this tells satisfied from not-satisfied — the
		*    distinction the seam needs — and folds the three failures into one throw whose message
		*    carries otty's own words via `withReason`. It does NOT branch on `exec.lastError`: that is
		*    documented diagnostic-only and a runner is free never to set it, so a guard keyed on it
		*    would be a live no-op.
		* 3. **A pane with NO agent answers `idle` when its shell is at a prompt.** That is a real
		*    divergence from herdr, which throws `agent_not_found`, and it cannot be guarded here: the
		*    "which agent sits in which" read `/agents/orchestration` credits to `otty pane list` has no
		*    documented output schema anywhere in the 141 pages, so there is no field to check. A caller
		*    that waits on a pane it did not start an agent in gets shell-idle under an agent name.
		*
		* Read off otty's documented CLI over all 141 URLs in `docs.otty.sh/sitemap.xml`, measured
		* 2026-09-08 — NOT verified against a live binary, matching this file's header. #128 tracks the
		* missing real-boundary suite; one `otty pane wait --help` on a Mac settles the flag table.
		*/
		agentLifecycle: { waitForState(exec, target, opts) {
			if (!agentWaitStatesSatisfiable(opts.until, OTTY_WAIT_STATES)) refuseAgentWaitStates(adapter.name, opts.until ?? [], OTTY_WAIT_STATES);
			const args = [
				"pane",
				"wait",
				"--pane",
				target.id
			];
			if (opts.timeoutMs != null) args.push("--timeout-secs", String(toOttyTimeoutSecs(opts.timeoutMs)));
			if (exec("otty", args) === null) throw new Error(withReason(exec, `otty pane wait did not reach idle for pane ${target.id}`));
			return "idle";
		} }
	};
	return withJumpHistory(adapter);
}
createOttyAdapter({});
function parseOttyOutput(out) {
	try {
		return JSON.parse(out);
	} catch {
		return {};
	}
}
function listOttyPanes(exec) {
	const out = exec("otty", ["panes", "--json"]);
	if (!out) return [];
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	const panes = [];
	for (const p of parsed) if (p?.pane_id) panes.push({
		id: p.pane_id,
		title: p.title,
		cwd: p.cwd,
		is_focused: p.is_focused
	});
	return panes;
}
function openedPane$1(paneId, tabId, window) {
	const opened = {
		id: paneId,
		tab: tabId ?? paneId
	};
	if (window) opened.workspace = window;
	return opened;
}
/**
* Run the caller's launch command in the freshly opened space, carrying whatever the route could not
* set natively.
*
* `cwd` is passed by the `tab` route ALONE — the one route with no working-directory flag to send
* (the header says why). The other two routes pass none, and for the same reason: they already set
* the directory natively — `pane split --cwd`, and `otty open [path]`'s positional — so a `cd` there
* would push into shell history a directory the pane is already in.
*
* Both compensations — the env prefix and the `cd` — and the order they compose in are
* `launchFallback`'s (`env-fallback.ts`); this route hands it what it lost and submits what comes
* back. `mux.cmux.ts` calls the same function for the same reason, which is why the rule lives there
* and not here.
*/
function runLaunch$2(adapter, exec, target, env, launch, cwd) {
	const fallback = launchFallback(env, launch, cwd);
	if (fallback.kind === "dropped") process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this otty pane — otty has no --env flag on pane split/tab new/open
`);
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/**
* The `AgentStatus` values `otty pane wait` can end a wait on — exactly one.
*
* otty's own state vocabulary is wider than this (its hooks report `processing | idle | awaiting`, per
* `/reference/cli`; `/vt/osc/osc-26` spells the same report a second way as
* `running | awaiting-approval | finished`, an inconsistency inside otty's own docs that nothing here
* has to resolve). None of that is reachable: `pane wait` takes no `--until`, and the only end
* condition any page states for it is idle. So this is what the WAIT can promise, not what otty knows.
*/
const OTTY_WAIT_STATES = ["idle"];
/**
* The seam's `timeoutMs` as otty's `--timeout-secs`, rounded UP and floored at one second.
*
* Both halves guard the same failure, and it is the one that matters: `--timeout-secs 0` is otty's
* spelling for *wait forever*, which is what OMITTING `timeoutMs` already means at the seam. So a
* sub-second bound must never round to 0 — that would silently convert a caller's bounded wait into an
* unbounded one, in a command that blocks. Rounding up costs at most 999ms of extra patience;
* rounding down costs the timeout entirely.
*
* The granularity loss is otty's, not this adapter's: herdr's `--timeout` takes milliseconds and is
* passed through verbatim.
*/
function toOttyTimeoutSecs(timeoutMs) {
	return Math.max(1, Math.ceil(timeoutMs / 1e3));
}
/** otty's documented `--size` range on `pane split`: a whole percent, 10 through 90. */
const OTTY_MIN_SIZE = 10;
const OTTY_MAX_SIZE = 90;
/**
* The seam's `ratio` as otty's `--size`, plus what was asked for before the range clamp.
*
* Two conversions, both of which are silent wrong-sized panes when wrong:
*
* - **The inversion.** `ratio` is the fraction kept by the ORIGINAL pane; otty's `--size` is *"the
*   NEW pane's share"*, so the value passed is `1 - ratio`. That is the same direction `mux.cmux.ts`
*   (`--size`) and `mux.wezterm.ts` (`--percent`) already document, and the OPPOSITE of herdr's
*   `--ratio`, which sizes the original and passes through verbatim.
* - **The units.** cmux takes a 0-1 fraction; otty documents a whole percent over the range 10-90,
*   so this scales and rounds like `toWeztermSize` and then clamps into otty's range. A ratio
*   outside `0 < ratio < 1` is refused by the seam's own guard before either happens.
*
* The clamp is reported back so the caller can be told (see `open`): otty rejects a `--size` outside
* 10-90, so a ratio like `0.95` has no faithful rendering — the choice is a near miss it is told
* about, or a split that does not open at all.
*
* Read off otty's documented CLI, NOT verified against a live binary — no otty on the machine this
* was written on, matching this file's header. #128 tracks the missing live suite.
*/
function toOttySize(ratio) {
	assertRatioInRange(ratio);
	const requested = Math.round((1 - ratio) * 100);
	return {
		requested,
		size: Math.min(OTTY_MAX_SIZE, Math.max(OTTY_MIN_SIZE, requested))
	};
}
/**
* The core key vocabulary's otty spelling. otty uses PascalCase key names: Enter, Tab, Escape, etc.
*/
const OTTY_KEY_RENAMES = { "C-c": "Ctrl+c" };
function toOttyKey(key) {
	return OTTY_KEY_RENAMES[key] ?? key;
}
// src/mux.rmux.ts
/**
* rmux backend — an async Rust reimplementation of the tmux command language (`Helvesec/rmux`),
* detected via `$RMUX`.
*
* **A near-copy of `mux.tmux.ts`, on purpose.** rmux reimplements ~90 commands under tmux's own
* names, flags, target syntax and `#{…}` format vocabulary, so the argv this adapter emits is
* tmux's argv with a different binary in front of it. The alternative — one shared implementation
* parameterized by binary name — was considered and REJECTED; the reasoning is in the ADR log
* (`.agents/spec/design/decisions`, `136-rmux-adapter`). The short form: rmux is a separate project
* that TRACKS tmux rather than a tmux version, so every future divergence would land as a
* conditional inside the tmux adapter, which is the seam's own argument against emulation; and the
* two already differ in the one member that matters most here (`canFloatPanes`), whose long
* justification on each side is about a *different binary's* command set. A shared file could not
* carry both verification claims honestly, and this repo's comments are verification claims.
*
* **Probed against a live binary — rmux 0.10.0, 2026-08-26**, on an isolated socket
* (`rmux -L … new-session -d`), not read off documentation. Every claim below that says "verified"
* names a command that was actually run. What was NOT covered: nothing was driven on Windows or
* macOS (rmux runs natively on both, and that portability is the strategic reason this backend
* exists), and no rmux version other than 0.10.0 was exercised.
*/
/**
* The rmux window user option `MuxOpenOptions.workspaceGroup` is stored in — the same `@`-prefixed
* user option tmux uses, because rmux implements tmux's user-option mechanism unchanged.
*
* Verified live on 0.10.0: `set-option -w -t @0 @cm_ws grp1` then `list-windows -F '#{@cm_ws}'`
* read `grp1` back, and `list-windows -f '#{==:#{@cm_ws},grp1}'` filtered SERVER-SIDE to that
* window. Both halves matter — the read alone would leave the filter a docs claim.
*
* Deliberately the SAME option name as tmux's (`TMUX_WORKSPACE_GROUP_OPTION`), not a namespaced
* twin: the tag identifies a cyber-mux workspace group, and the two backends never share a server,
* so a second spelling would buy nothing and cost a way for the two to drift. Named here rather
* than spelled at each use so this adapter's write side and every read side cannot drift.
* Server-lifetime, like every window: it dies with the rmux daemon, along with the windows it tags.
*/
const RMUX_WORKSPACE_GROUP_OPTION = "@cm_ws";
/**
* The rmux window user option a grouped window's OWN name is stored in — the name the caller gave
* the tab, beside the group id, because rmux inherits tmux's single `window_name` field and so
* inherits the problem it creates.
*
* See `TMUX_TAB_NAME_OPTION` in `mux.tmux.ts` for the full argument; it transfers intact, because
* the constraint is tmux's data model and rmux reimplements that model. In brief: a caller that
* composes a display name out of a tab's name (`pool - editor`) has destroyed `editor`, splitting
* on the separator is ambiguous, and reading the display name verbatim re-prefixes it on every
* round trip. So the original is stored here and read back from here.
*
* Verified live on 0.10.0 alongside the group tag: `set-option -w -t @0 @cm_tab editor` read back
* through `display-message -p -t %1 '#{@cm_tab}'` as `editor`.
*/
const RMUX_TAB_NAME_OPTION = "@cm_tab";
/** rmux backend — detected via `$RMUX`. */
const rmuxMuxAdapter = withJumpHistory({
	name: "rmux",
	canSizeSplits: true,
	/**
	* Every route passes `-d`, so no open moves the attached client — the same answer tmux gives, and
	* for the same reason, since rmux reimplements tmux's command language and inherits the behavior
	* along with the flag. Verified live on 0.10.0 rather than inherited from that resemblance, on an
	* isolated socket: a bare `split-window` in a session focused on `%0` left `%1` active, `-d` left
	* focus on `%0`, and `-P -F` printed the new id either way. `new-window -d` was already here.
	*
	* There is no focus move to undo on top of that, as on tmux: `-t` targets the pane to split
	* directly, so rmux never has to VISIT a pane to choose it. And no third route to cover — rmux has
	* no `new-pane`, so `pane:float` is refused before any command is issued.
	*/
	/**
	* `true` — `resize-pane -Z`, inherited from tmux's command language along with the rest of it, and
	* verified live on 0.10.0 rather than assumed from the resemblance: `resize-pane (resizep)
	* [-DLMRTUZ] …` in the usage line, and driving `-Z` against a three-pane window on an isolated
	* socket flipped `#{window_zoomed_flag}` and grew `#{pane_width}` from 40 to 80. `-Z` on a window
	* already zoomed on a DIFFERENT pane just unzooms it, exactly as tmux's does, which is why
	* `setPaneZoom` selects the pane first.
	*/
	canZoomPanes: true,
	/**
	* `true` for both, and re-measured on a live rmux 0.10.0 rather than inherited from the command
	* language it shares with tmux: `move-pane -d -h -s %1 -t %2` carried %1 into @1 and left the
	* client on @0, and `break-pane -d -s %1 -P -F` answered `@2 %1`. The `-s` source is honored as
	* named on both — no ACTIVE-pane trap, unlike `resize-pane -Z`.
	*/
	canMovePanes: true,
	canBreakPanes: true,
	/**
	* `'preserved'`, not merely "restored": every creating route passes `-d`, and `-t` names the pane
	* to split directly, so nothing has to VISIT a pane to choose a target. Nothing moves at any
	* instant — the strongest of the three values, and the same one tmux earns for the same reason.
	*/
	focusOnOpen: "preserved",
	open(exec, opts) {
		const at = opts.at ?? "tab";
		const window = at === "workspace" || at === "tab";
		if (at === "pane:float") refuseFloatingPane(rmuxMuxAdapter.name);
		const env = opts.env ? Object.entries(opts.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]) : [];
		const group = window && opts.workspaceGroup != null;
		const format = "#{pane_id}	#{window_id}";
		let args;
		if (window) args = [
			"new-window",
			"-d",
			...env,
			"-c",
			opts.cwd,
			"-P",
			"-F",
			format
		];
		else {
			const from = opts.from ? ["-t", opts.from.id] : [];
			const size = opts.ratio != null ? ["-l", toRmuxSize(opts.ratio)] : [];
			args = [
				"split-window",
				"-d",
				at === "pane:down" ? "-v" : "-h",
				...from,
				...size,
				...env,
				"-c",
				opts.cwd,
				"-P",
				"-F",
				format
			];
		}
		if (window && opts.label) args.splice(1, 0, "-n", opts.label);
		const out = exec("rmux", args);
		if (!out) throw new Error(withReason(exec, `rmux ${args[0]} failed`));
		const [pane, windowId] = splitOpenReport$1(out, args[0]);
		const target = {
			id: pane,
			tab: windowId
		};
		if (group && windowId) rmuxMuxAdapter.group(exec, { id: windowId }, opts.workspaceGroup);
		if (!window && opts.label) rmuxMuxAdapter.rename(exec, target, "pane", opts.label);
		if (opts.launch) rmuxMuxAdapter.submit(exec, target, opts.launch);
		return target;
	},
	rename(exec, target, tier, name) {
		if (tier === "tab") {
			exec("rmux", [
				"rename-window",
				"-t",
				target.id,
				name
			]);
			return;
		}
		exec("rmux", [
			"select-pane",
			"-t",
			target.id,
			"-T",
			name
		]);
	},
	group(exec, target, group, name) {
		exec("rmux", [
			"set-option",
			"-w",
			"-t",
			target.id,
			RMUX_WORKSPACE_GROUP_OPTION,
			group
		]);
		if (name !== void 0) exec("rmux", [
			"set-option",
			"-w",
			"-t",
			target.id,
			RMUX_TAB_NAME_OPTION,
			name
		]);
	},
	sendText(exec, target, text) {
		exec("rmux", [
			"send-keys",
			"-t",
			target.id,
			"-l",
			text
		]);
	},
	sendKeys(exec, target, keys) {
		exec("rmux", [
			"send-keys",
			"-t",
			target.id,
			...keys.map(toRmuxKey)
		]);
	},
	submit(exec, target, text) {
		if (!text) {
			exec("rmux", [
				"send-keys",
				"-t",
				target.id,
				"Enter"
			]);
			return;
		}
		rmuxMuxAdapter.sendText(exec, target, text);
		exec("rmux", [
			"send-keys",
			"-t",
			target.id,
			"Enter"
		]);
	},
	read(exec, target, opts) {
		const text = capturePane$1(exec, target, opts?.lines);
		if (!opts?.truncation) return { text };
		if (opts.lines === "all") return {
			text,
			truncated: false
		};
		return {
			text,
			truncated: isReadTruncated(text, capturePane$1(exec, target, (opts.lines ?? 0) + 1))
		};
	},
	waitForOutput(exec, target, opts) {
		return pollForOutput(rmuxMuxAdapter, exec, target, opts);
	},
	focus(exec, target) {
		const { sessionName, windowId } = parsePaneLocation$1(exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{session_name} #{window_id}"
		]), target.id);
		exec("rmux", [
			"switch-client",
			"-t",
			sessionName
		]);
		exec("rmux", [
			"select-window",
			"-t",
			windowId
		]);
		exec("rmux", [
			"select-pane",
			"-t",
			target.id
		]);
	},
	teardown(exec, target) {
		exec("rmux", [
			"kill-pane",
			"-t",
			target.id
		]);
	},
	paneExists(exec, target) {
		if (exec("rmux", [
			"has-session",
			"-t",
			target.id
		]) !== null) return true;
		return (exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}"
		]) ?? "").split("\n").includes(target.id);
	},
	isPaneFocused(exec, target) {
		const out = exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{pane_active} #{window_active} #{session_attached}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, paneActive, windowActive, sessionAttached] = line.split(" ");
		if (paneActive === void 0 || windowActive === void 0 || sessionAttached === void 0) return void 0;
		return paneActive === "1" && windowActive === "1" && sessionAttached !== "0";
	},
	/**
	* `resize-pane -Z`, tmux's toggle under tmux's name — so this is `mux.tmux.ts`'s `setPaneZoom`
	* verbatim in shape, and every step of it was re-measured on a live rmux 0.10.0 rather than carried
	* over: with `%1` zoomed, `resize-pane -Z -t %2` left every pane at `z=0` and `%1` still active
	* (the zoom follows the ACTIVE pane, not the named one), while `select-pane -t %2` unzoomed the
	* window and moved the active pane, after which `-Z -t %2` zoomed `%2` to the full 80 columns.
	*
	* The state is read first because the seam's member is absolute and rmux's verb is a toggle; the
	* unzoom path needs no `select-pane`, since the guard has already established that this pane is
	* the zoomed one and therefore the active one.
	*/
	setPaneZoom(exec, target, zoomed) {
		if (rmuxMuxAdapter.isPaneZoomed(exec, target) === zoomed) return;
		if (zoomed && exec("rmux", [
			"select-pane",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `rmux could not select pane ${target.id}`));
		if (exec("rmux", [
			"resize-pane",
			"-Z",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `rmux could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`));
	},
	/**
	* `#{window_zoomed_flag}` AND `#{pane_active}`, for tmux's reason and confirmed on rmux 0.10.0
	* rather than inherited: the flag is per WINDOW and read `1` on all three panes of a zoomed window,
	* so the pane that is actually big is the window's ACTIVE one and the per-pane answer is the
	* conjunction.
	*
	* Read out of the `list-panes -a` listing `isPaneFocused` already uses rather than
	* `display-message -p -t <pane>`, which answers a pane that no longer exists with a blank line and
	* exit code 0 — indistinguishable from a real answer whose fields did not expand. A missing LINE is
	* unambiguous, and `undefined` is then the honest report rather than a false `false`.
	*
	* `#{session_attached}` is deliberately not part of this, unlike `isPaneFocused`'s answer: a pane
	* is zoomed in its window whether or not any client is looking.
	*/
	isPaneZoomed(exec, target) {
		const out = exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{window_zoomed_flag} #{pane_active}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, zoomedFlag, paneActive] = line.split(" ");
		return zoomedFlag === "1" && paneActive === "1";
	},
	/**
	* `move-pane -s <src> -t <dst>` with `-h`/`-v` for the side — tmux's spelling, driven on rmux
	* 0.10.0 rather than assumed from it. `-d` keeps the attached client where it is; measured, a
	* `-d` move left both the client's window and the destination's active pane untouched, while
	* without it rmux follows the pane.
	*
	* The re-read afterwards is `mux.tmux.ts`'s, for the same reason: rmux's `move-pane` has no
	* `-P`/`-F`, so the window the pane landed in must be asked for, and asking confirms the pane
	* survived.
	*/
	movePane(exec, target, destination, side) {
		if (exec("rmux", [
			"move-pane",
			"-d",
			side === "down" ? "-v" : "-h",
			"-s",
			target.id,
			"-t",
			destination.id
		]) === null) throw new Error(withReason(exec, `rmux could not move pane ${target.id} to ${destination.id}`));
		return rmuxPaneLocation(exec, target.id, "move");
	},
	/**
	* `break-pane -s <src> -P -F`, which reports the pane and its new window in one call. Driven on
	* 0.10.0: `break-pane -d -s %1` answered `@1 %1`, and a second break of the now-lone %1 answered
	* `@1 %1` again — the same no-op tmux makes, which is why the seam declares that difference from
	* herdr and wezterm rather than normalizing it.
	*
	* `at` is ignored for tmux's reason and not as an oversight: rmux has no workspace tier, so both
	* tiers collapse onto a new Window, and the returned `OpenedPane` reports no `workspace` so a
	* caller sees the collapse.
	*/
	breakPane(exec, target, _at) {
		const out = exec("rmux", [
			"break-pane",
			"-d",
			"-s",
			target.id,
			"-P",
			"-F",
			"#{pane_id} #{window_id}"
		]);
		if (!out) throw new Error(withReason(exec, `rmux could not break out pane ${target.id}`));
		const [pane, window] = out.trim().split(" ");
		if (!pane || !window) throw new Error(`rmux break-pane did not report the pane and window of ${target.id}`);
		return {
			id: pane,
			tab: window
		};
	},
	/**
	* Tab-separated, not space — the same rule `describeRmuxRegion` follows, and for the same reason:
	* `pane_current_path` and `pane_title` can both contain spaces, so a space-separated format makes
	* both fields unrecoverable (`my worker` and `/repo/my dir` cannot be told apart by a space). A tab
	* can appear in neither id nor command, and the two free-text fields are separated by one.
	*/
	listPanes(exec) {
		const out = exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}	#{pane_current_command}	#{pane_current_path}	#{pane_title}	#{host}"
		]);
		if (!out) return [];
		return out.split("\n").filter(Boolean).map((line) => {
			const [id, , cwd, title, host] = line.split("	");
			const pane = {
				id: id ?? "",
				mux: "rmux",
				floating: false
			};
			if (cwd) pane.cwd = cwd;
			const label = paneLabel$1(title, host);
			if (label) pane.label = label;
			return pane;
		}).filter((p) => p.id !== "");
	},
	regions: {
		describeRegion(exec, target) {
			return describeRmuxRegion(exec, target.id);
		},
		/**
		* `resize-pane -x/-y` in CELLS, never `-x <percent>`. rmux reads a percentage against the WINDOW
		* exactly as tmux does, while the seam's `ratio` is a fraction of the pane's own SPLIT REGION —
		* the same number only in a two-pane window, so a nested layout would be sized against the wrong
		* denominator. PROBED rather than inherited from the tmux adapter, because that is this backend's
		* rule (see the header): on rmux 0.10.0 in a 200-column window, `-x 60%` produced a 120-column
		* pane — 60% of the window — with the region's own split at a different fraction entirely.
		*
		* Verified against a live rmux 0.10.0 (`mux.rmux.integration.test.ts`): `-x` sizes the target pane
		* and its sibling absorbs the difference, `-y` does the same on a stacked split, and a resize
		* inside a nested region leaves the outer divider where it was — every case matching tmux 3.7c's
		* behavior number for number, which is what makes the shared `toRmuxResizeCells` arithmetic honest
		* rather than assumed.
		*/
		resizePane(exec, target, ratio) {
			const split = enclosingSplit(describeRmuxRegion(exec, target.id), target.id);
			if (!split) throw new Error(`rmux pane ${target.id} is the only pane in its region — there is no split to resize`);
			const flag = split.direction === "right" ? "-x" : "-y";
			if (exec("rmux", [
				"resize-pane",
				"-t",
				target.id,
				flag,
				String(toRmuxResizeCells(split, ratio))
			]) === null) throw new Error(withReason(exec, `rmux could not resize pane ${target.id}`));
		},
		/**
		* rmux has NO workspace tier — `workspace` and `tab` both collapse onto a Window — so a workspace
		* is not a fact this backend holds. What it holds is the grouping TAG the walk wrote
		* (`MuxOpenOptions.workspaceGroup`, stored in a window user option), so the read here is
		* literally *"which windows carry this group id"*.
		*
		* The tag, never the label. `list-windows -a` spans SESSIONS, so a bare name match would
		* over-collect a same-named window from another session, and taking the workspace off a
		* `<workspace> - <tab>` label is unsound in the first place (`acme - beta - main` splits two ways,
		* both legal). `-f '#{==:#{@cm_ws},<id>}'` keys on what actually identifies the group, filtered
		* server-side — verified live on rmux 0.10.0, which is the half a docs read could not settle.
		*
		* A window with NO tag is a workspace of ONE: the honest answer for a window nobody grouped, and
		* it costs no further call — the caller's own window is the whole workspace.
		*/
		describeWorkspace(exec, target) {
			const out = exec("rmux", [
				"display-message",
				"-p",
				"-t",
				target.id,
				`#{window_id}\t#{${RMUX_WORKSPACE_GROUP_OPTION}}\t#{${RMUX_TAB_NAME_OPTION}}\t#{window_name}`
			]);
			if (!out) throw new Error(withReason(exec, `rmux could not resolve the workspace around pane ${target.id}`));
			const [windowId, group, ownName, ...nameParts] = out.split("\n")[0].split("	");
			if (!windowId) throw new Error(`rmux did not report the window around pane ${target.id}`);
			if (!group) return [rmuxTab(exec, windowId, ownName, nameParts.join("	"))];
			const listed = exec("rmux", [
				"list-windows",
				"-a",
				"-F",
				`#{window_id}\t#{${RMUX_TAB_NAME_OPTION}}\t#{window_name}`,
				"-f",
				`#{==:#{${RMUX_WORKSPACE_GROUP_OPTION}},${group}}`
			]);
			if (!listed) throw new Error(withReason(exec, `rmux could not enumerate the windows grouped as ${group}`));
			const tabs = listed.split("\n").filter(Boolean).map((line) => line.split("	")).filter(([id]) => Boolean(id)).map(([id, own, ...rest]) => rmuxTab(exec, id, own, rest.join("	")));
			if (tabs.length === 0) throw new Error(`rmux reported no windows grouped as ${group}`);
			return tabs;
		}
	}
});
/**
* One window, read as a tab: its id, the tab's OWN name, and its region's geometry.
*
* `ownName` is what `group` stored (`RMUX_TAB_NAME_OPTION`) and it WINS, because `windowName` is the
* display name — on a grouped window that is the composed `pool - editor`, whose `editor` rmux's
* single name field no longer holds. Reporting the display name instead would compound the prefix on
* every capture/apply round trip (`pool - pool - editor`), and splitting it back apart is the unsound
* parse the option exists to refuse.
*
* The window name is the FALLBACK, not a second guess: a window carrying no stored name is one nobody
* composed a display name for, so its name already IS its own name.
*/
function rmuxTab(exec, windowId, ownName, windowName) {
	const tab = {
		id: windowId,
		panes: describeRmuxRegion(exec, windowId)
	};
	const label = ownName || windowName;
	if (label) tab.label = label;
	return tab;
}
/**
* Every pane of the region `id` names, with its rectangle. `id` is a pane id (that pane's own window)
* or a window id (that window) — `list-panes -t` resolves both, which is what lets the region read and
* the workspace read share one query instead of two that could drift apart.
*
* `-t` scopes `list-panes` to ONE window — the region tier, which is what capture captures. Without
* `-a`, so this never reaches the panes of some other window.
*
* `#{pane_left}`/`#{pane_top}` are window-relative, and the widths exclude the divider column rmux
* draws between panes — both verified live on 0.10.0, where an 80x24 window split side by side
* reported `%0 0 0 39 24` and `%1 40 0 40 24` (39 + 40 = 79, not 80). That is exactly what
* `RegionPane.rect` documents, so nothing is adjusted here. The check is not a formality: a backend
* that INCLUDED the divider would silently shift every rect a captured template stores.
*
* Tab-separated, not space: `pane_current_path` and `pane_title` can both contain spaces, and
* splitting a path on spaces is how a directory with one in it silently becomes the wrong pane.
*/
function describeRmuxRegion(exec, id) {
	const out = exec("rmux", [
		"list-panes",
		"-t",
		id,
		"-F",
		"#{pane_id}	#{pane_left}	#{pane_top}	#{pane_width}	#{pane_height}	#{pane_current_path}	#{pane_title}	#{host}"
	]);
	if (!out) throw new Error(withReason(exec, `rmux could not describe the region around pane ${id}`));
	const panes = [];
	for (const line of out.split("\n").filter(Boolean)) {
		const [paneId, left, top, width, height, cwd, title, host] = line.split("	");
		if (!paneId) continue;
		const pane = {
			id: paneId,
			rect: {
				x: Number(left),
				y: Number(top),
				width: Number(width),
				height: Number(height)
			}
		};
		if (cwd) pane.cwd = cwd;
		const label = paneLabel$1(title, host);
		if (label) pane.label = label;
		panes.push(pane);
	}
	if (panes.length === 0) throw new Error(`rmux reported no panes in the region around pane ${id}`);
	return panes;
}
/**
* An rmux pane's label — its title, unless that title is the hostname rmux handed it.
*
* **rmux has no "unset title"**, exactly as tmux has none: it defaults `pane_title` to the hostname
* (verified live on 0.10.0 — every pane of a fresh session reported the machine's hostname, and
* `#{host}` reported the same string). Exporting that would label them all alike, and that label
* would then resolve to every pane in the session — ambiguity manufactured out of nothing. A title
* that differs from the host is one someone set (cyber-mux's own `select-pane -T` among them), so it
* is the author's and survives.
*
* One home for the rule, called by BOTH reads — `listPanes` (which a name resolves against) and
* `describeRmuxRegion` (which a capture exports). Two spellings of a heuristic this load-bearing is
* how the listing and the capture come to disagree about which panes are named.
*/
function paneLabel$1(title, host) {
	return title && title !== host ? title : void 0;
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
function splitOpenReport$1(out, command) {
	const [pane, windowId] = out.split("	");
	if (!pane || !windowId) throw new Error(`rmux ${command} did not report the new pane's id and window id`);
	return [pane, windowId];
}
/**
* Where a pane lives NOW, as the `OpenedPane` a relocation has to answer with — the read `move-pane`
* cannot give, because rmux's has no `-P`/`-F` to report through. `mux.tmux.ts`'s `tmuxPaneLocation`
* one binary over.
*
* Server-wide `list-panes -a` rather than `display-message -p`, which answers a pane that no longer
* exists with a blank line and exit code 0 — a move that silently lost its pane would read as a
* successful one. A missing LINE is unambiguous and throws.
*/
function rmuxPaneLocation(exec, id, verb) {
	const line = (exec("rmux", [
		"list-panes",
		"-a",
		"-F",
		"#{pane_id} #{window_id}"
	]) ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`rmux could not resolve pane ${id} after the ${verb}`);
	const [, windowId] = line.split(" ");
	if (!windowId) throw new Error(`rmux did not report a window for pane ${id} after the ${verb}`);
	return {
		id,
		tab: windowId
	};
}
/**
* The seam's `ratio` as the CELL count `resize-pane -x/-y` wants for the target pane — rmux's copy of
* the tmux adapter's `toTmuxResizeCells`, for the header's reason.
*
* Computed through the SECOND side rather than the target directly, because that is the definition
* `ratioOf` (`region-tree.ts`) reads a live split back with, and a write that used the other formula
* would not round-trip: rmux eats a column for the divider exactly as tmux does (probed on 0.10.0 —
* a 200-column window splits into 119 + 80), so `first / (first + second)` and `1 - second / total`
* disagree by that column. The divider is MEASURED rather than assumed to be one, so nothing here
* depends on that probe staying true.
*/
function toRmuxResizeCells(split, ratio) {
	assertRatioInRange(ratio);
	const second = Math.round((split.targetIsFirst ? 1 - ratio : ratio) * split.extent);
	if (!split.targetIsFirst) return second;
	const divider = split.extent - split.targetExtent - split.otherExtent;
	return split.extent - divider - second;
}
/**
* `ratio` is the fraction kept by the ORIGINAL pane; rmux's `-l` sizes the NEW one, exactly as tmux's
* does. So this INVERTS — `1 - ratio`. The direction was PROBED rather than inherited from the tmux
* adapter: on rmux 0.10.0, `split-window -h -l 30%` in an 80-column window left the original at 55
* columns and gave the new pane 24, which is the new pane taking the 30%. Reading the inversion off
* the sibling adapter is how a shared-by-assumption number comes out silently backwards — a 0.333
* template would size the original pane at 67%.
*
* Percent rather than cells: rmux takes `-l` as either, and a percentage is the only form that means
* the same thing without first querying the region's size.
*/
function toRmuxSize(ratio) {
	assertRatioInRange(ratio);
	return `${Math.round((1 - ratio) * 100)}%`;
}
/**
* The core vocabulary's rmux spelling. Exactly one member differs, and it was PROBED against the live
* binary rather than inherited from `TMUX_KEY_RENAMES`: rmux has no `Backspace` key name, so it falls
* through to tmux's unrecognized-token behavior and TYPES the word. Verified on 0.10.0 —
* `send-keys 'echo DEFX'` then `send-keys Backspace` produced the line `echo DEFXBackspace`, while
* the same sequence with `BSpace` produced `echo DEF`. So rmux's name for that key is `BSpace`, and
* the rename is real behavior on this binary rather than a claim carried over from tmux(1).
*
* Deliberately a rename table, NOT a validation table: a token outside the core is forwarded
* verbatim (the contract), so this must not reject what it does not recognize. Keeping a full rmux
* key list here would make the passthrough a second vocabulary to maintain.
*/
const RMUX_KEY_RENAMES = { Backspace: "BSpace" };
/**
* One spelling of the capture, taken by `read` for the snapshot AND for the one-row-deeper truncation
* probe — so the two differ in exactly the number they disagree about and nothing else. `lines`
* omitted is rmux's own default window: the visible screen, with no `-S` at all.
*/
function capturePane$1(exec, target, lines) {
	const args = [
		"capture-pane",
		"-p",
		"-t",
		target.id
	];
	if (lines === "all") args.push("-S", "-");
	else if (lines != null) args.push("-S", `-${lines}`);
	return exec("rmux", args) ?? "";
}
function toRmuxKey(key) {
	return RMUX_KEY_RENAMES[key] ?? key;
}
/**
* `rmux list-panes -a -F '#{pane_id} #{session_name} #{window_id}'` lists every pane server-wide.
* Resolving fails — no line's pane id matches `id` — when the pane no longer exists in the backend,
* and that must throw so `focus` never issues a switch-client/select-window against a pane it
* couldn't actually resolve.
*/
function parsePaneLocation$1(out, id) {
	const line = (out ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`peer's pane ${id} could not be resolved to beam to`);
	const [, sessionName, windowId] = line.split(" ");
	return {
		sessionName,
		windowId
	};
}
// src/mux.tmux.ts
/**
* The tmux window user option `MuxOpenOptions.workspaceGroup` is stored in. A user option (the
* `@` prefix) is tmux's own mechanism for a value it stores but never interprets, so tmux carries
* the tag without cyber-mux teaching it anything: it survives a window rename, and `list-windows`
* both reads it back (`#{@cm_ws}`) and filters on it server-side (`-f '#{==:#{@cm_ws},<id>}'`).
*
* Named here rather than spelled at each use so the write side and every read side cannot drift.
* Server-lifetime, like every window: it dies with the tmux server, along with the windows it tags.
*/
const TMUX_WORKSPACE_GROUP_OPTION = "@cm_ws";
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
const TMUX_TAB_NAME_OPTION = "@cm_tab";
/**
* Make a value tmux would format-expand mean only itself. `-c`, `new-window -n`, `rename-window` and
* `select-pane -T` are expanded as formats, so `#(…)` in any of them runs a shell command (verified on
* 3.7c with a client attached; without one the job may not start, which hides it). A template supplies
* these through `dir` and `label`. Doubling `#` is the format language's escape; a `#[` style run is
* left alone, since it runs nothing and tmux keeps both halves of a doubled one.
*/
function literal(value) {
	return value.replace(/#+(?![#[])/g, (run) => run + run);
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
function runTmux(exec, args) {
	return exec("tmux", ["-u", ...args]);
}
/** tmux backend — detected via `$TMUX`. */
const tmuxMuxAdapter = withJumpHistory({
	name: "tmux",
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
	focusOnOpen: "preserved",
	open(exec, opts) {
		const at = opts.at ?? "tab";
		const window = at === "workspace" || at === "tab";
		const env = opts.env ? Object.entries(opts.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]) : [];
		const group = window && opts.workspaceGroup != null;
		const format = "#{pane_id}	#{window_id}";
		let args;
		if (at === "pane:float") args = [
			"new-pane",
			"-d",
			...opts.from ? ["-t", opts.from.id] : [],
			...env,
			"-c",
			literal(opts.cwd),
			"-P",
			"-F",
			format
		];
		else if (window) args = [
			"new-window",
			"-d",
			...env,
			"-c",
			literal(opts.cwd),
			"-P",
			"-F",
			format
		];
		else {
			const from = opts.from ? ["-t", opts.from.id] : [];
			const size = opts.ratio != null ? ["-l", toTmuxSize(opts.ratio)] : [];
			args = [
				"split-window",
				"-d",
				at === "pane:down" ? "-v" : "-h",
				...from,
				...size,
				...env,
				"-c",
				literal(opts.cwd),
				"-P",
				"-F",
				format
			];
		}
		if (window && opts.label) args.splice(1, 0, "-n", literal(opts.label));
		const out = runTmux(exec, args);
		if (!out) throw new Error(withReason(exec, `tmux ${args[0]} failed`));
		const [pane, windowId] = splitOpenReport(out, args[0]);
		const target = {
			id: pane,
			tab: windowId
		};
		if (group && windowId) tmuxMuxAdapter.group(exec, { id: windowId }, opts.workspaceGroup);
		if (!window && opts.label) tmuxMuxAdapter.rename(exec, target, "pane", opts.label);
		if (opts.launch) tmuxMuxAdapter.submit(exec, target, opts.launch);
		return target;
	},
	rename(exec, target, tier, name) {
		if (tier === "tab") {
			runTmux(exec, [
				"rename-window",
				"-t",
				target.id,
				literal(name)
			]);
			return;
		}
		runTmux(exec, [
			"select-pane",
			"-t",
			target.id,
			"-T",
			literal(name)
		]);
	},
	group(exec, target, group, name) {
		runTmux(exec, [
			"set-option",
			"-w",
			"-t",
			target.id,
			TMUX_WORKSPACE_GROUP_OPTION,
			group
		]);
		if (name !== void 0) runTmux(exec, [
			"set-option",
			"-w",
			"-t",
			target.id,
			TMUX_TAB_NAME_OPTION,
			name
		]);
	},
	sendText(exec, target, text) {
		runTmux(exec, [
			"send-keys",
			"-t",
			target.id,
			"-l",
			text
		]);
	},
	sendKeys(exec, target, keys) {
		runTmux(exec, [
			"send-keys",
			"-t",
			target.id,
			...keys.map(toTmuxKey)
		]);
	},
	submit(exec, target, text) {
		if (!text) {
			runTmux(exec, [
				"send-keys",
				"-t",
				target.id,
				"Enter"
			]);
			return;
		}
		tmuxMuxAdapter.sendText(exec, target, text);
		runTmux(exec, [
			"send-keys",
			"-t",
			target.id,
			"Enter"
		]);
	},
	read(exec, target, opts) {
		const text = capturePane(exec, target, opts?.lines);
		if (!opts?.truncation) return { text };
		if (opts.lines === "all") return {
			text,
			truncated: false
		};
		return {
			text,
			truncated: isReadTruncated(text, capturePane(exec, target, (opts.lines ?? 0) + 1))
		};
	},
	waitForOutput(exec, target, opts) {
		return pollForOutput(tmuxMuxAdapter, exec, target, opts);
	},
	focus(exec, target) {
		const { sessionName, windowId } = parsePaneLocation(runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{session_name} #{window_id}"
		]), target.id);
		runTmux(exec, [
			"switch-client",
			"-t",
			sessionName
		]);
		runTmux(exec, [
			"select-window",
			"-t",
			windowId
		]);
		runTmux(exec, [
			"select-pane",
			"-t",
			target.id
		]);
	},
	teardown(exec, target) {
		runTmux(exec, [
			"kill-pane",
			"-t",
			target.id
		]);
	},
	paneExists(exec, target) {
		if (runTmux(exec, [
			"has-session",
			"-t",
			target.id
		]) !== null) return true;
		return (runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}"
		]) ?? "").split("\n").includes(target.id);
	},
	isPaneFocused(exec, target) {
		const out = runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{pane_active} #{window_active} #{session_attached}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, paneActive, windowActive, sessionAttached] = line.split(" ");
		if (paneActive === void 0 || windowActive === void 0 || sessionAttached === void 0) return void 0;
		return paneActive === "1" && windowActive === "1" && sessionAttached !== "0";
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
		if (tmuxMuxAdapter.isPaneZoomed(exec, target) === zoomed) return;
		if (zoomed && runTmux(exec, [
			"select-pane",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `tmux could not select pane ${target.id}`));
		if (runTmux(exec, [
			"resize-pane",
			"-Z",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `tmux could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`));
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
		const out = runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{window_zoomed_flag} #{pane_active}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, zoomedFlag, paneActive] = line.split(" ");
		return zoomedFlag === "1" && paneActive === "1";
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
		if (runTmux(exec, [
			"move-pane",
			"-d",
			side === "down" ? "-v" : "-h",
			"-s",
			target.id,
			"-t",
			destination.id
		]) === null) throw new Error(withReason(exec, `tmux could not move pane ${target.id} to ${destination.id}`));
		return tmuxPaneLocation(exec, target.id, "move");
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
		const out = runTmux(exec, [
			"break-pane",
			"-d",
			"-s",
			target.id,
			"-P",
			"-F",
			"#{pane_id} #{window_id}"
		]);
		if (!out) throw new Error(withReason(exec, `tmux could not break out pane ${target.id}`));
		const [pane, window] = out.trim().split(" ");
		if (!pane || !window) throw new Error(`tmux break-pane did not report the pane and window of ${target.id}`);
		return {
			id: pane,
			tab: window
		};
	},
	/**
	* Tab-separated, not space — the same rule `describeTmuxRegion` follows, and for the same reason:
	* `pane_current_path` and `pane_title` can both contain spaces. The old space-separated format
	* recovered the cwd by rejoining everything after the command, which works only while the cwd is
	* the LAST field. A label is a human's and may hold anything, so appending one to that format would
	* make both fields unrecoverable — `my worker` and `/repo/my dir` cannot be told apart by a space.
	* A tab can appear in neither id nor command, and the two free-text fields are separated by one.
	*/
	listPanes(exec) {
		const out = runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}	#{pane_current_command}	#{pane_current_path}	#{pane_title}	#{host}	#{pane_floating_flag}"
		]);
		if (!out) return [];
		return out.split("\n").filter(Boolean).map((line) => {
			const [id, , cwd, title, host, floating] = line.split("	");
			const pane = {
				id: id ?? "",
				mux: "tmux",
				floating: floating === "1"
			};
			if (cwd) pane.cwd = cwd;
			const label = paneLabel(title, host);
			if (label) pane.label = label;
			return pane;
		}).filter((p) => p.id !== "");
	},
	regions: {
		describeRegion(exec, target) {
			return describeTmuxRegion(exec, target.id);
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
			const split = enclosingSplit(describeTmuxRegion(exec, target.id), target.id);
			if (!split) throw new Error(`tmux pane ${target.id} is the only pane in its region — there is no split to resize`);
			const flag = split.direction === "right" ? "-x" : "-y";
			const cells = toTmuxResizeCells(split, ratio);
			if (runTmux(exec, [
				"resize-pane",
				"-t",
				target.id,
				flag,
				String(cells)
			]) === null) throw new Error(withReason(exec, `tmux could not resize pane ${target.id}`));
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
			const out = runTmux(exec, [
				"display-message",
				"-p",
				"-t",
				target.id,
				`#{window_id}\t#{${TMUX_WORKSPACE_GROUP_OPTION}}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`
			]);
			if (!out) throw new Error(withReason(exec, `tmux could not resolve the workspace around pane ${target.id}`));
			const [windowId, group, ownName, ...nameParts] = out.split("\n")[0].split("	");
			if (!windowId) throw new Error(`tmux did not report the window around pane ${target.id}`);
			if (!group) return [tmuxTab(exec, windowId, ownName, nameParts.join("	"))];
			const listed = runTmux(exec, [
				"list-windows",
				"-a",
				"-F",
				`#{window_id}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`,
				"-f",
				`#{==:#{${TMUX_WORKSPACE_GROUP_OPTION}},${group}}`
			]);
			if (!listed) throw new Error(withReason(exec, `tmux could not enumerate the windows grouped as ${group}`));
			const tabs = listed.split("\n").filter(Boolean).map((line) => line.split("	")).filter(([id]) => Boolean(id)).map(([id, own, ...rest]) => tmuxTab(exec, id, own, rest.join("	")));
			if (tabs.length === 0) throw new Error(`tmux reported no windows grouped as ${group}`);
			return tabs;
		}
	}
});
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
function tmuxTab(exec, windowId, ownName, windowName) {
	const tab = {
		id: windowId,
		panes: describeTmuxRegion(exec, windowId)
	};
	const label = ownName || windowName;
	if (label) tab.label = label;
	return tab;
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
function describeTmuxRegion(exec, id) {
	const out = runTmux(exec, [
		"list-panes",
		"-t",
		id,
		"-F",
		"#{pane_id}	#{pane_left}	#{pane_top}	#{pane_width}	#{pane_height}	#{pane_current_path}	#{pane_title}	#{host}"
	]);
	if (!out) throw new Error(withReason(exec, `tmux could not describe the region around pane ${id}`));
	const panes = [];
	for (const line of out.split("\n").filter(Boolean)) {
		const [paneId, left, top, width, height, cwd, title, host] = line.split("	");
		if (!paneId) continue;
		const pane = {
			id: paneId,
			rect: {
				x: Number(left),
				y: Number(top),
				width: Number(width),
				height: Number(height)
			}
		};
		if (cwd) pane.cwd = cwd;
		const label = paneLabel(title, host);
		if (label) pane.label = label;
		panes.push(pane);
	}
	if (panes.length === 0) throw new Error(`tmux reported no panes in the region around pane ${id}`);
	return panes;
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
function paneLabel(title, host) {
	return title && title !== host ? title : void 0;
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
function splitOpenReport(out, command) {
	const [pane, windowId] = out.split("	");
	if (!pane || !windowId) throw new Error(`tmux ${command} did not report the new pane's id and window id`);
	return [pane, windowId];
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
function tmuxPaneLocation(exec, id, verb) {
	const line = (runTmux(exec, [
		"list-panes",
		"-a",
		"-F",
		"#{pane_id} #{window_id}"
	]) ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`tmux could not resolve pane ${id} after the ${verb}`);
	const [, windowId] = line.split(" ");
	if (!windowId) throw new Error(`tmux did not report a window for pane ${id} after the ${verb}`);
	return {
		id,
		tab: windowId
	};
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
function toTmuxResizeCells(split, ratio) {
	assertRatioInRange(ratio);
	const second = Math.round((split.targetIsFirst ? 1 - ratio : ratio) * split.extent);
	if (!split.targetIsFirst) return second;
	const divider = split.extent - split.targetExtent - split.otherExtent;
	return split.extent - divider - second;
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
function toTmuxSize(ratio) {
	assertRatioInRange(ratio);
	return `${Math.round((1 - ratio) * 100)}%`;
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
const TMUX_KEY_RENAMES = { Backspace: "BSpace" };
/**
* One spelling of the capture, taken by `read` for the snapshot AND for the one-row-deeper truncation
* probe — so the two differ in exactly the number they disagree about and nothing else. `lines`
* omitted is tmux's own default window: the visible screen, with no `-S` at all.
*/
function capturePane(exec, target, lines) {
	const args = [
		"capture-pane",
		"-p",
		"-t",
		target.id
	];
	if (lines === "all") args.push("-S", "-");
	else if (lines != null) args.push("-S", `-${lines}`);
	return runTmux(exec, args) ?? "";
}
function toTmuxKey(key) {
	return TMUX_KEY_RENAMES[key] ?? key;
}
/**
* `tmux list-panes -a -F '#{pane_id} #{session_name} #{window_id}'` lists every pane server-wide.
* Resolving fails — no line's pane id matches `id` — when the pane no longer exists in the backend,
* and that must throw so `focus` never issues a switch-client/select-window against a pane it
* couldn't actually resolve.
*/
function parsePaneLocation(out, id) {
	const line = (out ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`peer's pane ${id} could not be resolved to beam to`);
	const [, sessionName, windowId] = line.split(" ");
	return {
		sessionName,
		windowId
	};
}
// src/new-id.ts
/** The real id source — a v4 UUID. The shell binds this; core takes `NewId` as a parameter. */
const nodeNewId = () => randomUUID();
// src/mux.wezterm.ts
/**
* WezTerm backend — detected via `$WEZTERM_PANE`. Drives WezTerm's built-in multiplexer through
* `wezterm cli …` (https://wezterm.org/cli/general.html), the same synchronous-CLI shape tmux and
* herdr already give `Exec`.
*
* Probed from `wezterm cli --help`/the CLI reference docs only — there is no live WezTerm GUI in
* this sandbox, so nothing here carries the "verified against a live binary" claim `session.tmux.ts`
* and `session.herdr.ts` make. Several real capability gaps fell out of that probe, not just missing
* polish:
*
* - **No `--env` on `spawn`/`split-pane` at all.** Unlike herdr (native everywhere except one
*   worktree route), WezTerm's CLI has no env flag on ANY space-creating command — every route is
*   the exception, so `open`'s env always rides the `envFallback` compensation (a `env K=V` prefix
*   on the launch command, or a stderr warning with none to ride), never a native flag.
* - **No way to title a PANE**, at birth or after — `set-tab-title`/`set-window-title` exist, there
*   is no pane equivalent. `rename(..., 'pane', …)` throws; `open`'s pane-tier `label` degrades to a
*   stderr warning rather than silently dropping it or failing the whole open.
* - **A real focus-query primitive, and this file used to deny it.** `cli list-clients --format
*   json` carries `focused_pane_id` per attached client, and it MOVES: measured on the pinned
*   20240203 build with a GUI client attached to a headless mux server, it followed `cli
*   activate-pane` in both directions. `isPaneFocused` reads it and no longer answers a blanket
*   `undefined`. What it deliberately does NOT read is `list --format json`'s `is_active`, which is
*   the seam-shaped trap here: that flag is per-TAB, and the same run measured THREE rows reporting
*   `is_active: true` at once across two tabs and two windows.
* - **A real, natively ABSOLUTE pane zoom, and it is the one thing in this file that WAS driven.**
*   `cli zoom-pane --pane-id <id> --zoom|--unzoom|--toggle`, plus an `is_zoomed` flag on every
*   `cli list --format json` row. Both were exercised against a headless `wezterm-mux-server` on the
*   pinned 20240203 build, so `canZoomPanes`, `setPaneZoom` and `isPaneZoomed` below carry the live
*   claim the rest of this header does not. Issue #142 filed this backend as "needs confirming — no
*   documented zoom verb"; it has one, and a better-shaped one than any other backend here.
* - **No per-key press primitive** — there is no `send-keys`-shaped verb, only `send-text`. The core
*   vocabulary is instead realized by encoding each key as its raw terminal byte sequence and typing
*   it via `send-text --no-paste`; see `WEZTERM_KEY_BYTES`.
* - **No pane geometry** — `list --format json` reports a pane's `size` (rows/cols) but no position,
*   so there is nothing to build a `PaneRect` from. `describeRegion`/`describeWorkspace` are omitted
*   entirely, the same optional-omission `template save` already handles for a backend that cannot.
* - **No git-worktree concept in the CLI at all** — no `worktree` subcommand, so like tmux this
*   backend never binds one to a workspace; `worktree` is omitted.
*
* `spawn`/`split-pane` report only the new pane's bare id — unlike tmux/herdr, which embed the tab
* (and workspace) in the same `-F`/JSON envelope the pane id rides out on. So `OpenedPane.tab` costs
* a follow-up `wezterm cli list --format json` lookup here, not a free read of output already held.
*/
/**
* Build the WezTerm adapter over its injected effects. The only effect it takes is `newId` — the id
* source for the fresh workspace name minted when the caller opens a `workspace` without a `label`.
* Exported as a factory (with `weztermMuxAdapter` binding the real one below) so a test can inject a
* deterministic id instead of a UUID, exactly the seam `Exec`/`TemplateStore` already are.
*/
function createWeztermAdapter(deps) {
	const adapter = {
		name: "wezterm",
		canSizeSplits: true,
		/**
		* `'restored'`. WezTerm's CLI has no suppress-focus flag on any creating verb — `cli spawn
		* --help` and `cli split-pane --help` on the pinned 20240203 build list `--pane-id`, the
		* direction/placement flags, `--cells`/`--percent`, `--cwd`, `--move-pane-id`, `--domain-name`,
		* `--window-id`, `--new-window` and `--workspace`, and nothing resembling `--no-focus`. Measured,
		* not read: a split of pane 0 left pane 1 as its tab's active pane, and a `spawn` made its new
		* tab's pane active too.
		*
		* So the focus move cannot be SUPPRESSED here, which is why the old boolean answered `false` and
		* stopped. It can be UNDONE, and that is what changed: `cli list-clients` reports
		* `focused_pane_id` (see `isPaneFocused` for the live proof that it tracks focus), so the pane
		* the caller was on is readable before the open and `cli activate-pane` puts them back after.
		* The old comment argued a restore would be "a second visible focus move… worse than the honest
		* `false`", and that argument does not survive the seam having a value for it: `'restored'`
		* SAYS there is a visible detour, and a caller told the truth about a flicker is better served
		* than one told nothing and left stranded.
		*
		* The restore is a no-op when nothing moved — `restoringFocus` re-activates the pane the client
		* was already on — which also makes it safe under a reading this box cannot settle. Measured
		* with a real GUI client attached, `focused_pane_id` did NOT follow a `split-pane` even though
		* `is_active` did, so wezterm may already leave the attached client alone. If it does, this
		* costs one redundant `activate-pane`; if it does not, it is the fix. Either way the caller ends
		* on the pane they started on, which is the only thing this declaration promises.
		*/
		focusOnOpen: "restored",
		/**
		* `true` — `wezterm cli zoom-pane --pane-id <id> --zoom|--unzoom`, and this is the ONE claim in
		* this file that IS verified against a live binary. Issue #142 filed wezterm as "needs
		* confirming — `wezterm cli` has no documented zoom verb; zoom is a GUI key action". That is
		* wrong, and the measurement is `wezterm cli --help` on 20240203-110809-5046fc22 (the version
		* `pull-request.yml` pins), which lists `zoom-pane   Zoom, unzoom, or toggle zoom state`, with
		* `zoom-pane --help` giving `--pane-id`, `--zoom`, `--unzoom` and `--toggle`.
		*
		* It is also the best-behaved zoom on this seam. Driven against a real headless
		* `wezterm-mux-server` with three panes in a tab: `--zoom` is per-PANE and truly absolute —
		* repeating it on an already-zoomed pane changed nothing, `--zoom` on a second pane while the
		* first was zoomed TRANSFERRED the zoom (which neither tmux nor zellij does), and `--unzoom` on a
		* pane that was not zoomed left its zoomed sibling alone. Every other backend here needs the
		* seam's read-first guard to get those three properties; wezterm has them natively.
		*/
		canZoomPanes: true,
		/**
		* `true` for both, against two verbs driven live on the pinned 20240203 build through a headless
		* `wezterm-mux-server`. They are two DIFFERENT commands here, which is part of why the seam keeps
		* the members apart: `split-pane --pane-id <dst> --right|--bottom --move-pane-id <src>` relocates
		* a pane beside another one, and `move-pane-to-new-tab --pane-id <src>` promotes it.
		*
		* `--move-pane-id` is the flag that makes wezterm capable at all, and it is easy to miss: the
		* move is not its own verb, it is a mode of `split-pane` ("Instead of spawning a new command,
		* move the specified pane into the newly created split"). Measured: `split-pane --pane-id 2
		* --bottom --move-pane-id 1` carried pane 1 out of window 0 into pane 2's tab with its id intact
		* and printed `1`.
		*/
		canMovePanes: true,
		canBreakPanes: true,
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "pane:float") refuseFloatingPane(adapter.name);
			if (opts.ratio != null) assertRatioInRange(opts.ratio);
			return restoringFocus({
				read: () => focusedWeztermPane(exec),
				restore: (pane) => adapter.focus(exec, { id: pane })
			}, () => {
				if (at === "workspace") {
					const workspace = opts.label ?? `cyber-mux-${deps.newId().slice(0, 8)}`;
					const out = exec("wezterm", [
						"cli",
						"spawn",
						"--new-window",
						"--workspace",
						workspace,
						"--cwd",
						opts.cwd
					]);
					if (!out) throw new Error(withReason(exec, "wezterm cli spawn --new-window failed"));
					const pane = out.trim();
					if (!pane) throw new Error("wezterm cli spawn --new-window did not report the new pane id");
					const opened = {
						id: pane,
						tab: resolveTab(exec, pane),
						workspace
					};
					runLaunch$1(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (at === "tab") {
					const out = exec("wezterm", [
						"cli",
						"spawn",
						...opts.within ? ["--window-id", resolveWorkspaceWindow(exec, opts.within)] : [],
						"--cwd",
						opts.cwd
					]);
					if (!out) throw new Error(withReason(exec, "wezterm cli spawn failed"));
					const pane = out.trim();
					if (!pane) throw new Error("wezterm cli spawn did not report the new pane id");
					const opened = withTabAndWorkspace(exec, pane);
					if (opts.label) adapter.rename(exec, { id: opened.tab }, "tab", opts.label);
					runLaunch$1(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				const direction = at === "pane:down" ? ["--bottom"] : ["--right"];
				const from = opts.from ? ["--pane-id", opts.from.id] : [];
				const size = opts.ratio != null ? ["--percent", toWeztermSize(opts.ratio)] : [];
				const out = exec("wezterm", [
					"cli",
					"split-pane",
					...direction,
					...from,
					...size,
					"--cwd",
					opts.cwd
				]);
				if (!out) throw new Error(withReason(exec, "wezterm cli split-pane failed"));
				const pane = out.trim();
				if (!pane) throw new Error("wezterm cli split-pane did not report the new pane id");
				const opened = withTabAndWorkspace(exec, pane);
				if (opts.label) process.stderr.write(`wezterm cannot name a pane — "${opts.label}" was not set on pane ${opened.id}\n`);
				runLaunch$1(adapter, exec, opened, opts.env, opts.launch);
				return opened;
			});
		},
		rename(exec, target, tier, name) {
			if (tier === "tab") {
				exec("wezterm", [
					"cli",
					"set-tab-title",
					"--tab-id",
					target.id,
					name
				]);
				return;
			}
			throw new Error(`wezterm cannot name a pane (only a tab or window) — asked to rename ${target.id}`);
		},
		group() {},
		sendText(exec, target, text) {
			exec("wezterm", [
				"cli",
				"send-text",
				"--pane-id",
				target.id,
				text
			]);
		},
		sendKeys(exec, target, keys) {
			const bytes = keys.map((k) => WEZTERM_KEY_BYTES[k] ?? k).join("");
			exec("wezterm", [
				"cli",
				"send-text",
				"--pane-id",
				target.id,
				"--no-paste",
				bytes
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			adapter.sendText(exec, target, text);
			adapter.sendKeys(exec, target, ["Enter"]);
		},
		read(exec, target, opts) {
			const text = getText(exec, target, opts?.lines);
			if (!opts?.truncation) return { text };
			if (opts.lines === "all") return {
				text,
				truncated: false
			};
			return {
				text,
				truncated: isReadTruncated(text, getText(exec, target, (opts.lines ?? 0) + 1))
			};
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			exec("wezterm", [
				"cli",
				"activate-pane",
				"--pane-id",
				target.id
			]);
		},
		teardown(exec, target) {
			exec("wezterm", [
				"cli",
				"kill-pane",
				"--pane-id",
				target.id
			]);
		},
		paneExists(exec, target) {
			return listWeztermPanes(exec).some((p) => String(p.pane_id) === target.id);
		},
		/**
		* `wezterm cli list-clients --format json` carries `focused_pane_id` per attached client. This
		* member used to return a hard `undefined` on the grounds that "there is no primitive to ask",
		* and **that was wrong** — measured on the pinned 20240203-110809-5046fc22 build, against a
		* headless `wezterm-mux-server` with a real GUI client attached to it over the same socket:
		* `focused_pane_id` read `0` at rest, `1` after `cli activate-pane --pane-id 1`, and `0` again
		* after activating pane 0 back. It tracks focus, live, in both directions.
		*
		* **Not `list --format json`'s `is_active`**, which is the field this file already reads for
		* zoom and the obvious-looking answer. It is per-TAB, and the same run measured why that is
		* fatal here: with two tabs in one window and a second window open, THREE rows reported
		* `is_active: true` at once. It answers "is this the active pane of its tab", so a caller asking
		* "is the user looking at this pane" would get a confident `true` for two panes they are not
		* looking at — the plausible wrong answer, not a throw.
		*
		* Three-valued, and each value is earned:
		*
		* - `undefined` when the pane is in no listing (gone, or the listing itself failed —
		*   `listWeztermPanes` folds an exec failure into an empty array, which lands here as "cannot
		*   say" rather than as "not focused").
		* - `undefined` when NO client is attached, which a headless mux server reports as a literal
		*   `[]` (measured). Nobody is viewing anything, so there is no focused pane for this one to
		*   fail to be, and `false` would be reading a fact out of an absence.
		* - `true`/`false` otherwise, against every attached client: focused if ANY of them is on this
		*   pane. `MuxTarget` carries no client qualifier, so "the caller's client" is not expressible
		*   and any-client is the only answerable reading.
		*/
		isPaneFocused(exec, target) {
			if (!listWeztermPanes(exec).some((p) => String(p.pane_id) === target.id)) return void 0;
			const clients = listWeztermClients(exec);
			if (clients === void 0 || clients.length === 0) return void 0;
			return clients.some((c) => c.focused_pane_id != null && String(c.focused_pane_id) === target.id);
		},
		/**
		* `zoom-pane --zoom|--unzoom`, the native absolute form — no toggle to compose and no state to
		* read back first on wezterm's own account (see `canZoomPanes` for the live probe). The guard is
		* kept anyway, and it is the seam's contract rather than a wezterm need: `setPaneZoom` promises
		* that a pane already in the requested state is not touched at all, and that promise is uniform
		* across adapters or it is not a promise. It costs one `cli list` here.
		*
		* Zooming makes the pane ACTIVE (measured: `is_active` moved to the zoomed pane), which
		* `MuxAdapter.setPaneZoom` declares. Unzooming moves nothing.
		*
		* Throws on failure rather than reporting a false success: a pane id wezterm cannot resolve
		* fails the command outright (`unable to resolve current tab; terminating`, exit 1, measured),
		* which reaches this as a `null` from `Exec`.
		*/
		setPaneZoom(exec, target, zoomed) {
			if (adapter.isPaneZoomed(exec, target) === zoomed) return;
			if (exec("wezterm", [
				"cli",
				"zoom-pane",
				"--pane-id",
				target.id,
				zoomed ? "--zoom" : "--unzoom"
			]) === null) throw new Error(`wezterm could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`);
		},
		/**
		* `is_zoomed`, per pane, off the `cli list --format json` call this adapter already makes — free,
		* exactly as zellij's `is_fullscreen` is, and per-pane rather than the tab-wide flag tmux and
		* herdr report. Verified live on 20240203: the field is present on every row and flipped to
		* `true` on precisely the pane that was zoomed.
		*
		* This is the one read-back wezterm HAS, and the contrast with `isPaneFocused` right above is
		* the point rather than an inconsistency: the same JSON row that carries no answer for focus
		* carries a real one for zoom, so this member answers and that one still does not.
		*
		* Unresolvable (no matching record) answers `undefined`, never a false `false`.
		*/
		isPaneZoomed(exec, target) {
			const found = listWeztermPanes(exec).find((p) => String(p.pane_id) === target.id);
			if (!found) return void 0;
			return found.is_zoomed === true;
		},
		/**
		* `split-pane --pane-id <dst> --right|--bottom --move-pane-id <src>` — a MODE of the split verb
		* rather than a move verb of its own, and the destination is named as `--pane-id`, the pane being
		* split. That is exactly the seam's destination, which is the strongest single argument for a
		* pane-typed destination: wezterm has no way to name a tab here at all.
		*
		* Prints the moved pane's id on success (`1`, measured) and keeps it — wezterm ids are
		* server-wide, so unlike herdr nothing is renamed by crossing a window. The `OpenedPane` still
		* costs a `cli list` lookup, for `resolveTab`'s reason: the id is all that comes back, and the
		* tab and workspace the pane landed in are exactly what changed.
		*
		* Moving MOVES FOCUS here and there is no flag to stop it — the moved pane becomes its new tab's
		* active pane (measured). That is the same thing `focusOnOpen: 'restored'` above
		* already declares about every wezterm route, reported rather than compensated.
		*/
		movePane(exec, target, destination, side) {
			if (exec("wezterm", [
				"cli",
				"split-pane",
				"--pane-id",
				destination.id,
				side === "down" ? "--bottom" : "--right",
				"--move-pane-id",
				target.id
			]) === null) throw new Error(`wezterm could not move pane ${target.id} to ${destination.id}`);
			return withTabAndWorkspace(exec, target.id);
		},
		/**
		* `move-pane-to-new-tab --pane-id <src>`, plus `--new-window --workspace <name>` for the
		* workspace tier — wezterm's workspace is a set of WINDOWS, so a pane can only reach a new one
		* by taking a new window with it.
		*
		* **The success check is `=== null`, not falsiness, and that is a real bug this avoids**: this
		* verb prints NOTHING on success (measured — empty stdout, exit 0), so an `if (!out)` guard
		* would throw on every successful break. `Exec` reports a failure as `null` and an empty
		* success as `''`; only the strict check tells them apart.
		*
		* The workspace name is MINTED when the caller reaches the workspace tier, exactly as `open`
		* does at that tier and for the same reason: `--workspace` defaults to `"default"`, so omitting
		* it would put the "new workspace" in the one the caller was already in. wezterm has one string
		* per workspace rather than an opaque id, so the minted name IS the identity.
		*
		* Costs the same `cli list` lookup `movePane` does, and here it is not optional at all: nothing
		* is printed, so the tab the pane landed in can only be read back.
		*/
		breakPane(exec, target, at) {
			const args = [
				"cli",
				"move-pane-to-new-tab",
				"--pane-id",
				target.id
			];
			if (at === "workspace") args.push("--new-window", "--workspace", `cyber-mux-${deps.newId().slice(0, 8)}`);
			if (exec("wezterm", args) === null) throw new Error(`wezterm could not break out pane ${target.id} into its own ${at}`);
			return withTabAndWorkspace(exec, target.id);
		},
		listPanes(exec) {
			return listWeztermPanes(exec).map((p) => {
				const pane = {
					id: String(p.pane_id),
					mux: "wezterm",
					floating: false
				};
				const cwd = weztermCwd(p.cwd);
				if (cwd) pane.cwd = cwd;
				return pane;
			});
		}
	};
	return withJumpHistory(adapter);
}
const weztermMuxAdapter = createWeztermAdapter({ newId: nodeNewId });
/**
* `wezterm cli spawn`/`split-pane` report ONLY the new pane's bare id on stdout — unlike tmux/herdr,
* neither embeds the tab (or workspace) in that same output. So the tab this pane landed in is a
* follow-up `list --format json` lookup rather than a free read of an envelope already held.
* `OpenedPane.tab` is still required — every multiplexer has the Tab level — it simply costs more
* here than the "no extra call" property tmux/herdr get to claim.
*/
function resolveTab(exec, pane) {
	const found = listWeztermPanes(exec).find((p) => String(p.pane_id) === pane);
	if (!found) throw new Error(`wezterm did not report a tab for the new pane ${pane}`);
	return String(found.tab_id);
}
/**
* A window of the named workspace — what `spawn --window-id` needs to place a tab in a workspace
* WezTerm's CLI cannot target directly (`--workspace` only names the space a `--new-window` spawn
* creates, so it cannot place a tab in an existing one).
*
* Throws rather than falling back to an untargeted spawn: an unresolvable anchor means the workspace
* is gone, and the untargeted spawn is exactly the wrong-space bug `within` was added to close.
*/
function resolveWorkspaceWindow(exec, workspace) {
	const found = listWeztermPanes(exec).find((p) => p.workspace === workspace);
	if (!found) throw new Error(`wezterm reported no window in workspace ${workspace} to open a tab in`);
	return String(found.window_id);
}
/** `resolveTab` plus the workspace the same lookup already answers — one call serves both facts. */
function withTabAndWorkspace(exec, pane) {
	const found = listWeztermPanes(exec).find((p) => String(p.pane_id) === pane);
	if (!found) throw new Error(`wezterm did not report a tab for the new pane ${pane}`);
	return {
		id: pane,
		tab: String(found.tab_id),
		workspace: found.workspace
	};
}
/**
* Env is native at NO tier on this backend — `spawn`/`split-pane` take no `--env` at all, unlike
* herdr (native everywhere but one worktree route). So every `open` funnels through the same
* fallback herdr's worktree route uses: with a launch command, env rides in as an `env K=V` prefix;
* with none, a warning names what did not land. `envFallback` is a no-op when there is no env to
* carry, so this is safe to call unconditionally.
*/
function runLaunch$1(adapter, exec, target, env, launch) {
	const fallback = envFallback(env, launch);
	if (fallback.kind === "dropped") {
		process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this wezterm pane — wezterm has no --env flag on any space-creating command
`);
		return;
	}
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/** One `wezterm cli list --format json` call, parsed defensively — never throws on bad output. */
function listWeztermPanes(exec) {
	const out = exec("wezterm", [
		"cli",
		"list",
		"--format",
		"json"
	]);
	if (!out) return [];
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((p) => p != null && p.pane_id != null && p.tab_id != null && p.window_id != null);
}
/**
* The pane the attached client is on, or `undefined` when nothing answers — the restore target
* `focusOnOpen: 'restored'` reads before an open moves anything.
*
* The FIRST client's pane. This adapter is single-client throughout (`MuxTarget` carries no client
* qualifier any more than it carries a session one), and with several attached there is no "the
* caller's client" for it to prefer. `undefined` when no client is attached — a headless mux server
* reports exactly that — and nothing is restored then, because nothing was stolen from anybody.
*/
function focusedWeztermPane(exec) {
	const focused = listWeztermClients(exec)?.[0]?.focused_pane_id;
	return focused == null ? void 0 : String(focused);
}
/**
* The attached clients, or `undefined` when wezterm could not be asked — and that distinction is the
* whole reason this returns a nullable rather than folding failure into `[]` the way
* `listWeztermPanes` does. Here the two readings differ: `[]` is a real, measured answer (a mux server
* with no client attached prints exactly that) meaning "nobody is viewing anything", while an exec or
* parse failure means "wezterm did not answer". `isPaneFocused` maps both to `undefined` today, so
* nothing turns on it yet; collapsing them would still be throwing away the one fact that lets a
* later caller tell an idle server from a broken one.
*/
function listWeztermClients(exec) {
	const out = exec("wezterm", [
		"cli",
		"list-clients",
		"--format",
		"json"
	]);
	if (out === null) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!Array.isArray(parsed)) return void 0;
	return parsed.filter((c) => c != null && typeof c === "object");
}
/** `cwd` is reported as a `file://` URI; strip the scheme and host down to the bare path. */
function weztermCwd(cwd) {
	if (!cwd) return void 0;
	const match = /^file:\/\/[^/]*(\/.*)$/.exec(cwd);
	return match ? decodeURIComponent(match[1]) : cwd;
}
/**
* `ratio` is the fraction kept by the ORIGINAL pane; `--percent` sizes the NEW one (the issue's own
* probe note, #47) — the same inversion tmux's `-l` needs, unlike herdr's pass-through.
*/
function toWeztermSize(ratio) {
	assertRatioInRange(ratio);
	return String(Math.round((1 - ratio) * 100));
}
/**
* The core vocabulary, realized as raw terminal bytes rather than a backend key NAME — there is no
* send-keys-shaped verb to name a key TO, only `send-text`. Escape sequences are the ANSI/VT100
* "cursor key mode" forms every common shell/program already parses; `Backspace` sends DEL (`\x7f`),
* what most terminals emit for that key today (probed, not read off any wezterm spec — wezterm ships
* no such table because it has no key-name CLI surface to spec).
*
* `Home`/`End`/`Delete`/`Insert`/`PageUp`/`PageDown` are extras beyond the core, included for the
* same reason tmux "knows" `Home` even though the core vocabulary does not name it: these are
* standard-enough ANSI keys that encoding them costs nothing extra and a caller reaching for one
* should not silently get the literal word typed instead.
*/
const WEZTERM_KEY_BYTES = {
	Up: "\x1B[A",
	Down: "\x1B[B",
	Right: "\x1B[C",
	Left: "\x1B[D",
	Enter: "\r",
	Escape: "\x1B",
	Tab: "	",
	Space: " ",
	Backspace: "",
	"C-c": "",
	F1: "\x1BOP",
	F2: "\x1BOQ",
	F3: "\x1BOR",
	F4: "\x1BOS",
	F5: "\x1B[15~",
	F6: "\x1B[17~",
	F7: "\x1B[18~",
	F8: "\x1B[19~",
	F9: "\x1B[20~",
	F10: "\x1B[21~",
	F11: "\x1B[23~",
	F12: "\x1B[24~",
	Home: "\x1B[H",
	End: "\x1B[F",
	Delete: "\x1B[3~",
	Insert: "\x1B[2~",
	PageUp: "\x1B[5~",
	PageDown: "\x1B[6~"
};
/**
* One spelling of the capture, taken by `read` for the snapshot AND for its one-row-deeper truncation
* probe, so the two differ only in the number they are meant to disagree about.
*
* `--start-line` counts backward into scrollback from 0 (the top of the visible screen); the end
* defaults to the bottom of the screen. Negative-N approximates "last N lines" the way tmux's `-S -N`
* does, though the two are not guaranteed to line up cell-for-cell. `lines` omitted is WezTerm's own
* default window — the visible screen, with no `--start-line` at all.
*/
function getText(exec, target, lines) {
	const args = [
		"cli",
		"get-text",
		"--pane-id",
		target.id
	];
	const start = lines === "all" ? FULL_SCROLLBACK_LINES : lines;
	if (start != null) args.push("--start-line", String(-start));
	return exec("wezterm", args) ?? "";
}
// src/mux.zellij.ts
/**
* Zellij backend — detected via `$ZELLIJ`. Drives Zellij's built-in multiplexer through `zellij
* action …` (https://zellij.dev/documentation/cli-actions), the same synchronous-CLI shape tmux,
* herdr and wezterm already give `Exec`.
*
* Requires **Zellij ≥ 0.45.0**. The whole per-pane-addressable surface this adapter stands on landed
* in 0.44.0 (2026-03-23): `--pane-id` across the action verbs, `list-panes --json`, ids returned from
* `new-pane`/`new-tab`, and `focus-pane-id` (0.44.1). Before that release Zellij's CLI was almost
* entirely FOCUS-relative — no stable per-pane handle — and no faithful adapter was possible. On an
* older binary these commands fail and the adapter surfaces the failure rather than silently
* mis-targeting the focused pane.
*
* The floor moved from 0.44.1 to **0.45.0** (2026-08-20) for `--no-focus`, which is what lets this
* backend answer `focusOnOpen` at all. Raising it rather than keeping the old
* focus-stealing path as a fallback, for four reasons that compound:
*
* - The seam member is a **static declaration**, like `canSizeSplits` and `canFloatPanes` — there is
*   no runtime probe behind any of them. An adapter cannot declare `true` and then quietly degrade on
*   an old binary without lying in precisely the way the declaration exists to prevent, and a
*   conditional value has nowhere to live.
* - Version-probing to decide would be a NEW behavior for this file, which reads no version anywhere,
*   and would cost an exec on every open to pre-empt a failure zellij already reports precisely.
* - A fallback would be a second code path that nothing here can ever exercise: there is no zellij on
*   the machine this was written on, and the integration suite skips its rows without one (issue
*   #125). Untested code guarding an untestable condition is a liability, not a safety net.
* - The 0.44 failure is LOUD and creates nothing. Zellij's CLI parses in clap's strict mode (the
*   v0.45.0 tree sets no `ignore_errors`, `allow_hyphen_values`, `allow_external_subcommands`, or
*   `trailing_var_arg` anywhere in `zellij-utils/src/cli.rs`), so an unknown `--no-focus` is a parse
*   error on stderr and a nonzero exit — surfaced by the `withReason` throw in `open`, which names the
*   command. There is no silent wrong-pane for it to become, which is the one failure mode worth
*   engineering against. tmux sets this precedent exactly: `new-pane` is declared unconditionally and
*   an older binary fails with tmux's own `unknown command`.
*
* **The 0.45.0 surface is UNVERIFIED against a running binary** — read out of the v0.45.0 source tree
* (`zellij-utils/src/cli.rs`, `zellij-server/src/route.rs`), not driven. Everything below attributed
* to 0.44.3 was driven, and stays driven; the two claims are kept apart on purpose.
*
* Originally probed from the Zellij docs + CHANGELOG alone; now **driven against a live 0.44.3
* binary** by `mux.zellij.integration.test.ts`, so the command shapes below carry the same
* verified-against-a-real-binary claim `session.tmux.ts`/`session.herdr.ts` make. What the live probe
* changed, and what a doc probe could not have known:
*
* - The id forms are confirmed and asymmetric: `new-pane` prints the PREFIXED `terminal_N`, while
*   `list-panes --json` reports `id` as a BARE integer. `samePane` is what makes those the same pane,
*   so it is load-bearing rather than defensive.
* - That bare integer is NOT unique: a live session reports `id: 0` for both its suppressed
*   `zellij:link` PLUGIN pane and its first terminal pane. The number is unique only within a kind,
*   and `is_plugin` is what says which kind — so `listZellijPanes` qualifies every bare id to
*   `terminal_N`/`plugin_N` before anything compares or reports it. Both prefixed forms are what
*   `--pane-id` itself accepts, and a bare `N` addresses the TERMINAL pane (verified: renaming
*   `--pane-id 3` renames terminal 3 and leaves plugin 3 alone), which is exactly the fold
*   `normalizePaneId` makes.
* - Which `list-panes --json` field names are real, and what each one carries. The label guard reads
*   `terminal_command`, not `pane_command` — a doc probe had that one backwards; see `ZellijPane`.
*   `pane_cwd` and `pane_command` are real too, and both are present ONLY on a terminal pane: a
*   plugin pane's record omits the keys entirely, which is how a probe that sampled one concluded
*   the fields did not exist at all. That is the failure mode of a doc probe, and the reason this
*   file now has a suite.
* - `new-pane --direction` requires an attached client focused on a TERMINAL pane, and fails
*   SILENTLY without one — it prints a plausible new pane id and exits 0 having created nothing.
*   Re-probed against 0.44.3 with the client parked on zellij's own release-notes PLUGIN pane, which
*   is where a fresh attach lands: the split printed `terminal_2`, exited 0, and the pane count did
*   not move. `open()` does not propagate that phantom — see `openedForPane`, which now believes a
*   reported id only where it names a pane that was NOT already standing.
* - **A `zellij action` reply can be delivered to the WRONG command**, and **a session no client has
*   ever attached to reports `list-panes --json` as an empty ARRAY** rather than as an error. Both
*   are the reason this file retries a listing instead of reading one empty answer as the truth; see
*   `LIST_PANES_ATTEMPTS` for the repro behind the first and `mux.zellij.integration.test.ts`'s
*   readiness gate for the second. So the older claim that every verb but `--direction` works against
*   a client-less session is wrong: the listing is silent there, and everything in this file that
*   resolves an id reads the listing.
* - **A `zellij action` can fail its own PRE-FLIGHT and never reach the server at all**, while the
*   session is up and answers correctly a millisecond later. Driven on a live 0.45.0 under CPU
*   contention: 2 bad answers in 600 `list-clients` calls — one exit-1 `There is no active session!`
*   with an explicit `--session` naming that live session, one that exited **0 printing nothing** —
*   and both correct on an immediate re-ask. `zellij list-sessions` polled 400 times against an idle
*   server never missed, which is what makes this the busy-server probe rather than a stale socket.
*   `ACTION_ATTEMPTS` is what this file does about it, and issue #115 is what it cost before that.
*
* Real capability shape that fell out of the probe:
*
* - **The session is the workspace tier, but a SEPARATE session's panes are un-addressable through
*   this seam.** Zellij's native tiers are Session › Tab › Pane, so a `workspace` placement would
*   naturally open a new session (`zellij attach --create-background`). But Zellij pane ids are
*   SESSION-SCOPED — driving another session's pane requires `zellij --session <name> action …` — and
*   `MuxTarget` carries only an opaque pane id, no session. A pane returned from a freshly-created
*   session would therefore fail on the next `write`/`read`/`focus`, which is a trap, not a feature.
*   So this adapter operates within the AMBIENT session: `workspace` collapses to a new **tab**, the
*   same collapse tmux makes for a Window. Unlike tmux, the occupied workspace IS reported —
*   `OpenedPane.workspace` carries the ambient session name (`deps.session`), because every pane
*   genuinely lives in that session. (Lifting the collapse needs a seam change: a session qualifier
*   on `MuxTarget`. Recorded in the ADR log.)
* - **No `--env` on `new-pane`/`new-tab`.** Like wezterm, env is native at no tier, so every open
*   rides the `envFallback` compensation (an `env K=V` prefix on the launch command, or a stderr
*   warning when there is no command to ride).
* - **Tiled splits cannot be sized.** `new-pane`'s `-x/-y/--width/--height` all require `--floating`;
*   a tiled `pane:*` split is always even. So `canSizeSplits` is omitted and a `ratio` is dropped —
*   callers degrade to the even default, the same path the flag's absence already documents.
* - **`new-pane` has no split-TARGET flag.** It splits the focused pane (or the biggest space); the
*   only flag is `--tab-id`. So `from` — which pane a `pane:*` split lands beside — is honored by
*   FOCUSING that pane first, the sole way to choose the split target. That is still a real focus
*   move; what changed in 0.45.0 is that it is now UNDONE, not that it stopped happening. See
*   `focusOnOpen`, and `open` for why `--no-focus` cannot be the answer on that path —
*   it re-anchors the split on the ISSUING pane and would make the focus move pointless and the target
*   wrong.
* - **No pane geometry adapter.** `list-panes --json` does report `pane_x`/`pane_y`, so `regions`
*   (`describeRegion`/`describeWorkspace`) is IMPLEMENTABLE here — unlike wezterm, which lacks
*   position entirely — but the cell-vs-divider semantics of Zellij's rects need a live binary to pin,
*   so it is deliberately left as a follow-up rather than guessed. `template save` refuses on zellij
*   by naming the backend, the same optional-absence it already handles for wezterm.
* - **No git-worktree concept in the CLI.** No `worktree` subcommand, so — like tmux and wezterm —
*   this backend never binds one to a workspace; callers fall back to plain git plus `open()`.
*
* Wins Zellij has that wezterm does not: it CAN name a pane (`new-pane --name` / `rename-pane`), and
* it CAN report which pane is focused (`list-panes --json`'s `is_focused`), so `isPaneFocused`
* answers a real value rather than always `unknown`.
*/
/**
* Build the Zellij adapter over its injected effects. The only effect it takes is `session` — the
* ambient Zellij session name (`$ZELLIJ_SESSION_NAME`), reported as `OpenedPane.workspace` so a
* caller learns which workspace a new pane landed in. Undefined when unknown (the exported singleton),
* in which case `workspace` is simply omitted — the same absent-not-false convention the seam uses
* elsewhere. Exported as a factory (with `zellijMuxAdapter` binding the effect-less one) so
* `backend.ts` can bind the real session name off `env` at resolution, exactly the seam `Exec` and
* wezterm's `newId` already are.
*/
function createZellijAdapter(deps) {
	const adapter = {
		name: "zellij",
		canFloatPanes: true,
		/**
		* Every route this adapter can take ends with the caller's focus where it started, which is the
		* end-state the seam declares — NOT "focus never moves at any instant", which zellij cannot offer
		* on the one route that has to choose a split target. Two different mechanisms get there, and
		* which one applies is decided by whether `from` was named:
		*
		* - **No target to choose** (`new-tab`, and `new-pane` with no `from`): `--no-focus`, and nothing
		*   moves at all. Zellij 0.45.0's flag, on the verbs this adapter uses.
		* - **A named `from`**: focus it, split it, then focus back to the pane that was focused before —
		*   a real, visible round trip. `--no-focus` is deliberately NOT passed here; see `open`, where
		*   passing it would silently split the WRONG pane.
		*
		* **Written blind, now driven in CI.** There is no zellij on the machine this was written on, so
		* `--no-focus` was read out of the v0.45.0 source tree (`zellij-utils/src/cli.rs`, the
		* `no_focus: bool` field on `CliAction::NewPane`/`NewTab`) rather than off a live `--help`. CI's
		* live-backends job pins 0.45.0 and runs `mux.zellij.integration.test.ts` against it, where two
		* rows assert the CLIENT does not move — one per mechanism above. That is the evidence for this
		* boolean. A LOCAL run is not: the suite skips every row when no binary is present and still
		* reports green (issue #125).
		*/
		/**
		* `true` — `zellij action toggle-fullscreen -p <pane-id>`, zellij's name for the same thing.
		* Verified live on 0.45.0 (the version CI pins) rather than read out of the source, which is what
		* `canFloatPanes` and `focusOnOpen` above had to settle for: driving it against a
		* three-terminal-pane tab flipped that pane's `is_fullscreen` in `list-panes --json` and back.
		*
		* Declared despite the verb being a TOGGLE, because zellij also REPORTS the state the toggle has
		* to be guarded by (`is_fullscreen`, per pane, free in the listing this adapter already makes).
		* That combination is what the flag actually claims — see `mux.tmux.ts`'s note.
		*/
		canZoomPanes: true,
		/**
		* `'restored'`, and the change from the old boolean `true` is a correction rather than a
		* downgrade. Both of this backend's routes end with focus where they found it, but only one of
		* them never moves it: with no `from`, `new-pane --no-focus` means nothing moves at any instant;
		* with a `from`, the anchor pane is FOCUSED first (zellij's `new-pane` has no split-target
		* flag), the pane is opened, and `focus-pane-id` puts the client back.
		*
		* The boolean had one value for both and so declared the same thing tmux declares, which is not
		* what a human watching sees. `'restored'` says the visible truth: a flicker, then home.
		* `'preserved'` would be the claim that no instant of this open shows the user somewhere else,
		* and on the `from` path that is false.
		*/
		focusOnOpen: "restored",
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "tab" || at === "workspace") {
				const args = [
					"action",
					"new-tab",
					"--no-focus",
					"--cwd",
					opts.cwd
				];
				if (opts.label) args.push("--name", opts.label);
				const before = paneIdSet(exec);
				const out = exec("zellij", args);
				if (out === null) throw new Error(withReason(exec, "zellij action new-tab failed"));
				const opened = openedForTab(exec, out.trim(), before, deps.session);
				runLaunch(adapter, exec, opened, opts.env, opts.launch);
				return opened;
			}
			const before = paneIdSet(exec);
			const restoreTo = opts.from ? clientPane(exec) : void 0;
			if (opts.from) focusClientOn(exec, opts.from.id);
			const placement = at === "pane:float" ? ["--floating"] : ["--direction", at === "pane:down" ? "down" : "right"];
			const focusFlag = opts.from ? [] : ["--no-focus"];
			const args = [
				"action",
				"new-pane",
				...placement,
				...focusFlag,
				"--cwd",
				opts.cwd
			];
			if (opts.label) args.push("--name", opts.label);
			const out = exec("zellij", args);
			if (out === null) throw new Error(withReason(exec, "zellij action new-pane failed"));
			const opened = openedForPane(exec, out.trim(), before, deps.session);
			if (restoreTo) focusClientOn(exec, restoreTo);
			runLaunch(adapter, exec, opened, opts.env, opts.launch);
			return opened;
		},
		rename(exec, target, tier, name) {
			if (tier === "tab") {
				zellijAction(exec, [
					"action",
					"rename-tab-by-id",
					target.id,
					name
				]);
				return;
			}
			zellijAction(exec, [
				"action",
				"rename-pane",
				"--pane-id",
				target.id,
				name
			]);
		},
		group() {},
		sendText(exec, target, text) {
			zellijAction(exec, [
				"action",
				"write-chars",
				"--pane-id",
				target.id,
				text
			]);
		},
		sendKeys(exec, target, keys) {
			zellijAction(exec, [
				"action",
				"send-keys",
				"--pane-id",
				target.id,
				...keys.map(toZellijKey)
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			adapter.sendText(exec, target, text);
			adapter.sendKeys(exec, target, ["Enter"]);
		},
		read(exec, target, opts) {
			if (opts?.lines === "all") {
				const text = zellijAction(exec, [
					"action",
					"dump-screen",
					"--pane-id",
					target.id,
					"--full"
				]) ?? "";
				return opts.truncation ? {
					text,
					truncated: false
				} : { text };
			}
			if (opts?.lines != null) {
				const full = zellijAction(exec, [
					"action",
					"dump-screen",
					"--pane-id",
					target.id,
					"--full"
				]) ?? "";
				const text = lastLines(full, opts.lines);
				return opts.truncation ? {
					text,
					truncated: isReadTruncated(text, full)
				} : { text };
			}
			const text = zellijAction(exec, [
				"action",
				"dump-screen",
				"--pane-id",
				target.id
			]) ?? "";
			if (!opts?.truncation) return { text };
			return {
				text,
				truncated: isReadTruncated(text, zellijAction(exec, [
					"action",
					"dump-screen",
					"--pane-id",
					target.id,
					"--full"
				]) ?? "")
			};
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			zellijAction(exec, [
				"action",
				"focus-pane-id",
				target.id
			]);
		},
		teardown(exec, target) {
			zellijAction(exec, [
				"action",
				"close-pane",
				"--pane-id",
				target.id
			]);
		},
		paneExists(exec, target) {
			return listZellijPanes(exec).some((p) => samePane(p.id, target.id));
		},
		isPaneFocused(exec, target) {
			if (!listZellijPanes(exec).find((p) => samePane(p.id, target.id))) return void 0;
			const client = clientPane(exec);
			if (client === void 0) return void 0;
			return samePane(client, target.id);
		},
		/**
		* `focus-pane-id` and THEN `toggle-fullscreen -p <id>` — both calls, and the first is not
		* redundant. Measured on a live 0.45.0: with `terminal_1` fullscreen, `toggle-fullscreen -p
		* terminal_2` simply LEFT fullscreen — every pane came back `is_fullscreen: false` and
		* `terminal_1` kept the focus — so naming the pane does not transfer the zoom any more than it
		* does on tmux. `focus-pane-id terminal_2` first unfullscreens the tab and moves the focus, and
		* the toggle that follows then fullscreens the right pane.
		*
		* That focus move is why zooming moves the user here, which `MuxAdapter.setPaneZoom` declares
		* rather than compensates — and note it is unavoidable rather than chosen: a bare
		* `toggle-fullscreen -p <id>` on an un-fullscreened tab already focuses the pane it zooms
		* (measured: the client moved from `terminal_0` to `terminal_2`). There is nothing focus-
		* preserving to prefer, and `--no-focus` — which `open` leans on — is not a flag this verb has.
		*
		* Unzooming needs no focus call: the guard has already established that this pane is the
		* fullscreen one, and on zellij the fullscreen pane is the focused one.
		*
		* The state is read first because the seam's member is absolute and this verb is a toggle; a
		* pane already in the requested state issues nothing.
		*/
		setPaneZoom(exec, target, zoomed) {
			if (adapter.isPaneZoomed(exec, target) === zoomed) return;
			if (zoomed) focusClientOn(exec, target.id);
			if (zellijAction(exec, [
				"action",
				"toggle-fullscreen",
				"-p",
				target.id
			]) === null) throw new Error(`zellij could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`);
		},
		/**
		* `is_fullscreen`, per pane, off the `list-panes --json` call this adapter already makes — a
		* genuinely per-pane flag, unlike tmux's window-scoped one, so no conjunction is needed. Verified
		* live on 0.45.0: exactly one record carried `is_fullscreen: true` while a pane was zoomed, and
		* every record read `false` otherwise.
		*
		* Unresolvable (no matching record) answers `undefined`, never a false `false` — a caller cannot
		* tell "not zoomed" from "pane gone" here, the same rule `isPaneFocused` follows.
		*/
		isPaneZoomed(exec, target) {
			const found = listZellijPanes(exec).find((p) => samePane(p.id, target.id));
			if (!found) return void 0;
			return found.is_fullscreen === true;
		},
		/**
		* Refused BY NAME. zellij can rotate a pane within its tab and cannot send one to another tab
		* at all, so there is nothing here to render a destination with — see the declaration above for
		* the inventory read that settles it.
		*
		* Emulating it would mean opening a fresh pane at the destination and closing this one, which
		* loses the process, the scrollback and the identity the caller was moving — the substitution
		* `MuxAdapter.movePane` exists to refuse. `canMovePanes`'s absence is the declaration; this is
		* the enforcement, and both are needed for the reason `open`'s float refusal spells out: a
		* pre-flight check is not on the path a library caller takes.
		*/
		movePane() {
			refusePaneMove("zellij");
		},
		/** Refused BY NAME, for `movePane`'s reason — 0.45.0 has no break-out verb at any spelling. */
		breakPane() {
			refusePaneBreak("zellij");
		},
		listPanes(exec) {
			return listZellijPanes(exec).map((p) => {
				const pane = {
					id: p.id,
					mux: "zellij",
					floating: p.is_floating === true
				};
				if (p.pane_cwd) pane.cwd = p.pane_cwd;
				const label = zellijLabel(p.title, p.terminal_command);
				if (label) pane.label = label;
				return pane;
			});
		}
	};
	return withJumpHistory(adapter);
}
createZellijAdapter({});
/**
* How many times a listing is re-asked before it is reported as empty, and how many times an open
* re-looks for the pane it just made.
*
* Both exist for ONE verified defect in zellij 0.44.3's CLI, which no amount of adapter care can
* prevent and every verb here rides on: **a `zellij action` reply can be delivered to the wrong
* command.** Driven under CPU contention, a command exits 0 having printed NOTHING, and the reply it
* should have received arrives on the stdout of the command issued after it. Reproduced by
* alternating `new-tab` and `list-panes --json` 40 times on a loaded 2-core box — twice in 40, the
* `new-tab` printed an empty string and the `list-panes` that followed it printed `27`. Two hundred
* back-to-back `list-panes --json` calls with no mutating verb between them lost nothing, so it is
* the mutating verbs that open the window.
*
* The consequences land squarely here. An empty reply to `list-panes --json` is not an empty session
* — a live zellij session always has at least one pane — so reading it as one made every id
* resolution in this file fail at once. And an id printed by `new-pane`/`new-tab` may belong to the
* PREVIOUS command, so it can name a pane that has been standing all along.
*
* A retry is the honest remedy because the loss is per-call and independent: the same read reissued
* answers. These are ceilings on a wedged server, not a wait that decides a pass.
*
* What a retry CANNOT reach, stated so a caller knows the edge: a misdelivered reply may also be a
* valid pane array — an older one, which simply does not carry a pane opened since. Nothing in the
* shape of that answer marks it stale, so `listPanes` cannot reject it and a single negative read
* (`paneExists`, `isPaneFocused`) can be wrong. A caller that needs certainty on this backend re-asks;
* `mux.zellij.integration.test.ts` does exactly that.
*/
const LIST_PANES_ATTEMPTS = 3;
const OPEN_RESOLVE_ATTEMPTS = 10;
/**
* How many times a `zellij action` that came back with NOTHING AT ALL is re-issued — the second half
* of the same lossiness `LIST_PANES_ATTEMPTS` stands in front of, and the one that made this backend's
* real-boundary suite flaky (issue #115).
*
* The failure is zellij's own PRE-FLIGHT, not the action. `zellij action` enters
* `send_action_to_session`, which calls `get_active_session()` **before** it honors `--session`
* (v0.45.0 `src/commands.rs`). That walks the socket dir and probes every session with
* `assert_socket` — connect, send `ClientToServerMsg::ConnStatus`, and require a `Connected` message
* back; `None | Some((_, _)) => false` (v0.45.0 `zellij-utils/src/sessions.rs`), so a reply that is
* late, lost, or simply something else drops a LIVE session off the list. An empty list is
* `ActiveSession::None`, and the CLI prints `There is no active session!` and exits 1 — with an
* explicit `--session` naming a session that is up and answering a millisecond later.
*
* Measured against a live 0.45.0 under CPU contention (40 spinners on 16 cores, the shape a loaded CI
* runner has): 2 bad answers in 600 `list-clients` calls — one that exit-1 `There is no active
* session!`, one that exited **0 printing nothing at all** — and BOTH answered correctly when the same
* command was re-asked immediately. `zellij list-sessions` polled 400 times against an idle server
* never missed, which is what says this is the busy-server probe rather than a stale socket file.
*
* So a re-ask here is not a retry that waits out an assertion: a command that failed its pre-flight
* never reached the server and therefore did not happen, and re-issuing it COMPLETES one operation
* rather than repeating one. That is also why it is safe on `rename-pane`, `focus-pane-id`,
* `close-pane`, `write-chars` and `toggle-fullscreen` alike — including the one verb that is a
* TOGGLE, which a repeat would otherwise undo.
*
* Deliberately NOT used on `new-pane`/`new-tab`, the only verbs that CREATE. The argument above says
* nothing was created when the client exited nonzero, but "probably nothing" is not good enough for a
* verb whose repeat leaves a stray pane behind, and those two already fail LOUDLY by name rather than
* as a plausible wrong answer — the failure shape this file is built to prefer.
*/
const ACTION_ATTEMPTS = 3;
/**
* One `zellij action`, re-issued while it answers nothing at all — see `ACTION_ATTEMPTS` for the
* pre-flight failure this stands in front of and for why re-issuing is sound.
*
* `null` only when every attempt came back `null`, which is then a real failure the caller reports.
*/
function zellijAction(exec, args) {
	for (let attempt = 1; attempt <= ACTION_ATTEMPTS; attempt++) {
		const out = exec("zellij", args);
		if (out !== null) return out;
	}
	return null;
}
/**
* One `zellij action list-panes --json` read, parsed defensively — `undefined` for output that is not
* a pane array, so a caller can tell "zellij did not answer" from "zellij answered, with no panes".
* Every id is QUALIFIED on the way out (see `zellijPaneId`), so what this returns — and therefore
* what `LivePane.id` carries and what `samePane` compares — names exactly one live pane.
*/
function readZellijPanes(exec) {
	const out = exec("zellij", [
		"action",
		"list-panes",
		"--json"
	]);
	if (!out) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!Array.isArray(parsed)) return void 0;
	return parsed.filter((p) => p != null && p.id != null).map((p) => ({
		...p,
		id: zellijPaneId(p.id, p.is_plugin)
	}));
}
/**
* The id a listing record is reported under — qualified by KIND, because zellij's bare number is not
* unique. Plugin panes and terminal panes are numbered in separate spaces, so a live session reports
* `id: 0` for both its suppressed `zellij:link` plugin pane and its first terminal pane; reporting
* both as `'0'` collapsed two genuinely different panes onto one `LivePane.id`, and every resolution
* by id — `paneExists`, `isPaneFocused`, and `openedForPane`'s guard against a phantom `new-pane`
* result — could then land on the wrong one.
*
* A bare integer therefore takes the `terminal_`/`plugin_` prefix its `is_plugin` names, which is the
* form `new-pane` already prints and the form `--pane-id` accepts for BOTH kinds (verified against a
* live 0.44.3). An id that already carries a prefix is left exactly as it is — this qualifies what
* zellij left ambiguous, it does not rewrite what zellij spelled out.
*
* A record with no `is_plugin` at all is read as a terminal pane: that is the same answer
* `normalizePaneId` gives a bare id, and the kind zellij's own bare-id addressing resolves to.
*/
function zellijPaneId(id, isPlugin) {
	const raw = String(id);
	if (!/^\d+$/.test(raw)) return raw;
	return isPlugin === true ? `plugin_${raw}` : `terminal_${raw}`;
}
/**
* The session's panes — never throws on bad output, and never reports a LOST reply as an empty
* session. A read that did not come back as a pane array is simply re-asked (`LIST_PANES_ATTEMPTS`);
* only a session that refuses every time answers `[]`, which is then a real answer rather than a
* dropped one. See `LIST_PANES_ATTEMPTS` for the defect this stands in front of.
*/
function listZellijPanes(exec) {
	for (let attempt = 1; attempt <= LIST_PANES_ATTEMPTS; attempt++) {
		const panes = readZellijPanes(exec);
		if (panes) return panes;
	}
	return [];
}
/**
* The panes standing right now, keyed the way `samePane` compares them — an open's BEFORE side. A
* pane already in this set cannot be the one the open just made, which is the whole check.
*/
function paneIdSet(exec) {
	return new Set(listZellijPanes(exec).map((p) => normalizePaneId(p.id)));
}
/**
* The pane THE CLIENT is on, or `undefined` when nothing answers — the restore target an open that
* moved focus has to land back on.
*
* `zellij action list-clients` prints a header row and then one row per client; the second
* whitespace-separated column is the pane id, in the `terminal_N`/`plugin_N` form `focus-pane-id`
* accepts. The FIRST client row is taken: this adapter is single-client throughout (`MuxTarget`
* carries no client qualifier any more than it carries a session one), and with several attached
* there is no "the caller's client" for it to prefer.
*
* `undefined` means "zellij answered, and NO client is attached" — never "zellij did not answer". The
* two used to collapse onto the same value, and that is the bug behind issue #115's focus-restore
* failure: an `open({ from })` reads this to learn where to put focus back, so a lost answer read as
* "no client" made the restore silently do nothing and left the client on the pane the open created.
* Observed on CI as `expected 'terminal_5' to be 'terminal_0'` — a plausible wrong answer, which is
* the worst shape this file can produce.
*
* The two are told apart by SHAPE. A `list-clients` answer is a `CLIENT_ID`-headed table; anything
* else — the empty string a dropped reply prints, or another command's output — is not an answer at
* all and is re-asked (`ACTION_ATTEMPTS`). A well-formed table with no rows under the header IS an
* answer, and it says nothing is attached, so it returns `undefined` on the first read without
* spending a re-ask on a session that is genuinely client-less.
*/
function clientPane(exec) {
	for (let attempt = 1; attempt <= ACTION_ATTEMPTS; attempt++) {
		const out = exec("zellij", ["action", "list-clients"]);
		if (out === null || !/^CLIENT_ID\b/.test(out)) continue;
		const row = out.split("\n")[1];
		if (row === void 0) return void 0;
		const id = row.trim().split(/\s+/)[1];
		if (id) return id;
	}
}
/**
* Focus a pane and CONFIRM the client got there, rather than trusting that the verb landed.
*
* `focus-pane-id` returns as soon as the server accepts it, and — per `ACTION_ATTEMPTS` — it may not
* reach the server at all. Its exit code cannot close the gap: measured on 0.45.0 it exits **2** both
* when the pane is ALREADY focused (a success for this purpose) and when the pane does not exist, so
* `setPaneZoom` documents why it goes unchecked. `list-clients` is the observable that does answer,
* and this is where the two callers whose CORRECTNESS depends on the focus having landed read it.
*
* Why those two need it: a `--direction` split issued while the client still sits on the old pane
* splits the wrong pane — or, if that old pane is a plugin pane, fails SILENTLY (this file's header).
* And `toggle-fullscreen -p <id>` on a pane the client is not on, in a tab that already has a
* fullscreen pane, simply LEAVES fullscreen and reports success — issue #115's
* `expected 'false' to be 'true'`, after a 15s poll that never had anything to wait for.
*
* A client-less session answers `undefined` and this returns immediately: there is no client to move,
* nothing could have been stolen, and every caller here degrades to today's fire-and-forget.
*/
function focusClientOn(exec, id) {
	for (let attempt = 1; attempt <= ACTION_ATTEMPTS; attempt++) {
		zellijAction(exec, [
			"action",
			"focus-pane-id",
			id
		]);
		const on = clientPane(exec);
		if (on === void 0 || samePane(on, id)) return;
	}
}
/**
* The TERMINAL panes that appeared since `before` — the only candidates an open can have made.
*
* Plugin panes are excluded because zellij loads them on its own schedule, not the caller's: a tab
* opened by `new-tab` can be carrying a plugin pane in the same listing as its own initial pane, and
* that plugin record can sort FIRST. Resolving an open to it hands the caller a `plugin_N` — an id
* that exists, so nothing downstream refuses it, and that then answers nothing a pane is asked. Seen
* at the real boundary: an `open()` at `tab` returned `plugin_15`, and the `rename()` that followed
* renamed a pane the caller never opened. `new-tab` and `new-pane` both create a TERMINAL pane, so
* the kind is the discriminator, and `is_plugin` is the field that carries it.
*/
function appearedTerminals(exec, before) {
	return listZellijPanes(exec).filter((p) => p.is_plugin !== true && !before.has(normalizePaneId(p.id)));
}
/**
* The `OpenedPane` for a pane `new-pane` just made — resolved against the listing rather than taken
* on the word of the id zellij printed, because that word is not reliable (see
* `LIST_PANES_ATTEMPTS`): the reply may be empty, or may be the PREVIOUS command's, in which case
* `paneId` names a pane that has been standing all along.
*
* So the id is believed only where it names a pane ABSENT from `before` — the phantom guard this file
* has always meant to be, now closed. Where it cannot be believed, the session itself answers: a
* single pane that appeared over this open is unambiguous, and adopting it recovers a reply zellij
* lost instead of failing an open that genuinely happened. That fallback waits one round, so a
* printed id that is merely SLOW to appear still wins over a guess.
*
* Throws rather than guessing a tab: `OpenedPane.tab` is required (every multiplexer has the Tab
* level), and a wrong tab is worse than a loud failure.
*/
function openedForPane(exec, paneId, before, session) {
	for (let attempt = 1; attempt <= OPEN_RESOLVE_ATTEMPTS; attempt++) {
		const appeared = appearedTerminals(exec, before);
		const claimed = paneId ? appeared.find((p) => samePane(p.id, paneId)) : void 0;
		if (claimed?.tab_id != null) return openedPane(paneId, String(claimed.tab_id), session);
		const only = appeared.length === 1 ? appeared[0] : void 0;
		if ((attempt > 1 || !paneId) && only?.tab_id != null) return openedPane(only.id, String(only.tab_id), session);
	}
	throw new Error(paneId ? `zellij did not report a tab for the new pane ${paneId}` : "zellij action new-pane did not report the new pane id, and no new pane appeared");
}
/**
* The `OpenedPane` for a tab `new-tab` just made — its initial pane resolved as the `list-panes`
* record that carries that tab id AND was not already standing. Same reply-delivery defect, same
* shape of answer as `openedForPane`: a `tabId` that names a tab whose panes all predate the open is
* a stale reply, not this tab, and a single pane that appeared over the open answers when the id
* cannot.
*
* Throws rather than guessing: a new tab must have a pane, and a caller handed a tab with no pane
* could neither drive nor name it.
*/
function openedForTab(exec, tabId, before, session) {
	for (let attempt = 1; attempt <= OPEN_RESOLVE_ATTEMPTS; attempt++) {
		const appeared = appearedTerminals(exec, before);
		const claimed = tabId ? appeared.find((p) => p.tab_id != null && String(p.tab_id) === tabId) : void 0;
		if (claimed) return openedPane(claimed.id, tabId, session);
		const only = appeared.length === 1 ? appeared[0] : void 0;
		if ((attempt > 1 || !tabId) && only?.tab_id != null) return openedPane(only.id, String(only.tab_id), session);
	}
	throw new Error(tabId ? `zellij did not report a pane in the new tab ${tabId}` : "zellij action new-tab did not report the new tab id, and no new pane appeared");
}
/**
* Assemble an `OpenedPane`, attaching `workspace` only when the ambient session name is known — the
* absent-not-false convention. Every Zellij pane genuinely lives in a session, so where the name IS
* known this is never absent, on every placement including `pane:*`; where it is not (the effect-less
* singleton), it is omitted rather than reported as a false "none".
*/
function openedPane(id, tab, session) {
	const opened = {
		id,
		tab
	};
	if (session) opened.workspace = session;
	return opened;
}
/**
* Env is native at NO tier on this backend — `new-pane`/`new-tab` take no `--env`, like wezterm. So
* every `open` funnels through the same fallback herdr's worktree route uses: with a launch command,
* env rides in as an `env K=V` prefix; with none, a warning names what did not land. `envFallback` is
* a no-op when there is no env to carry, so this is safe to call unconditionally.
*/
function runLaunch(adapter, exec, target, env, launch) {
	const fallback = envFallback(env, launch);
	if (fallback.kind === "dropped") {
		process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this zellij pane — zellij has no --env flag on new-pane/new-tab
`);
		return;
	}
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/**
* The core key vocabulary's Zellij spelling — a rename table, NOT a validation table: a token outside
* the core is forwarded verbatim (the seam's passthrough), so this must not reject what it does not
* recognize. Only the two members that differ from the core name are listed; `Up` `Down` `Left`
* `Right` `Enter` `Tab` `Space` `Backspace` `F1`–`F12` are already Zellij's own names. Probed from
* Zellij's key-binding vocabulary in the docs, not verified against a live `send-keys`:
*
* - `Escape` → `Esc`: Zellij's key name for that key is `Esc`.
* - `C-c` → `Ctrl c`: Zellij writes a modified key as space-separated words (`"Ctrl a"`, `"Alt Shift
*   b"`), so the whole `Ctrl c` is one argument — the modifier and key are not two keys.
*/
const ZELLIJ_KEY_RENAMES = {
	Escape: "Esc",
	"C-c": "Ctrl c"
};
function toZellijKey(key) {
	return ZELLIJ_KEY_RENAMES[key] ?? key;
}
/**
* A Zellij pane's label — its title, unless that title is the running command Zellij handed an unnamed
* pane. Zellij defaults an unnamed pane's title to its `terminal_command`, so a title equal to it is
* ambient rather than chosen; exporting it would put the same manufactured name on every shell pane,
* exactly the collision tmux's hostname guard exists to prevent. A title that differs from the command
* is one someone set (`new-pane --name`/`rename-pane`), so it is the author's and survives.
*/
function zellijLabel(title, command) {
	return title && title !== command ? title : void 0;
}
/**
* Normalize a pane id to a single canonical form for comparison. Per the Zellij docs a bare integer
* `N` is the same terminal pane as `terminal_N`; `plugin_N` is a distinct space. So a bare id is
* folded to its `terminal_` form and everything else is left as-is — a comparison-only transform,
* never stored (`MuxTarget.id` stays whatever the backend reported).
*/
function normalizePaneId(id) {
	return /^\d+$/.test(id) ? `terminal_${id}` : id;
}
/** Whether two pane ids name the same pane, treating a bare `N` and its `terminal_N` twin as equal. */
function samePane(a, b) {
	return normalizePaneId(a) === normalizePaneId(b);
}
/** The last `n` lines of `text` — `read`'s client-side approximation of a trailing-lines capture. */
function lastLines(text, n) {
	const lines = text.split("\n");
	return lines.slice(Math.max(0, lines.length - n)).join("\n");
}
// src/backend.ts
/**
* Resolve the raw backend for the multiplexer this process is inside, via the two-mode mux probe
* (`$CYBER_MUX` fast-path/override, else ancestry discovery from `$$` falling back to the
* `$RMUX`/`$TMUX`/`$HERDR_ENV`/`$WEZTERM_PANE`/`$ZELLIJ`/`$CMUX_WORKSPACE_ID` hint when the walk is
* inconclusive) — tmux/rmux/herdr/wezterm/zellij/cmux/otty map to their adapters; anything else throws,
* because a caller asking to drive panes with no multiplexer has an unmet precondition, and a loud,
* actionable failure beats a silent no-op.
*
* The zellij adapter is bound to the ambient session name (`$ZELLIJ_SESSION_NAME`) at resolution — it
* reports that as `OpenedPane.workspace`, so the session name has to come from the SAME `env` the
* probe reads. A missing name simply omits `workspace`; see `createZellijAdapter`. The cmux adapter
* is similarly bound to the ambient workspace id (`$CMUX_WORKSPACE_ID`).
*
* `screen` is a KNOWN mux — the probe detects it (ancestry) and honors it as an override (fast-path)
* — but it is NOT a drivable backend, so it throws its OWN message naming the reason rather than the
* generic "no multiplexer" one. That distinction is the whole point of issue #45: a caller who
* pinned `CYBER_MUX=screen` declared a real multiplexer, and telling them "run inside a multiplexer"
* would be a lie. The empirical probe behind the rejection is recorded in the ADR log
* (`.agents/spec/design/decisions`): GNU Screen addresses its split regions POSITIONALLY (no
* per-pane id), and `$WINDOW` is left unset in panes opened via `screen -X`, so a driver-created
* pane has no stable identity to send to, read from, self-identify by, or enumerate — the exact
* affordance `SessionTarget.id`/`currentPane`/`LivePane.id` are load-bearing on, and the exact one
* wezterm (#47) had and screen lacks. Keeping the value KNOWN-but-rejected honors the override's
* whole reason to exist: pinning it tells the caller the truth immediately instead of silently
* discovering something else.
*
* Returns the PURE, exec-injected `MuxAdapter` seam — the one whose methods each take an `Exec`.
* `resolveMux` binds one of these into a `MuxSession`; this is the lower layer, exported for a caller
* that wants to thread its own runner per call rather than bind one. Not in a multiplexer? Gate on
* `probeMultiplexer(env).mux !== 'none'` first — that answer never throws.
*/
function resolveMuxAdapter(env, exec = nodeExec$1) {
	const probe = probeMultiplexer(exec, env);
	if (probe.mux === "tmux") return tmuxMuxAdapter;
	if (probe.mux === "rmux") return rmuxMuxAdapter;
	if (probe.mux === "herdr") return herdrMuxAdapter;
	if (probe.mux === "wezterm") return weztermMuxAdapter;
	if (probe.mux === "zellij") return createZellijAdapter({ session: env["ZELLIJ_SESSION_NAME"] });
	if (probe.mux === "cmux") return createCmuxAdapter({ workspace: env["CMUX_WORKSPACE_ID"] });
	if (probe.mux === "otty") return createOttyAdapter({ window: void 0 });
	if (probe.mux === "screen") throw new Error("cyber-mux detected GNU Screen, which it cannot drive: Screen addresses its split regions positionally (no per-pane id) and leaves $WINDOW unset in panes opened via `screen -X`, so a pane has no stable identity to send to, read from, or self-identify by. Run inside tmux ($TMUX), rmux ($RMUX set), herdr ($HERDR_ENV=1), wezterm ($WEZTERM_PANE set), zellij ($ZELLIJ set), or cmux ($CMUX_WORKSPACE_ID set) instead.");
	throw new Error("cyber-mux requires a session backend — run inside tmux ($TMUX), rmux ($RMUX set), herdr ($HERDR_ENV=1), wezterm ($WEZTERM_PANE set), zellij ($ZELLIJ set), cmux ($CMUX_WORKSPACE_ID set), or otty ($OTTY_PANE_ID set)");
}
/**
* This process's own pane, as something `adapter` can address — `MuxOpenOptions.from`'s intended
* argument for a `pane:*` open, so a split lands on the caller rather than on whichever pane the
* user is looking at (see `from`'s note for why each backend's default gets that wrong).
*
* `undefined` when this session is in no pane, or in a pane belonging to a *different* multiplexer
* than `adapter` drives — that mismatch is reachable (a `$TMUX_PANE` inherited into a herdr pane,
* `$CYBER_MUX` overridden to the other backend), and handing one backend the other's pane id would
* turn a self-identity mixup into a split of some unrelated pane. Falling back to the backend's own
* default is the conservative answer: still possibly the wrong pane, but never a foreign id.
*
* A `MuxSession` exposes this bound as `mux.callerPane()`; this free form is for the raw seam.
*/
function callerPane(adapter, env) {
	const self = currentPane(env);
	return self && self.mux === adapter.name ? { id: self.pane } : void 0;
}
// src/agent.ts
/**
* An agent-lifecycle wait asked of a backend that has no native agent-state primitive (`agent wait` on
* tmux, rmux, wezterm, zellij or cmux). An absent `agentLifecycle` seam member is a REFUSAL, never a
* guess: a wait built from `read()` polling would silently disagree with the backend's own state
* derivation on the same question, and a wait has no truthful degrade the way a snapshot does — so a
* backend that cannot answer is refused rather than emulated.
*
* Distinct from `AgentWaitStatesUnsupportedError` (`agent-states.ts`), which a backend that HAS the
* wait throws when its vocabulary is narrower than the `until` it was handed. This one says *no wait
* here*; that one says *this wait, not those states*.
*
* PORTABLE and exit-code-free by design, the exact mirror of `CaptureUnsupportedError`. The DECISION
* to refuse is the library's and lives in `deriveAgentWait`, the one place that sees the adapter — how
* the refusal SURFACES (the exit code, the fix hint, the exact sentence) is the CLI's, which catches
* this and re-raises its own `backend-unsupported` error. `backend` names the backend so the caller
* composes the message without re-deriving it; the terse `message` is a factual log line.
*/
var AgentLifecycleUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot report agent-lifecycle state`);
		this.backend = backend;
		this.name = "AgentLifecycleUnsupportedError";
	}
};
/**
* Wait for the target pane's agent to reach one of `opts.until` (or the backend's default set) through
* the adapter — the surface-independent orchestrator `agent wait` drives, and the single home of the
* agent-wait refusal. The optional `agentLifecycle` seam is where a backend says whether it has a
* native wait at all; a backend without it is refused HERE (`AgentLifecycleUnsupportedError`), BEFORE
* any exec, because `waitForState` never sees the adapter and so cannot make that call. A backend that
* HAS the capability delegates to it unchanged.
*
* Mirrors `deriveRegionCapture` (`template-capture.ts`) exactly: the orchestrator is the one place that
* sees the adapter, so it is the one place the emulate-or-refuse decision can be made.
*/
function deriveAgentWait(adapter, exec, target, opts) {
	const agentLifecycle = adapter.agentLifecycle;
	if (!agentLifecycle) throw new AgentLifecycleUnsupportedError(adapter.name);
	return agentLifecycle.waitForState(exec, target, opts);
}
// src/cli-error.ts
/** The stable code the ambiguity error carries, in every format — what a caller matches on. */
const AMBIGUOUS_CODE = "ambiguous-pane";
/**
* The candidates as `details` fields. Core keeps `details` flat (scalars, or lists of scalars), so the
* candidates are three index-aligned lists rather than a list of records: `candidates[i]` is the id —
* the retry — and `labels[i]` and `cwds[i]` are what tell that pane apart from the others.
*/
function candidateDetails(candidates) {
	return {
		candidates: candidates.map((c) => c.id),
		labels: candidates.map((c) => c.label),
		cwds: candidates.map((c) => c.cwd)
	};
}
/**
* An ambiguous locator — a `CliError` like any other, so core reports it with no special case, and a
* caller sees the same `{ error, code, help }` shape it sees for every other failure.
*
* It is THROWN rather than reported where it is found: a verb's own catch-all could otherwise flatten
* an exit-2 ambiguity into an exit-1 generic failure behind its back. A typed error is what makes the
* ambiguity visible to every catch it passes through, so each one rethrows it deliberately instead of
* swallowing it by accident.
*
* Each candidate carries its id, its label and its cwd: the id is the RETRY — paste it back and the
* ambiguity is gone, since an id outranks every name — and the cwd is what actually tells three panes
* all labeled `worker` apart.
*/
var AmbiguousPaneError = class extends CliError {
	locator;
	candidates;
	constructor(locator, candidates) {
		super({
			code: AMBIGUOUS_CODE,
			message: `"${locator}" matches ${candidates.length} panes — an id resolves it`,
			details: {
				locator,
				...candidateDetails(candidates)
			},
			help: `retry with one of the ids: ${candidates.map((c) => c.id).join(" ")}`,
			exitCode: exitCodes.usage
		});
		this.locator = locator;
		this.candidates = candidates;
	}
};
/** The stable code a missing-pane usage error carries — the same code FAMILY as the ambiguity: both
* are exit-2 usage errors whose fix is a different pane argument, and both hand the caller the live
* panes to retry with rather than sending them on a second round trip. */
const MISSING_PANE_CODE = "missing-pane";
/**
* A pane verb invoked with no `<pane>` at all — a usage error (exit 2), the same shape the ambiguity
* uses. The backend IS queried so the live panes can be listed as candidates (CR 95), since the
* caller's deterministic next move after "missing pane" is `cyber-mux list`. Folding that answer into
* the error collapses a two-turn correction into one, exactly as the ambiguity report already does.
*
* Carries its candidates under the same `details` keys `AmbiguousPaneError` uses. When the backend
* could NOT be enumerated the lists are empty and the help points at `cyber-mux list` instead.
*/
var MissingPaneError = class extends CliError {
	candidates;
	constructor(candidates) {
		super({
			code: MISSING_PANE_CODE,
			message: "no pane given — this command needs a target pane",
			details: candidateDetails(candidates),
			help: candidates.length > 0 ? `pass one of the ids: ${candidates.map((c) => c.id).join(" ")}` : "list the live panes with: cyber-mux list",
			exitCode: exitCodes.usage
		});
		this.candidates = candidates;
	}
};
// src/cli-options.ts
/**
* `--env KEY=VALUE`, repeatable — the CLI door to the seam's env option, on every verb that opens a
* pane. One shared option so the split rule and the rejection are defined once and every verb inherits
* them, the way `AT_OPTION`/`LABEL_OPTION` are shared. Conflicts with `--template`, whose template owns
* its own panes' env; the two verbs that carry `--template` refuse the pair.
*
* The parser only collects the raw pairs: a refined element type would stop clibuilder from reading the
* option as a string array. Each verb runs `parseEnv` FIRST, before any side effect, which is what keeps
* "rejected before anything runs" true on every verb, worktree-creating ones included.
*/
const ENV_OPTION = {
	description: "Environment variable KEY=VALUE (repeatable)",
	type: t.array(t.string()).optional(),
	conflicts: ["template"]
};
/**
* Fold the collected `--env` pairs into one map. The KEY is everything before the first `=`, the VALUE
* everything after it: a value may contain `=` (a URL query, a base64 pad) and a KEY may not, so the
* first `=` is the only unambiguous split. A missing `=` (or an empty KEY) is malformed — a usage error,
* exit 2; a present `=` with nothing after it is a deliberate empty value, not an error.
*/
function parseEnv(pairs) {
	if (!pairs) return void 0;
	const env = {};
	for (const pair of pairs) {
		const eq = pair.indexOf("=");
		if (eq <= 0) throw new CliError({
			code: "invalid-value",
			message: `--env expects KEY=VALUE, got "${pair}"`,
			help: "pass each variable as --env KEY=VALUE",
			exitCode: exitCodes.usage
		});
		env[pair.slice(0, eq)] = pair.slice(eq + 1);
	}
	return env;
}
/**
* Placement for a newly opened pane, matching `MuxPlacement`.
*
* `pane:float` is the one choice that is not universal: tmux (≥ 3.7) and zellij open a real floating
* pane, wezterm and herdr refuse it (`backend-unsupported`, exit 1). It is still an enum member on
* every backend — the value is VALID input everywhere, and which backend can realize it is a runtime
* answer, not a parse-time one. Gating the choice list on the detected backend would make `--help` say
* different things in different panes and turn a truthful refusal into a usage error.
*/
const AT_OPTION = {
	description: "Where to place the new pane",
	type: t.enum([
		"pane:right",
		"pane:down",
		"pane:float",
		"tab",
		"workspace"
	]).optional()
};
/**
* Name for whatever `--at` opens. Host-neutral because every backend names every tier: on herdr a
* workspace/tab/pane label, on tmux a window name (where `workspace` and `tab` both collapse to a
* Window) or a pane title.
*/
const LABEL_OPTION = {
	description: "Name for the opened workspace/tab/pane",
	type: t.string().optional()
};
// src/output.ts
/**
* Answers are clibuilder's own (`output: 'axi'`): a command RETURNS its answer, and core prints it once
* on stdout in the caller's `--format` — TOON for `toon` (`--format agent`), one line for `json`. What
* cyber-mux adds is the `text` form a person reads, given to core as the `text` renderer, so the machine
* formats are core's encoders and the human one stays the aligned fields and tables it always was.
*/
/**
* A path with the caller's home directory collapsed to `~` — for HUMAN output only. Every worktree
* of a repo shares a long home-rooted prefix, so the table spends width on a string the reader
* already knows. JSON output must NEVER pass through here: a consumer needs the absolute path.
*
* The match is on a path BOUNDARY, not a prefix — `/home/unionalX` is not under `/home/unional`, so
* only `$HOME` itself and `$HOME/...` are rewritten. A home of `/` collapses nothing, since every
* absolute path would otherwise become `~`.
*/
function tildify(path, home = homedir()) {
	if (!home || home === sep || home === "/") return path;
	if (path === home) return "~";
	for (const s of /* @__PURE__ */ new Set([sep, "/"])) if (path.startsWith(home + s)) return `~${path.slice(home.length)}`;
	return path;
}
/** `key  value` lines, keys aligned, nullish entries dropped. */
function fields$1(record) {
	const entries = Object.entries(record).filter(([, v]) => v != null);
	if (entries.length === 0) return "";
	const width = Math.max(...entries.map(([k]) => k.length));
	return entries.map(([key, val]) => `${key.padEnd(width)}  ${val}`).join("\n");
}
/** An aligned table with an upper-case header and a rule under it, or `(none)` for no rows. */
function table(items, cols) {
	if (items.length === 0) return "(none)";
	const widths = cols.map((c) => Math.max(c.label.length, ...items.map((i) => c.get(i).length)));
	return [
		cols.map((c, i) => c.label.toUpperCase().padEnd(widths[i])).join("  "),
		widths.map((w) => "-".repeat(w)).join("  "),
		...items.map((item) => cols.map((c, i) => c.get(item).padEnd(widths[i])).join("  "))
	].join("\n");
}
/** Text blocks joined one per line, empty blocks dropped. */
function lines(...blocks) {
	return blocks.filter((b) => b !== "").join("\n");
}
/**
* A #9 contextual-disclosure suggestion as one `help` line: what is worth doing, and the concrete
* invocation that does it. Dynamic parts are the caller's OWN values (a name they passed, a branch they
* named), never a guessed id.
*/
function step(message, command) {
	return `${message} — run \`${command}\``;
}
/**
* The answer `run()` returns: `value` for the machine formats, `text` for a person. `help` rides inside
* the answer as `help[N]`, and is left out when empty — a self-contained result owes no suggestion
* (#9's omit-when-self-contained rule).
*/
function answer(value, text, help = []) {
	return result(value, {
		help,
		render: { text }
	});
}
// src/prompt.ts
const realPrompt = () => {
	const rl = createInterface({
		input: process.stdin,
		output: process.stderr
	});
	let closed = false;
	let interrupted = false;
	rl.on("SIGINT", () => {
		interrupted = true;
		rl.close();
	});
	rl.on("close", () => {
		closed = true;
	});
	return {
		async ask(question, initial) {
			if (closed) return void 0;
			return await new Promise((resolve) => {
				let settled = false;
				const settle = (value) => {
					if (settled) return;
					settled = true;
					rl.off("close", onClose);
					resolve(value);
				};
				const onClose = () => settle(void 0);
				rl.once("close", onClose);
				rl.question(question).then(settle, () => settle(void 0));
				if (initial) rl.write(initial);
			});
		},
		interrupted: () => interrupted,
		close: () => rl.close()
	};
};
// ../../node_modules/.pnpm/cyber-agentkit@2.27.0_clibuilder@12.4.1_js-yaml@4.3.3_/node_modules/cyber-agentkit/dist/worktrees.js
/**
* Whether a checkout has uncommitted changes, tracked or untracked, or `undefined` when git could not
* say. `undefined` is not `false`: a caller deciding whether a worktree is safe to reuse must not read
* an unanswered question as a clean tree.
*
* `--untracked-files=all` is explicit because a repo's `status.showUntrackedFiles=no` would otherwise
* hide untracked work.
*/
async function readDirty(worktreeRoot, options) {
	const args = [
		"-C",
		worktreeRoot,
		"status",
		"--porcelain",
		"--untracked-files=all"
	];
	if (options.ignore?.length) args.push("--", ".", ...options.ignore.map((path) => `:(exclude)${path}`));
	const out = await options.exec("git", args);
	return out === null ? void 0 : out.length > 0;
}
/** The default `Exec`: `execFile` with stderr captured, never inherited, because routine failures
* (no `origin/HEAD`, a branch with no upstream) would otherwise spam the caller's terminal. */
const nodeExec = (cmd, args) => new Promise((resolve) => {
	execFile(cmd, [...args], {
		encoding: "utf8",
		maxBuffer: 67108864
	}, (error, stdout) => {
		resolve(error ? null : stdout.trim());
	});
});
/**
* The ref "landed" is measured against: `origin/HEAD` first, because landed means landed upstream,
* then the branch checked out in the primary checkout. Undefined when neither answers.
*/
async function defaultBranchRef(exec, primaryRoot, primaryBranch) {
	return await exec("git", [
		"-C",
		primaryRoot,
		"symbolic-ref",
		"--short",
		"refs/remotes/origin/HEAD"
	]) || primaryBranch;
}
async function readLandedContext(exec, primaryRoot, target, forge) {
	const [merged, goneUpstream] = await Promise.all([readMergedBranches(exec, primaryRoot, target), readGoneUpstreamBranches(exec, primaryRoot)]);
	return {
		exec,
		primaryRoot,
		target,
		merged,
		goneUpstream,
		forge
	};
}
/**
* Runs the signals for one branch in cost order and stops at the first positive. Only `ancestor` may
* seed a `false`; no later signal can turn a `true` into a `false`.
*/
async function resolveLanded(branch, context) {
	if (!branch) return {};
	if (context.merged?.has(branch)) return {
		merged: true,
		signal: "ancestor"
	};
	const seed = context.merged ? { merged: false } : {};
	if (context.goneUpstream?.has(branch)) return {
		merged: true,
		signal: "upstream-gone"
	};
	if (context.target && await isSquashApplied(context.exec, context.primaryRoot, context.target, branch)) return {
		merged: true,
		signal: "squash-patch"
	};
	if (await context.forge?.(branch) === true) return {
		merged: true,
		signal: "forge"
	};
	return seed;
}
async function readMergedBranches(exec, primaryRoot, target) {
	if (!target) return void 0;
	const out = await exec("git", [
		"-C",
		primaryRoot,
		"branch",
		"--format=%(refname:short)",
		"--merged",
		target
	]);
	if (out === null) return void 0;
	return new Set(out.split("\n").map((line) => line.trim()).filter(Boolean));
}
async function readGoneUpstreamBranches(exec, primaryRoot) {
	const out = await exec("git", [
		"-C",
		primaryRoot,
		"for-each-ref",
		"--format=%(refname:short)	%(upstream:track)",
		"refs/heads/"
	]);
	if (out === null) return void 0;
	const gone = /* @__PURE__ */ new Set();
	for (const line of out.split("\n")) {
		const tab = line.indexOf("	");
		if (tab !== -1 && line.slice(tab + 1).trim() === "[gone]") gone.add(line.slice(0, tab));
	}
	return gone;
}
/**
* Whether the branch, collapsed to one synthetic commit (`commit-tree <branch>^{tree} -p <merge-base>`),
* is already applied on `target` by patch id (`git cherry`). Writes one unreferenced commit object that
* ordinary gc collects. The identity is inline because `commit-tree` refuses on a machine with no git
* identity configured, such as a CI runner.
*/
async function isSquashApplied(exec, primaryRoot, target, branch) {
	const base = await exec("git", [
		"-C",
		primaryRoot,
		"merge-base",
		target,
		branch
	]);
	if (!base) return false;
	const synthetic = await exec("git", [
		"-c",
		"user.name=agent-harness",
		"-c",
		"user.email=probe@agent-harness.invalid",
		"-C",
		primaryRoot,
		"commit-tree",
		`${branch}^{tree}`,
		"-p",
		base,
		"-m",
		"agent-harness squash probe"
	]);
	if (!synthetic) return false;
	return (await exec("git", [
		"-C",
		primaryRoot,
		"cherry",
		target,
		synthetic
	]))?.split("\n").some((line) => line.startsWith("-")) ?? false;
}
/**
* The primary checkout's root, from the primary checkout or any linked worktree:
* `--git-common-dir` always points at the primary's `.git`.
*/
async function primaryRoot(options = {}) {
	const commonDir = await (options.exec ?? nodeExec)("git", [
		"-C",
		options.from ?? ".",
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	if (!commonDir) throw new Error(`not inside a git repository: ${resolve(options.from ?? ".")}`);
	return dirname(commonDir);
}
/**
* The single normalization for every path matched against another, so a symlinked repo or macOS's
* `/tmp` → `/private/tmp` still matches. Falls back to `resolve` for a path not on disk.
*/
async function normalizeWorktreePath(path) {
	try {
		return await realpath(path);
	} catch {
		return resolve(path);
	}
}
/** Every worktree of the repo, from `git worktree list --porcelain`, with landed and dirty facts. */
async function listWorktrees$1(options) {
	const exec = options.exec ?? nodeExec;
	const out = await exec("git", [
		"-C",
		options.primaryRoot,
		"worktree",
		"list",
		"--porcelain"
	]);
	if (!out) return [];
	const primary = await normalizeWorktreePath(options.primaryRoot);
	const entries = await Promise.all(out.split("\n\n").map((record) => record.trim()).filter((record) => record.startsWith("worktree ")).map((record) => parseRecord(record, primary)));
	const target = await defaultBranchRef(exec, options.primaryRoot, entries.find((entry) => !entry.linked)?.branch);
	const context = await readLandedContext(exec, options.primaryRoot, target, options.forge);
	for (const entry of entries) {
		const landed = await resolveLanded(entry.branch, context);
		if (landed.merged !== void 0) entry.merged = landed.merged;
		if (landed.signal !== void 0) entry.mergedSignal = landed.signal;
		if (!entry.prunable) {
			const dirty = await readDirty(entry.root, {
				exec,
				ignore: options.ignore
			});
			if (dirty !== void 0) entry.dirty = dirty;
		}
	}
	return entries;
}
async function parseRecord(record, primary) {
	const lines = record.split("\n");
	const root = await normalizeWorktreePath(unquote(lines[0].slice(9)));
	const value = (key) => {
		const line = lines.find((line) => line === key || line.startsWith(`${key} `));
		return line === void 0 ? void 0 : unquote(line.slice(key.length + 1));
	};
	const entry = {
		root,
		detached: lines.includes("detached"),
		linked: root !== primary,
		prunable: value("prunable") !== void 0
	};
	const head = value("HEAD");
	if (head) entry.head = head;
	const branch = value("branch")?.replace(/^refs\/heads\//, "");
	if (branch) entry.branch = branch;
	const locked = value("locked");
	if (locked !== void 0) entry.locked = locked;
	return entry;
}
const escapes = {
	a: "\x07",
	b: "\b",
	f: "\f",
	n: "\n",
	r: "\r",
	t: "	",
	v: "\v"
};
/**
* Undo git's C-style quoting, which porcelain applies to a path or lock reason holding a quote,
* backslash, or control character: `"a\"b\n"` → `a"b` plus a newline. Octal escapes are bytes, so a
* quoted UTF-8 name decodes back to its characters.
*/
function unquote(text) {
	if (text.length < 2 || !text.startsWith("\"") || !text.endsWith("\"")) return text;
	const bytes = [];
	const body = text.slice(1, -1);
	for (let i = 0; i < body.length; i++) {
		const char = body[i];
		if (char !== "\\") {
			bytes.push(...Buffer.from(char));
			continue;
		}
		const next = body[++i] ?? "";
		const octal = /^[0-7]{3}/.exec(body.slice(i));
		if (octal) {
			bytes.push(Number.parseInt(octal[0], 8));
			i += 2;
		} else bytes.push(...Buffer.from(escapes[next] ?? next));
	}
	return Buffer.from(bytes).toString("utf8");
}
/**
* Where the library puts a repo's worktrees: `<parent>/<repo>.worktrees`, a sibling of the primary
* checkout (E-MUX-2, E-LEG-1). Every worktree the library creates is a slot in this folder.
*/
function worktreesDir(primaryRoot) {
	return join(dirname(primaryRoot), `${basename(primaryRoot)}.worktrees`);
}
/**
* The path of slot `n`: `<parent>/<repo>.worktrees/<repo>-<n>`. The library assigns `n` and the
* caller cannot, so the name stays meaningless and true for the worktree's whole life; what it is
* for lives in its branch and lease holder, which change on reuse (decision 2026-10-05, E-TH-7).
*/
function slotPath(primaryRoot, n) {
	return join(worktreesDir(primaryRoot), `${basename(primaryRoot)}-${n}`);
}
/**
* The slot number of a worktree root, or `undefined` when the root is not one of the library's slots.
* Both paths are normalized (`normalizeWorktreePath`). `n` is a positive integer with no leading
* zero, so `repo-01` is not slot 1.
*/
function slotNumber(primaryRoot, worktreeRoot) {
	if (dirname(worktreeRoot) !== worktreesDir(primaryRoot)) return void 0;
	const prefix = `${basename(primaryRoot)}-`;
	const name = basename(worktreeRoot);
	if (!name.startsWith(prefix)) return void 0;
	const digits = name.slice(prefix.length);
	return /^[1-9]\d*$/.test(digits) ? Number(digits) : void 0;
}
/** The `library` value a lease reason carries. */
const LEASE_LIBRARY = "cyber-agentkit";
/** The lease a lock reason records, or `undefined` when the lock is not this library's. */
function parseLeaseReason(reason) {
	if (!reason) return void 0;
	let value;
	try {
		value = JSON.parse(reason);
	} catch {
		return;
	}
	if (typeof value !== "object" || value === null) return void 0;
	const { library, leaseId, holder } = value;
	if (library !== "cyber-agentkit" || typeof leaseId !== "string" || typeof holder !== "string") return void 0;
	return {
		library,
		leaseId,
		holder
	};
}
/** Classify a worktree's owner from its lock reason and path. Pure: reads nothing from disk. */
function classifyOwner(entry, options) {
	if (parseLeaseReason(entry.locked)) return {
		owner: "self",
		research: ["E-GIT-L1", "E-GIT-L2"]
	};
	if (entry.locked?.startsWith("claude session ")) return {
		owner: "claude-code",
		research: ["E-CC-W4", "E-PROC-CC5"]
	};
	if (!entry.linked) return {
		owner: "user",
		research: []
	};
	if (entry.locked === void 0 && slotNumber(options.primaryRoot, entry.root) !== void 0) return {
		owner: "self",
		research: []
	};
	if (isInside(entry.root, `${options.primaryRoot}${sep}.claude${sep}worktrees`)) return {
		owner: "claude-code",
		research: ["E-CC-W1"]
	};
	if (options.codexHome && isInside(entry.root, `${options.codexHome}${sep}worktrees`)) return {
		owner: "codex",
		research: ["E-CODEX-W1"]
	};
	return {
		owner: "unknown",
		research: []
	};
}
function isInside(path, dir) {
	return path.startsWith(`${dir}${sep}`);
}
/** The default `LeaseFs`, on `node:fs/promises`. */
const nodeLeaseFs = {
	async createExclusive(path, text) {
		try {
			await writeFile(path, text, { flag: "wx" });
			return true;
		} catch (error) {
			if (error.code === "EEXIST") return false;
			throw error;
		}
	},
	async readText(path) {
		try {
			return await readFile(path, "utf8");
		} catch (error) {
			if (error.code === "ENOENT") return void 0;
			throw error;
		}
	},
	async remove(path) {
		try {
			await unlink(path);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
	}
};
/**
* `$GIT_COMMON_DIR/worktrees/<id>/locked` for a linked worktree, or `undefined` when git cannot say.
* The `<id>` is git's admin folder name, which need not match the basename, so it is read from
* `--git-dir` rather than built. When the checkout is gone, `commonDir` finds the admin folder by the
* `gitdir` pointer it keeps, so a lease on a vanished worktree can still be cleared.
*/
async function leaseFile(worktreeRoot, exec = nodeExec, commonDir) {
	const gitDir = await exec("git", [
		"-C",
		worktreeRoot,
		"rev-parse",
		"--path-format=absolute",
		"--git-dir"
	]);
	if (gitDir) return join(gitDir, "locked");
	const admin = commonDir && await adminDirOf(worktreeRoot, commonDir);
	return admin ? join(admin, "locked") : void 0;
}
/** The `worktrees/<id>` folder whose `gitdir` file points at `<worktreeRoot>/.git`. */
async function adminDirOf(worktreeRoot, commonDir) {
	const dir = join(commonDir, "worktrees");
	const target = await dotGitOf(worktreeRoot);
	let ids;
	try {
		ids = await readdir(dir);
	} catch {
		return;
	}
	for (const id of ids) {
		let pointer;
		try {
			pointer = (await readFile(join(dir, id, "gitdir"), "utf8")).trim();
		} catch {
			continue;
		}
		if (await dotGitOf(dirname(pointer)) === target) return join(dir, id);
	}
}
/** `<root>/.git` with the root's existing ancestors resolved, so a vanished root still compares. */
async function dotGitOf(root) {
	return join(await normalizeWorktreePath(dirname(root)), basename(root), ".git");
}
/**
* Claim a worktree: exclusive-create its `locked` file with the lease as a one-line JSON reason, which
* git then honours as a lock (E-GIT-L1, E-GIT-L2, E-GIT-L3), and read it back. `git worktree lock`
* checks then truncates, so it can overwrite a lease created inside its window (E-GIT-L5); the read
* back catches that. `undefined` when the worktree is already locked or the claim was lost.
*/
async function claimLease(worktreeRoot, holder, options = {}) {
	const exec = options.exec ?? nodeExec;
	const fs = options.fs ?? nodeLeaseFs;
	const path = await leaseFile(worktreeRoot, exec);
	if (!path) return void 0;
	const commonDir = await exec("git", [
		"-C",
		worktreeRoot,
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	const lease = {
		worktree: worktreeRoot,
		leaseId: options.leaseId ?? randomUUID(),
		holder,
		commonDir: commonDir ?? void 0
	};
	const reason = {
		library: LEASE_LIBRARY,
		leaseId: lease.leaseId,
		holder
	};
	if (!await fs.createExclusive(path, JSON.stringify(reason))) return void 0;
	return await holdsLease(lease, {
		exec,
		fs
	}) ? lease : void 0;
}
/** Whether the worktree's `locked` file still records this lease. Checked again before a destructive
* step, since a manual `git worktree unlock` or a racing `lock` can take it away (E-GIT-L4, E-GIT-L5). */
async function holdsLease(lease, options = {}) {
	const path = await leaseFile(lease.worktree, options.exec ?? nodeExec, lease.commonDir);
	if (!path) return false;
	return parseLeaseReason(await (options.fs ?? nodeLeaseFs).readText(path))?.leaseId === lease.leaseId;
}
/**
* Give a lease back by deleting the `locked` file, only when it still records this `leaseId`. It does
* not recycle: an occupant such as a judge may still be working there, so the next `acquire` recycles
* after probing.
*/
async function release(lease, options = {}) {
	const exec = options.exec ?? nodeExec;
	const fs = options.fs ?? nodeLeaseFs;
	const path = await leaseFile(lease.worktree, exec, lease.commonDir);
	if (!path || parseLeaseReason(await fs.readText(path))?.leaseId !== lease.leaseId) return {
		released: false,
		reason: "lost"
	};
	await fs.remove(path);
	return { released: true };
}
/**
* Reads processes from a Linux `/proc` (or a mounted copy at `procRoot`). On any other platform the
* default root returns `null`: macOS would need `proc_pidinfo` (E-PROC-OS2), and Windows has no
* documented way to read another process's cwd (E-PROC-OS3).
*/
function procfsProcessSource(procRoot = "/proc") {
	return async () => {
		if (procRoot === "/proc" && process.platform !== "linux") return null;
		let names;
		try {
			names = await readdir(procRoot);
		} catch {
			return null;
		}
		return (await Promise.all(names.filter((name) => /^\d+$/.test(name)).map((name) => readProcess(join(procRoot, name), Number(name))))).filter((info) => info !== void 0);
	};
}
async function readProcess(dir, pid) {
	const [stat, cmdline, exe, cwd, environ] = await Promise.all([
		readText(join(dir, "stat")),
		readText(join(dir, "cmdline")),
		readLink(join(dir, "exe")),
		readLink(join(dir, "cwd")),
		readText(join(dir, "environ"))
	]);
	if (stat === void 0) return void 0;
	const info = {
		pid,
		argv: cmdline ? splitNul(cmdline) : []
	};
	const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
	if (Number.isInteger(ppid)) info.ppid = ppid;
	if (exe !== void 0) info.exe = exe;
	if (cwd !== void 0) info.cwd = cwd;
	if (environ !== void 0) {
		const env = {};
		for (const entry of splitNul(environ)) {
			const eq = entry.indexOf("=");
			if (eq > 0) env[entry.slice(0, eq)] = entry.slice(eq + 1);
		}
		info.env = env;
	}
	return info;
}
const splitNul = (text) => text.split("\0").filter((part) => part.length > 0);
async function readText(path) {
	try {
		return await readFile(path, "utf8");
	} catch {
		return;
	}
}
/** The kernel appends ` (deleted)` to a link whose target is gone, as after an in-place
* auto-update of the Copilot CLI (E-PROC-COP1). */
async function readLink(path) {
	try {
		return (await readlink(path)).replace(/ \(deleted\)$/, "");
	} catch {
		return;
	}
}
const base = (path) => path?.slice(path.lastIndexOf("/") + 1);
const exeIs = (info, name) => base(info.exe) === name;
const exeMatches = (info, pattern) => info.exe !== void 0 && pattern.test(info.exe);
const isNode = (info) => exeIs(info, "node") || base(info.argv[0]) === "node";
const argMatches = (info, pattern) => info.argv.some((arg) => pattern.test(arg));
const sessionSignatures = [
	{
		harness: "claude-code",
		research: [
			"E-PROC-CC1",
			"E-PROC-CC2",
			"E-PROC-CC3"
		],
		isSession: (info) => exeMatches(info, /\/claude\/versions\/[^/]+$/),
		link: {
			pid: "CLAUDE_PID",
			id: "CLAUDE_CODE_SESSION_ID"
		}
	},
	{
		harness: "codex",
		research: ["E-PROC-CX1", "E-PROC-CX2"],
		isSession: (info) => exeIs(info, "codex") && !isCodexHelper(info),
		helper: (info) => isCodexHelper(info) ? "session" : void 0,
		link: { id: "CODEX_SESSION_ID" }
	},
	{
		harness: "copilot-cli",
		research: ["E-PROC-COP1", "E-PROC-COP2"],
		isSession: (info) => exeIs(info, "copilot"),
		link: { id: "COPILOT_AGENT_SESSION_ID" }
	},
	{
		harness: "cursor",
		research: [
			"E-PROC-CUR1",
			"E-PROC-CUR3",
			"E-PROC-CUR4"
		],
		isSession: (info) => isCursorAgent(info) && info.env?.AGENT_CLI_SOCKET_PATH === void 0,
		helper: (info) => isCursorAgent(info) && info.env?.AGENT_CLI_SOCKET_PATH !== void 0 ? "session" : void 0,
		link: { id: "CURSOR_CONVERSATION_ID" }
	},
	{
		harness: "opencode",
		research: ["E-PROC-OC1"],
		isSession: (info) => exeIs(info, "opencode"),
		link: { pid: "OPENCODE_PID" }
	},
	{
		harness: "kilo",
		research: ["E-PROC-KILO1"],
		isSession: (info) => exeMatches(info, /\/cli-linux-x64\/bin\/kilo$/) || isNode(info) && argMatches(info, /\/@kilocode\/cli\/bin\/kilo$/),
		link: {
			pid: "KILO_PID",
			id: "KILO_RUN_ID"
		}
	},
	{
		harness: "qwen-code",
		research: ["E-PROC-QWEN1"],
		isSession: (info) => isNode(info) && argMatches(info, /\/qwen-code\/cli-entry\.js$/),
		link: { id: "QWEN_CODE_SESSION_ID" }
	},
	{
		harness: "crush",
		research: ["E-PROC-CRUSH1"],
		isSession: (info) => exeMatches(info, /\/crush\/bin\/crush$/) || isNode(info) && argMatches(info, /\/@charmland\/crush(\/|$)/)
	},
	{
		harness: "gemini-cli",
		research: ["E-PROC-GEM1"],
		isSession: (info) => isNode(info) && argMatches(info, /\/gemini-cli\/bundle\/gemini\.js$/)
	},
	{
		harness: "goose",
		research: ["E-PROC-GOOSE1"],
		isSession: (info) => exeIs(info, "goose") && (info.argv[1] === "run" || info.argv[1] === "session"),
		link: { id: "AGENT_SESSION_ID" }
	},
	{
		harness: "openhands",
		research: ["E-PROC-OH1"],
		isSession: (info) => /^python[\d.]*$/.test(base(info.exe) ?? "") && argMatches(info, /\/openhands$/),
		helper: (info) => exeIs(info, "tmux") && (info.argv.includes("-Lopenhands") || /-L openhands( |$)/.test(info.argv.join(" "))) ? "shared" : void 0
	},
	{
		harness: "cline",
		research: ["E-PROC-CLINE1"],
		isSession: (info) => isClineProcess(info) && !info.argv.includes("--cline-hub-daemon"),
		helper: (info) => isClineProcess(info) && info.argv.includes("--cline-hub-daemon") ? "shared" : void 0
	},
	{
		harness: "augment",
		research: ["E-PROC-AUG1"],
		isSession: (info) => isNode(info) && argMatches(info, /\/@augmentcode\/auggie\/augment\.mjs$/)
	},
	{
		harness: "antigravity-cli",
		research: ["E-PROC-AGY1"],
		isSession: (info) => exeIs(info, "agy"),
		link: { id: "ANTIGRAVITY_CONVERSATION_ID" }
	}
];
function isCodexHelper(info) {
	return base(info.exe) === "codex-code-mode-host" || info.argv.some((arg) => base(arg) === "codex-code-mode-host");
}
function isCursorAgent(info) {
	return isNode(info) && argMatches(info, /(^|\/)cursor-agent$/);
}
function isClineProcess(info) {
	return exeMatches(info, /\/cli-linux-x64\/bin\/cline$/) || isNode(info) && argMatches(info, /\/cline\/bin\/cline$/);
}
/**
* Snapshots processes once and classifies each against the session signature table. Read-only: the
* probe never signals or kills a process. A harness missing from the table is invisible to it.
*/
async function probeProcesses(options = {}) {
	const processes = await (options.source ?? procfsProcessSource())();
	if (processes === null) return {
		verified: false,
		occupancy: (_root, occupancyOptions) => ({
			busy: occupancyOptions?.strict === true,
			verified: false,
			occupants: [],
			lingering: [],
			unlinked: []
		})
	};
	return classify(processes);
}
function classify(processes) {
	const byPid = new Map(processes.map((info) => [info.pid, info]));
	const sessionOf = /* @__PURE__ */ new Map();
	const helperOf = /* @__PURE__ */ new Map();
	for (const info of processes) for (const signature of sessionSignatures) {
		const scope = signature.helper?.(info);
		if (scope) {
			helperOf.set(info.pid, {
				signature,
				scope
			});
			break;
		}
		if (signature.isSession(info)) {
			sessionOf.set(info.pid, signature);
			break;
		}
	}
	const parentOf = (info) => info.ppid === void 0 || info.ppid === info.pid ? void 0 : byPid.get(info.ppid);
	const groupOf = /* @__PURE__ */ new Map();
	const groupRoot = (info) => {
		const parent = parentOf(info);
		return parent && sessionOf.get(parent.pid) === sessionOf.get(info.pid) ? groupRoot(parent) : info;
	};
	for (const [pid, signature] of sessionOf) {
		const root = groupRoot(byPid.get(pid));
		let group = groupOf.get(root.pid);
		if (!group) {
			group = {
				signature,
				members: [],
				ids: /* @__PURE__ */ new Set()
			};
			groupOf.set(root.pid, group);
		}
		group.members.push(byPid.get(pid));
		groupOf.set(pid, group);
	}
	const groups = [...new Set(groupOf.values())];
	const nearestSession = (info) => {
		const seen = /* @__PURE__ */ new Set();
		for (let parent = parentOf(info); parent && !seen.has(parent.pid); parent = parentOf(parent)) {
			seen.add(parent.pid);
			const group = groupOf.get(parent.pid);
			if (group) return group;
		}
	};
	for (const info of processes) {
		if (sessionOf.has(info.pid)) continue;
		const group = nearestSession(info);
		const idVar = group?.signature.link?.id;
		const id = idVar && info.env?.[idVar];
		if (group && id) group.ids.add(id);
	}
	const liveGroups = (harness) => groups.filter((group) => group.signature.harness === harness);
	const resolveLink = (signature, env) => {
		const live = liveGroups(signature.harness);
		const pidVar = signature.link?.pid;
		if (pidVar && env[pidVar]) {
			const pid = Number(env[pidVar]);
			return live.some((group) => group.members.some((member) => member.pid === pid)) ? "live" : "dead";
		}
		const idVar = signature.link?.id;
		const id = idVar && env[idVar];
		if (!id) return void 0;
		if (live.some((group) => group.ids.has(id))) return "live";
		return live.every((group) => group.ids.size > 0) ? "dead" : "unknown";
	};
	const leftover = (info) => {
		const helper = helperOf.get(info.pid);
		if (helper?.scope === "shared") {
			if (liveGroups(helper.signature.harness).length > 0) return void 0;
			return {
				pid: info.pid,
				argv: info.argv,
				harness: helper.signature.harness,
				reason: "harness-idle"
			};
		}
		if (nearestSession(info)) return void 0;
		if (helper) return {
			pid: info.pid,
			argv: info.argv,
			harness: helper.signature.harness,
			reason: "helper-orphaned"
		};
		if (!info.env) return {
			pid: info.pid,
			argv: info.argv,
			reason: "env-unreadable"
		};
		const links = sessionSignatures.map((signature) => ({
			signature,
			link: resolveLink(signature, info.env)
		})).filter((entry) => entry.link !== void 0);
		if (links.some((entry) => entry.link === "live")) return void 0;
		if (links.length === 0) return {
			pid: info.pid,
			argv: info.argv,
			reason: "no-link"
		};
		const reason = links.every((entry) => entry.link === "dead") ? "session-gone" : "unresolved-link";
		return {
			pid: info.pid,
			argv: info.argv,
			harness: links[0].signature.harness,
			reason
		};
	};
	return {
		verified: true,
		occupancy(worktreeRoot, options = {}) {
			const within = (cwd, root) => cwd !== void 0 && (cwd === root || cwd.startsWith(root.endsWith(sep) ? root : root + sep));
			const inside = (cwd) => within(cwd, worktreeRoot) && !(options.nested ?? []).some((root) => within(cwd, root));
			const found = [];
			for (const group of groups) {
				if (!group.members.some((member) => inside(member.cwd))) continue;
				const session = {
					harness: group.signature.harness,
					pid: (group.members.find((member) => groupRoot(member) === member) ?? group.members[0]).pid,
					pids: group.members.map((member) => member.pid).sort((a, b) => a - b),
					research: group.signature.research
				};
				if (group.ids.size === 1) session.sessionId = [...group.ids][0];
				found.push(session);
			}
			const lingering = [];
			const unlinked = [];
			for (const info of processes) {
				if (sessionOf.has(info.pid) || !inside(info.cwd)) continue;
				const entry = leftover(info);
				if (!entry) continue;
				const report = {
					...entry,
					cwd: info.cwd
				};
				if (info.ppid !== void 0) report.ppid = info.ppid;
				(entry.reason === "session-gone" || entry.reason === "helper-orphaned" || entry.reason === "harness-idle" ? lingering : unlinked).push(report);
			}
			return {
				busy: found.length > 0,
				verified: true,
				occupants: found,
				lingering,
				unlinked
			};
		}
	};
}
async function survey(options) {
	const exec = options.exec ?? nodeExec;
	const primary = await normalizeWorktreePath(options.primaryRoot ?? await primaryRoot({
		from: options.from,
		exec
	}));
	const entries = await listWorktrees$1({
		primaryRoot: primary,
		exec,
		ignore: options.ignore,
		forge: options.forge
	});
	const base = options.base ?? await defaultBranchRef(exec, primary, entries.find((entry) => !entry.linked)?.branch);
	const codexHome = options.codexHome && await normalizeWorktreePath(options.codexHome);
	let probe = options.probe;
	const verdicts = [];
	for (const entry of entries) {
		const owner = classifyOwner(entry, {
			primaryRoot: primary,
			codexHome
		});
		const verdict = {
			worktree: entry,
			owner,
			verified: true
		};
		verdicts.push(verdict);
		if (!entry.linked) {
			verdict.skip = "primary";
			continue;
		}
		if (owner.owner !== "self") {
			verdict.skip = "foreign";
			continue;
		}
		const lease = parseLeaseReason(entry.locked);
		if (lease) {
			verdict.skip = "leased";
			verdict.holder = lease.holder;
			continue;
		}
		if (entry.prunable) {
			verdict.skip = "prunable";
			continue;
		}
		probe ??= await probeProcesses();
		const nested = entries.map((other) => other.root).filter((root) => root !== entry.root && root.startsWith(entry.root + sep));
		const occupancy = probe.occupancy(entry.root, {
			strict: options.strict,
			nested
		});
		verdict.occupancy = occupancy;
		verdict.verified = occupancy.verified;
		if (occupancy.busy) {
			verdict.skip = occupancy.verified ? "busy" : "unverified";
			continue;
		}
		if (entry.dirty !== false) {
			verdict.skip = "dirty";
			continue;
		}
		if (!await hasLanded(exec, primary, entry, base)) {
			verdict.skip = "unmerged";
			continue;
		}
		if (options.available && !await options.available(entry)) verdict.skip = "rejected";
	}
	return {
		primary,
		exec,
		base,
		entries,
		verdicts
	};
}
/** The branch has landed on the default branch, or HEAD (detached after a recycle) is in `base`. */
async function hasLanded(exec, primary, entry, base) {
	if (entry.merged === true) return true;
	if (!entry.head || !base) return false;
	return await exec("git", [
		"-C",
		primary,
		"merge-base",
		"--is-ancestor",
		entry.head,
		base
	]) !== null;
}
/** The default `WorktreeCreator`: `git worktree add`. */
function gitWorktreeCreator(exec = nodeExec) {
	return async ({ primaryRoot, path, base, branch }) => {
		const args = [
			"-C",
			primaryRoot,
			"worktree",
			"add",
			"--quiet"
		];
		if (!branch) args.push("--detach", path, base);
		else if (await branchExists(exec, primaryRoot, branch)) args.push(path, branch);
		else args.push("-b", branch, path, base);
		if (await exec("git", args) === null) throw new Error(`git worktree add failed: ${path}`);
	};
}
var AcquireError = class extends Error {
	code;
	verdicts;
	constructor(code, message, verdicts) {
		super(message);
		this.code = code;
		this.verdicts = verdicts;
		this.name = "AcquireError";
	}
};
const ATTEMPTS = 3;
/**
* Lease a worktree: recycle an idle one of ours when there is one, otherwise create one at the next
* free slot if under `max`. Never fetches and never kills a process.
*/
async function acquire(options) {
	let verdicts = [];
	for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
		const found = await survey(options);
		verdicts = found.verdicts;
		const { primary, exec, entries } = found;
		if (!found.base) throw new AcquireError("no-base", "no base ref: pass `base` or set origin/HEAD", verdicts);
		const base = await exec("git", [
			"-C",
			primary,
			"rev-parse",
			"--verify",
			"--quiet",
			`${found.base}^{commit}`
		]);
		if (!base) throw new AcquireError("no-base", `base does not resolve to a commit: ${found.base}`, verdicts);
		const idle = verdicts.filter((verdict) => verdict.skip === void 0).sort((a, b) => slotOf(primary, a) - slotOf(primary, b));
		for (const verdict of idle) {
			const result = await recycle(verdict, base, options, exec, primary);
			if (result) return result;
		}
		const slots = entries.filter((entry) => entry.linked && slotNumber(primary, entry.root) !== void 0);
		if (options.max !== void 0 && slots.length >= options.max) throw new AcquireError("pool-full", `all ${options.max} worktrees are in use`, verdicts);
		const lease = await createSlot(primary, base, options, exec, slots);
		if (lease) return {
			...lease,
			reused: false,
			branch: options.branch,
			verified: true,
			lingering: []
		};
	}
	throw new AcquireError("contended", "another caller took every worktree this one tried", verdicts);
}
function slotOf(primary, verdict) {
	return slotNumber(primary, verdict.worktree.root) ?? Number.POSITIVE_INFINITY;
}
async function recycle(verdict, base, options, exec, primary) {
	const entry = verdict.worktree;
	const store = {
		exec,
		fs: options.fs
	};
	const lease = await claimLease(entry.root, options.holder, {
		...store,
		leaseId: options.newLeaseId?.()
	});
	if (!lease) return void 0;
	const head = await exec("git", [
		"-C",
		entry.root,
		"rev-parse",
		"HEAD"
	]);
	const dirty = await readDirty(entry.root, {
		exec,
		ignore: options.ignore
	});
	if (head !== entry.head || dirty !== false || !await holdsLease(lease, store)) {
		await release(lease, store);
		return;
	}
	const git = (...args) => exec("git", [
		"-C",
		entry.root,
		...args
	]);
	const fail = async (message) => {
		await release(lease, store);
		throw new Error(`${message}: ${entry.root}`);
	};
	if (await git("read-tree", "--reset", "-u", base) === null || await git("clean", "-fd") === null) return fail("recycle failed");
	if ((options.branch ? await branchExists(exec, primary, options.branch) ? await git("switch", "--quiet", "--discard-changes", options.branch) : await git("switch", "--quiet", "--discard-changes", "-c", options.branch, base) : await git("switch", "--quiet", "--discard-changes", "--detach", base)) === null) return fail(`recycle could not switch to ${options.branch ?? base}`);
	const result = {
		...lease,
		reused: true,
		branch: options.branch,
		verified: verdict.verified,
		lingering: verdict.occupancy?.lingering ?? []
	};
	const previous = entry.branch;
	if (previous) {
		result.previousBranch = previous;
		if (entry.merged === true && previous !== options.branch) result.previousBranchDeleted = await exec("git", [
			"-C",
			primary,
			"branch",
			"-D",
			previous
		]) !== null;
	}
	return result;
}
async function createSlot(primary, base, options, exec, slots) {
	const used = new Set(slots.map((entry) => slotNumber(primary, entry.root)));
	let n = 1;
	while (used.has(n) || await exists(slotPath(primary, n))) n++;
	const path = slotPath(primary, n);
	const create = options.create ?? gitWorktreeCreator(exec);
	const request = {
		primaryRoot: primary,
		path,
		base,
		branch: options.branch
	};
	try {
		await create(request);
	} catch (error) {
		if (await exists(path)) return void 0;
		throw error;
	}
	let lease;
	try {
		lease = await claimLease(await normalizeWorktreePath(path), options.holder, {
			exec,
			fs: options.fs,
			leaseId: options.newLeaseId?.()
		});
	} catch (error) {
		await undo(options.undoCreate, request);
		throw error;
	}
	if (!lease) await undo(options.undoCreate, request);
	return lease;
}
async function undo(undoCreate, request) {
	try {
		await undoCreate?.(request);
	} catch {}
}
async function branchExists(exec, primary, branch) {
	return await exec("git", [
		"-C",
		primary,
		"rev-parse",
		"--verify",
		"--quiet",
		`refs/heads/${branch}`
	]) !== null;
}
async function exists(path) {
	try {
		await lstat(path);
		return true;
	} catch {
		return false;
	}
}
/**
* Removes the worktrees this library owns that nothing needs any more: unleased, idle, clean, and
* landed. A dry run unless `apply` is set. Never touches the primary checkout, a foreign worktree, a
* leased one, or a busy one, and never kills a process: lingering services are reported so the caller
* can reclaim them (E-TH-5 is the counterexample).
*
* An unleased worktree carries no record of its owner, since the lease is the only one this library
* writes; `classifyOwner` recognises it as this library's by its slot path (`slotPath`).
*/
async function pruneWorktrees(options) {
	const exec = options.exec ?? nodeExec;
	const primary = await normalizeWorktreePath(options.primaryRoot);
	const entries = await listWorktrees$1({
		primaryRoot: options.primaryRoot,
		exec,
		ignore: options.ignore,
		forge: options.forge
	});
	const wanted = options.roots && new Set(await Promise.all(options.roots.map(normalizeWorktreePath)));
	const probe = await probeProcesses({ source: options.source });
	const strict = options.strict ?? true;
	const apply = options.apply === true;
	const worktrees = [];
	for (const entry of entries) {
		if (wanted && !wanted.has(entry.root)) continue;
		const owner = classifyOwner(entry, {
			primaryRoot: primary,
			codexHome: options.codexHome
		}).owner;
		const nested = entries.map((other) => other.root).filter((root) => root.startsWith(`${entry.root}${sep}`));
		const occupancy = probe.occupancy(entry.root, {
			strict,
			nested
		});
		const outcome = {
			root: entry.root,
			owner,
			status: "skipped",
			occupants: occupancy.occupants,
			lingering: occupancy.lingering,
			unlinked: occupancy.unlinked
		};
		if (entry.branch) outcome.branch = entry.branch;
		if (!occupancy.verified && !strict) outcome.unverified = true;
		const reason = skipReason(entry, owner, occupancy);
		if (reason) outcome.reason = reason;
		else outcome.status = apply ? await removeEntry(exec, primary, entry, options.ignore) : "candidate";
		worktrees.push(outcome);
	}
	if (!apply) return {
		applied: false,
		worktrees
	};
	return {
		applied: true,
		worktrees,
		pruned: await exec("git", [
			"-C",
			primary,
			"worktree",
			"prune"
		]) !== null
	};
}
/**
* The first check a worktree fails, or `undefined` when it may go. `force` is `removeWorktree`'s
* explicit override. `true` waives every check except `primary`, `leased`, and `busy` or `unverified`;
* `'in-use'` waives those two as well. Nothing waives `primary` and `leased`.
*/
function skipReason(entry, owner, occupancy, force = false) {
	if (!entry.linked) return "primary";
	if (parseLeaseReason(entry.locked)) return "leased";
	if (force) {
		if (force !== "in-use" && occupancy.busy) return occupancy.verified ? "busy" : "unverified";
		return;
	}
	if (owner !== "self") return "foreign";
	if (entry.prunable) return "prunable";
	if (occupancy.busy) return occupancy.verified ? "busy" : "unverified";
	if (entry.dirty === void 0) return "dirty-unknown";
	if (entry.dirty) return "dirty";
	if (entry.merged === void 0) return "merge-unknown";
	if (!entry.merged) return "unmerged";
}
async function removeEntry(exec, primary, entry, ignore, forced = false) {
	if (forced) return await exec("git", [
		"-C",
		primary,
		"worktree",
		"remove",
		"--force",
		entry.root
	]) === null ? "failed" : "removed";
	if (await readDirty(entry.root, {
		exec,
		ignore
	}) !== false) return "failed";
	return await exec("git", [
		"-C",
		primary,
		"worktree",
		"remove",
		...ignore?.length ? ["--force"] : [],
		entry.root
	]) === null ? "failed" : "removed";
}
/**
* Removes one worktree the caller names, the single-target counterpart of `pruneWorktrees`, and
* reports the same `PruneOutcome` with a skip `reason`. The caller naming it is what a prune lacks, so
* the landed check can be waived with `force`, and the idle check with `force: 'in-use'`; ownership cannot:
*
* | worktree | without `force` | `force: true` | `force: 'in-use'` |
* | --- | --- | --- | --- |
* | the primary checkout | `primary` | `primary` | `primary` |
* | held by this library's lease | `leased`; `release` it first | `leased` | `leased`; the lease is never broken |
* | foreign (another tool, person, or lock) | `foreign` | removed, unless git refuses a locked one: `failed` | same |
* | a live agent session inside | `busy` (or `unverified`) | `busy` (or `unverified`) | removed; the sessions are reported, never killed |
* | checkout already gone | `prunable` | `git worktree remove --force` is tried | same |
* | dirty or unmerged | the matching reason | removed | removed |
* | a path that is no worktree of this repository | `unlisted` | `unlisted` | `unlisted` |
*
* `--force` is passed once and `-f -f` never: one refuses a locked worktree, so a lease taken after the
* listing holds (E-GIT-L3, E-GIT-L4). Never kills a process; lingering services are reported so the
* caller can reclaim them. Always applies: there is no dry run, since the caller named the target.
*/
async function removeWorktree$1(options) {
	const exec = options.exec ?? nodeExec;
	const primary = await normalizeWorktreePath(options.primaryRoot);
	const root = await normalizeWorktreePath(options.root);
	const entries = await listWorktrees$1({
		primaryRoot: options.primaryRoot,
		exec,
		ignore: options.ignore,
		forge: options.forge
	});
	const entry = entries.find((candidate) => candidate.root === root);
	if (!entry) return {
		root,
		owner: "unknown",
		status: "skipped",
		reason: "unlisted",
		occupants: [],
		lingering: [],
		unlinked: []
	};
	const force = options.force ?? false;
	const strict = options.strict ?? true;
	const owner = classifyOwner(entry, {
		primaryRoot: primary,
		codexHome: options.codexHome
	}).owner;
	const probe = await probeProcesses({ source: options.source });
	const nested = entries.map((other) => other.root).filter((path) => path.startsWith(`${entry.root}${sep}`));
	const occupancy = probe.occupancy(entry.root, {
		strict,
		nested
	});
	const outcome = {
		root: entry.root,
		owner,
		status: "skipped",
		occupants: occupancy.occupants,
		lingering: occupancy.lingering,
		unlinked: occupancy.unlinked
	};
	if (entry.branch) outcome.branch = entry.branch;
	if (!occupancy.verified && !strict && force !== "in-use") outcome.unverified = true;
	const reason = skipReason(entry, owner, occupancy, force);
	if (reason) outcome.reason = reason;
	else outcome.status = await removeEntry(exec, primary, entry, options.ignore, force !== false);
	return outcome;
}
// src/worktree-pool.ts
/**
* Lift cyber-mux's synchronous `Exec` onto the library's async one, so a caller drives both halves
* (git through the library, the multiplexer through cyber-mux) with the same runner — or the same
* fake in a test.
*/
function toHarnessExec(exec) {
	return async (cmd, args) => exec(cmd, [...args]);
}
// src/worktree.ts
/**
* This module's own refusals and failures — plain cyber-mux prose, never a dependency's raw words.
* `reportWorktreeFailure` (`cli.ts`) forwards a `WorktreeGitError`'s message onto stdout verbatim
* because it is safe to: everything thrown here is this CLI's own text. Anything else that reaches
* that catch-all (a `session.tmux.ts`/`session.herdr.ts` throw, which embeds the backend's own name
* and its raw stderr via `withReason`) is a different case and is translated, not forwarded.
*/
var WorktreeGitError = class extends Error {};
/** The only worktree backend at MVP — plain `git worktree`. */
const gitWorktreeAdapter = {
	add(exec, opts) {
		const args = [
			"-C",
			opts.primaryRoot,
			"worktree",
			"add",
			"-b",
			opts.branch,
			opts.path
		];
		if (opts.base) args.push(opts.base);
		if (exec("git", args) === null) throw new WorktreeGitError(`git worktree add failed for ${opts.path}`);
		return {
			root: resolve(opts.path),
			branch: opts.branch
		};
	},
	remove(exec, path, opts) {
		if (exec("git", [
			"-C",
			opts.primaryRoot,
			"worktree",
			"remove",
			path,
			"--force"
		]) === null) throw new WorktreeGitError(`git worktree remove failed for ${path}`);
	}
};
/**
* @deprecated Use `primaryRoot({ exec })` from `cyber-agentkit/worktrees` (re-exported here).
*
* Resolve the primary checkout's root regardless of whether the caller's cwd is the primary
* checkout or a linked worktree — `--git-common-dir` always points at the main repo's `.git`.
*/
function resolvePrimaryRoot(exec) {
	const commonDir = exec("git", [
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	if (!commonDir) throw new WorktreeGitError("cannot resolve the primary checkout — not inside a git repository");
	return dirname(commonDir);
}
/**
* Refuse the primary checkout: a spawned session's resolved worktree root must never be the primary
* checkout itself.
*/
function assertDistinctFromPrimary(worktreeRoot, primaryRoot) {
	if (resolve(worktreeRoot) === resolve(primaryRoot)) throw new WorktreeGitError("refusing to run in the primary checkout — spawn a worktree distinct from the primary checkout");
}
// src/template-store.ts
const nodeTemplateStore = {
	list(dir) {
		try {
			return readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => basename(file, ".json")).sort();
		} catch {
			return [];
		}
	},
	read(path) {
		try {
			return readFileSync(path, "utf8");
		} catch {
			return null;
		}
	},
	dirExists(path) {
		return existsSync(path);
	},
	write(path, contents) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, contents, "utf8");
	}
};
/**
* The two searched directories.
*
* The repo location resolves through `resolvePrimaryRoot`, NOT `./.cyber-mux` relative to the
* caller's cwd, and that is load-bearing rather than incidental: cyber-mux is used across many
* worktrees of one project, and a worktree branched from a commit that predates a template would
* otherwise silently see a stale template, or none at all. Resolving through the primary checkout
* gives one canonical answer from every worktree.
*/
function templateDirs(exec, env, homedir$1 = homedir) {
	const configHome = env["XDG_CONFIG_HOME"] || join(env["HOME"] || homedir$1(), ".config");
	return {
		repo: join(resolvePrimaryRoot(exec), ".cyber-mux", "templates"),
		user: join(configHome, "cyber-mux", "templates")
	};
}
/**
* Resolve a template to its bytes: `--file` (explicit), then the repo, then the user.
*
* **Repo beats user, deliberately.** A project that ships a template is making a statement about how
* the project is worked on, and a personal template of the same name should not silently shadow it —
* so `template list` reports each name's source and marks the user template a repo one shadows.
*
* Throws when nothing resolves, naming BOTH directories searched — a name that resolves nowhere is a
* typo, and the answer to a typo is where it looked.
*/
function resolveTemplate$1(opts) {
	if (opts.file) {
		const raw = opts.store.read(opts.file);
		if (raw === null) throw new Error(`cannot read template: ${opts.file}`);
		return {
			stem: basename(opts.file, ".json"),
			path: opts.file,
			source: "file",
			raw
		};
	}
	const name = opts.name ?? "";
	assertTemplateName(name);
	const dirs = templateDirs(opts.exec, opts.env);
	for (const source of ["repo", "user"]) {
		const path = join(dirs[source], `${name}.json`);
		const raw = opts.store.read(path);
		if (raw !== null) return {
			stem: name,
			path,
			source,
			raw
		};
	}
	throw new Error(`template "${name}" not found — searched ${dirs.repo} and ${dirs.user}`);
}
function assertTemplateName(name) {
	if (!isValidTemplateName(name)) throw new Error(`invalid template name "${name}" — a name must match [a-z0-9][a-z0-9-]* and be a plain filename stem`);
}
/**
* Every template resolvable from here, repo first.
*
* A shadowed user template is REPORTED rather than omitted: the whole reason repo wins is that a
* personal template should not silently displace the project's, and "silently" cuts both ways — a
* user whose `pool-4` stopped being used deserves to be told why, not left to wonder.
*/
function listTemplates(store, dirs) {
	const repo = store.list(dirs.repo);
	const repoNames = new Set(repo);
	return [...repo.map((name) => ({
		name,
		source: "repo",
		path: join(dirs.repo, `${name}.json`),
		shadowed: false
	})), ...store.list(dirs.user).map((name) => ({
		name,
		source: "user",
		path: join(dirs.user, `${name}.json`),
		shadowed: repoNames.has(name)
	}))];
}
// src/template.ts
const ARRANGES = [
	"tiled",
	"even-horizontal",
	"even-vertical"
];
/**
* A template name is `[a-z0-9][a-z0-9-]*` and must equal its file's stem, so a name can never
* traverse out of the templates directory. Checked BEFORE any file is read — a name is a lookup key,
* not a path, and treating it as one is how `../../../etc/pwd` becomes a read.
*/
const TEMPLATE_NAME = /^[a-z0-9][a-z0-9-]*$/;
function isValidTemplateName(name) {
	return TEMPLATE_NAME.test(name);
}
/** Parse a template's bytes. Throws on malformed JSON; SCHEMA validity is `validateTemplate`'s job. */
function parseTemplate(raw) {
	try {
		return JSON.parse(raw);
	} catch (err) {
		throw new Error(`template is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
	}
}
/**
* Every validation error, not the first — CI's whole reason to run this is to be told everything
* wrong at once. Each error names its own JSON path (`root.second.first.cwd`), so an error points at
* a place in the file rather than describing one. An empty array means valid.
*
* `stem` is the filename's stem when there is a file to compare against; the `name` field must equal
* it. The redundancy is the point: a copied template that kept its old name fails loudly.
*/
function validateTemplate(template, stem) {
	const errors = [];
	if (typeof template !== "object" || template === null || Array.isArray(template)) return ["template: must be a JSON object"];
	const t = template;
	if (t["name"] === void 0) errors.push("name: required — it must equal the template filename's stem");
	else if (typeof t["name"] !== "string") errors.push("name: must be a string");
	else if (stem !== void 0 && t["name"] !== stem) errors.push(`name: filename stem is "${stem}" but the name field is "${t["name"]}" — they must match`);
	if (t["description"] !== void 0 && typeof t["description"] !== "string") errors.push("description: must be a string");
	const hasRoot = t["root"] !== void 0;
	const hasPanes = t["panes"] !== void 0;
	const hasTabs = t["tabs"] !== void 0;
	const declared = [
		hasRoot && "root",
		hasPanes && "panes",
		hasTabs && "tabs"
	].filter((d) => Boolean(d));
	if (declared.length > 1) errors.push(`root/panes/tabs: exactly one of "root", "panes" or "tabs" may be set — this template sets ${declared.map((d) => `"${d}"`).join(" and ")}`);
	else if (declared.length === 0) errors.push("root/panes/tabs: exactly one of \"root\", \"panes\" or \"tabs\" must be set — this template sets none");
	validateTree(t, "", errors);
	if (hasTabs) {
		if (!Array.isArray(t["tabs"])) errors.push("tabs: must be an array of tab objects");
		else if (t["tabs"].length === 0) errors.push("tabs: must name at least one tab — a workspace of no tabs is not one");
		else t["tabs"].forEach((tab, i) => {
			validateTab(tab, `tabs[${i}]`, errors);
		});
	}
	return errors;
}
/**
* One tab: the same `root`/`panes` tree a top-level template declares, plus its own label. Every rule
* the template tier holds holds here for the identical reason — hence the shared `validateTree`
* rather than a parallel set of checks that could drift.
*/
function validateTab(tab, path, errors) {
	if (typeof tab !== "object" || tab === null || Array.isArray(tab)) {
		errors.push(`${path}: must be an object`);
		return;
	}
	const n = tab;
	if (n["cwd"] !== void 0) errors.push(`${path}.cwd: a template must never set cwd — pass --cwd at apply time, or use "dir" for a subdirectory under it`);
	if (n["label"] !== void 0 && (typeof n["label"] !== "string" || n["label"] === "")) errors.push(`${path}.label: must be a non-empty string`);
	const hasRoot = n["root"] !== void 0;
	const hasPanes = n["panes"] !== void 0;
	if (hasRoot && hasPanes) errors.push(`${path}: exactly one of "root" or "panes" may be set — this tab sets both`);
	else if (!hasRoot && !hasPanes) errors.push(`${path}: exactly one of "root" or "panes" must be set — this tab sets neither`);
	validateTree(n, path, errors);
}
/**
* The `root` / `panes` / `arrange` triple, wherever it sits. `path` is `''` at the template tier and
* `tabs[i]` inside a tab, so an error points at a place in the file either way. Whether exactly one of
* the two spellings is present is the CALLER's check — the template tier weighs `tabs` in that choice
* and a tab does not.
*/
function validateTree(t, path, errors) {
	const at = (key) => path === "" ? key : `${path}.${key}`;
	if (t["arrange"] !== void 0 && (typeof t["arrange"] !== "string" || !ARRANGES.includes(t["arrange"]))) errors.push(`${at("arrange")}: must be one of ${ARRANGES.join(", ")}`);
	if (t["root"] !== void 0) validateNode(t["root"], at("root"), errors);
	if (t["panes"] !== void 0) {
		if (!Array.isArray(t["panes"])) errors.push(`${at("panes")}: must be an array of pane objects`);
		else if (t["panes"].length === 0) errors.push(`${at("panes")}: must name at least one pane`);
		else t["panes"].forEach((pane, i) => {
			validatePaneFields(pane, `${at("panes")}[${i}]`, errors);
		});
	}
}
function validateNode(node, path, errors) {
	if (typeof node !== "object" || node === null || Array.isArray(node)) {
		errors.push(`${path}: must be an object with a "type" of "pane" or "split"`);
		return;
	}
	const n = node;
	if (n["type"] === "pane") {
		validatePaneFields(n, path, errors);
		return;
	}
	if (n["type"] !== "split") {
		errors.push(`${path}.type: must be "pane" or "split"`);
		return;
	}
	if (n["direction"] !== "right" && n["direction"] !== "down") errors.push(`${path}.direction: must be "right" or "down"`);
	if (n["ratio"] !== void 0) {
		if (typeof n["ratio"] !== "number" || !Number.isFinite(n["ratio"]) || n["ratio"] <= 0 || n["ratio"] >= 1) errors.push(`${path}.ratio: must be a number strictly between 0 and 1 — got ${JSON.stringify(n["ratio"])}`);
	}
	if (n["first"] === void 0) errors.push(`${path}.first: required`);
	else validateNode(n["first"], `${path}.first`, errors);
	if (n["second"] === void 0) errors.push(`${path}.second: required`);
	else validateNode(n["second"], `${path}.second`, errors);
}
function validatePaneFields(pane, path, errors) {
	if (typeof pane !== "object" || pane === null || Array.isArray(pane)) {
		errors.push(`${path}: must be an object`);
		return;
	}
	const p = pane;
	if (p["cwd"] !== void 0) errors.push(`${path}.cwd: a template must never set cwd — pass --cwd at apply time, or use "dir" for a subdirectory under it`);
	if (p["label"] !== void 0 && (typeof p["label"] !== "string" || p["label"] === "")) errors.push(`${path}.label: must be a non-empty string`);
	if (p["command"] !== void 0 && typeof p["command"] !== "string") errors.push(`${path}.command: must be a string`);
	if (p["env"] !== void 0) {
		if (typeof p["env"] !== "object" || p["env"] === null || Array.isArray(p["env"])) errors.push(`${path}.env: must be an object of string values`);
		else for (const [key, value] of Object.entries(p["env"])) if (typeof value !== "string") errors.push(`${path}.env.${key}: must be a string`);
	}
	if (p["dir"] !== void 0) {
		if (typeof p["dir"] !== "string" || p["dir"] === "") errors.push(`${path}.dir: must be a non-empty string`);
		else if (/\p{Cc}/u.test(p["dir"])) errors.push(`${path}.dir: must not contain control characters`);
		else if (dirEscapes(p["dir"])) errors.push(`${path}.dir: must be a relative subdirectory under the apply-time target — "${p["dir"]}" escapes it`);
	}
}
/**
* Whether a `dir` can reach outside the apply-time target. Absolute is rejected because a
* machine-specific path must never reach a template by any road; `..` is rejected because it is the
* other road to the same place. Checked on the RAW string as well as the normalized one — a `..` that
* cancels out (`packages/../../outside` normalizes past the root, but `a/../b` does not) is still an
* author saying something they did not mean.
*/
function dirEscapes(dir) {
	if (isAbsolute(dir)) return true;
	if (dir.split(/[/\\]+/).includes("..")) return true;
	return normalize(dir).startsWith("..");
}
/**
* The tree a `TemplateTree` describes, whichever form it was written in — the ONE place `panes`/`arrange`
* becomes a tree, so `template show --desugar` and the apply walk can never disagree about what a flat
* template means.
*
* It takes either carrier of a `TemplateTree`, so a `TabNode` and a single-tab `Template` resolve
* through THIS function rather than through two that happen to agree today: the sugar is a property of
* a pane pool, not of where the pool sits, so a tab of 3 panes means what a top-level pool of 3 panes
* means. One desugarer, one answer.
*/
function resolveTree(tree) {
	if (tree.root) return tree.root;
	return desugar(tree.panes ?? [], tree.arrange ?? "tiled");
}
/**
* Expand the flat sugar into the canonical tree. A pure function of `panes.length` and `arrange`
* ALONE — no backend, no region size — which is exactly what lets `show --desugar` print the tree
* apply will build, and what makes one template mean one geometry everywhere.
*
* tmux's native `select-template tiled` is deliberately NOT used even though it exists and would be one
* call: it implements tmux's own grid algorithm, herdr has no equivalent, and reaching for it would
* mean the same template producing a visibly different geometry per backend — and a third on
* whatever backend comes next. Owning the desugaring is what makes a backend-agnostic schema worth
* having, and it costs exactly one saved call.
*/
function desugar(panes, arrange) {
	if (panes.length === 0) throw new Error("a flat template must name at least one pane");
	const leaves = panes.map(toPaneNode$1);
	if (arrange === "even-horizontal") return comb(leaves, "right");
	if (arrange === "even-vertical") return comb(leaves, "down");
	return tiled(leaves);
}
function toPaneNode$1(pane) {
	const node = { type: "pane" };
	if (pane.label !== void 0) node.label = pane.label;
	if (pane.command !== void 0) node.command = pane.command;
	if (pane.env !== void 0) node.env = pane.env;
	if (pane.dir !== void 0) node.dir = pane.dir;
	return node;
}
/**
* The even comb: split at `1/n`, then `1/(n-1)`, … so all `n` regions end EQUAL.
*
* The ratios are the whole point and the easy thing to get wrong. Splitting evenly at `0.5` each time
* would yield 1/2, 1/4, 1/4 — a comb that looks like a row and is not one. Peeling `1/n` off the
* front leaves `(n-1)/n` for the rest, which the next `1/(n-1)` divides into another exact `1/n`.
*/
function comb(nodes, direction) {
	const [head, ...rest] = nodes;
	if (rest.length === 0) return head;
	return {
		type: "split",
		direction,
		ratio: 1 / nodes.length,
		first: head,
		second: comb(rest, direction)
	};
}
/**
* A balanced grid: `ceil(sqrt(n))` columns laid left-to-right, each column an even stack. Both axes
* are the same even comb, so the geometry is exact rather than approximate at every `n`.
*
* For `n = 4` this is one `right` at `0.5` with a `down` at `0.5` in each half — a true 2x2. `n = 1`
* falls out as the bare pane with no split at all, rather than being special-cased.
*/
function tiled(leaves) {
	if (leaves.length === 1) return leaves[0];
	return comb(distribute(leaves, Math.ceil(Math.sqrt(leaves.length))).map((column) => comb(column, "down")), "right");
}
/** Split `items` into `groups` contiguous chunks as evenly as possible, remainder to the front. */
function distribute(items, groups) {
	const out = [];
	const base = Math.floor(items.length / groups);
	let remainder = items.length % groups;
	let index = 0;
	for (let g = 0; g < groups; g++) {
		const size = base + (remainder > 0 ? 1 : 0);
		if (remainder > 0) remainder--;
		out.push(items.slice(index, index + size));
		index += size;
	}
	return out;
}
/** Every pane in the tree, in template order — a depth-first walk taking `first` before `second`. */
function collectPanes(node, acc = []) {
	if (node.type === "pane") acc.push(node);
	else {
		collectPanes(node.first, acc);
		collectPanes(node.second, acc);
	}
	return acc;
}
/**
* The pane that ends up on a subtree's EXISTING region pane — follow `first` down, since `first`
* always inherits the pane a split was made from. This is what tells the walk whose `env` and `dir`
* a split must carry: the new pane a split creates is the region for `second`, and the leaf that
* ultimately sits on it is `firstPane(second)`.
*/
function firstPane(node) {
	return node.type === "pane" ? node : firstPane(node.first);
}
// src/template-capture.ts
/**
* Two decimals, and clamped strictly inside `(0, 1)`.
*
* Two because the emitted template is meant to be READ and edited: a 3-pane row wants `0.33`, not
* `0.33167`, and the cell it costs is invisible. The clamp is the guard on a degenerate capture — a
* pane one cell wide in a wide region rounds to `0`, which `validateTemplate` rejects outright, so an
* export of a real screen would emit a template that fails its own validator.
*/
function roundRatio(ratio) {
	const rounded = Math.round(ratio * 100) / 100;
	return Math.min(.99, Math.max(.01, rounded));
}
/**
* The `dir` a pane's cwd becomes: relative to the root, or `undefined` when it IS the root or sits
* outside it. Apply's injection run backwards — apply joins `cwd + dir`, so export subtracts.
*
* The schema forbids `cwd` outright, so a pane outside the root has nowhere to put its location and
* genuinely loses it. That is reported as a warning rather than dropped in silence, and never
* emitted as a `..` path: `dir` must stay under the apply-time target, so a template that escaped it
* would fail validation on the way back in.
*/
function toDir(paneCwd, rootCwd) {
	if (!paneCwd || !rootCwd) return { outside: false };
	const rel = relative(rootCwd, paneCwd);
	if (rel === "") return { outside: false };
	if (rel.startsWith("..") || rel.split(sep).includes("..")) return { outside: true };
	return {
		dir: rel,
		outside: false
	};
}
/** The pane sitting on the region's own root — follow `first` down, exactly as `firstPane` does. */
function rootOf(tree) {
	return tree.type === "pane" ? tree.pane : rootOf(tree.first);
}
/**
* Capture a region into a template.
*
* The root pane's cwd becomes the template's implicit target — every other pane's `dir` is measured
* from it — because that is precisely what apply injects `--cwd` as. A pane elsewhere on the disk
* cannot be expressed and says so in `warnings`.
*/
function captureTemplate(panes, opts) {
	if (panes.length === 0) throw new Error("a capture needs at least one pane — this region reported none");
	const tree = partition(panes);
	const ctx = context(rootOf(tree).cwd);
	const template = shell(opts);
	template.root = convert(tree, ctx);
	return {
		template,
		warnings: ctx.warnings
	};
}
/**
* Capture a whole workspace into a `tabs` template — the exact inverse of the tabs walk, and
* `captureTemplate` one level up rather than a second derivation: each tab's tree comes off the SAME
* `partition`, because a tab is a region and the geometry rules cannot depend on how many of them
* there are.
*
* One thing is workspace-WIDE rather than per-tab, and it follows from what the schema already says:
* the target is the FIRST tab's root pane, because that is the pane apply's `--cwd` opens the
* workspace at, so every tab's `dir` is measured from that one root.
*/
function captureWorkspaceTemplate(tabs, opts) {
	if (tabs.length === 0) throw new Error("a workspace capture needs at least one tab — this workspace reported none");
	const trees = tabs.map((tab) => {
		if (tab.panes.length === 0) throw new Error(`a capture needs at least one pane — tab ${tab.id} reported none`);
		return partition(tab.panes);
	});
	const ctx = context(rootOf(trees[0]).cwd);
	const template = shell(opts);
	template.tabs = tabs.map((tab, index) => {
		const node = {};
		if (tab.label) node.label = tab.label;
		node.root = convert(trees[index], ctx);
		return node;
	});
	return {
		template,
		warnings: ctx.warnings
	};
}
/** The template every capture starts from — the fields that owe nothing to the geometry. */
function shell(opts) {
	const template = { name: opts.name };
	if (opts.description) template.description = opts.description;
	return template;
}
function context(rootCwd) {
	return {
		rootCwd,
		warnings: []
	};
}
function toPaneNode(pane, ctx) {
	const node = { type: "pane" };
	if (pane.label) node.label = pane.label;
	const { dir, outside } = toDir(pane.cwd, ctx.rootCwd);
	if (dir) node.dir = dir;
	if (outside) ctx.warnings.push(`pane ${pane.id}${pane.label ? ` ("${pane.label}")` : ""} runs in ${pane.cwd}, which is not under the captured root ${ctx.rootCwd} — a template cannot pin a directory, so this pane is captured without one`);
	return node;
}
/**
* A partition into schema nodes. `command` is never emitted and there is no branch here that could
* emit one: what a backend can report about a running pane is a resolved, machine-local command line
* rather than a portable one (the module doc has the why), so a capture at any tier is a DRAFT with
* `command` left for the author.
*/
function convert(node, ctx) {
	if (node.type === "pane") return toPaneNode(node.pane, ctx);
	const split = {
		type: "split",
		direction: node.direction,
		first: convert(node.first, ctx),
		second: convert(node.second, ctx)
	};
	const ratio = roundRatio(node.ratio);
	if (ratio !== .5) split.ratio = ratio;
	return split;
}
/**
* A capture asked of a backend that lacks the optional geometry seam it needs — no `describeRegion`
* for a region capture, no `describeWorkspace` for a `--workspace` one. An absent optional seam member
* is a refusal, never a guess: a backend that cannot answer cannot be captured and there is nothing to
* degrade to.
*
* PORTABLE and exit-code-free by design. The DECISION to refuse is the library's and lives here, at
* the one place that sees the adapter — the pure `captureTemplate` above takes rectangles already read
* and could never make it. How the refusal SURFACES — the exit code, the fix hint, the exact sentence
* — is the CLI's, which catches this and re-raises its own `backend-unsupported` error. `capability`
* names which seam was missing so the caller composes the right message without re-deriving it, and
* the terse `message` is a factual log line, not the user-facing copy.
*/
var CaptureUnsupportedError = class extends Error {
	backend;
	capability;
	constructor(backend, capability) {
		super(capability === "region" ? `${backend} cannot report a region's geometry` : `${backend} cannot enumerate a workspace's tabs`);
		this.backend = backend;
		this.capability = capability;
		this.name = "CaptureUnsupportedError";
	}
};
/**
* Read the live region around `target` through the adapter and derive its template — the
* surface-independent orchestrator `template save` drives, and the single home of the region-capture
* refusal. The optional `regions` seam is where a backend says whether it can report geometry at all;
* a backend without `describeRegion` is refused HERE (`CaptureUnsupportedError`), before any read,
* because the pure `captureTemplate` it would feed cannot see the adapter and so cannot make that
* call. A backend that CAN report reads its region and hands the rectangles to the pure capture
* unchanged.
*/
function deriveRegionCapture(adapter, exec, target, opts) {
	const describeRegion = adapter.regions?.describeRegion;
	if (!describeRegion) throw new CaptureUnsupportedError(adapter.name, "region");
	return captureTemplate(describeRegion(exec, target), opts);
}
/**
* Read every tab of the workspace `target` sits in through the adapter and derive a `tabs` template —
* the `--workspace` orchestrator, and the single home of the workspace-capture refusal. Same shape as
* `deriveRegionCapture`, one member over: a backend without `describeWorkspace` cannot enumerate a
* workspace's tabs and is refused HERE (`CaptureUnsupportedError`), before any read.
*/
function deriveWorkspaceCapture(adapter, exec, target, opts) {
	const describeWorkspace = adapter.regions?.describeWorkspace;
	if (!describeWorkspace) throw new CaptureUnsupportedError(adapter.name, "workspace");
	return captureWorkspaceTemplate(describeWorkspace(exec, target), opts);
}
// src/template-edit.ts
/**
* A tree's panes in apply order, as references INTO the template.
*
* The two spellings converge here and nowhere else. For the flat sugar the panes are already a list
* in the order `desugar` lays them out — both `comb` and `tiled` slice contiguously and preserve
* order, so the array index IS the apply ordinal (pinned by a test, since that is a property of
* `desugar` this module depends on rather than one it owns). For the explicit tree it is
* `collectPanes` on `root`, which is the very walk apply uses.
*
* Returning references is the whole trick: `applyEdits` clones the template first, then mutates
* what this hands back, so a write lands in the clone's own `panes[]` or `root` subtree without this
* module ever knowing which spelling it was.
*/
function treePanes(tree) {
	if (tree.root) return collectPanes(tree.root);
	return tree.panes ?? [];
}
/**
* Where every pane in a tree lands, as fractions of the tab — the geometry a template DETERMINES,
* computed the same way apply builds it.
*
* `ratio` is the fraction kept by `first` (the original pane), so a `right` split at 0.6 puts `first`
* in the left 60% and `second` in what is left. Splitting the remainder rather than multiplying by
* `1 - ratio` is what keeps a comb exact: three even panes come out at exactly 1/3 each instead of
* drifting on the last one.
*
* Unit fractions rather than cells because a template has no size — it is applied to whatever region
* it is given, and the only honest thing to say is a proportion.
*/
function layout(node, rect, acc = []) {
	if (node.type === "pane") {
		acc.push(rect);
		return acc;
	}
	const ratio = node.ratio ?? .5;
	if (node.direction === "right") {
		const width = rect.width * ratio;
		layout(node.first, {
			...rect,
			width
		}, acc);
		layout(node.second, {
			...rect,
			x: rect.x + width,
			width: rect.width - width
		}, acc);
	} else {
		const height = rect.height * ratio;
		layout(node.first, {
			...rect,
			height
		}, acc);
		layout(node.second, {
			...rect,
			y: rect.y + height,
			height: rect.height - height
		}, acc);
	}
	return acc;
}
/**
* A rect in words, from where its CENTER falls on a 3x3 grid.
*
* Thirds rather than halves because halves cannot name a middle: a row of three panes would come out
* `left`, `left`, `right`, which is worse than saying nothing. Reading the center rather than the
* edges is what makes an uneven split still land in the band a human would point at — a pane taking
* the left 60% is `left`, not straddling.
*
* Deliberately coarse. This is a hint that tells two panes apart on one screen, not a coordinate; a
* template with a dozen panes will repeat a word, and the ordinal is still what identifies a pane.
*/
function describePosition(rect) {
	const column = band(rect.x + rect.width / 2, "left", "center", "right");
	const row = band(rect.y + rect.height / 2, "top", "middle", "bottom");
	if (row === "middle") return column === "center" ? "center" : column;
	if (column === "center") return row;
	return `${row}-${column}`;
}
function band(center, low, mid, high) {
	if (center < 1 / 3) return low;
	if (center > 2 / 3) return high;
	return mid;
}
/**
* Each pane's position, in apply order — or nothing at all.
*
* Empty for a single-pane tree, because "center" said of the only pane is noise rather than a
* bearing. Empty too when the tree cannot be resolved: this is a display hint, and a template
* malformed enough to defeat `resolveTree` should still be walkable rather than refused HERE, where
* the error would name the wrong thing. Validation is the caller's job and already ran.
*/
function positionsOf(tree) {
	let rects;
	try {
		rects = layout(resolveTree(tree), {
			x: 0,
			y: 0,
			width: 1,
			height: 1
		});
	} catch {
		return [];
	}
	return rects.length < 2 ? [] : rects.map(describePosition);
}
/**
* Every pane worth asking about, in the order a walk should ask.
*
* Tabs in order, panes within each tab in apply order — the same traversal `walkTabs` submits
* commands in, so an author filling this top to bottom is filling it in the order it will run.
*/
function planEdits(template) {
	const slots = [];
	if (template.tabs) {
		template.tabs.forEach((tab, index) => {
			const positions = positionsOf(tab);
			for (const [ordinal, pane] of treePanes(tab).entries()) slots.push({
				tab: index,
				tabLabel: tab.label,
				index: ordinal,
				...at(positions, ordinal),
				...fields(pane)
			});
		});
		return slots;
	}
	const positions = positionsOf(template);
	for (const [ordinal, pane] of treePanes(template).entries()) slots.push({
		index: ordinal,
		...at(positions, ordinal),
		...fields(pane)
	});
	return slots;
}
/** A position when there is one — absent rather than an empty string, like every other slot field. */
function at(positions, ordinal) {
	const position = positions[ordinal];
	return position ? { position } : {};
}
/** What a slot reports about a pane — the fields a prompt shows, never the pane object itself. */
function fields(pane) {
	const out = {};
	if (pane.label !== void 0) out.label = pane.label;
	if (pane.dir !== void 0) out.dir = pane.dir;
	if (pane.command !== void 0) out.command = pane.command;
	return out;
}
/**
* The template with every answer written in — a NEW template, never the one passed in.
*
* Cloning rather than mutating is what makes `--dry-run` free and a failed validation harmless: the
* caller still holds the original, so a refusal to write costs nothing and there is no half-edited
* template to roll back. It also means an answer addressed at a pane that does not exist is caught
* before anything is written, which is the only way this can fail.
*
* Everything not addressed is carried through verbatim, including keys this schema does not know
* about — `structuredClone` copies the parsed JSON, so an edit is genuinely a field-level change and
* never a re-serialization that quietly drops what it did not understand.
*/
function applyEdits(template, answers) {
	const next = structuredClone(template);
	for (const answer of answers) {
		const tree = answer.tab === void 0 ? next : next.tabs?.[answer.tab];
		if (!tree) throw new Error(`this template has no tab ${answer.tab}`);
		const pane = treePanes(tree)[answer.index];
		if (!pane) {
			const where = answer.tab === void 0 ? "this template" : `tab ${answer.tab}`;
			throw new Error(`${where} has no pane ${answer.index}`);
		}
		if (answer.value === void 0) delete pane[answer.field];
		else pane[answer.field] = answer.value;
	}
	return next;
}
/**
* The token that ADDRESSES a pane on the command line — `3`, or `2.3` in a tabs template. Both
* 1-based, because they are read and typed by humans and agents rather than indexed by code.
*
* This is what the listing prints in its `pane` column and what `--set` takes, deliberately the same
* string: an agent's loop is list-then-act, and a listing whose identifiers cannot be pasted straight
* into the next command forces it to derive them. Panes are addressed by ORDINAL and never by label,
* because a label is explicitly a name two panes may share (`PaneNode.label`) — an ambiguous selector
* in a non-interactive API is a silent wrong-pane write.
*/
function slotRef(slot) {
	return slot.tab === void 0 ? `${slot.index + 1}` : `${slot.tab + 1}.${slot.index + 1}`;
}
/**
* Parse a `--set` argument into a reference and a value.
*
* Split on the FIRST `=` only, so a command containing one (`--set 1=FOO=bar make`) keeps it. An
* empty value clears the field — the flag spelling of the walk's `-`, and unambiguous here because a
* shell already distinguishes `--set 1=` from omitting the flag.
*/
function parseSet(spec) {
	const at = spec.indexOf("=");
	if (at === -1) throw new Error(`--set needs <pane>=<value>, got "${spec}"`);
	const ref = spec.slice(0, at).trim();
	if (ref === "") throw new Error(`--set needs a pane before the "=", got "${spec}"`);
	const value = spec.slice(at + 1);
	return {
		ref,
		value: value === "" ? void 0 : value
	};
}
/**
* Turn `--set` specs into answers against a known set of slots.
*
* Every reference is resolved BEFORE any answer is produced, so a batch naming one bad pane writes
* none of them — a partial application of a multi-pane edit is the worst outcome available here,
* since the caller cannot tell which half landed without re-reading the file.
*
* A value equal to what the pane already says yields no answer at all, which is what makes a re-run
* of the same `--set` a no-op rather than a rewrite (AXI's idempotent-mutation rule).
*/
function resolveSets(slots, specs, field) {
	const byRef = new Map(slots.map((slot) => [slotRef(slot), slot]));
	const answers = [];
	for (const spec of specs) {
		const slot = byRef.get(spec.ref);
		if (!slot) throw new Error(`no pane "${spec.ref}" in this template — it has ${slots.length} ${slots.length === 1 ? "pane" : "panes"}: ${[...byRef.keys()].join(", ")}`);
		if (spec.value === slot[field]) continue;
		const answer = {
			index: slot.index,
			field,
			value: spec.value
		};
		if (slot.tab !== void 0) answer.tab = slot.tab;
		answers.push(answer);
	}
	return answers;
}
function readEditInput(line) {
	const trimmed = line.trim();
	if (trimmed === "") return { kind: "keep" };
	if (trimmed === "-") return {
		kind: "set",
		value: ""
	};
	if (trimmed === "'-'" || trimmed === "\"-\"") return {
		kind: "set",
		value: "-"
	};
	return {
		kind: "set",
		value: trimmed
	};
}
/**
* The answers a walk produces, given what each slot was told — the pure core of the conversation.
*
* A `set` to the empty string is what CLEARS the field, which is why `readEditInput` maps `-` to it:
* the schema has no use for `command: ""` (apply skips a falsy command anyway, see `submitCommands`),
* so storing one would be storing a lie about a pane that runs nothing. An answer equal to what the
* pane already says is dropped entirely, so a walk where the author pressed Enter through everything
* reports zero changes rather than N no-op writes.
*/
function toAnswers(slots, inputs, field) {
	const answers = [];
	for (const [index, slot] of slots.entries()) {
		const input = inputs[index];
		if (!input || input.kind === "keep") continue;
		const value = input.value === "" ? void 0 : input.value;
		if (value === slot[field]) continue;
		const answer = {
			index: slot.index,
			field,
			value
		};
		if (slot.tab !== void 0) answer.tab = slot.tab;
		answers.push(answer);
	}
	return answers;
}
// src/template-session.ts
/**
* A walk that threw partway. Carries the manifest of what WAS built, because apply does not roll
* back: rolling back would mean killing panes, and a kill is not obviously safer than a half-built
* template the caller can see and finish. This is the price of owning the engine rather than
* delegating to an atomic tree-apply, and it is paid uniformly — a guarantee only herdr could make
* is not a guarantee cyber-mux can offer.
*/
var TemplateApplyError = class extends Error {
	manifest;
	constructor(message, manifest) {
		super(message);
		this.manifest = manifest;
		this.name = "TemplateApplyError";
	}
};
/** A tab's bookkeeping, with its root pane already open and its root leaf pinned to that pane. */
function tabState(tree, index, root, rootDir, rootEnvHonored) {
	const rootLeaf = firstPane(tree);
	return {
		tree,
		index,
		root,
		rootDir,
		rootEnvHonored,
		ordered: collectPanes(tree),
		rootLeaf,
		paneOf: /* @__PURE__ */ new Map([[rootLeaf, root.id]])
	};
}
/** A pane's resolved cwd: the apply-time target, joined with the node's relative `dir`. */
function resolveDir(cwd, dir) {
	return dir ? join(cwd, dir) : cwd;
}
/**
* Every `dir` the template names, checked against the REAL target before anything is opened. A
* branch that predates a directory is a real case, so the error names the pane and the resolved path
* rather than just failing a mkdir somewhere.
*
* Up front, not per-pane-at-birth: a predictable error should not cost a half-built pool.
*/
function assertTemplateDirs(tree, cwd, dirExists) {
	for (const pane of collectPanes(tree)) {
		if (pane.dir === void 0) continue;
		const resolved = resolveDir(cwd, pane.dir);
		if (!dirExists(resolved)) throw new Error(`template pane "${pane.label ?? "(unlabeled)"}": directory does not exist — ${resolved}`);
	}
}
/**
* Open a region and build the template inside it — `open --template`.
*
* The region opens BLANK (no `launch`) and its pane becomes the tree's root region: not a wasted
* pane to close, but the pane the walk splits INTO. That is why nothing is launched here — the
* template owns what runs.
*
* The manifest's `workspace` is whatever the region's own `open` landed in — the workspace it
* created at the default `workspace` placement, or the one it landed inside at a `tab`/`pane:*`
* placement. `null` only when the backend has no workspace tier (tmux) and so had nothing to report.
* This is occupancy, not a worktree binding: `open` groups no repo, and a caller must not read a
* workspace here as evidence that it did.
*/
function openTemplate(exec, adapter, template, opts) {
	if (template.tabs) return openTabsTemplate(exec, adapter, template, template.tabs, opts);
	const tree = resolveTree(template);
	assertTemplateDirs(tree, opts.cwd, opts.dirExists);
	const rootLeaf = firstPane(tree);
	const rootDir = resolveDir(opts.cwd, rootLeaf.dir);
	const root = adapter.open(exec, {
		cwd: rootDir,
		at: opts.at ?? "workspace",
		label: opts.label,
		env: rootLeaf.env,
		from: opts.from
	});
	return walk(tabState(tree, null, root, rootDir, true), {
		exec,
		adapter,
		cwd: opts.cwd,
		name: template.name,
		workspace: root.workspace ?? null,
		dirExists: opts.dirExists,
		warnedRatio: false
	});
}
/**
* The workspace label a tabs apply groups under: what the caller asked for, or the template's own
* name. Never shortened, anywhere — it is the label the caller already chose, so the caller owns its
* length, and not shortening is what makes a collision between two workspaces that shorten alike
* impossible rather than merely handled.
*/
function workspaceLabelOf(template, label) {
	return label ?? template.name;
}
/**
* A workspace of N tabs — the single-tab walk, wrapped, with the inner walk unchanged and run once
* per tab. Every later tab opens INSIDE the workspace at the `tab` placement; no tab is ever a split
* of another tab's pane, which is the whole difference between a workspace of tabs and one tab of
* panes.
*
* `firstTab` is the ONE thing the two routes differ in, and the reason they share this walk rather
* than owning two that could drift: `open --template` opens the workspace and hands back its region,
* while `worktree add --template` already HAS one — the worktree's own workspace, which that route
* forced the placement for — so the first tab builds into it rather than opening a second.
*
* Every tab is opened and every split built BEFORE the first command is submitted — the single-tab
* ordering, scaled: a split lands mid-render if it targets a pane already running an interactive
* agent, and a tab is opened blank for exactly the reason a region is.
*/
function walkTabs(ctx, tabs, trees, workspaceLabel, group, firstTab) {
	const built = [];
	try {
		trees.forEach((tree, index) => {
			let opened;
			if (index === 0) {
				const first = firstTab();
				opened = first.root;
				built.push(tabState(tree, 0, first.root, first.rootDir, first.rootEnvHonored));
				const name = tabLabelFor(ctx, tabs[0], workspaceLabel);
				if (name !== void 0) ctx.adapter.rename(ctx.exec, { id: opened.tab }, "tab", name);
			} else {
				const rootLeaf = firstPane(tree);
				const rootDir = resolveDir(ctx.cwd, rootLeaf.dir);
				opened = ctx.adapter.open(ctx.exec, {
					cwd: rootDir,
					at: "tab",
					within: ctx.workspace ?? void 0,
					label: tabLabelFor(ctx, tabs[index], workspaceLabel),
					env: rootLeaf.env
				});
				built.push(tabState(tree, index, opened, rootDir, true));
			}
			ctx.adapter.group(ctx.exec, { id: opened.tab }, group, tabs[index].label);
			buildGeometry(built[index], ctx);
		});
	} catch (err) {
		throw new TemplateApplyError(err instanceof Error ? err.message : String(err), report(ctx, built));
	}
	submitCommands(built, ctx);
	return report(ctx, built);
}
/** `open --template` with a tabs template: the first tab opens the workspace the rest live in. */
function openTabsTemplate(exec, adapter, template, tabs, opts) {
	const trees = tabs.map((tab) => resolveTree(tab));
	for (const tree of trees) assertTemplateDirs(tree, opts.cwd, opts.dirExists);
	const group = opts.newId();
	const workspaceLabel = workspaceLabelOf(template, opts.label);
	const ctx = {
		exec,
		adapter,
		cwd: opts.cwd,
		name: template.name,
		workspace: null,
		dirExists: opts.dirExists,
		warnedRatio: false
	};
	return walkTabs(ctx, tabs, trees, workspaceLabel, group, () => {
		const rootLeaf = firstPane(trees[0]);
		const rootDir = resolveDir(opts.cwd, rootLeaf.dir);
		const opened = adapter.open(exec, {
			cwd: rootDir,
			at: opts.at ?? "workspace",
			label: workspaceLabel,
			env: rootLeaf.env,
			from: opts.from
		});
		ctx.workspace = opened.workspace ?? null;
		return {
			root: opened,
			rootDir,
			rootEnvHonored: true
		};
	});
}
/**
* A tab's label, as a human reads it.
*
* Where the backend has no workspace tier (tmux, which collapses workspace and tab onto one Window),
* the workspace is carried into the label — `<workspace> - <tab>` — because the template's tabs would
* otherwise land as an unlabeled pile with nothing marking them as one pool. Where the backend HAS the
* tier (herdr), its UI already groups by the real workspace label, so a prefix would be redundant
* noise and the tab carries its own label alone. The concept maps onto what the backend actually has.
*
* The workspace label goes in whole — never shortened. It is the label the caller already chose, so
* the caller owns its length, and not shortening is what makes a collision between two workspaces that
* shorten alike impossible rather than merely handled.
*
* This is the human's carrier only. The machine reads `workspaceGroup`, never this — the label is
* ambiguous under every split rule ("acme - beta - main"), so it is written and never parsed back.
*/
function tabLabelFor(ctx, tab, workspaceLabel) {
	if (tab.label === void 0) return void 0;
	if (ctx.workspace !== null) return tab.label;
	return `${workspaceLabel} - ${tab.label}`;
}
/**
* The pane that will sit on a region's own root pane — whoever opens that region must carry this
* pane's `env` (and, where it can, its `dir`), because no split ever births it.
*
* For a tabs template that is the FIRST tab's root leaf: the first tab is the one built into the
* region the caller opens, and every later tab opens its own space (carrying its own root leaf's env
* at that open). Resolving the template itself here would desugar a `panes` list a tabs template does
* not have.
*/
function templateRootPane(template) {
	return firstPane(resolveTree(template.tabs ? template.tabs[0] : template));
}
/**
* Build a template inside a region someone else already opened — `worktree add --template`, where the
* worktree's own workspace IS the region and its root pane is the tree's root.
*/
function applyTemplateToRegion(exec, adapter, template, opts) {
	if (template.tabs) return applyTabsToRegion(exec, adapter, template, template.tabs, opts);
	const tree = resolveTree(template);
	assertTemplateDirs(tree, opts.cwd, opts.dirExists);
	const rootLeaf = firstPane(tree);
	if (rootLeaf.dir !== void 0) process.stderr.write(`the template's root pane "${rootLeaf.label ?? "(unlabeled)"}" cannot start in "${rootLeaf.dir}" — the region opens at ${opts.cwd}\n`);
	return walk(tabState(tree, null, opts.root, opts.cwd, opts.rootEnvHonored), {
		exec,
		adapter,
		cwd: opts.cwd,
		name: template.name,
		workspace: opts.workspace,
		dirExists: opts.dirExists,
		warnedRatio: false
	});
}
/**
* `worktree add --template` with a tabs template: the workspace already EXISTS — that route forces the
* `workspace` placement and opened one for the worktree — so a set of tabs has somewhere to live and
* needs no second workspace. The first tab is built INTO that region; every later tab opens as a tab
* in it. That one difference is the whole of what separates this route from `open --template`.
*/
function applyTabsToRegion(exec, adapter, template, tabs, opts) {
	const trees = tabs.map((tab) => resolveTree(tab));
	for (const tree of trees) assertTemplateDirs(tree, opts.cwd, opts.dirExists);
	const ctx = {
		exec,
		adapter,
		cwd: opts.cwd,
		name: template.name,
		workspace: opts.workspace,
		dirExists: opts.dirExists,
		warnedRatio: false
	};
	const rootLeaf = firstPane(trees[0]);
	if (rootLeaf.dir !== void 0) process.stderr.write(`the template's root pane "${rootLeaf.label ?? "(unlabeled)"}" cannot start in "${rootLeaf.dir}" — the region opens at ${opts.cwd}\n`);
	return walkTabs(ctx, tabs, trees, workspaceLabelOf(template, opts.label), opts.newId(), () => ({
		root: opts.root,
		rootDir: opts.cwd,
		rootEnvHonored: opts.rootEnvHonored
	}));
}
/**
* The walk: geometry depth-first against NAMED panes, then every command, last.
*
* **Geometry before commands is deliberate ordering, not incidental.** `open`'s `launch` couples
* creation to launching, so reusing it would mean splitting a pane already running an interactive
* agent — the split lands mid-render, and the ratio is computed against a pane whose child is
* reflowing. Opening every pane blank first makes the whole geometry phase side-effect-free from the
* agent's point of view.
*/
function walk(tab, ctx) {
	const tabs = [tab];
	try {
		buildGeometry(tab, ctx);
	} catch (err) {
		throw new TemplateApplyError(err instanceof Error ? err.message : String(err), report(ctx, tabs));
	}
	submitCommands(tabs, ctx);
	return report(ctx, tabs);
}
/**
* One tab's geometry: depth-first against NAMED panes, opening every pane blank. Submits nothing —
* the caller does that once EVERY tab is built, which is what lets the multi-tab walk hold the same
* "no split ever lands on a pane mid-render" guarantee the single-tab walk holds.
*/
function buildGeometry(tab, ctx) {
	const sizeSplit = (ratio) => {
		if (ratio == null) return void 0;
		if (ctx.adapter.canSizeSplits) return ratio;
		if (!ctx.warnedRatio) {
			ctx.warnedRatio = true;
			process.stderr.write(`${ctx.adapter.name} cannot size a split — every ratio in this template takes its default\n`);
		}
	};
	const build = (node, paneId) => {
		if (node.type === "pane") return;
		const born = firstPane(node.second);
		const created = ctx.adapter.open(ctx.exec, {
			cwd: resolveDir(ctx.cwd, born.dir),
			at: node.direction === "down" ? "pane:down" : "pane:right",
			from: { id: paneId },
			ratio: sizeSplit(node.ratio),
			env: born.env,
			label: born.label
		});
		tab.paneOf.set(born, created.id);
		build(node.first, paneId);
		build(node.second, created.id);
	};
	build(tab.tree, tab.root.id);
}
/**
* The manifest, across every tab built so far. ONE FLAT pane list — the tab is a field on each pane
* rather than a second nesting a consumer has to walk. The unique handle is the pane `id`; `label` is
* a name two panes may share, and the tab is reported by INDEX rather than by either.
*/
function report(ctx, tabs) {
	return {
		template: ctx.name,
		cwd: ctx.cwd,
		workspace: ctx.workspace,
		panes: tabs.flatMap((tab) => tab.ordered.filter((pane) => tab.paneOf.has(pane)).map((pane) => ({
			label: pane.label ?? null,
			pane: tab.paneOf.get(pane),
			dir: pane === tab.rootLeaf ? tab.rootDir : resolveDir(ctx.cwd, pane.dir),
			command: pane.command ?? null,
			tab: tab.index
		})))
	};
}
/**
* Every command, last — and across every tab, in template order, tab by tab. Only reachable once all
* geometry is built: a split lands mid-render if it targets a pane already running an interactive
* agent, and that reason does not weaken because the pane sits in another tab.
*/
function submitCommands(tabs, ctx) {
	for (const tab of tabs) {
		const rootFallback = tab.rootEnvHonored ? void 0 : envFallback(tab.rootLeaf.env, tab.rootLeaf.command);
		if (rootFallback?.kind === "dropped") process.stderr.write(`the template's root pane "${tab.rootLeaf.label ?? "(unlabeled)"}" has env (${rootFallback.variables.join(", ")}) but no command to carry it — this backend cannot set env on the region it opens
`);
		for (const pane of tab.ordered) {
			const command = pane === tab.rootLeaf && rootFallback?.kind === "carried" ? rootFallback.command : pane.command;
			if (!command) continue;
			ctx.adapter.submit(ctx.exec, { id: tab.paneOf.get(pane) }, command);
		}
	}
}
// src/worktree-session.ts
/**
* Grouping is possible only where the backend binds AND the caller asked for a workspace — herdr's
* `worktree create` ALWAYS opens a workspace, so it cannot serve a pane or tab placement.
*/
function canBind(adapter, at) {
	return Boolean(adapter.worktree) && at === "workspace";
}
/** True only where a group was on offer and the placement is what cost us it. */
function isDegraded(adapter, at) {
	return Boolean(adapter.worktree) && !canBind(adapter, at);
}
/**
* Create a worktree and open it.
*
* Routes through the backend's own primitive when it can bind (grouped), and otherwise falls back to
* `git worktree add` plus a plain `open()`. The fallback is a complete, useful outcome — a worktree
* open in a split pane — just not a grouped one, so it is REPORTED (`degraded`), never refused.
* Refusing would make identical flags succeed on tmux and fail on herdr, which is exactly the
* backend leak this seam exists to prevent.
*/
function addAndOpenWorktree(exec, adapter, opts) {
	if (canBind(adapter, opts.at)) return {
		...adapter.worktree.createInWorkspace(exec, {
			primaryRoot: opts.primaryRoot,
			branch: opts.branch,
			path: opts.path,
			base: opts.base,
			launch: opts.launch,
			env: opts.env,
			label: opts.label
		}),
		degraded: false,
		envHonored: !opts.env
	};
	const worktree = gitWorktreeAdapter.add(exec, {
		primaryRoot: opts.primaryRoot,
		path: opts.path,
		branch: opts.branch,
		base: opts.base
	});
	return {
		worktree,
		target: adapter.open(exec, {
			cwd: worktree.root,
			launch: opts.launch,
			env: opts.env,
			at: opts.at,
			label: opts.label,
			from: opts.from
		}),
		degraded: isDegraded(adapter, opts.at),
		envHonored: true
	};
}
/**
* Open an EXISTING worktree — the remedy that groups one a bare `worktree add` created earlier, so
* "add now, group later" is a real story rather than a dead end.
*/
async function openExistingWorktree(exec, adapter, opts) {
	const at = opts.at ?? "workspace";
	if (canBind(adapter, at)) return {
		...adapter.worktree.openInWorkspace(exec, {
			primaryRoot: opts.primaryRoot,
			path: opts.path,
			launch: opts.launch,
			env: opts.env,
			label: opts.label
		}),
		degraded: false,
		envHonored: !opts.env
	};
	const root = await normalizeWorktreePath(opts.path);
	const target = adapter.open(exec, {
		cwd: root,
		launch: opts.launch,
		env: opts.env,
		at,
		label: opts.label,
		from: opts.from
	});
	return {
		worktree: {
			root,
			branch: (await listWorktrees$1({
				primaryRoot: opts.primaryRoot,
				exec: toHarnessExec(exec)
			})).find((entry) => entry.root === root)?.branch ?? ""
		},
		target,
		degraded: isDegraded(adapter, at),
		envHonored: true
	};
}
/**
* Every worktree of the repo, with the workspace each is open in.
*
* The facts come from git on EVERY backend and the backend contributes only the binding, joined by
* normalized path. A backend that also enumerates worktrees is merely re-reading git, so letting it
* answer would let two backends report a different branch for the same worktree — this is
* structurally incapable of that.
*/
async function listWorktrees(exec, adapter, opts) {
	const bindings = adapter?.worktree?.bindings(exec, { primaryRoot: opts.primaryRoot });
	return (await listWorktrees$1({
		primaryRoot: opts.primaryRoot,
		exec: toHarnessExec(exec)
	})).map((entry) => {
		const workspace = bindings?.get(entry.root);
		return workspace ? {
			...entry,
			workspace
		} : entry;
	});
}
/**
* The library's prune over the worktrees nothing is open in — a worktree a workspace holds is in use
* whatever git thinks of it, and the library cannot see a multiplexer's bindings. `apply: false` is the
* dry run `worktree list` marks `(removable)` from, so the marker and the prune can never disagree.
*
* `strict: false` because cyber-mux's prune predates the process probe: where the probe cannot read
* processes (anything but Linux) the prune proceeds as it always did, rather than skipping everything.
*/
async function pruneUnboundWorktrees(exec, worktrees, opts) {
	const roots = worktrees.filter((w) => w.linked && !w.workspace).map((w) => w.root);
	if (roots.length === 0) return [];
	return (await pruneWorktrees({
		primaryRoot: opts.primaryRoot,
		apply: opts.apply,
		roots,
		strict: false,
		exec: toHarnessExec(exec)
	})).worktrees;
}
/**
* The next free slot path (`<parent>/<repo>.worktrees/<repo>-<n>`): the lowest `n` that no worktree of
* the repo holds and nothing occupies on disk. Where `worktree add` checks out when the caller names no
* path, so the library recognizes the result as its own and its prune and reuse reach it.
*/
async function nextSlotPath(exec, primaryRoot) {
	const worktrees = await listWorktrees$1({
		primaryRoot,
		exec: toHarnessExec(exec)
	});
	const taken = new Set(worktrees.map((w) => slotNumber(primaryRoot, w.root)).filter((n) => n !== void 0));
	for (let n = 1;; n++) {
		const path = slotPath(primaryRoot, n);
		if (!taken.has(n) && !existsSync(path)) return path;
	}
}
/** Why the library left a named worktree in place, in this CLI's words. */
const REMOVE_SKIP_PROSE = {
	leased: "is leased — its holder must release it first",
	busy: "has a live agent session working in it — end the session first",
	unverified: "could not be checked for live agent sessions",
	unlisted: "is not a worktree of this repository"
};
/**
* Remove a worktree, with identical gates on every backend: refuse the primary checkout (absolute),
* tolerate one already gone from disk, refuse uncommitted changes unless `force`. The removal itself is
* the library's `removeWorktree`, which adds its own: a leased worktree, or one a live agent session
* works in, is never removed.
*
* The caller named the worktree, so its branch need not have landed and it need not be the library's
* own: once cyber-mux's dirty gate has passed, the library is asked with `force: true`, which waives
* only those and the dirty check this already made.
*
* Removal is never handed to the backend — only the binding's release is, and only once git removed
* the checkout, so a refused removal keeps its workspace. See `WorktreeWorkspaceCapability`.
*/
async function removeWorktree(exec, adapter, path, opts) {
	assertDistinctFromPrimary(path, opts.primaryRoot);
	const capability = adapter?.worktree;
	const workspace = capability?.bindings(exec, { primaryRoot: opts.primaryRoot }).get(await normalizeWorktreePath(path));
	const releaseBinding = () => {
		if (capability && workspace) capability.releaseWorkspace(exec, workspace);
	};
	if (!existsSync(path)) {
		releaseBinding();
		return;
	}
	const harnessExec = toHarnessExec(exec);
	if (!opts.force && await readDirty(path, { exec: harnessExec }) === true) throw new WorktreeGitError(`worktree "${path}" has uncommitted changes — pass --force to discard them`);
	const outcome = await removeWorktree$1({
		primaryRoot: opts.primaryRoot,
		root: path,
		force: true,
		strict: false,
		exec: harnessExec
	});
	if (outcome.status === "skipped") throw new WorktreeGitError(`worktree "${path}" ${(outcome.reason && REMOVE_SKIP_PROSE[outcome.reason]) ?? `was skipped (${outcome.reason})`}`);
	if (outcome.status !== "removed") throw new WorktreeGitError(`git worktree remove failed for ${path}`);
	releaseBinding();
}
/**
* The primary checkout's root, through the library — in this CLI's words when there is none, since
* `reportWorktreeFailure` forwards only a `WorktreeGitError`'s message.
*/
async function primaryCheckout(exec) {
	try {
		return await primaryRoot({ exec: toHarnessExec(exec) });
	} catch {
		throw new WorktreeGitError("cannot resolve the primary checkout — not inside a git repository");
	}
}
/**
* Reuse an idle worktree or create one at the next free slot — the library's `acquire` under its own
* gates (the library's own, unleased, idle, clean, landed), with the lease given straight back.
*
* Released because a one-shot verb has no later moment to release it: the worktree is handed back
* unleased, exactly as before the pool existed, and a host that needs to hold one calls `acquire`
* itself and releases when its work is done.
*/
async function provisionWorktree(exec, opts) {
	const harnessExec = toHarnessExec(exec);
	let acquired;
	try {
		acquired = await acquire({
			primaryRoot: opts.primaryRoot,
			holder: "cyber-mux worktree provision",
			branch: opts.branch,
			base: opts.base,
			exec: harnessExec
		});
	} catch (err) {
		if (err instanceof AcquireError) throw new WorktreeGitError(ACQUIRE_ERROR_PROSE[err.code]);
		throw err;
	}
	await release(acquired, { exec: harnessExec });
	return acquired;
}
/** Why `acquire` handed back nothing, in this CLI's words. */
const ACQUIRE_ERROR_PROSE = {
	"pool-full": "every worktree slot is in use",
	"no-base": "cannot resolve a branch to start from — pass --base",
	contended: "another caller claimed every candidate worktree first — re-run"
};
// src/cli.ts
const DEFAULT_DEPS = {
	env: process.env,
	exec: nodeExec$1,
	store: nodeTemplateStore,
	prompt: realPrompt
};
/**
* Declare a command with its `run` arguments typed from its own `arguments`/`options`, then erase those
* shapes so commands of different signatures can sit side by side in one tree. The erasure is sound
* because clibuilder only ever calls `run` with the arguments the same declaration describes.
*/
function muxCommand(cmd) {
	return cmd;
}
/**
* Resolve the adapter for the multiplexer this process is inside, failing with a coded `no-mux` error
* when there is none. The underlying throw is TRANSLATED, never forwarded — `resolveMuxAdapter`
* names `$TMUX`/`$HERDR_ENV`, which is backend plumbing an agent driving cyber-mux cannot act on; the
* help names how to get a backend through this CLI instead.
*/
function adapter(deps) {
	try {
		return resolveMuxAdapter(deps.env, deps.exec);
	} catch {
		throw noMux();
	}
}
/** No multiplexer around this process — an operation failure (exit 1), not a usage error. */
function noMux() {
	return new CliError({
		code: "no-mux",
		message: "no multiplexer detected around this process",
		help: "run cyber-mux inside tmux or herdr, or set CYBER_MUX to name one",
		exitCode: exitCodes.error
	});
}
/** A locator that resolved to no live pane — a pane verb's not-found. Exit 1: a real operation
* failure, distinct from a malformed argument. */
function paneNotFound(locator) {
	return new CliError({
		code: "pane-not-found",
		message: `pane "${locator}" matched no live pane`,
		help: "list the live panes with: cyber-mux list",
		exitCode: exitCodes.error
	});
}
/**
* `send text`/`send keys` given a pane but no payload — a usage error (exit 2), the fix is to add the
* payload. The payload argument is optional at the parser (`[text]`/`[keys...]`) only so a bare
* `send text` resolves its MISSING pane through `resolveTarget` and lists candidates rather than
* tripping the parser's own missing-argument error first; once a pane is resolved, an absent payload is
* caught here so the operation never runs on nothing.
*/
function missingSendPayload(verb) {
	return verb === "text" ? new CliError({
		code: "missing-argument",
		message: "send text needs the text to type",
		help: "pass the text: cyber-mux send text <pane> <text>",
		exitCode: exitCodes.usage
	}) : new CliError({
		code: "missing-argument",
		message: "send keys needs at least one key to press",
		help: "pass one or more keys: cyber-mux send keys <pane> <keys...>",
		exitCode: exitCodes.usage
	});
}
/** A malformed template name — a usage error (exit 2): the fix is a different name, nothing was
* attempted. The same family a missing required argument is in. */
function invalidTemplateName(name) {
	return new CliError({
		code: "invalid-template-name",
		message: `invalid template name "${name}" — a name must match [a-z0-9][a-z0-9-]* and be a plain filename stem`,
		help: "use a lowercase stem like pool-4",
		exitCode: exitCodes.usage
	});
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
function worktreeFailure(err) {
	if (err instanceof CliError) return err;
	if (err instanceof FloatingPanesUnsupportedError) return floatingUnsupported(err);
	if (err instanceof WorktreeGitError) return new CliError({
		code: "worktree-failed",
		message: err.message,
		help: "check the worktree path and its state, then re-run",
		exitCode: exitCodes.error
	});
	if (err instanceof Error && err.message) process.stderr.write(`${err.message}\n`);
	return new CliError({
		code: "worktree-failed",
		message: "the worktree operation failed",
		help: "check the worktree path and its state, then re-run",
		exitCode: exitCodes.error
	});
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
function resolveTarget(deps, a, locator) {
	if (!locator) {
		let listed = [];
		try {
			listed = a.listPanes(deps.exec);
		} catch {}
		throw new MissingPaneError(listed.map((p) => ({
			id: p.id,
			label: p.label ?? null,
			cwd: p.cwd ?? null
		})));
	}
	let panes;
	try {
		panes = a.listPanes(deps.exec);
	} catch {
		return { id: locator };
	}
	if (panes.some((p) => p.id === locator)) return { id: locator };
	const named = panes.filter((p) => p.label === locator);
	if (named.length === 1) return { id: named[0].id };
	if (named.length > 1) throw new AmbiguousPaneError(locator, named.map((p) => ({
		id: p.id,
		label: p.label ?? null,
		cwd: p.cwd ?? null
	})));
	return { id: locator };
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
function paneVerb(locator, body) {
	try {
		return body();
	} catch (err) {
		if (err instanceof CliError) throw err;
		throw paneNotFound(locator ?? "");
	}
}
/**
* The backend when there is one, `undefined` when there is not — unlike `adapter`, which fails. For
* verbs whose subject is git (`worktree list`/`remove`): a multiplexer can only ever add to the
* answer, so its absence must not deny one.
*/
function optionalAdapter(deps) {
	try {
		return resolveMuxAdapter(deps.env, deps.exec);
	} catch {
		return;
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
function openedWorktreeAnswer(opened, regroupCommand) {
	const help = opened.degraded ? [step("opened ungrouped — pass --at workspace to group it with the repo", regroupCommand)] : [];
	return answer({
		root: opened.worktree.root,
		branch: opened.worktree.branch,
		pane: opened.target.id,
		workspace: opened.workspace ?? null
	}, (v) => fields$1({
		root: v.root,
		branch: v.branch,
		pane: v.pane,
		workspace: v.workspace
	}), help);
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
	description: "Named template to build in the opened space",
	type: t.string().optional(),
	conflicts: ["launch", "env"]
};
/**
* The consent a repository-supplied template needs before its `command` or `env` reaches a shell.
* Those files arrive with a checkout, so opening one by name must not be enough to run them. `env`
* counts: a variable like `BASH_ENV` or `PROMPT_COMMAND` runs code as the shell starts.
*/
const ALLOW_REPO_COMMANDS_OPTION = {
	description: "Run the commands and env of a template from the repository's .cyber-mux/templates",
	type: t.boolean().optional()
};
/** Every pane of a template that would run or set something, across every tab. */
function runnablePanes(template) {
	return (template.tabs ?? [template]).flatMap((tree) => collectPanes(resolveTree(tree))).filter((pane) => pane.command || Object.keys(pane.env ?? {}).length > 0).map((pane) => ({
		label: pane.label ?? null,
		command: pane.command ?? null,
		env: pane.env ?? null
	}));
}
/** Refuse a repository template that runs or sets anything, unless the caller allowed it. Called
* BEFORE any side effect, on the same bytes apply then builds from. */
function assertRepoTemplateAllowed(resolved, allowed) {
	if (allowed || resolved.source !== "repo") return;
	const panes = runnablePanes(resolved.template);
	if (panes.length === 0) return;
	throw new CliError({
		code: "repo-template-not-allowed",
		message: `template "${resolved.stem}" comes from the repository and sets commands or env; none were run`,
		details: {
			path: resolved.path,
			panes: panes.map((pane) => ({
				...pane,
				env: pane.env && JSON.stringify(pane.env)
			}))
		},
		help: `review it with: cyber-mux template show ${resolved.stem}, then re-run with --allow-repo-commands`,
		exitCode: exitCodes.error
	});
}
/** Text from a template, made safe to print at a terminal: no control or bidi characters survive. */
function printable(value) {
	return JSON.stringify(value).replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
/**
* The picker's form of the same consent: show what a repository template would run and ask. Anything
* but `y`/`yes`, including a closed stream, declines.
*/
async function confirmRepoTemplate(deps, resolved) {
	const panes = runnablePanes(resolved.template);
	if (panes.length === 0) return true;
	const listing = panes.map((pane) => [pane.command === null ? null : `command: ${printable(pane.command)}`, pane.env === null ? null : `env: ${printable(pane.env)}`].filter((part) => part !== null).join("  ")).map((line) => `  ${line}`).join("\n");
	const prompt = deps.prompt();
	try {
		const line = await prompt.ask(`"${resolved.stem}" comes from the repository (${tildify(resolved.path)}) and would run:\n${listing}\nRun it? [y/N] `);
		return /^y(es)?$/i.test(line?.trim() ?? "");
	} finally {
		prompt.close();
	}
}
/**
* A required flag the caller left out — a usage error (exit 2), the fix is to add it. clibuilder
* validates only the options that were PASSED, so a mandatory one is checked here, before anything runs.
*/
function requireOption(value, flag, usage) {
	if (value !== void 0) return value;
	throw new CliError({
		code: "missing-argument",
		message: `missing required option --${flag}`,
		help: `provide it: ${usage}`,
		exitCode: exitCodes.usage
	});
}
/**
* Resolve, parse and validate a template — the whole answer BEFORE any side effect. A typo in a
* template name must never leave a worktree behind, and an invalid template must not either, so every
* caller runs this before it opens or creates anything.
*/
function resolveTemplate(deps, opts) {
	if (opts.name !== void 0 && opts.file === void 0 && !isValidTemplateName(opts.name)) throw invalidTemplateName(opts.name);
	let resolved;
	try {
		resolved = resolveTemplate$1({
			name: opts.name,
			file: opts.file,
			store: deps.store,
			exec: deps.exec,
			env: deps.env
		});
	} catch (err) {
		throw new CliError({
			code: "template-not-found",
			message: err instanceof Error ? err.message : String(err),
			help: "list the templates resolvable from here with: cyber-mux template list",
			exitCode: exitCodes.error
		});
	}
	let parsed;
	try {
		parsed = parseTemplate(resolved.raw);
	} catch (err) {
		throw new CliError({
			code: "invalid-template",
			message: `${resolved.path}: ${err instanceof Error ? err.message : String(err)}`,
			help: "fix the template JSON, then re-run",
			exitCode: exitCodes.error
		});
	}
	const errors = validateTemplate(parsed, resolved.stem);
	if (errors.length > 0) throw new CliError({
		code: "invalid-template",
		message: `template "${resolved.stem}" has ${errors.length} ${errors.length === 1 ? "error" : "errors"}`,
		details: {
			path: resolved.path,
			errors
		},
		help: "fix the fields named in errors, then re-run",
		exitCode: exitCodes.error
	});
	return {
		...resolved,
		template: parsed
	};
}
/** The apply manifest — the handoff: aligned fields and a pane table for humans, the raw object otherwise. */
function manifestAnswer(manifest, extra = {}) {
	return answer({
		...extra,
		...manifest
	}, () => lines(fields$1({
		...extra,
		template: manifest.template,
		cwd: manifest.cwd,
		workspace: manifest.workspace
	}), table(manifest.panes, [
		{
			label: "label",
			get: (p) => p.label ?? ""
		},
		{
			label: "pane",
			get: (p) => p.pane
		},
		{
			label: "dir",
			get: (p) => p.dir
		},
		{
			label: "command",
			get: (p) => p.command ?? ""
		}
	])));
}
/**
* A walk that threw reports what it BUILT and exits 1, killing nothing. Rolling back would mean
* killing panes, and a kill is not obviously safer than a half-built template the caller can see and
* finish.
*/
function applyFailure(err, extra = {}) {
	if (err instanceof TemplateApplyError) {
		process.stderr.write(`${err.message}\n`);
		process.exitCode = exitCodes.error;
		return manifestAnswer(err.manifest, extra);
	}
	throw new CliError({
		code: "template-apply-failed",
		message: err instanceof Error ? err.message : String(err),
		help: "check the template and the target directory, then re-run",
		exitCode: exitCodes.error
	});
}
function templateListCommand(deps) {
	return muxCommand({
		name: "list",
		examples: [{
			command: "cyber-mux template list",
			description: "List every template resolvable from here"
		}],
		description: "Every template resolvable from here, with its source and pane count",
		run() {
			const dirs = templateDirs(deps.exec, deps.env);
			return answer({ templates: listTemplates(deps.store, dirs).map((entry) => {
				let panes = 0;
				try {
					const raw = deps.store.read(entry.path);
					if (raw) panes = collectPanes(resolveTree(parseTemplate(raw))).length;
				} catch {
					panes = 0;
				}
				return {
					...entry,
					panes
				};
			}) }, (v) => table(v.templates, [
				{
					label: "name",
					get: (l) => l.name
				},
				{
					label: "source",
					get: (l) => l.source
				},
				{
					label: "panes",
					get: (l) => String(l.panes)
				},
				{
					label: "shadowed",
					get: (l) => l.shadowed ? "yes" : ""
				}
			]));
		}
	});
}
function templateShowCommand(deps) {
	return muxCommand({
		name: "show",
		examples: [{
			command: "cyber-mux template show pool-4",
			description: "Print the resolved template as JSON"
		}, {
			command: "cyber-mux template show pool-4 --desugar",
			description: "Print the canonical tree apply builds"
		}],
		description: "Print a resolved template as JSON",
		arguments: [{
			name: "name",
			description: "Template name",
			type: t.string().optional()
		}],
		options: {
			file: {
				description: "Read this path instead, skipping resolution entirely",
				type: t.string().optional()
			},
			desugar: { description: "Print the canonical tree panes/arrange expands to — exactly what apply builds" }
		},
		run({ name, ...opts }) {
			if (!name && !opts.file) throw new CliError({
				code: "missing-argument",
				message: "template show needs a template name or --file <path>",
				help: "pass a template name, or --file <path>",
				exitCode: exitCodes.usage
			});
			const { template } = resolveTemplate(deps, {
				name,
				file: opts.file
			});
			return document(JSON.stringify(opts.desugar ? resolveTree(template) : template, null, 2));
		}
	});
}
function templateValidateCommand(deps) {
	return muxCommand({
		name: "validate",
		examples: [{
			command: "cyber-mux template validate pool-4",
			description: "Validate a template by name"
		}, {
			command: "cyber-mux template validate --file ./pool-4.json",
			description: "Validate a file directly"
		}],
		description: "Validate a template — exit 0 valid, 1 invalid, every error at once with a JSON path",
		arguments: [{
			name: "name",
			description: "Template name",
			type: t.string().optional()
		}],
		options: { file: {
			description: "Validate this path instead, skipping resolution entirely",
			type: t.string().optional()
		} },
		run({ name, ...opts }) {
			if (!name && !opts.file) throw new CliError({
				code: "missing-argument",
				message: "template validate needs a template name or --file <path>",
				help: "pass a template name, or --file <path>",
				exitCode: exitCodes.usage
			});
			resolveTemplate(deps, {
				name,
				file: opts.file
			});
		}
	});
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
function templateSaveCommand(deps) {
	return muxCommand({
		name: "save",
		examples: [{
			command: "cyber-mux template save my-layout",
			description: "Capture the region around this pane into a repo template"
		}, {
			command: "cyber-mux template save my-layout --from %3 --to user --force",
			description: "Capture around pane %3 into the user directory, overwriting"
		}],
		description: "Capture the live region around a pane into a named template\n\nA capture recovers geometry, labels and dirs — NOT commands. A backend can often say what is\nRUNNING, but it reports the resolved command line rather than the one you typed (`nr web dev`\ncomes back as `node /run/user/1000/fnm_multishells/.../bin/nr web dev`), which is not portable\nto another machine — so every pane is saved without one.\n\nFill them in before the template is worth applying:\n  cyber-mux template edit <name>                  # list the panes\n  cyber-mux template edit <name> --set 1=claude   # fill one in",
		arguments: [{
			name: "name",
			description: "Name for the captured template"
		}],
		options: {
			from: {
				description: "Pane whose region to capture; defaults to this process's own pane",
				type: t.string().optional()
			},
			workspace: { description: "Capture every tab of the caller's workspace, as a tabs template" },
			description: {
				description: "Description to record in the template",
				type: t.string().optional()
			},
			to: {
				description: "Which templates directory to write to",
				type: t.enum(["repo", "user"]).optional(),
				default: "repo"
			},
			force: { description: "Overwrite an existing template of this name" }
		},
		run({ name, to = "repo", ...opts }) {
			if (!isValidTemplateName(name)) throw invalidTemplateName(name);
			try {
				const path = join(templateDirs(deps.exec, deps.env)[to], `${name}.json`);
				if (!opts.force && deps.store.read(path) !== null) throw new CliError({
					code: "template-exists",
					message: `template "${name}" already exists at ${path} — pass --force to overwrite it`,
					help: "re-run with --force to replace it",
					exitCode: exitCodes.error
				});
				const a = adapter(deps);
				if (!(opts.workspace ? a.regions?.describeWorkspace : a.regions?.describeRegion)) throw new CaptureUnsupportedError(a.name, opts.workspace ? "workspace" : "region");
				const target = opts.from ? resolveTarget(deps, a, opts.from) : callerPane(a, deps.env);
				if (!target) throw new CliError({
					code: "missing-pane",
					message: "template save needs a pane to capture the region around — pass --from <pane>, or run it inside one",
					help: "pass --from <pane>, or run template save inside a pane",
					exitCode: exitCodes.usage
				});
				const captureOpts = {
					name,
					description: opts.description ?? CAPTURED_DESCRIPTION
				};
				const { template, warnings } = opts.workspace ? deriveWorkspaceCapture(a, deps.exec, target, captureOpts) : deriveRegionCapture(a, deps.exec, target, captureOpts);
				deps.store.write(path, `${JSON.stringify(template, null, 2)}\n`);
				for (const warning of warnings) process.stderr.write(`${warning}\n`);
				const entry = opts.workspace ? null : noteTabsLeftOut(deps, a, target, name);
				return answer({ path }, (v) => fields$1({ path: v.path }), entry ? [entry] : []);
			} catch (err) {
				if (err instanceof CliError) throw err;
				if (err instanceof CaptureUnsupportedError) throw backendUnsupported(err);
				throw new CliError({
					code: "unsplittable-region",
					message: "this region could not be captured — it is not a tree any sequence of splits could have produced",
					help: "template save can only capture a region built by splitting",
					exitCode: exitCodes.error
				});
			}
		}
	});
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
function backendUnsupported(err) {
	return err.capability === "region" ? new CliError({
		code: "backend-unsupported",
		message: `${err.backend} cannot report a region's geometry — template save needs a backend that can`,
		help: "run template save on a backend that reports geometry (tmux or herdr)",
		exitCode: exitCodes.error
	}) : new CliError({
		code: "backend-unsupported",
		message: `${err.backend} cannot enumerate a workspace's tabs — template save --workspace needs a backend that can`,
		help: "run template save --workspace on a backend that enumerates tabs (tmux or herdr)",
		exitCode: exitCodes.error
	});
}
function noteTabsLeftOut(deps, adapter, target, name) {
	const describeWorkspace = adapter.regions?.describeWorkspace;
	if (!describeWorkspace) return null;
	let tabs;
	try {
		tabs = describeWorkspace(deps.exec, target).length;
	} catch {
		return null;
	}
	if (tabs <= 1) return null;
	return step(`this pane's workspace holds ${tabs} tabs — only the caller's own region was captured. Pass --workspace to capture every tab of it`, `cyber-mux template save ${name} --workspace`);
}
/**
* The default `description` on a captured template — the draft warning, written where the reader
* actually is. A saved capture is listed by `template list` next to finished templates and shows up in
* `template show`, so a note that only ever reached the terminal that ran `save` would be gone by the
* time anyone reads the file. Overridden by `--description`, since an author who names the template's
* purpose has said something more useful than this.
*/
const CAPTURED_DESCRIPTION = "Captured from a live region — geometry only; add a command to each pane.";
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
function templateEditCommand(deps) {
	return muxCommand({
		name: "edit",
		examples: [{
			command: "cyber-mux template edit pool-4",
			description: "List the panes of the template"
		}, {
			command: "cyber-mux template edit pool-4 --set 1=claude",
			description: "Fill in the command of pane 1"
		}],
		description: "Show a template’s panes, and fill them in with --set or --interactive\n\nPanes are addressed by ordinal, never by label (two panes may share one): \"3\" in a\nsingle-region template, \"2.3\" for tab 2 pane 3. Run the bare form to see them.\n\nExamples\n  cyber-mux template edit pool-4                        # list the panes\n  cyber-mux template edit pool-4 --set 1=claude         # fill one in\n  cyber-mux template edit pool-4 --set 2=\"pnpm dev\" --set 3=          # set two, clear one\n  cyber-mux template edit pool-4 --field label --set 1=planner\n  cyber-mux template edit pool-4 --interactive          # one prompt per pane",
		arguments: [{
			name: "name",
			description: "Template name",
			type: t.string().optional()
		}],
		options: {
			file: {
				description: "Edit this path instead, skipping resolution entirely",
				type: t.string().optional()
			},
			set: {
				description: "Set the field on a pane, e.g. --set 1=claude (repeatable; empty value clears)",
				type: t.array(t.string()).optional()
			},
			interactive: {
				description: "Ask one question per pane instead, pre-filling the current value",
				alias: ["i"]
			},
			field: {
				description: "Which field --set and --interactive write",
				type: t.enum(["command", "label"]).optional(),
				default: "command"
			},
			"dry-run": { description: "Print the edited template instead of writing it" }
		},
		async run({ name, set = [], field = "command", "dry-run": dryRun, ...rest }) {
			const opts = {
				...rest,
				set,
				field,
				dryRun
			};
			if (!name && !opts.file) throw new CliError({
				code: "missing-argument",
				message: "template edit needs a template name or --file <path>",
				help: "pass a template name, or --file <path>",
				exitCode: exitCodes.usage
			});
			if (opts.interactive && opts.set.length > 0) throw new CliError({
				code: "conflicting-options",
				message: "template edit takes --set or --interactive, not both",
				help: "pass --set for a scripted edit, or --interactive to be asked pane by pane",
				exitCode: exitCodes.usage
			});
			const resolved = resolveTemplate(deps, {
				name,
				file: opts.file
			});
			const slots = planEdits(resolved.template);
			if (slots.length === 0) throw new CliError({
				code: "empty-template",
				message: `template "${resolved.stem}" declares no panes to edit`,
				help: "check the template with: cyber-mux template validate",
				exitCode: exitCodes.error
			});
			if (!opts.interactive && opts.set.length === 0) return slotsAnswer(resolved, slots, opts.field);
			const answers = opts.interactive ? await interactiveAnswers(deps, resolved, slots, opts.field) : setAnswers(slots, opts.set, opts.field);
			const edited = applyEdits(resolved.template, answers);
			const errors = validateTemplate(edited, resolved.stem);
			if (errors.length > 0) throw new CliError({
				code: "invalid-template",
				message: `those answers would make "${resolved.stem}" invalid`,
				details: { errors },
				help: "give a value the schema accepts",
				exitCode: exitCodes.error
			});
			if (opts.dryRun) return document(JSON.stringify(edited, null, 2));
			if (answers.length > 0) deps.store.write(resolved.path, `${JSON.stringify(edited, null, 2)}\n`);
			return answer({
				path: resolved.path,
				changed: answers.length
			}, (v) => fields$1({
				path: v.path,
				changed: String(v.changed)
			}));
		}
	});
}
/**
* The listing — AXI #8's content-first view, and the first half of an agent's list-then-act loop.
*
* The `pane` column is `slotRef`, which is verbatim what `--set` takes: an identifier a caller has to
* transform before reusing is an identifier that invites transforming it wrong. `position` is here
* for the same reason it is in the prompt — apply order is a tree walk, not a reading order, so an
* ordinal alone cannot tell a caller which pane on screen it is about to write to.
*/
function slotsAnswer(resolved, slots, field) {
	const missing = slots.filter((slot) => slot[field] === void 0);
	const panes = slots.map((slot) => ({
		pane: slotRef(slot),
		tab: slot.tabLabel ?? (slot.tab === void 0 ? "" : String(slot.tab + 1)),
		position: slot.position ?? "",
		label: slot.label ?? "",
		dir: slot.dir ?? "",
		command: slot.command ?? ""
	}));
	const subject = resolved.source === "file" ? `--file ${resolved.path}` : resolved.stem;
	const help = [];
	if (missing.length > 0) help.push(step(`${missing.length} of ${slots.length} panes have no ${field} — a template applies without one, but the pane just sits at a shell`, `cyber-mux template edit ${subject} --set ${slotRef(missing[0])}=<${field}>`));
	help.push(step("Fill them in one prompt at a time, with the current value pre-filled", `cyber-mux template edit ${subject} --interactive`));
	return answer({
		path: resolved.path,
		field,
		panes
	}, () => lines(fields$1({
		template: resolved.stem,
		path: tildify(resolved.path),
		source: resolved.source
	}), table(panes, [
		{
			label: "pane",
			get: (p) => p.pane
		},
		...resolved.template.tabs ? [{
			label: "tab",
			get: (p) => p.tab
		}] : [],
		{
			label: "position",
			get: (p) => p.position
		},
		{
			label: "label",
			get: (p) => p.label
		},
		{
			label: "dir",
			get: (p) => p.dir
		},
		{
			label: field,
			get: (p) => field === "label" ? p.label : p.command
		}
	])), help);
}
/**
* `--set` resolved against the listing's own identifiers.
*
* The parse and the lookup both throw plain `Error`s from the pure module; they become coded usage
* errors HERE, at the boundary that owns exit codes. Exit 2 rather than 1 for the same reason
* `invalidTemplateName` is a 2: the fix is a different argument, and nothing was attempted.
*/
function setAnswers(slots, specs, field) {
	try {
		return resolveSets(slots, specs.map(parseSet), field);
	} catch (err) {
		throw new CliError({
			code: "invalid-set",
			message: err instanceof Error ? err.message : String(err),
			help: "list the panes and their identifiers with: cyber-mux template edit <name>",
			exitCode: exitCodes.usage
		});
	}
}
/**
* The guided walk's answers — the interactive mode's whole body, kept out of the action so the two
* mutation paths meet at exactly one place (`applyEdits`) and cannot drift on validation or writing.
*/
async function interactiveAnswers(deps, resolved, slots, field) {
	if (!process.stdin.isTTY) throw new CliError({
		code: "not-interactive",
		message: "template edit --interactive asks questions and needs a terminal",
		help: "set the values directly instead: cyber-mux template edit <name> --set <pane>=<value>",
		exitCode: exitCodes.usage
	});
	const inputs = await askSlots(deps, resolved, slots, field);
	if (!inputs) throw new CliError({
		code: "edit-aborted",
		message: `edit of "${resolved.stem}" abandoned — nothing was written`,
		help: "run it again to start over",
		exitCode: exitCodes.error
	});
	return toAnswers(slots, inputs, field);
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
async function askSlots(deps, resolved, slots, field) {
	const tabs = resolved.template.tabs?.length;
	const scope = tabs ? `${tabs} tabs, ${slots.length} panes` : `${slots.length} panes`;
	process.stderr.write(`\n${resolved.stem} — ${scope}  (${resolved.source}: ${tildify(resolved.path)})\n`);
	process.stderr.write(`Enter keeps, "-" clears, Ctrl-D abandons.\n\n`);
	const prompt = deps.prompt();
	const inputs = [];
	try {
		let tab;
		for (const slot of slots) {
			if (slot.tab !== void 0 && slot.tab !== tab) {
				tab = slot.tab;
				const panes = slots.filter((other) => other.tab === tab).length;
				const label = slot.tabLabel ? ` "${slot.tabLabel}"` : "";
				process.stderr.write(`  tab ${tab + 1}${label} (${panes} ${panes === 1 ? "pane" : "panes"})\n`);
			}
			const line = await prompt.ask(`  ${describeSlot(slot, field)} `, slot[field]);
			if (line === void 0) return void 0;
			inputs.push(readEditInput(line));
		}
	} finally {
		prompt.close();
	}
	return inputs;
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
function describeSlot(slot, field) {
	const context = [
		slot.position ?? null,
		slot.label !== void 0 && field !== "label" ? `label: ${slot.label}` : null,
		slot.dir !== void 0 ? `dir: ${slot.dir}` : null,
		slot.command !== void 0 && field !== "command" ? `command: ${slot.command}` : null
	].filter((part) => part !== null);
	return `${slot.tab === void 0 ? "" : "  "}pane ${slot.index + 1}${context.length ? ` (${context.join(", ")})` : ""} ${field}?`;
}
/**
* Resolve a template by name and build it — the one body `open --template` and `template open` share,
* so the picker cannot drift from what the flag does. Resolves and validates BEFORE touching a
* backend, so an unresolvable name opens nothing.
*/
function openNamedTemplate(deps, resolved, opts) {
	assertRepoTemplateAllowed(resolved, opts.allowRepoCommands);
	const { template } = resolved;
	const a = adapter(deps);
	try {
		return manifestAnswer(openTemplate(deps.exec, a, template, {
			cwd: opts.cwd,
			at: opts.at ?? "workspace",
			label: opts.label ?? template.name,
			dirExists: deps.store.dirExists,
			newId: nodeNewId,
			from: callerPane(a, deps.env)
		}));
	} catch (err) {
		return applyFailure(err);
	}
}
/** The picker needs a human: no terminal. A scripted caller is told to pass a name. */
function pickerNeedsName(message, exitCode) {
	return new CliError({
		code: "not-interactive",
		message,
		help: "pass the template name: cyber-mux template open <name> (list them with: cyber-mux template list)",
		exitCode
	});
}
/** A friendly ending: one plain line on stdout in every format (like the edit walk, a human is reading),
* nothing opened, exit 0 unless the caller sets another. */
function endedWith(text, exitCode) {
	process.stderr.write(`${text}\n`);
	if (exitCode !== void 0) process.exitCode = exitCode;
	return { ended: true };
}
/**
* The template the picker suggests: the first listed name equal (case-sensitively) to, in order, the
* calling pane's label, the git branch, the branch's last `/` segment. Every read is best-effort — a
* detached HEAD, no repo, no pane, no backend or an adapter error is just no candidate from that source.
*/
function defaultTemplateName(deps, names) {
	const candidates = [];
	candidates.push(attempt(() => {
		const a = adapter(deps);
		const self = callerPane(a, deps.env);
		return self ? a.listPanes(deps.exec).find((p) => p.id === self.id)?.label : void 0;
	}));
	const branch = attempt(() => deps.exec("git", [
		"symbolic-ref",
		"--short",
		"-q",
		"HEAD"
	])?.trim() || void 0);
	candidates.push(branch, branch?.split("/").pop());
	return candidates.find((c) => c && names.includes(c));
}
function attempt(read) {
	try {
		return read();
	} catch {
		return;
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
async function pickTemplate(deps) {
	if (!process.stdin.isTTY) throw pickerNeedsName("template open without a name asks which one and needs a terminal", exitCodes.usage);
	const entries = listTemplates(deps.store, templateDirs(deps.exec, deps.env));
	if (entries.length === 0) return endedWith("No templates yet. Save the layout around this pane with: cyber-mux template save <name>");
	const fallback = defaultTemplateName(deps, entries.map((e) => e.name));
	const def = fallback === void 0 ? void 0 : entries.findIndex((e) => e.name === fallback);
	const menu = entries.map((t, i) => `  ${i + 1}) ${t.name}  ${t.source}${t.shadowed ? " (shadowed)" : ""}  ${tildify(t.path)}${i === def ? "  (default)" : ""}`).join("\n");
	const hint = fallback === void 0 ? "" : ` [${fallback}]`;
	const prompt = deps.prompt();
	try {
		let question = `Templates:\n${menu}\nOpen which (number, name, or path)${hint}? `;
		for (;;) {
			const line = (await prompt.ask(question))?.trim();
			if (line === void 0) return endedWith("\nCancelled.", prompt.interrupted?.() === true ? 130 : void 0);
			if (line === "" && def !== void 0) return {
				file: entries[def].path,
				source: entries[def].source
			};
			const choice = (/^\d+$/.test(line) ? entries[Number(line) - 1] : void 0) ?? entries.find((e) => e.path === line || tildify(e.path) === line) ?? entries.find((e) => e.name === line);
			if (choice) return {
				file: choice.path,
				source: choice.source
			};
			question = `"${line}" is not one of the templates. Open which (number, name, or path)${hint}? `;
		}
	} finally {
		prompt.close();
	}
}
function templateOpenCommand(deps) {
	return muxCommand({
		name: "open",
		examples: [{
			command: "cyber-mux template open",
			description: "Pick a template from a list, then open it"
		}, {
			command: "cyber-mux template open pool-4",
			description: "Open pool-4 without asking"
		}],
		description: "Open a template; with no name, list the templates and ask which",
		arguments: [{
			name: "name",
			description: "Template name (omit to pick)",
			type: t.string().optional()
		}],
		options: {
			cwd: {
				description: "Working directory for the new space",
				type: t.string().optional(),
				default: process.cwd()
			},
			at: AT_OPTION,
			label: LABEL_OPTION,
			"allow-repo-commands": ALLOW_REPO_COMMANDS_OPTION
		},
		async run({ name, cwd = process.cwd(), at, label, ...rest }) {
			const opts = {
				cwd,
				at,
				label,
				allowRepoCommands: rest["allow-repo-commands"]
			};
			if (name !== void 0) return openNamedTemplate(deps, resolveTemplate(deps, { name }), opts);
			const picked = await pickTemplate(deps);
			if ("ended" in picked) return void 0;
			const resolved = {
				...resolveTemplate(deps, { file: picked.file }),
				source: picked.source
			};
			if (resolved.source === "repo" && !opts.allowRepoCommands) {
				if (!await confirmRepoTemplate(deps, resolved)) {
					process.stderr.write("Cancelled.\n");
					return;
				}
				opts.allowRepoCommands = true;
			}
			return openNamedTemplate(deps, resolved, opts);
		}
	});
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
function templateCommand(deps) {
	return muxCommand({
		name: "template",
		description: "Manage named templates (apply one with open/worktree --template)",
		commands: [
			templateListCommand(deps),
			templateShowCommand(deps),
			templateValidateCommand(deps),
			templateSaveCommand(deps),
			templateEditCommand(deps),
			templateOpenCommand(deps)
		]
	});
}
function doctorCommand(deps) {
	return muxCommand({
		name: "doctor",
		examples: [{
			command: "cyber-mux doctor",
			description: "Probe the multiplexer, self pane and backend"
		}],
		description: "Probe the multiplexer, self pane, and backend; print fast-path pins",
		run() {
			const probe = probeMultiplexer(deps.exec, deps.env);
			const self = currentPane(deps.env);
			let backend = "none";
			try {
				backend = resolveMuxAdapter(deps.env, deps.exec).name;
			} catch {}
			return answer({
				mux: probe.mux,
				via: probe.via,
				pane: self?.pane ?? probe.pane ?? null,
				backend
			}, (v) => lines(fields$1({
				multiplexer: v.mux,
				"detected via": v.via,
				pane: v.pane ?? "(none)",
				backend: v.backend
			}), self ? `\nPin the fast-path to skip detection:\n  export CYBER_MUX=${self.mux} CYBER_MUX_PANE=${self.pane}` : ""));
		}
	});
}
function modeCommand(deps) {
	return muxCommand({
		name: "mode",
		examples: [{
			command: "cyber-mux mode",
			description: "Report the detected backend"
		}],
		description: "Report the detected drivable backend (tmux / rmux / herdr / wezterm / zellij / cmux / otty / none)",
		run() {
			let name = "none";
			try {
				name = resolveMuxAdapter(deps.env, deps.exec).name;
			} catch {}
			return answer({ backend: name }, (v) => v.backend);
		}
	});
}
function openCommand(deps) {
	return muxCommand({
		name: "open",
		examples: [{
			command: "cyber-mux open --launch claude",
			description: "Open a new pane running claude"
		}, {
			command: "cyber-mux open --cwd ~/code/app --label web",
			description: "Open a labelled pane in a directory"
		}],
		description: "Open a new pane/tab/workspace, optionally launching a command in it",
		options: {
			launch: {
				description: "Command line to run in the new pane",
				type: t.string().optional()
			},
			template: TEMPLATE_OPTION,
			"allow-repo-commands": ALLOW_REPO_COMMANDS_OPTION,
			cwd: {
				description: "Working directory for the new pane",
				type: t.string().optional(),
				default: process.cwd()
			},
			at: AT_OPTION,
			env: ENV_OPTION,
			label: LABEL_OPTION
		},
		run({ env, cwd = process.cwd(), ...rest }) {
			const opts = {
				...rest,
				cwd,
				env: parseEnv(env),
				at: rest.at
			};
			if (opts.at === "pane:float") {
				const backend = adapter(deps);
				if (!canFloatPanes(backend)) throw floatingUnsupported(new FloatingPanesUnsupportedError(backend.name));
			}
			if (opts.template) return openNamedTemplate(deps, resolveTemplate(deps, { name: opts.template }), {
				cwd: opts.cwd,
				at: opts.at,
				label: opts.label,
				allowRepoCommands: rest["allow-repo-commands"]
			});
			const a = adapter(deps);
			const t = a.open(deps.exec, {
				cwd: opts.cwd,
				launch: opts.launch,
				at: opts.at,
				env: opts.env,
				label: opts.label,
				from: callerPane(a, deps.env)
			});
			return answer({
				pane: t.id,
				workspace: t.workspace ?? null
			}, (v) => fields$1({
				pane: v.pane,
				workspace: v.workspace
			}));
		}
	});
}
/** The `send` group: drive a pane's input WITHOUT taking its turn. Neither subcommand presses an
* Enter the caller did not write — supplying one is `submit`'s job. Bare `cyber-mux send` is
* incomplete input, not a content request: it is answered with help on stdout and exit 2 (a usage
* error — a missing required parameter; see the AXI note in `.agents/spec/axi/README.md`). */
function sendCommand(deps) {
	return muxCommand({
		name: "send",
		description: "Drive a pane without taking its turn (text | keys)",
		commands: [muxCommand({
			name: "text",
			examples: [{
				command: "cyber-mux send text %3 \"hello\"",
				description: "Type text into pane %3 without pressing Enter"
			}],
			description: "Type literal text into a pane, pressing no Enter (a key-named word is typed, not pressed)",
			arguments: [{
				name: "pane",
				description: "Target pane id",
				type: t.string().optional()
			}, {
				name: "text",
				description: "Literal text to type",
				type: t.string().optional()
			}],
			run({ pane, text }) {
				paneVerb(pane, () => {
					const a = adapter(deps);
					const target = resolveTarget(deps, a, pane);
					if (text === void 0) throw missingSendPayload("text");
					a.sendText(deps.exec, target, text);
				});
			}
		}), muxCommand({
			name: "keys",
			examples: [{
				command: "cyber-mux send keys %3 Up Enter",
				description: "Press Up then Enter in pane %3"
			}],
			description: "Press named keys in a pane, typing nothing (Up, Enter, Escape, C-c, F1 …)",
			arguments: [{
				name: "pane",
				description: "Target pane id",
				type: t.string().optional()
			}, {
				name: "keys",
				description: "Key names, in order — core vocabulary is portable, anything else is passed to the backend as-is",
				type: t.array(t.string()).optional()
			}],
			run({ pane, keys = [] }) {
				paneVerb(pane, () => {
					const a = adapter(deps);
					const target = resolveTarget(deps, a, pane);
					if (keys.length === 0) throw missingSendPayload("keys");
					a.sendKeys(deps.exec, target, keys);
				});
			}
		})]
	});
}
function submitCommand(deps) {
	return muxCommand({
		name: "submit",
		examples: [{
			command: "cyber-mux submit %3 \"run the tests\"",
			description: "Type the text into pane %3, then press Enter"
		}, {
			command: "cyber-mux submit %3",
			description: "Flush an already-staged buffer with a bare Enter"
		}],
		description: "Take a pane's turn: type the text if given, then always press Enter (no text = bare-Enter flush)",
		arguments: [{
			name: "pane",
			description: "Target pane id",
			type: t.string().optional()
		}, {
			name: "text",
			description: "Text to type before Enter; omit to flush an already-staged buffer without retyping it",
			type: t.string().optional()
		}],
		run({ pane, text }) {
			paneVerb(pane, () => {
				const a = adapter(deps);
				a.submit(deps.exec, resolveTarget(deps, a, pane), text);
			});
		}
	});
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
function readCommand(deps) {
	return muxCommand({
		name: "read",
		examples: [{
			command: "cyber-mux read %3 --lines 50",
			description: "Capture the last 50 lines of pane %3"
		}, {
			command: "cyber-mux read %3 --full",
			description: "Capture the whole scrollback"
		}],
		description: "Capture a pane's output",
		arguments: [{
			name: "pane",
			description: "Target pane id",
			type: t.string().optional()
		}],
		options: {
			lines: {
				description: "Trailing lines to capture",
				type: t.int().optional()
			},
			full: {
				description: "Capture the pane's whole scrollback, however long",
				conflicts: ["lines"]
			}
		},
		run({ pane, ...opts }) {
			const window = readWindow(opts);
			return paneVerb(pane, () => {
				const a = adapter(deps);
				const t = resolveTarget(deps, a, pane);
				const result = a.read(deps.exec, t, {
					...window != null ? { lines: window } : {},
					truncation: true
				});
				const help = result.truncated ? [step("older rows sit above this capture", `cyber-mux read ${pane ?? t.id} --full`)] : [];
				return answer({
					pane: t.id,
					text: result.text,
					truncated: result.truncated
				}, (v) => {
					if (!v.truncated) return v.text;
					return `${v.text.endsWith("\n") ? v.text : `${v.text}\n`}${fields$1({ truncated: "true" })}`;
				}, help);
			});
		}
	});
}
/** `--lines <n>` or `--full`, never both — the read window as the seam spells it. Refused HERE so the
* caller gets this CLI's coded usage error (exit 2, the fix is a different invocation) rather than a
* silent precedence rule, exactly as `waitPattern` refuses `--match` plus `--regex`. */
function readWindow(opts) {
	if (opts.full && opts.lines != null) throw new CliError({
		code: "conflicting-options",
		message: "--lines and --full are mutually exclusive",
		help: "bound the window: cyber-mux read <pane> --lines <n> — or take all of it: cyber-mux read <pane> --full",
		exitCode: exitCodes.usage
	});
	return opts.full ? "all" : opts.lines;
}
/** The default deadline a bare `wait` takes. Named, not spelled inline, so the help text and the value
* cannot drift. Chosen to be long enough for a harness to boot and print, short enough that an agent
* that guessed the wrong pattern gets its answer back inside one turn. */
const DEFAULT_WAIT_TIMEOUT_MS = 3e4;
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
function waitCommand(deps) {
	return muxCommand({
		name: "wait",
		examples: [{
			command: "cyber-mux wait %3 --match \"done\" --timeout 30000",
			description: "Wait up to 30s for the pane to print done"
		}, {
			command: "cyber-mux wait %3 --regex \"pass(ed)?\" --lines 20",
			description: "Wait for a pattern in the last 20 lines"
		}],
		description: "Block until a pane's output matches, or the timeout elapses (exit 0 = matched, 1 = timed out)",
		arguments: [{
			name: "pane",
			description: "Target pane id",
			type: t.string().optional()
		}],
		options: {
			match: {
				description: "Literal substring to wait for",
				type: t.string().optional()
			},
			regex: {
				description: "Regular expression to wait for (backend dialect; prefer --match)",
				type: t.string().optional(),
				conflicts: ["match"]
			},
			timeout: {
				description: "Give up after this many milliseconds",
				type: t.number().optional(),
				default: DEFAULT_WAIT_TIMEOUT_MS
			},
			lines: {
				description: "Restrict the searched snapshot to this many trailing lines",
				type: t.int().optional()
			}
		},
		async run({ pane, timeout = DEFAULT_WAIT_TIMEOUT_MS, ...rest }) {
			const opts = {
				...rest,
				timeout
			};
			const pattern = waitPattern(opts);
			if (!Number.isFinite(opts.timeout) || opts.timeout < 0) throw invalidWaitTimeout(opts.timeout);
			const a = adapter(deps);
			const t = resolveTarget(deps, a, pane);
			const result = await a.waitForOutput(deps.exec, t, {
				...pattern,
				timeoutMs: opts.timeout,
				...opts.lines != null ? { lines: opts.lines } : {}
			}).catch((err) => {
				if (err instanceof CliError) throw err;
				throw paneNotFound(pane ?? "");
			});
			if (!result.matched) process.exitCode = exitCodes.error;
			return answer({
				pane: t.id,
				...result
			}, (v) => fields$1({
				pane: v.pane,
				matched: String(v.matched),
				line: v.matchedLine ?? null
			}));
		}
	});
}
/** Exactly one of `--match`/`--regex`, as the seam requires — refused HERE so the caller gets this CLI's
* coded usage error (exit 2, the fix is a different invocation) rather than the seam's bare throw. */
function waitPattern(opts) {
	if (opts.match != null && opts.regex != null) throw new CliError({
		code: "conflicting-options",
		message: "--match and --regex are mutually exclusive",
		help: "pass one pattern: cyber-mux wait <pane> --match <text>",
		exitCode: exitCodes.usage
	});
	if (opts.match != null) return { match: opts.match };
	if (opts.regex != null) {
		try {
			new RegExp(opts.regex);
		} catch {
			throw new CliError({
				code: "invalid-value",
				message: `--regex is not a valid expression: ${opts.regex}`,
				help: "pass a valid pattern, or a literal with --match instead",
				exitCode: exitCodes.usage
			});
		}
		return { regex: opts.regex };
	}
	throw new CliError({
		code: "missing-argument",
		message: "wait needs a pattern — pass --match or --regex",
		help: "wait for a literal: cyber-mux wait <pane> --match <text>",
		exitCode: exitCodes.usage
	});
}
/** A `--timeout` that is not a non-negative number — a usage error: nothing was attempted, and the fix
* is a different invocation. */
function invalidWaitTimeout(timeout) {
	return new CliError({
		code: "invalid-value",
		message: `--timeout must be a non-negative number of milliseconds — got ${timeout}`,
		help: "pass milliseconds: cyber-mux wait <pane> --match <text> --timeout 30000",
		exitCode: exitCodes.usage
	});
}
function focusCommand(deps) {
	return muxCommand({
		name: "focus",
		examples: [
			{
				command: "cyber-mux focus %3",
				description: "Beam the attached client to pane %3"
			},
			{
				command: "cyber-mux focus --back",
				description: "Return to the pane this one was jumped into from"
			},
			{
				command: "cyber-mux focus %3 --record-only --from %1",
				description: "Record that %3 was entered from %1 without moving focus"
			}
		],
		description: "Beam the attached client to a pane, or back to where it came from",
		arguments: [{
			name: "pane",
			description: "Target pane id",
			type: t.string().optional()
		}],
		options: {
			back: { description: "Return to the pane the pane this runs in was jumped into from" },
			"record-only": { description: "Record the jump into the pane in the jump history and move nothing (for a focus-change hook)" },
			from: {
				description: "With --record-only: the pane the jump came from (default: the pane this runs in)",
				type: t.string().optional()
			}
		},
		run({ pane, back, "record-only": recordOnlyFlag, from }) {
			const jumps = {
				env: deps.env,
				store: deps.jumps
			};
			if (from != null && !recordOnlyFlag) throw new CliError({
				code: "conflicting-options",
				message: "--from needs --record-only",
				help: "record a jump without moving: cyber-mux focus <pane> --record-only --from <pane>",
				exitCode: exitCodes.usage
			});
			if (recordOnlyFlag && back) throw new CliError({
				code: "conflicting-options",
				message: "focus --record-only cannot be combined with --back: back moves focus",
				help: "record a jump without moving: cyber-mux focus <pane> --record-only --from <pane>",
				exitCode: exitCodes.usage
			});
			if (recordOnlyFlag) {
				paneVerb(pane, () => {
					const a = adapter(deps);
					recordOnly(a.name, resolveTarget(deps, a, pane), from, jumps);
				});
				return;
			}
			if (back) {
				if (pane != null) throw new CliError({
					code: "conflicting-options",
					message: "focus --back takes no pane: it follows the link for the pane it runs in",
					help: "run it in the pane you jumped into: cyber-mux focus --back",
					exitCode: exitCodes.usage
				});
				focusBackVerb(adapter(deps), deps.exec, jumps);
				return;
			}
			paneVerb(pane, () => {
				const a = adapter(deps);
				focusAndRecord(a, deps.exec, resolveTarget(deps, a, pane), jumps);
			});
		}
	});
}
/** `focus --back`, its `JumpBackError`s translated into this CLI's coded errors. */
function focusBackVerb(a, exec, ctx) {
	try {
		focusBack(a, exec, ctx);
	} catch (err) {
		if (!(err instanceof JumpBackError)) throw new CliError({
			code: "focus-failed",
			message: "the pane back could not be focused",
			help: "list the live panes with: cyber-mux list",
			exitCode: exitCodes.error
		});
		if (err.code === "no-caller-pane") throw new CliError({
			code: "no-caller-pane",
			message: err.message,
			help: "run it in the pane you jumped into, or name that pane in CYBER_MUX_PANE",
			exitCode: exitCodes.error
		});
		if (err.code === "no-jump") throw new CliError({
			code: "no-jump",
			message: err.message,
			help: err.lastOrigin != null ? `the last jump came from ${err.lastOrigin}; go there with: cyber-mux focus ${err.lastOrigin}` : "no jump is recorded yet; jump with: cyber-mux focus <pane>",
			exitCode: exitCodes.error,
			details: {
				pane: err.pane ?? null,
				lastOrigin: err.lastOrigin ?? null
			}
		});
		throw new CliError({
			code: "jump-chain-gone",
			message: err.message,
			help: "list the live panes with: cyber-mux list",
			exitCode: exitCodes.error,
			details: { pane: err.pane ?? null }
		});
	}
}
function closeCommand(deps) {
	return muxCommand({
		name: "close",
		examples: [{
			command: "cyber-mux close %3",
			description: "Close pane %3"
		}],
		description: "Close a pane",
		arguments: [{
			name: "pane",
			description: "Target pane id",
			type: t.string().optional()
		}],
		run({ pane }) {
			paneVerb(pane, () => {
				const a = adapter(deps);
				a.teardown(deps.exec, resolveTarget(deps, a, pane));
			});
		}
	});
}
function listCommand(deps) {
	return muxCommand({
		name: "list",
		examples: [{
			command: "cyber-mux list",
			description: "Enumerate every live pane"
		}],
		description: "Enumerate every live pane the current backend can see",
		run() {
			const panes = adapter(deps).listPanes(deps.exec);
			const hasAgent = panes.some((p) => p.agentStatus !== void 0);
			const cols = [
				{
					label: "pane",
					get: (p) => p.id
				},
				{
					label: "label",
					get: (p) => p.label ?? ""
				},
				{
					label: "harness",
					get: (p) => p.harness ?? ""
				},
				{
					label: "cwd",
					get: (p) => p.cwd ?? ""
				}
			];
			if (hasAgent) cols.push({
				label: "agent",
				get: (p) => p.agentStatus ?? ""
			});
			return answer({ panes }, (v) => table(v.panes, cols));
		}
	});
}
function existsCommand(deps) {
	return muxCommand({
		name: "exists",
		examples: [{
			command: "cyber-mux exists %3",
			description: "Exit 0 if pane %3 is live, 1 if gone"
		}],
		description: "Probe whether a single pane is still live (exit 0 = live, 1 = gone)",
		arguments: [{
			name: "pane",
			description: "Target pane id",
			type: t.string().optional()
		}],
		run({ pane }) {
			const a = adapter(deps);
			const t = resolveTarget(deps, a, pane);
			const live = a.paneExists(deps.exec, t);
			if (!live) process.exitCode = exitCodes.error;
			return answer({
				pane,
				live
			}, (v) => v.live ? "live" : "gone");
		}
	});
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
function floatingUnsupported(err) {
	return new CliError({
		code: "backend-unsupported",
		message: `${err.backend} cannot open a floating pane — --at pane:float needs a backend with a native floating pane (tmux 3.7+ or zellij)`,
		help: "drop --at pane:float, or run it on tmux 3.7+ or zellij",
		exitCode: exitCodes.error
	});
}
function agentUnsupported(err) {
	return new CliError({
		code: "backend-unsupported",
		message: `${err.backend} cannot wait on agent-lifecycle state — agent wait needs a backend with a native per-pane agent-state wait (herdr, otty)`,
		help: "run agent wait on herdr or otty, the backends with a native agent-state wait",
		exitCode: exitCodes.error
	});
}
/**
* The CLI surface of a `--until` a backend's native wait cannot express (otty, whose `pane wait` ends
* on `idle` alone). `backend-unsupported` like its sibling above, because the invocation is well-formed
* and every value in `--until` is a legal `AgentStatus` — what is missing is the backend's ability to
* end a wait there. Kept SEPARATE from `agentUnsupported` so the fix hint is the real one: drop the
* states this backend cannot reach, not "go run it on herdr".
*/
function agentStatesUnsupported(err) {
	return new CliError({
		code: "backend-unsupported",
		message: err.message,
		help: `pass --until ${err.supported.join(" ")}, or omit --until to take ${err.backend}'s own default`,
		exitCode: exitCodes.error
	});
}
/**
* `agent status <pane>` — a SNAPSHOT that degrades, never refuses. It resolves a pane through the
* shared ladder and prints its `agentStatus`, a fact independent of whether the backend can WAIT on it
* (that is `agent wait`'s capability, which herdr and otty have). A backend with no agent-state feed still answers
* truthfully — the pane, with no status — and exits 0: refusing here would turn a caller away from a
* fact the backend CAN answer (which pane this is) because of one it can't (what its agent is doing),
* and the two are independent.
*/
function agentStatusCommand(deps) {
	return muxCommand({
		name: "status",
		examples: [{
			command: "cyber-mux agent status %3",
			description: "Print the agent-lifecycle status of pane %3"
		}],
		description: "Print a pane's agent-lifecycle status (herdr); degrades to no status on a backend with no feed",
		arguments: [{
			name: "pane",
			description: "Target pane id or label",
			type: t.string().optional()
		}],
		run({ pane }) {
			const a = adapter(deps);
			const target = resolveTarget(deps, a, pane);
			let agentStatus;
			try {
				agentStatus = a.listPanes(deps.exec).find((p) => p.id === target.id)?.agentStatus;
			} catch {
				agentStatus = void 0;
			}
			return answer({
				pane: target.id,
				agentStatus: agentStatus ?? null
			}, (v) => fields$1({
				pane: v.pane,
				agentStatus: v.agentStatus
			}));
		}
	});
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
function agentWaitCommand(deps) {
	return muxCommand({
		name: "wait",
		examples: [{
			command: "cyber-mux agent wait %3 --until idle --until done",
			description: "Block until the agent is idle or done"
		}, {
			command: "cyber-mux agent wait %3 --until idle --timeout 60000",
			description: "Wait up to 60s for idle"
		}],
		description: "Block until a pane's agent reaches a state (herdr, otty); refused on a backend with no native wait\n\nagent wait drives a native per-pane agent-state wait, which only herdr and otty have — tmux,\nrmux, wezterm, zellij and cmux are refused with backend-unsupported. otty ends a wait on idle\nalone, so any other --until is refused there too. Use agent status for a snapshot that works\neverywhere.",
		arguments: [{
			name: "pane",
			description: "Target pane id or label",
			type: t.string().optional()
		}],
		options: {
			until: {
				description: "Agent states any of which ends the wait (idle, working, blocked, done, unknown); omit for the backend’s default",
				type: t.array(t.string()).optional()
			},
			timeout: {
				description: "Milliseconds before the wait gives up; omit to wait indefinitely",
				type: t.number().optional()
			}
		},
		run({ pane, ...opts }) {
			const a = adapter(deps);
			if (!a.agentLifecycle) throw agentUnsupported(new AgentLifecycleUnsupportedError(a.name));
			const target = resolveTarget(deps, a, pane);
			let reached;
			try {
				reached = deriveAgentWait(a, deps.exec, target, {
					until: opts.until,
					timeoutMs: opts.timeout
				});
			} catch (err) {
				if (err instanceof CliError) throw err;
				if (err instanceof AgentLifecycleUnsupportedError) throw agentUnsupported(err);
				if (err instanceof AgentWaitStatesUnsupportedError) throw agentStatesUnsupported(err);
				throw new CliError({
					code: "agent-wait-failed",
					message: err instanceof Error ? err.message : String(err),
					help: "check the pane still exists with: cyber-mux exists <pane>",
					exitCode: exitCodes.error
				});
			}
			return answer({
				pane: target.id,
				agentStatus: reached
			}, (v) => v.agentStatus);
		}
	});
}
/**
* The `agent` group reaches the agent-lifecycle capability: `status` (a snapshot that degrades
* truthfully, and only herdr feeds it) and `wait` (a blocking drive of the backend's native wait —
* herdr's `agent wait` or otty's `pane wait` — refused on every backend without one). The two halves
* do not cover the same backends, which is the point of them being separate verbs.
*/
function agentCommand(deps) {
	return muxCommand({
		name: "agent",
		description: "Inspect (herdr) and wait on (herdr, otty) a pane's agent-lifecycle state",
		commands: [agentStatusCommand(deps), agentWaitCommand(deps)]
	});
}
function worktreeAddCommand(deps) {
	return muxCommand({
		name: "add",
		examples: [{
			command: "cyber-mux worktree add --branch feat/x",
			description: "Create a worktree on a new branch"
		}, {
			command: "cyber-mux worktree add --branch feat/x --launch claude",
			description: "Create it and open a workspace running claude"
		}],
		description: "Create a git worktree, and open it when given a placement — grouped where the backend can",
		options: {
			branch: {
				description: "Branch to create the worktree on (required)",
				type: t.string().optional()
			},
			path: {
				description: "Where to check out the worktree (default: a sibling of the primary checkout)",
				type: t.string().optional()
			},
			base: {
				description: "Start point for the new branch (default: the current HEAD)",
				type: t.string().optional()
			},
			launch: {
				description: "Command to run in the opened pane; implies --at workspace",
				type: t.string().optional()
			},
			template: TEMPLATE_OPTION,
			"allow-repo-commands": ALLOW_REPO_COMMANDS_OPTION,
			at: AT_OPTION,
			env: ENV_OPTION,
			label: LABEL_OPTION
		},
		async run({ branch, env, ...rest }) {
			try {
				const opts = {
					...rest,
					branch: requireOption(branch, "branch", "cyber-mux worktree add --branch <branch>"),
					env: parseEnv(env),
					at: rest.at
				};
				const primaryRoot = await primaryCheckout(deps.exec);
				if (opts.template) {
					const resolved = resolveTemplate(deps, { name: opts.template });
					assertRepoTemplateAllowed(resolved, opts["allow-repo-commands"]);
					const { template } = resolved;
					const path = opts.path ?? await nextSlotPath(deps.exec, primaryRoot);
					const a = adapter(deps);
					const opened = addAndOpenWorktree(deps.exec, a, {
						primaryRoot,
						branch: opts.branch,
						path,
						base: opts.base,
						env: templateRootPane(template).env,
						at: "workspace",
						label: opts.label ?? template.name,
						from: callerPane(a, deps.env)
					});
					const extra = {
						root: opened.worktree.root,
						branch: opened.worktree.branch
					};
					try {
						return manifestAnswer(applyTemplateToRegion(deps.exec, a, template, {
							root: opened.target,
							cwd: opened.worktree.root,
							workspace: opened.workspace ?? null,
							label: opts.label ?? template.name,
							rootEnvHonored: opened.envHonored,
							dirExists: deps.store.dirExists,
							newId: nodeNewId
						}), extra);
					} catch (err) {
						return applyFailure(err, extra);
					}
				}
				const path = opts.path ?? await nextSlotPath(deps.exec, primaryRoot);
				if (!opts.at && !opts.launch && !opts.env) {
					const wt = gitWorktreeAdapter.add(deps.exec, {
						primaryRoot,
						path,
						branch: opts.branch,
						base: opts.base
					});
					return answer({
						root: wt.root,
						branch: wt.branch,
						pane: null,
						workspace: null
					}, (v) => fields$1({
						root: v.root,
						branch: v.branch
					}));
				}
				const at = opts.at ?? "workspace";
				const a = adapter(deps);
				return openedWorktreeAnswer(addAndOpenWorktree(deps.exec, a, {
					primaryRoot,
					branch: opts.branch,
					path,
					base: opts.base,
					launch: opts.launch,
					env: opts.env,
					at,
					label: opts.label,
					from: callerPane(a, deps.env)
				}), `cyber-mux worktree add --branch ${opts.branch} --at workspace`);
			} catch (err) {
				throw worktreeFailure(err);
			}
		}
	});
}
/**
* `worktree provision` — reuse an idle worktree or create one at the next free slot, the CLI wiring of
* the library's `acquire` with its default gates and the lease given back. It offers NO flag to inject
* an availability predicate or to choose the path: the library assigns slots, and a host that needs
* either, or needs to hold the lease, calls `acquire` directly. It reports what it did
* (`reused` | `created`), the worktree, and on reuse the recycled worktree's prior branch;
* The text form drops the nullish reuse field on a create.
*/
function worktreeProvisionCommand(deps) {
	return muxCommand({
		name: "provision",
		examples: [{
			command: "cyber-mux worktree provision --branch feat/x",
			description: "Reuse an idle worktree or create one on feat/x"
		}],
		description: "Reuse an idle worktree or create one at the next free slot — the library pool, with the lease given back. Reports whether it reused or created",
		options: {
			branch: {
				description: "Branch the provisioned worktree ends up on (required)",
				type: t.string().optional()
			},
			base: {
				description: "Start point for the fresh branch (default: the resolved default branch)",
				type: t.string().optional()
			}
		},
		async run({ branch, ...rest }) {
			try {
				const opts = {
					...rest,
					branch: requireOption(branch, "branch", "cyber-mux worktree provision --branch <branch>")
				};
				const primaryRoot = await primaryCheckout(deps.exec);
				const result = await provisionWorktree(deps.exec, {
					primaryRoot,
					branch: opts.branch,
					base: opts.base
				});
				const action = result.reused ? "reused" : "created";
				const worktree = {
					root: result.worktree,
					branch: result.branch ?? opts.branch
				};
				const reused = result.reused ? {
					root: result.worktree,
					branch: result.previousBranch ?? null
				} : null;
				return answer({
					action,
					...worktree,
					reused
				}, () => fields$1({
					action,
					...worktree,
					"reused-from": reused ? reused.branch ?? "(detached)" : void 0
				}));
			} catch (err) {
				throw worktreeFailure(err);
			}
		}
	});
}
function worktreeOpenCommand(deps) {
	return muxCommand({
		name: "open",
		examples: [{
			command: "cyber-mux worktree open ../app.worktrees/feat-x",
			description: "Open an existing worktree"
		}, {
			command: "cyber-mux worktree open ../app.worktrees/feat-x --launch claude",
			description: "Open it and run claude"
		}],
		description: "Open an existing git worktree — groups it with the repo where the backend can bind",
		arguments: [{
			name: "path",
			description: "Worktree path to open"
		}],
		options: {
			launch: {
				description: "Command to run in the opened pane",
				type: t.string().optional()
			},
			at: AT_OPTION,
			env: ENV_OPTION,
			label: LABEL_OPTION
		},
		async run({ path, env, ...rest }) {
			try {
				const opts = {
					...rest,
					env: parseEnv(env),
					at: rest.at
				};
				const primaryRoot = await primaryCheckout(deps.exec);
				const a = adapter(deps);
				return openedWorktreeAnswer(await openExistingWorktree(deps.exec, a, {
					primaryRoot,
					path,
					launch: opts.launch,
					env: opts.env,
					at: opts.at,
					label: opts.label,
					from: callerPane(a, deps.env)
				}), `cyber-mux worktree open ${path} --at workspace`);
			} catch (err) {
				throw worktreeFailure(err);
			}
		}
	});
}
function worktreeListCommand(deps) {
	return muxCommand({
		name: "list",
		examples: [{
			command: "cyber-mux worktree list",
			description: "List the worktrees of the repo and where each is open"
		}],
		description: "Every worktree of the repo, and the workspace each is open in — BRANCH is marked \"(*)\" for the primary checkout (every other row is a linked worktree) or \"(removable)\" when `worktree prune --force` would remove it (a slot worktree whose branch is merged into the default branch, whose checkout is clean, and that nothing is open in), and ROOT is marked \"(gone)\" when the checkout no longer exists on disk(git can prune it)",
		async run() {
			try {
				const primaryRoot = await primaryCheckout(deps.exec);
				const worktrees = await listWorktrees(deps.exec, optionalAdapter(deps), { primaryRoot });
				const outcomes = await pruneUnboundWorktrees(deps.exec, worktrees, {
					primaryRoot,
					apply: false
				});
				const removable = new Set(outcomes.filter((o) => o.status === "candidate").map((o) => o.root));
				return answer({ worktrees }, () => table(worktrees, [
					{
						label: "branch",
						get: (w) => `${w.branch ?? "(detached)"}${w.linked ? removable.has(w.root) ? " (removable)" : "" : " (*)"}`
					},
					{
						label: "root",
						get: (w) => `${tildify(w.root)}${w.prunable ? " (gone)" : ""}`
					},
					{
						label: "workspace",
						get: (w) => w.workspace ?? ""
					}
				]));
			} catch (err) {
				throw worktreeFailure(err);
			}
		}
	});
}
function worktreeRemoveCommand(deps) {
	return muxCommand({
		name: "remove",
		examples: [{
			command: "cyber-mux worktree remove ../app.worktrees/feat-x",
			description: "Remove a worktree"
		}, {
			command: "cyber-mux worktree remove ../app.worktrees/feat-x --force",
			description: "Remove it, discarding uncommitted changes"
		}],
		description: "Remove a git worktree — refuses the primary checkout and uncommitted changes unless --force",
		arguments: [{
			name: "path",
			description: "Worktree path to remove"
		}],
		options: { force: { description: "Discard uncommitted changes in the worktree" } },
		async run({ path, ...opts }) {
			try {
				const primaryRoot = await primaryCheckout(deps.exec);
				await removeWorktree(deps.exec, optionalAdapter(deps), path, {
					primaryRoot,
					force: opts.force
				});
			} catch (err) {
				throw worktreeFailure(err);
			}
		}
	});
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
function pruneSkipProse(outcome) {
	if (outcome.status === "failed") return "git refused the removal";
	switch (outcome.reason) {
		case "foreign": return outcome.owner === "self" ? "not at a slot path" : `owned by ${outcome.owner === "unknown" ? "another tool" : outcome.owner}`;
		case "leased": return "leased — its holder must release it first";
		case "prunable": return "checkout already gone from disk — run `git worktree prune` to clear it";
		case "busy": return "a live agent session works in it";
		case "unverified": return "could not be checked for live agent sessions";
		case "dirty": return "has uncommitted changes";
		case "dirty-unknown": return "uncommitted changes could not be determined";
		case "unmerged": return "branch has not landed on the default branch — no ancestry, gone-upstream, or squash signal matched";
		case "merge-unknown": return "merge status could not be determined";
		default: return "not removable";
	}
}
function worktreePruneCommand(deps) {
	return muxCommand({
		name: "prune",
		examples: [{
			command: "cyber-mux worktree prune",
			description: "Preview the disposable worktrees"
		}, {
			command: "cyber-mux worktree prune --force",
			description: "Remove them"
		}],
		description: "Remove every disposable worktree in one call — the same gate `worktree list` marks \"(removable)\" with. Bare form previews the candidates;pass --force to actually remove them",
		options: { force: { description: "Remove the candidates instead of only previewing them" } },
		async run(opts) {
			try {
				const primaryRoot = await primaryCheckout(deps.exec);
				const worktrees = await listWorktrees(deps.exec, optionalAdapter(deps), { primaryRoot });
				const outcomes = await pruneUnboundWorktrees(deps.exec, worktrees, {
					primaryRoot,
					apply: Boolean(opts.force)
				});
				const removed = outcomes.filter((o) => o.status === "candidate" || o.status === "removed").map((o) => ({
					root: o.root,
					branch: o.branch ?? null
				}));
				const skipped = [...worktrees.filter((w) => w.linked && w.workspace).map((w) => ({
					root: w.root,
					branch: w.branch ?? null,
					reason: `open in workspace ${w.workspace}`
				})), ...outcomes.filter((o) => o.status === "skipped" || o.status === "failed").map((o) => ({
					root: o.root,
					branch: o.branch ?? null,
					reason: pruneSkipProse(o)
				}))];
				const help = !opts.force && removed.length > 0 ? [step(`${removed.length} worktree${removed.length === 1 ? "" : "s"} would be removed`, "cyber-mux worktree prune --force")] : [];
				return answer({
					applied: Boolean(opts.force),
					removed,
					skipped
				}, () => lines(table(removed, [{
					label: opts.force ? "removed" : "would remove",
					get: (r) => tildify(r.root)
				}, {
					label: "branch",
					get: (r) => r.branch ?? "(detached)"
				}]), skipped.length > 0 ? table(skipped, [{
					label: "skipped",
					get: (s) => tildify(s.root)
				}, {
					label: "reason",
					get: (s) => s.reason
				}]) : ""), help);
			} catch (err) {
				throw worktreeFailure(err);
			}
		}
	});
}
function worktreeCommand(deps) {
	return muxCommand({
		name: "worktree",
		description: "Git worktree helpers for spawning/tearing down a session",
		commands: [
			worktreeAddCommand(deps),
			worktreeProvisionCommand(deps),
			worktreeOpenCommand(deps),
			worktreeListCommand(deps),
			worktreeRemoveCommand(deps),
			worktreePruneCommand(deps)
		]
	});
}
function resolveDeps(cliDeps) {
	return {
		env: cliDeps.env,
		exec: cliDeps.exec,
		store: cliDeps.store ?? nodeTemplateStore,
		prompt: cliDeps.prompt ?? realPrompt,
		jumps: cliDeps.jumps ?? nodeJumpStore(jumpStatePath(cliDeps.env))
	};
}
/**
* Every verb, as one list — the single source both mounts are built from: the standalone `cyber-mux`
* binary puts them at its root, and the `mux` plugin puts them under `mux` in a host CLI. Built fresh per
* call because clibuilder links each command to the parent it is mounted under.
*/
function muxCommands(cliDeps = DEFAULT_DEPS) {
	const deps = resolveDeps(cliDeps);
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
		agentCommand(deps)
	];
}
const DESCRIPTION = "Cross-multiplexer pane control — one contract over tmux and herdr";
/**
* The home view (AXI #8, content first): a bare `cyber-mux` answers with the live panes, not a manual.
* With no multiplexer around it still answers, with a definitive `panes: none` and how to get one — a
* bare invocation is never an error. Core appends the root's commands as the last `help` line (AXI
* change 2), so the view names no verbs of its own.
*/
function homeCommand(deps) {
	return {
		description: DESCRIPTION,
		examples: [{
			command: "cyber-mux",
			description: "List the live panes and the available verbs"
		}],
		run() {
			let panes = [];
			let mux = null;
			try {
				const a = adapter(deps);
				mux = a.name;
				panes = a.listPanes(deps.exec);
			} catch {}
			const header = homeHeader({ description: DESCRIPTION });
			const help = mux ? ["run `cyber-mux read <pane>` to see a pane", "run `cyber-mux <verb> --help` for a verb's arguments"] : ["run cyber-mux inside tmux or herdr, or set CYBER_MUX to name one"];
			return answer({
				...header,
				mux,
				panes: panes.length === 0 ? "none" : panes
			}, () => lines(`bin: ${header.bin}`, `description: ${header.description}`, `mux: ${mux ?? "none"}`, panes.length === 0 ? "panes: none" : table(panes, [
				{
					label: "pane",
					get: (p) => p.id
				},
				{
					label: "label",
					get: (p) => p.label ?? ""
				},
				{
					label: "cwd",
					get: (p) => p.cwd ?? ""
				}
			])), help);
		}
	};
}
/** Assembles the full CLI against the given deps (real env/exec in production, fakes in tests).
*
* clibuilder's `axi` output owns the surface: a command returns its answer and core prints it on
* stdout in the caller's `--format`; a thrown `CliError` and a usage error are reported there too,
* coded, and exit 1 or 2. A bare group (`cyber-mux send`) is a `missing-command` usage error that
* lists the group's commands. `toon` is the default format (AXI #1, #273); `--format text` is the
* aligned fields and tables a person reads. */
function buildProgram(cliDeps = DEFAULT_DEPS) {
	const program = cli({
		name: "cyber-mux",
		version,
		description: DESCRIPTION,
		output: "axi",
		format: "toon"
	}).default({
		...homeCommand(resolveDeps(cliDeps)),
		commands: muxCommands(cliDeps)
	});
	return { parse: (argv) => program.parse(normalizeFormatArgv(argv)) };
}
/**
* Spell the format flags the way clibuilder 12's global `--format <toon|json|text>` takes them. cyber-mux
* documents `--format agent` (TOON) and keeps a hidden `--json` alias; neither is a value or flag the
* global option knows, so they are rewritten here rather than rejected.
*/
function normalizeFormatArgv(argv) {
	return argv.flatMap((arg, i) => {
		if (arg === "--json") return ["--format", "json"];
		if (arg === "--format=agent") return ["--format=toon"];
		if (arg === "agent" && argv[i - 1] === "--format") return ["toon"];
		return [arg];
	});
}
/** The command the `mux` plugin mounts its verbs under (`plugin.ts`). */
const MUX_PLUGIN_COMMAND = "mux";
/** The one-line summary both mounts show. */
const MUX_DESCRIPTION = DESCRIPTION;
/** The real CLI entry point — called explicitly by `bin/cyber-mux.mjs`, never as an import-time
* side effect, so importing this module (e.g. from tests) never runs the real CLI. */
async function main() {
	try {
		await buildProgram().parse(process.argv);
	} catch (err) {
		process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
		process.exit(1);
	}
}
export { MUX_DESCRIPTION, MUX_PLUGIN_COMMAND, buildProgram, main, muxCommands, normalizeFormatArgv };
