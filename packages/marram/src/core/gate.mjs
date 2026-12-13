// One gate for every change, so "green" means the same thing by hand, in a hook, in CI and in an agent's done-check.
// Usage: marram gate [fast | full] [--fresh] [--explain]
//   fast      Seconds: after each edit.
//   (default) Minutes: before a task counts as done.
//   full      The default gate and more (a build, the slow journeys). Before merging UI work, or nightly. On a tree the
//             default gate passed, it skips groups that match the start of the default tier. --fresh runs every full stage.
// What each tier runs is the project's: `gate.tiers` in marram.config.mjs. Stages run in order and the first failure
// stops the gate. Each stage's output is kept in its own log under `gate.logs`/gate-<tier>-<time>-<pid>/, with report.json;
// the newest `gate.keep` runs' folders are kept, 20 unless set, and a run still going is never removed.
// A stage that fails after the machine slept during it runs again: timeouts ran out and frames stopped while it slept,
// so that failure says nothing about the code. A pause counts as sleep past `gate.sleepGapMs`, 30 seconds by default.
// The default and full gates record their verdict for the working tree (gate-state.mjs), which the hooks reuse.
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { COVERS_DEFAULT, FULL_VERDICT, inWorkTree, projectTreeKey, readCacheInputs, stageKeys, stamps, touched, treeOf, updateState, verdictKey, verdictOf } from "./gate-state.mjs";
import { spawnable } from "./command.mjs";
import { enforcementProblem } from "./config.mjs";
import { planGate } from "./gate-plan.mjs";
export { groups } from "./gate-plan.mjs";
import { failureExcerpt } from "./failure-excerpt.mjs";
import { matches } from "./pattern.mjs";
import { alive, ownFolder, removeAbandoned, removeIfDone, writeWhole } from "./owned.mjs";
import { exitWhenWritten, jsonOption, printJson } from "./json-output.mjs";

const TIERS = ["fast", "default", "full"];
// A run's folder: its tier, when it started, and its gate's process id, so two gates starting in the same millisecond
// don't share one. Folders from before the id was added match too, so they're still pruned.
const RUN = /^gate-(?:fast|default|full)-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)(?:-\d+)?$/;
// A run's folder as 0.3 made it, before ownFolder: `.gate-<tier>-<time>-<pid>`. One a dead gate left is still pruned.
const STARTED_BY_0_3 = /^\.gate-(?:fast|default|full)-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-(\d+)$/;

/**
 * Removes all but the newest `keep` of the gate's run folders in `logs`, whatever their tier, except a run that may still
 * be going (owned.mjs: inUse); and a folder a gate was making when it died. Only the gate's own folders are touched:
 * anything else a project keeps there stays.
 */
export async function pruneLogs(logs, keep) {
	const entries = (await readdir(logs, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory());
	const runs = entries
		.filter((entry) => RUN.test(entry.name))
		.map((entry) => ({ name: entry.name, time: RUN.exec(entry.name)[1] }))
		.sort((a, b) => b.time.localeCompare(a.time) || b.name.localeCompare(a.name));
	for (const { name } of runs.slice(keep)) removeIfDone(join(logs, name));
	removeAbandoned(logs, (name) => RUN.test(name));
	for (const entry of entries) {
		const [, pid] = STARTED_BY_0_3.exec(entry.name) ?? [];
		if (pid !== undefined && !alive(Number(pid))) await rm(join(logs, entry.name), { recursive: true, force: true });
	}
}

/**
 * A new run's folder in `logs`, for `tier`, started at `date`: the gate's own while it runs (owned.mjs: ownFolder), so
 * another gate pruning meanwhile, in another terminal or a hook, leaves it.
 */
export async function startRun(logs, tier, date = new Date()) {
	return ownFolder(logs, `gate-${tier}-${date.toISOString().replace(/[:.]/g, "-")}-${process.pid}`).path;
}

function planFor(root, gate, tier, tree, inputs, fresh, lookup = (selected) => verdictOf(root, tree, selected, gate, { inputs })) {
	const priorDefault = tier === "full" && !fresh && tree !== undefined ? lookup("default") : undefined;
	return { priorDefault, plan: planGate(gate?.tiers, tier, { fresh, defaultVerdict: priorDefault }) };
}

/** A hook that started this process receives its result over IPC, separate from the cache and CLI reports. */
async function tellHook(verdict) {
	if (!process.connected) return;
	await new Promise((done) => process.send({ type: "marram-gate", verdict }, () => done()));
}

/** Why a pass on files written during the run isn't recorded, and the two ways out. */
function unrecorded(files) {
	const one = files.length === 1;
	const list = files.slice(0, 5).join(", ") + (files.length > 5 ? ` and ${files.length - 5} more` : "");
	return `The checks passed, but ${list} ${one ? "was" : "were"} written while they ran, so the pass isn't recorded: a check may have read something other than what's there now. Run the gate again without editing. If a check rewrites ${one ? "it" : "them"} itself, add ${one ? "it" : "them"} to gate.rewrites in marram.config.mjs.`;
}

async function rejectBeforeRun(tier, json, error) {
	console.error(error);
	await tellHook({ passed: false, error });
	if (json) await printJson({ tier, stages: [], passed: false, error });
	await exitWhenWritten(1);
}

const reasonText = {
	"requested": "explicit gate run",
	"fresh": "--fresh requested",
	"default-pass": "the default gate passed this tree",
	"outside-default-prefix": "outside the matching default prefix",
	"cache-miss": "no reusable verdict",
	"cached-pass": "cached pass",
	"cached-failure": "cached failure",
	"covering-pass": "a full pass covers default",
	"tier-unconfigured": "configure a check for this tier",
	"tree-unavailable": "a Git working tree is required",
};

async function explain(root, gate, tier, fresh, { json, say }) {
	const inGit = inWorkTree(root);
	const { inputs, error } = inGit ? readCacheInputs(root, gate) : {};
	if (error !== undefined) return rejectBeforeRun(tier, json, error);
	const tree = inGit ? treeOf(root, { readOnly: true }) : undefined;
	const verdicts = new Map();
	const lookup = (selected) => {
		if (!verdicts.has(selected)) verdicts.set(selected, tree === undefined ? undefined : verdictOf(root, tree, selected, gate, { inputs }));
		return verdicts.get(selected);
	};
	const { plan } = planFor(root, gate, tier, tree, inputs, fresh, lookup);
	const hook = (selected) => {
		if (!gate?.tiers?.[selected]?.length) return { tier: selected, action: "blocked", reason: "tier-unconfigured" };
		if (tree === undefined) return { tier: selected, action: "blocked", reason: "tree-unavailable" };
		const decision = planGate(gate.tiers, selected, { mode: "hook", verdict: lookup(selected) });
		const reason = decision.verdict?.passed && decision.verdict.tier !== selected ? "covering-pass" : decision.reason;
		return { tier: selected, action: decision.action, reason };
	};
	const stages = plan.groups.flat().map(({ stage: { name }, ...item }) => ({ name, ...item }));
	const finish = hook("default");
	const push = hook(gate?.prePush ?? "default");
	if (json) return printJson({ tier, fresh, stages, finish, push });
	say(`Gate (${tier}) preview${fresh ? " with --fresh" : ""}:`);
	for (const { group, action, name, reason } of stages) say(`  Group ${group}: ${action} ${name} (${reasonText[reason]})`);
	say(`Finish requires ${finish.tier}: ${finish.action} (${reasonText[finish.reason]}).`);
	say(`Push requires ${push.tier}: ${push.action} (${reasonText[push.reason]}).`);
}

export async function gate(root, config, given) {
	const { json, args: rest, say } = jsonOption(given);
	const fresh = rest.includes("--fresh");
	const preview = rest.includes("--explain");
	const [tier = "default"] = rest.filter((arg) => arg !== "--fresh" && arg !== "--explain");
	if (!TIERS.includes(tier)) {
		console.error(`Unknown gate "${tier}". Usage: marram gate [fast | full] [--fresh] [--explain] [--json]`);
		await exitWhenWritten(1);
	}
	const { logs = ".verify", keep = 20, progress, tiers, sleepGapMs = 30_000 } = config.gate ?? {};
	const problem = enforcementProblem(config.gate, tier) ??
		(!Array.isArray(tiers?.[tier]) ? `marram.config.mjs has no gate.tiers.${tier}: a list of stages.` : undefined);
	if (problem !== undefined) return rejectBeforeRun(tier, json, problem);
	if (preview) return explain(root, config.gate, tier, fresh, { json, say });
	// A fast run records no verdict. Its preview can still describe hook reuse inside Git.
	const { inputs, error } = tier === "fast" ? {} : readCacheInputs(root, config.gate);
	if (error !== undefined) return rejectBeforeRun(tier, json, error);
	const dir = await startRun(join(root, logs), tier);
	await pruneLogs(join(root, logs), keep);
	/** @type {import("./gate.mjs").GateRunReport} */
	const report = { tier, startedAt: new Date().toISOString(), stages: [], passed: false };
	// One write at a time: stages running together finish together, and two writes of one file at once can interleave.
	let saving = Promise.resolve();
	const saveReport = () => (saving = saving.then(() => writeWhole(join(dir, "report.json"), JSON.stringify(report, null, 2))));

	// A git hook (pre-push) runs with GIT_DIR and the like pointing at this repository; checks that make their own scratch
	// repositories would act on this one instead.
	const outsideGit = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));

	// Interrupted (Ctrl-C, a hook's timeout), the gate passes the signal to the stages it runs, so a check runner can stop
	// what it started, and records no verdict: an interrupted gate says nothing about the code.
	const running = new Set();
	let interrupted = false;
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
		process.once(signal, () => {
			interrupted = true;
			for (const child of running) child.kill(signal);
		});
	}

	/** @param {import("./config.mjs").Stage} stage */
	async function runStage({ name, run: [command, ...args], env = {} }) {
		const started = Date.now();
		const log = createWriteStream(join(dir, `${name}.log`));
		const stageEnv = { ...outsideGit, ...env };
		const run = spawnable(command, args, { cwd: root, env: stageEnv });
		const child = spawn(run.file, run.args, { ...run.options, cwd: root, env: stageEnv, stdio: ["ignore", "pipe", "pipe"] });
		running.add(child);
		child.stdout.pipe(log, { end: false });
		child.stderr.pipe(log, { end: false });
		// Progress lines (a check's ✓ or ✗, and what the project's `progress` matches); everything else stays in the log.
		child.stdout.on("data", (chunk) => {
			for (const line of chunk.toString().split("\n")) if (/^\s*[✓✗]/.test(line) || (progress !== undefined && matches(progress, line))) say(`  ${name}: ${line.trim()}`);
		});
		let last = Date.now();
		let slept = 0;
		const noticeSleep = () => {
			const gap = Date.now() - last;
			last += gap;
			if (gap > sleepGapMs) slept += gap;
		};
		const clock = setInterval(noticeSleep, 1000);
		const code = await new Promise(/** @type {(done: (code: number) => void) => void} */ (done) => {
			child.on("error", (error) => log.write(error.message + "\n"));
			child.on("close", (exit) => done(exit ?? 1));
		});
		running.delete(child);
		clearInterval(clock);
		noticeSleep();
		await new Promise((done) => log.end(done));
		const seconds = Math.round((Date.now() - started) / 1000);
		report.stages.push({ name, code, seconds });
		await saveReport();
		say(`${code === 0 ? "✓" : "✗"} ${name} (${seconds}s)${code === 0 ? "" : `: see ${join(dir, `${name}.log`)}`}`);
		return { passed: code === 0, slept };
	}

	// A fast pass doesn't make a change done, so only the default and full gates record a verdict, and only in a Git
	// working tree: outside one the checks still run, but there's no tree for a hook to find the verdict by.
	const recorded = tier !== "fast" && inWorkTree(root);
	// The files' stamps before the tree: an edit between the two still shows as a write.
	const before = recorded ? stamps(root, config.gate) : undefined;
	const tree = recorded ? treeOf(root) : undefined;
	const project = tree === undefined ? undefined : projectTreeKey(root, tree);
	const { priorDefault, plan } = planFor(root, config.gate, tier, tree, inputs, fresh);
	// A verdict keeps a key for the stages it ran, and a full pass the key of the default stages it covered: only keys,
	// since stages' commands and environment may hold secrets. A hook counts it only while the configuration gives the
	// same stages (see verdictOf).
	const verdict = (currentInputs, passed, extra) => {
		if (project === undefined || JSON.stringify(currentInputs) !== JSON.stringify(inputs)) return;
		// A file written while the checks ran may have been read as something it isn't now, even if it's back as it was.
		if (touched(root, config.gate, before).length > 0) return;
		const key = stageKeys(root, config.gate, { create: true, inputs });
		const stages = key(tiers[tier], tier === "full" ? FULL_VERDICT : undefined);
		const covers = tier === "full" && passed && plan.coversDefault ? { coversDefault: key(tiers.default, COVERS_DEFAULT) } : {};
		updateState(root, (state) => { state.trees[verdictKey(project, tier, stages)] = { passed, tier, stages, at: Date.now(), ...extra, ...covers }; });
		return stages;
	};

	/** Run `stage`, and again while it failed with the machine asleep during it: whether it passed in the end. */
	async function settle(stage) {
		let { passed, slept } = await runStage(stage);
		while (!passed && slept > 0 && !interrupted) {
			say(`  The machine slept for ${Math.round(slept / 1000)}s during ${stage.name}, so its failure says nothing about the code. Running it again.`);
			await rename(join(dir, `${stage.name}.log`), join(dir, `${stage.name}-slept.log`));
			({ passed, slept } = await runStage(stage));
		}
		return passed;
	}

	const began = Date.now();
	/** With --json, the run's report and how it ended, as the command's result: written whole before the gate exits. */
	const result = async (ended) => {
		if (json) await printJson({ ...report, logs: dir, ...ended });
	};
	say(`Gate (${tier}). Logs: ${dir}`);
	if (tier !== "fast" && !recorded) say("Not in a Git working tree: the checks run, but no verdict is recorded for the hooks.");
	for (const items of plan.groups) {
		const group = [];
		for (const item of items) {
			const { stage } = item;
			if (item.action === "run") group.push(stage);
			else {
				report.stages.push({ name: stage.name, code: 0, seconds: 0, passedByDefault: true });
				say(`✓ ${stage.name} (the default gate passed this tree)`);
			}
		}
		if (group.length === 0) continue;
		// A group's stages all run to the end, so each has its log, and the gate fails at the first of them that failed.
		const results = await Promise.all(group.map(settle));
		if (interrupted) {
			say(`\nGate interrupted at ${group.map((stage) => stage.name).join(", ")}.`);
			await result({ interrupted: true });
			await exitWhenWritten(1);
		}
		const failed = group.find((_, i) => !results[i]);
		if (failed !== undefined) {
			const log = join(dir, `${failed.name}.log`);
			await tellHook({ passed: false, stage: failed.name, log });
			if (project !== undefined) verdict(readCacheInputs(root, config.gate).inputs, false, { stage: failed.name, log });
			say(`\nGate failed at ${failed.name}.`);
			const excerpt = failureExcerpt(log);
			if (excerpt) say(excerpt);
			await result({ failedAt: failed.name, log, excerpt });
			await exitWhenWritten(1);
		}
	}
	const current = tree === undefined ? {} : readCacheInputs(root, config.gate);
	if (current.error !== undefined) {
		report.error = current.error;
		await saveReport();
		console.error(current.error);
		await tellHook({ passed: false, error: current.error });
		await result({});
		await exitWhenWritten(1);
	}
	report.passed = true;
	report.completedAt = new Date().toISOString();
	await saveReport();
	// A file changed while the gate ran: what passed isn't what's there now, so the pass isn't recorded.
	const written = !interrupted && tree !== undefined && treeOf(root) === tree ? touched(root, config.gate, before) : [];
	if (written.length > 0) {
		const error = unrecorded(written);
		say(`\n${error}`);
		await tellHook({ passed: false, error });
	} else if (!interrupted && tree !== undefined && treeOf(root) === tree) {
		const verifiedAt = plan.reusedGroups > 0 ? priorDefault.verifiedAt ?? priorDefault.at : Date.now();
		const stages = verdict(current.inputs, true, { verifiedAt });
		if (stages !== undefined) await tellHook({ passed: true, tree, tier, stages });
	}
	say(`\nGate passed (${Math.round((Date.now() - began) / 1000)}s).`);
	await result({ seconds: Math.round((Date.now() - began) / 1000) });
}
