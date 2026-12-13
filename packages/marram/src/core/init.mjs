// Sets a project up for Marram, from the folder it runs in.
//
// It writes what's missing and leaves what's there alone:
//   - marram.config.mjs, its tiers from the package.json scripts it finds (typecheck and lint for fast, then test),
//     or empty for the project to fill;
//   - the gate's logs (.verify) in .gitignore;
//   - a pre-push hook that runs `marram hook pre-push`, in core.hooksPath, which is set to .githooks when it isn't set
//     and git has no hooks of its own in use there.
// A review section and its commit-msg hook need the project's mistake classes, so they're left to the project.
// `marram doctor` says what's still missing.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { writeWhole } from "./owned.mjs";
import { exitWhenWritten } from "./json-output.mjs";

/** Where `path` really is: its longest existing part with links resolved, and the rest as given. */
function physical(path) {
	let existing = path;
	while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
	return join(realpathSync(existing), relative(existing, path));
}

const BIN = "node_modules/@raresportan/marram/bin/marram.mjs";
const FAST = ["typecheck", "lint"];
const DEFAULT = ["test"];
const PRESETS = ["generic", "node", "react", "electron"];
const NPM_PLACEHOLDER = /^\s*echo ["']Error: no test specified["']\s*&&\s*exit 1\s*$/;

/** `git args` from `cwd`, trimmed, or undefined when git fails. */
export function git(cwd, ...args) {
	try {
		return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return undefined;
	}
}

const posix = (path) => path.split("\\").join("/");

/** Hooks in Git's default directory. Sample hooks are never active. */
export function defaultHooks(top) {
	const folder = resolve(top, git(top, "rev-parse", "--git-path", "hooks"));
	const names = existsSync(folder) ? readdirSync(folder).filter((name) => !name.endsWith(".sample")) : [];
	return { folder, names };
}

const hasScript = (scripts, name) => {
	const script = scripts[name];
	return typeof script === "string" && script.trim() !== "" && !NPM_PLACEHOLDER.test(script);
};

/** marram.config.mjs's text, with the tiers of `scripts` (package.json's) that it knows. */
export function configText(scripts = {}, preset) {
	return configuration(scripts, preset).text;
}

function configuration(scripts, preset) {
	const has = (names) => names.filter((name) => hasScript(scripts, name));
	const extraFast = preset === "react" ? ["lint:effects"] : preset === "electron" ? ["rules"] : [];
	const fast = preset === "generic" ? [] : has([...FAST, ...extraFast]);
	const more = preset === "generic" ? [] : has(preset === "react" ? [...DEFAULT, "test:components"] : DEFAULT);
	const full = preset === undefined || preset === "generic" ? [] : has(["build"]);
	const verify = preset === "electron" && hasScript(scripts, "verify");
	const journeys = verify && full.includes("build");
	const hasDefault = fast.length > 0 || more.length > 0 || verify;
	const hasStages = hasDefault || full.length > 0;
	const header = [
		"// Each tier is a list of stages, { name, run: [command, ...args] }, run in order: fast for each edit, default before",
		"// work counts as done (and a push), full before merging. `marram doctor` checks it.",
	];
	if (!hasStages) {
		const text = [
			...header,
			"export default {",
			'\tgate: { logs: ".verify", tiers: { fast: [], default: [], full: [] } },',
			"};",
			"",
		].join("\n");
		return { text, hasDefault, hasStages };
	}
	const list = (names) => names.map((name) => `npm("${name}")`).join(", ");
	const fastList = `const fast = [${list(fast)}];`;
	const defaultStages = [list(more), ...(verify ? ['npm("verify", "feature-map", "--", "feature-map")'] : [])].filter(Boolean);
	const fullStages = [list(full), ...(journeys ? ['npm("verify", "journeys")'] : [])].filter(Boolean);
	const defaultList = `const checks = [...${["fast", ...defaultStages].join(", ")}];`;
	const fullList = fullStages.length > 0 ? `[...${["checks", ...fullStages].join(", ")}]` : "checks";
	const text = [
		...header,
		'const npm = (script, name = script.replaceAll(":", "-"), ...args) => ({ name, run: ["npm", "run", script, ...args] });',
		fastList,
		defaultList,
		"",
		"export default {",
		`\tgate: { logs: ".verify", tiers: { fast, default: checks, full: ${fullList} } },`,
		"};",
		"",
	].join("\n");
	return { text, hasDefault, hasStages };
}

/** The pre-push hook's text, for a project at `project` from the repository's top, with Marram installed at `bin`. */
export function hookText(project, bin) {
	return [
		"#!/bin/sh",
		...(project === "" ? [] : [`cd "$(git rev-parse --show-toplevel)/${project}" || exit 1`]),
		`exec node "$(git rev-parse --show-toplevel)/${bin}" hook pre-push`,
		"",
	].join("\n");
}

/**
 * Where Marram is installed for the project at `root`, from the repository's top: the nearest node_modules that has it,
 * from the project's folder up to the top. `prefix` is the project's folder from the top, as git names it.
 */
function installed(root, prefix) {
	const folders = prefix.split("/").filter(Boolean);
	for (let up = 0; up <= folders.length; up++) {
		if (existsSync(join(root, ...Array(up).fill(".."), BIN))) return [...folders.slice(0, folders.length - up), BIN].join("/");
	}
	return undefined;
}

/** Sets up the project at `from`; returns what it did and what it left, one line each. */
export function setUp(from = process.cwd(), preset) {
	const root = resolve(from);
	const done = [];
	const config = join(root, "marram.config.mjs");
	if (existsSync(config)) done.push("marram.config.mjs is already there: left as it is");
	else {
		const pkg = join(root, "package.json");
		const scripts = (preset !== "generic" && existsSync(pkg) ? JSON.parse(readFileSync(pkg, "utf8")).scripts : undefined) ?? {};
		const { text, hasDefault, hasStages } = configuration(scripts, preset);
		writeWhole(config, text);
		done.push(hasStages ? "wrote marram.config.mjs, its tiers from package.json's scripts" : "wrote marram.config.mjs with empty tiers");
		if (!hasDefault) done.push("Add a check to gate.tiers.default in marram.config.mjs before running the default gate");
		if (preset === "react" && !hasScript(scripts, "lint:effects")) {
			done.push("Add a lint:effects npm script using effectSets from @raresportan/marram/react/effect-lint, then add it to your gate tiers");
		}
		if (preset === "electron") {
			if (!hasScript(scripts, "verify")) {
				done.push("Add a verify npm script for Electron journeys and a feature-map subcommand, then add those stages to your gate tiers");
			}
			if (!hasScript(scripts, "build")) {
				done.push("Add a build npm script, then configure the full gate to build Electron before launching journeys");
			}
		}
	}

	const top = git(root, "rev-parse", "--show-toplevel");
	if (top === undefined) {
		done.push("not in a Git repository, so no hooks or .gitignore: `git init`, then run `marram init` again");
		return done;
	}
	if (git(root, "check-ignore", "-q", ".verify/gate-default-run") === undefined) {
		const ignore = join(root, ".gitignore");
		const before = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
		appendFileSync(ignore, `${before === "" || before.endsWith("\n") ? "" : "\n"}.verify/\n`);
		done.push("added .verify/ to .gitignore");
	}

	const set = git(root, "config", "core.hooksPath");
	let hooks;
	if (set !== undefined) hooks = resolve(top, set);
	else {
		const { folder: own, names: inUse } = defaultHooks(top);
		if (inUse.length > 0) {
			done.push(`git runs hooks from ${own} (${inUse.join(", ")}), so core.hooksPath is left unset: add \`marram hook pre-push\` to its pre-push yourself`);
			return done;
		}
		hooks = join(top, ".githooks");
	}
	const shown = posix(set ?? ".githooks");
	// A hooks folder outside the repository (a global core.hooksPath, or a folder in it that links out) may be every
	// repository's: a hook written there would gate pushes in all of them, with this project's paths. Where it really is
	// counts, links followed, so it's checked before anything is set or written.
	const offset = relative(physical(top), physical(hooks));
	if (offset === ".." || offset.startsWith(`..${sep}`) || isAbsolute(offset)) {
		done.push(`core.hooksPath is ${shown}, outside this repository, so other repositories may run its hooks too: no pre-push written there. Add \`marram hook pre-push\` to its pre-push yourself, or give this repository a folder of its own (\`git config core.hooksPath .githooks\`, not a link) and run \`marram init\` again`);
		return done;
	}
	if (set === undefined) {
		git(top, "config", "core.hooksPath", ".githooks");
		done.push("set core.hooksPath to .githooks");
	}
	const prePush = join(hooks, "pre-push");
	if (existsSync(prePush)) {
		const runs = /\bhook pre-push\b/.test(readFileSync(prePush, "utf8"));
		done.push(runs ? `${shown}/pre-push already gates a push` : `${shown}/pre-push is already there and doesn't run \`marram hook pre-push\`: add it yourself`);
	} else {
		// The project's folder from the top as git names it: a path between `top` and `root` can't be trusted, since
		// Windows may name the same folder two ways (RUNNER~1).
		const prefix = git(root, "rev-parse", "--show-prefix").replace(/\/$/, "");
		const bin = installed(root, prefix);
		mkdirSync(hooks, { recursive: true });
		// Executable from the moment it's there: git skips a pre-push hook it can't run.
		writeWhole(prePush, hookText(prefix, bin ?? BIN), { mode: 0o755 });
		done.push(`wrote ${shown}/pre-push, which gates a push`);
		if (bin === undefined) done.push("Marram isn't installed here yet, which the hook needs: `npm install --save-dev @raresportan/marram`");
	}
	return done;
}

export async function init(from = process.cwd(), args = []) {
	const [flag, preset, ...extra] = args;
	if (args.length > 0 && (flag !== "--preset" || !PRESETS.includes(preset) || extra.length > 0)) {
		console.error(`Usage: marram init [--preset ${PRESETS.join(" | ")}]. Choose a listed preset or omit the flag for script discovery.`);
		await exitWhenWritten(1);
	}
	for (const line of setUp(from, preset)) console.log(`- ${line}`);
	console.log("\nNext: `marram doctor` checks the setup, and `marram gate` runs the default gate.");
}
