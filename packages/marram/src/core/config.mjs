// A project tells Marram what its gate runs and what its review fixes are held to in `marram.config.mjs`, at its root:
//
//   export default {
//     gate: {
//       logs: "where each run's logs go",   // .verify unless set
//       keep: 20,   // how many of the gate's runs to keep logs for, the newest; 20 unless set (Infinity keeps all)
//       progress: /lines from a stage worth showing as it runs/,   // besides ✓ and ✗ lines
//       sleepGapMs: 30000,   // how long a pause counts as the machine sleeping, so a stage that failed runs again
//       env: ["CI"],   // inherited variables whose values decide whether a verdict still counts (gate-state.mjs)
//       tiers: { fast: [stage, …], default: [stage, …], full: [stage, …] },  // stage: { name, run: [command, …args], env?, concurrent? }
//       // concurrent: true runs a stage alongside the stages next to it that are marked too, rather than after them
//       prePush: "full",   // the gate a push must pass (marram hook pre-push): "default" unless set
//       rewrites: ["src/generated/**"],   // files a check rewrites as it runs: a change to them doesn't void the verdict
//     },
//     probes: { … },   // see probe.mjs
//     replay: { setup: [command, …args], timeoutMs: 300000 },   // see replay.mjs
//     review: {
//       classes: "the mistake-classes doc",
//       rungs: ["type", "lint", …],
//       subjects: /the subjects of commits that fix review findings/,   // review findings, PR feedback, nits… unless set
//     },
//   };
//
// It's checked when it's loaded, all of it, whichever command runs: a misspelled key or a value of the wrong kind is
// named then, rather than ignored or failing later inside a command that happens to read it.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const FILE = "marram.config.mjs";

/** Entries sorted by name, so the same variables in another order are the same. */
const byName = (object = {}) => Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * Every field of a stage, and what a verdict's key (gate-state.mjs) holds of it: `key` gives its part, or says why the
 * field isn't in it. A field that changes what the stage does, left out of the key, lets a pass be reused for stages it
 * never ran. The config check refuses a field not listed here; guard-diff compares each one, and reports a field it has
 * no comparison of its own for as changed. config.test.mjs changes each field and checks the key and guard-diff.
 */
export const STAGE_FIELDS = {
	name: { key: "it names the stage and its log: what runs is the rest" },
	run: { key: (run) => [run] },
	env: { key: (env) => [byName(env)] },
	// Nothing when unmarked, so a stage's key stays what it was before stages could run together.
	concurrent: { key: (concurrent) => (concurrent === true ? ["concurrent"] : []) },
};

/**
 * The rest of what Marram reads, by section, and whether guard-diff reports a change to a field: true, or why not. The
 * config check refuses a field not listed; guard-diff reports one it finds anyway as changed, without its value.
 * config.test.mjs changes each field and checks what guard-diff says.
 */
export const FIELDS = {
	config: { gate: true, probes: true, replay: true, review: true },
	gate: {
		logs: "it says where the logs go",
		keep: "it says how many runs' logs are kept",
		progress: "it picks the lines a stage shows as it runs",
		sleepGapMs: true,
		env: true,
		cache: true,
		rewrites: true,
		tiers: true,
		prePush: true,
	},
	probes: { setup: true, link: true, timeoutMs: true, faults: true },
	fault: { name: true, patch: true, run: true, expect: true, test: true, cwd: true },
	test: { file: true, name: true, assertion: true },
	replay: { setup: true, timeoutMs: true },
	review: { classes: true, rungs: true, subjects: true },
};
const fields = (section) => Object.keys(FIELDS[section]);

/** The project root: the nearest folder from `from` up that has a marram.config.mjs, or undefined when none does. */
export function findRoot(from = process.cwd()) {
	for (let dir = resolve(from); ; dir = dirname(dir)) {
		if (existsSync(join(dir, FILE))) return dir;
		if (dirname(dir) === dir) return undefined;
	}
}

/**
 * The config at `root`, unchecked, evaluated from `root` whatever folder the command was run in: a config may build its
 * stages from process.cwd(), and the gate a hook starts runs from the root, so both must see the same. Its `gate` is
 * read once, there, into plain values: a getter gives the gate one set of stages, which it both runs and records a
 * verdict for, rather than one to run and another when the verdict is recorded.
 */
export async function importConfig(root) {
	const from = process.cwd();
	process.chdir(root);
	try {
		const config = (await import(pathToFileURL(join(root, FILE)).href)).default;
		if (!isObject(config) || config.gate === undefined) return config;
		return { ...config, gate: snapshot(config.gate) };
	} finally {
		process.chdir(from);
	}
}

/** `value` read once into plain data: getters run now. A RegExp stays one; a value that can't be copied (a function) is left as is. */
function snapshot(value) {
	try {
		return structuredClone(value);
	} catch {
		return value;
	}
}

/** The project root, the nearest folder from `from` up that has a marram.config.mjs, and its config, checked. */
export async function load(from = process.cwd()) {
	const root = findRoot(from);
	if (root === undefined) throw new Error(`No ${FILE} in ${resolve(from)} or above it.`);
	const file = join(root, FILE);
	const config = await importConfig(root);
	const found = problems(config);
	if (found.length > 0) throw new Error(`${file} isn't what Marram reads:\n${found.map((problem) => `  ${problem}`).join("\n")}`);
	return { root, config };
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof RegExp);
const isText = (value) => typeof value === "string" && value !== "";
/** A command and its arguments: the command is named, and an argument may be empty. */
export const isCommand = (value) => Array.isArray(value) && isText(value[0]) && value.every((part) => typeof part === "string");
const isPositive = (value) => typeof value === "number" && !Number.isNaN(value) && value > 0;
const isMs = (value) => isPositive(value) && Number.isFinite(value);

/** How many single-character edits (an insertion, a deletion, a change or two neighbors swapped) turn `a` into `b`. */
function distance(a, b) {
	const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
	for (let i = 1; i <= a.length; i++) {
		for (let j = 1; j <= b.length; j++) {
			d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
		}
	}
	return d[a.length][b.length];
}

/** A problem for each key of `object` (at `path`) that isn't one of `known`, with the one it's likely a misspelling of. */
function unknownKeys(object, path, known) {
	return Object.keys(object).filter((key) => !known.includes(key)).map((key) => {
		const [near] = known.map((name) => ({ name, edits: distance(key.toLowerCase(), name.toLowerCase()) }))
			.filter(({ edits }) => edits <= 2).sort((a, b) => a.edits - b.edits).map(({ name }) => name);
		return `${path}${path ? "." : ""}${key} isn't something Marram reads${near ? `: did you mean ${path}${path ? "." : ""}${near}?` : ` (it reads ${known.join(", ")})`}`;
	});
}

/** What's wrong with a stage of a tier. */
function stageProblems(stage, label) {
	if (!isObject(stage)) return [`${label} must be a stage: { name, run: [command, …args], env?, concurrent? }`];
	return [
		...unknownKeys(stage, label, Object.keys(STAGE_FIELDS)),
		...(stage.concurrent !== undefined && typeof stage.concurrent !== "boolean" ? [`${label}.concurrent must be true or false`] : []),
		...(!isText(stage.name) || /[\\/]/.test(stage.name) ? [`${label}.name must be a name, without / or \\: its log is <name>.log`] : []),
		...(!isCommand(stage.run) ? [`${label}.run must be a command and its arguments, as in ["npm", "test"]`] : []),
		...(stage.env !== undefined && !(isObject(stage.env) && Object.values(stage.env).every((value) => typeof value === "string"))
			? [`${label}.env must be an object of environment variables, each a string`] : []),
	];
}

const isProjectFile = (file) => isText(file) && !/[\\:\0]/.test(file) && file.split("/").every((part) => part !== "" && part !== "." && part !== "..");

function cacheProblems(cache) {
	if (!isObject(cache)) return ["gate.cache must be an object"];
	const found = unknownKeys(cache, "gate.cache", ["inputs", "maxAgeMs"]);
	if (cache.maxAgeMs !== undefined && !isMs(cache.maxAgeMs)) found.push("gate.cache.maxAgeMs must be a positive finite number of milliseconds");
	const { inputs } = cache;
	if (inputs === undefined) return found;
	if (!isObject(inputs)) return [...found, "gate.cache.inputs must be an object"];
	found.push(...unknownKeys(inputs, "gate.cache.inputs", ["runtime", "files"]));
	if (inputs.runtime !== undefined && typeof inputs.runtime !== "boolean") found.push("gate.cache.inputs.runtime must be true or false");
	if (inputs.files !== undefined && !(Array.isArray(inputs.files) && inputs.files.every(isProjectFile))) {
		found.push("gate.cache.inputs.files must be a list of project-relative file paths using /, without . or .. segments");
	}
	return found;
}

/** What's wrong with `gate`. */
function gateProblems(gate) {
	if (!isObject(gate)) return ["gate must be an object: { logs, tiers, … }"];
	const found = unknownKeys(gate, "gate", fields("gate"));
	if (gate.cache !== undefined) found.push(...cacheProblems(gate.cache));
	if (gate.rewrites !== undefined && !(Array.isArray(gate.rewrites) && gate.rewrites.every(isProjectFile))) {
		found.push('gate.rewrites must be a list of project-relative paths or globs using /, as in ["src/generated/**"], without . or .. segments');
	}
	if (gate.env !== undefined && !(Array.isArray(gate.env) && gate.env.every(isText))) found.push('gate.env must be a list of environment variable names, as in ["CI", "NODE_ENV"]');
	if (gate.logs !== undefined && !isText(gate.logs)) found.push("gate.logs must be a folder in the project");
	if (gate.keep !== undefined && !(isPositive(gate.keep) && (Number.isInteger(gate.keep) || gate.keep === Infinity))) found.push("gate.keep must be how many runs to keep logs for: a whole number above 0, or Infinity");
	if (gate.progress !== undefined && !(gate.progress instanceof RegExp)) found.push("gate.progress must be a RegExp");
	if (gate.sleepGapMs !== undefined && !isMs(gate.sleepGapMs)) found.push("gate.sleepGapMs must be a positive number of milliseconds");
	if (gate.prePush !== undefined && !["default", "full"].includes(gate.prePush)) found.push(`gate.prePush is ${JSON.stringify(gate.prePush)}: a push can require the default gate or the full one ("default" or "full")`);
	if (!isObject(gate.tiers)) return [...found, "gate.tiers must be an object of tiers: { fast, default, full }, each a list of stages"];
	found.push(...unknownKeys(gate.tiers, "gate.tiers", ["fast", "default", "full"]));
	for (const tier of ["fast", "default", "full"]) {
		const stages = gate.tiers[tier];
		if (stages === undefined) continue;
		if (!Array.isArray(stages)) {
			found.push(`gate.tiers.${tier} must be a list of stages`);
			continue;
		}
		stages.forEach((stage, i) => {
			found.push(...stageProblems(stage, `gate.tiers.${tier}[${i}]`));
			if (isText(stage?.name) && stages.findIndex((other) => other?.name === stage.name) !== i) found.push(`gate.tiers.${tier}[${i}]: another stage in ${tier} is named "${stage.name}", and each has its own log`);
		});
	}
	return found;
}

/** What's wrong with `probes`, apart from what the working tree has to hold, which probe checks when it runs. */
export function probesProblems(probes) {
	if (!isObject(probes)) return ["probes must be an object: { faults, … }"];
	const found = unknownKeys(probes, "probes", fields("probes"));
	if (probes.setup !== undefined && !isCommand(probes.setup)) found.push('probes.setup must be a command and its arguments, as in ["npm", "ci"]');
	if (probes.link !== undefined && !(Array.isArray(probes.link) && probes.link.every(isText))) found.push("probes.link must be a list of paths");
	if (probes.timeoutMs !== undefined && !isMs(probes.timeoutMs)) found.push("probes.timeoutMs must be a positive number of milliseconds");
	const { faults } = probes;
	if (!Array.isArray(faults) || faults.length === 0) return [...found, "marram.config.mjs has no probes.faults"];
	faults.forEach((fault, i) => {
		const label = `probes.faults[${i}]${typeof fault?.name === "string" ? ` ("${fault.name}")` : ""}`;
		if (!isObject(fault)) return found.push(`${label} must be a fault: { name, patch, run and expect, or test }`);
		found.push(...unknownKeys(fault, `probes.faults[${i}]`, fields("fault")));
		if (!isText(fault.name)) found.push(`${label} needs a name`);
		if (!isText(fault.patch)) found.push(`${label} needs a patch`);
		// One way or the other, with nothing of the other way: probe takes the test whenever there is one.
		const byCommand = isCommand(fault.run) && (fault.expect instanceof RegExp || isText(fault.expect)) && fault.test === undefined;
		const byTest = ["file", "name", "assertion"].every((key) => isText(fault.test?.[key])) && fault.run === undefined && fault.expect === undefined;
		if (!byCommand && !byTest) found.push(`${label} needs either run and expect, or test: { file, name, assertion }`);
		if (isObject(fault.test)) found.push(...unknownKeys(fault.test, `probes.faults[${i}].test`, fields("test")));
		if (fault.cwd !== undefined && !isText(fault.cwd)) found.push(`${label}: cwd must be a path in the project`);
		if (isText(fault.name) && faults.findIndex((other) => other?.name === fault.name) !== i) found.push(`${label}: another fault has that name`);
	});
	return found;
}

/** What's wrong with `replay`. */
export function replayProblems(replay) {
	if (!isObject(replay)) return ["replay must be an object: { setup, timeoutMs }"];
	return [
		...unknownKeys(replay, "replay", fields("replay")),
		...(replay.setup !== undefined && !isCommand(replay.setup) ? ['replay.setup in marram.config.mjs must be a command and its arguments, as in ["npm", "ci"]'] : []),
		...(replay.timeoutMs !== undefined && !isMs(replay.timeoutMs) ? ["replay.timeoutMs in marram.config.mjs must be a positive number of milliseconds"] : []),
	];
}

/** What's wrong with `review`. */
function reviewProblems(review) {
	if (!isObject(review)) return ["review must be an object: { classes, rungs, subjects }"];
	return [
		...unknownKeys(review, "review", fields("review")),
		...(!isText(review.classes) ? ["review.classes must be the path of the mistake-classes doc"] : []),
		...(review.rungs !== undefined && !(Array.isArray(review.rungs) && review.rungs.length > 0 && review.rungs.every(isText)) ? ["review.rungs must be a list of rung names"] : []),
		...(review.subjects !== undefined && !(review.subjects instanceof RegExp) ? ["review.subjects must be a RegExp, the subjects of review-fix commits"] : []),
	];
}

/** Everything wrong with a marram.config.mjs's default export: none of it is required, but what's there must be right. */
export function problems(config) {
	if (!isObject(config)) return [`its default export must be an object: { gate, probes, replay, review }`];
	return [
		...unknownKeys(config, "", fields("config")),
		...(config.gate === undefined ? [] : gateProblems(config.gate)),
		...(config.probes === undefined ? [] : probesProblems(config.probes)),
		...(config.replay === undefined ? [] : replayProblems(config.replay)),
		...(config.review === undefined ? [] : reviewProblems(config.review)),
	];
}
/** A selected enforcement tier needs a check before a gate or hook can use it. */
export function enforcementProblem(gate, tier) {
	if (tier === "fast") return undefined;
	const stages = gate?.tiers?.[tier];
	if (stages?.length !== 0) return undefined;
	return `gate.tiers.${tier} needs at least one check. Add a first stage in marram.config.mjs, for example { name: "test", run: ["npm", "test"] }, using a command that works in this project.`;
}
