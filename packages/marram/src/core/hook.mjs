// Runs the gate where work is declared done, so nothing finishes or ships while it's red. Usage:
//   marram hook pre-push      git's pre-push hook: what's pushed must have passed `gate.prePush`, the default gate
//                           unless that names "full".
//   marram hook claude-turn   Claude Code's UserPromptSubmit: notes the code a turn starts from.
//   marram hook claude-stop   Claude Code's Stop: a turn that changed code ends only once the gate passes, sent back at
//                           most 3 times a turn.
//   marram hook finish        An agent's own done-check: a failure exits 1 with what failed, so the
//                           agent is sent back as many times as its hook allows.
// Code the gate passed isn't checked again, and a failure is reused for 15 minutes; see gate-state.mjs.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FULL_VERDICT, git, inWorkTree, readCacheInputs, stageKeys, treeOf, updateState, verdictOf, readState } from "./gate-state.mjs";
import { enforcementProblem } from "./config.mjs";
import { planGate } from "./gate-plan.mjs";
import { failureExcerpt } from "./failure-excerpt.mjs";
import { exitWhenWritten } from "./json-output.mjs";

const MAX_SENT_BACK = 3;
const MARRAM = join(import.meta.dirname, "..", "..", "bin", "marram.mjs");
const stdin = () => readFileSync(0, "utf8");

function hookPlan(root, config, tree, tier, inputs) {
	const verdict = verdictOf(root, tree, tier, config.gate, { inputs });
	return planGate(config.gate?.tiers, tier, { mode: "hook", verdict });
}

/**
 * Reuse a current verdict or wait for our own gate's result. Check that the child's pass still describes the requested
 * tree and inputs. `show` sends gate progress to the terminal.
 */
async function judge(root, config, tree, show, tier = "default") {
	const error = enforcementProblem(config.gate, tier);
	if (error !== undefined) return { passed: false, error };
	const { inputs, error: unreadable } = readCacheInputs(root, config.gate);
	if (unreadable !== undefined) return { passed: false, error: unreadable };
	const plan = hookPlan(root, config, tree, tier, inputs);
	if (plan.action === "reuse") return { ...plan.verdict, reused: true };
	const gate = spawn(process.execPath, [MARRAM, "gate", ...(tier === "default" ? [] : [tier])], {
		cwd: root, stdio: ["ignore", show ? "inherit" : "ignore", "inherit", "ipc"],
	});
	let result;
	gate.on("message", (message) => {
		if (message?.type === "marram-gate") result = message.verdict;
	});
	// A hook that's killed (its timeout) passes it on, so the gate can stop what it started.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => gate.kill(signal));
	const code = await new Promise((done) => {
		gate.once("error", () => done(null));
		gate.once("close", done);
	});
	// Only the child we invoked can confirm the result of its run. A stale pass in
	// the shared cache cannot satisfy it, and immediate expiry cannot reject it.
	if (code !== 0) return result?.passed === false ? result : { passed: false };
	if (!result?.passed || result.tree !== tree || result.tier !== tier) return { passed: false, ...(result?.error === undefined ? {} : { error: result.error }) };
	const current = readCacheInputs(root, config.gate);
	if (current.error !== undefined) return { passed: false, error: current.error };
	if (treeOf(root) !== tree || JSON.stringify(current.inputs) !== JSON.stringify(inputs)) {
		return { passed: false };
	}
	const key = stageKeys(root, config.gate, { inputs });
	const stages = key(config.gate?.tiers?.[tier], tier === "full" ? FULL_VERDICT : undefined);
	return { passed: stages !== undefined && stages === result.stages };
}

/** What an agent is told when the gate fails: where it failed, and the end of that stage's log. */
function failure(verdict) {
	if (verdict.error !== undefined) return verdict.error;
	if (verdict.stage === undefined) return "The gate didn't record a pass: it couldn't run, or files changed while it ran. Run `marram gate` and fix what it reports.";
	const tail = failureExcerpt(verdict.log);
	return [
		`The gate failed at ${verdict.stage}${verdict.reused ? " (the verdict on this exact code, from a run in the last 15 minutes)" : ""}, so this isn't done.`,
		"Fix the cause, not the check, then finish again. `marram gate` reruns it.",
		`Log: ${verdict.log}`,
		...(tail === "" ? [] : ["", tail]),
	].join("\n");
}

async function prePush(root, config) {
	const tier = config.gate?.prePush ?? "default";
	if (tier !== "default" && tier !== "full") {
		console.error(`gate.prePush is "${tier}": a push can require the default gate or the full one.`);
		await exitWhenWritten(1);
	}
	// stdin: one line per ref pushed, "<local ref> <local sha> <remote ref> <remote sha>".
	for (const line of stdin().split("\n").filter(Boolean)) {
		const [ref, sha] = line.split(" ");
		if (/^0+$/.test(sha)) continue; // a deletion
		const problem = enforcementProblem(config.gate, tier);
		if (problem !== undefined) {
			console.error(problem);
			await exitWhenWritten(1);
		}
		const { inputs, error } = readCacheInputs(root, config.gate);
		if (error !== undefined) {
			console.error(error);
			await exitWhenWritten(1);
		}
		let tree;
		try {
			tree = git(root, ["rev-parse", "--verify", "--quiet", `${sha}^{tree}`]);
		} catch {
			console.error(`${ref} is commit ${sha}, which git can't read here (a shallow or damaged clone?), so it can't be gated. Fetch it or push with \`--no-verify\` to skip the gate.`);
			await exitWhenWritten(1);
		}
		if (hookPlan(root, config, tree, tier, inputs).verdict?.passed) continue;
		if (treeOf(root) !== tree) {
			console.error(`${ref} hasn't passed the ${tier} gate, and the working tree isn't that commit, so it can't be checked here.\nCommit or stash your changes, check it out and push again (or \`git push --no-verify\` to skip the gate).`);
			await exitWhenWritten(1);
		}
		console.error(`Gating ${ref} (the ${tier} gate) before it's pushed (\`git push --no-verify\` skips this).`);
		const verdict = await judge(root, config, tree, true, tier);
		if (!verdict.passed) {
			console.error(failure(verdict));
			await exitWhenWritten(1);
		}
	}
}

function claudeTurn(root) {
	const { session_id: session } = JSON.parse(stdin());
	const tree = treeOf(root);
	updateState(root, (state) => { state.sessions[session] = { start: tree, sentBack: 0, at: Date.now() }; });
}

async function claudeStop(root, config) {
	const { session_id: session } = JSON.parse(stdin());
	const tree = treeOf(root);
	const turn = readState(root).sessions[session];
	// A turn that changed no code (a question, a plan) ends without the gate.
	if (turn?.start === tree) await exitWhenWritten(0);
	const verdict = await judge(root, config, tree, false);
	if (verdict.passed) await exitWhenWritten(0);
	// Counted under the lock, from the state as it is now: the gate may have run for minutes since `turn` was read.
	const sendBack = updateState(root, (state) => {
		const now = state.sessions[session];
		if ((now?.sentBack ?? 0) >= MAX_SENT_BACK) return false;
		state.sessions[session] = { start: now?.start, sentBack: (now?.sentBack ?? 0) + 1, at: Date.now() };
		return true;
	});
	if (!sendBack) {
		// Let the turn end so a person can look; say so rather than end quietly.
		const why = verdict.error ?? `at ${verdict.stage ?? "an unknown stage"}: ${verdict.log ?? "run marram gate"}`;
		console.log(JSON.stringify({ systemMessage: `The gate is still red after ${MAX_SENT_BACK} tries ${why}` }));
		await exitWhenWritten(0);
	}
	console.error(failure(verdict));
	await exitWhenWritten(2);
}

async function finish(root, config) {
	const verdict = await judge(root, config, treeOf(root), false);
	if (!verdict.passed) {
		console.log(failure(verdict));
		await exitWhenWritten(1);
	}
}

const modes = { "pre-push": prePush, "claude-turn": claudeTurn, "claude-stop": claudeStop, finish };

/**
 * The exit code with which `mode` stops what it guards. git and an agent's done-check stop on any failure, but Claude
 * Code's Stop hook stops the turn from ending only on 2: on 1 it shows the error and lets the turn end, so a hook that
 * crashed would let unchecked work through. claude-turn guards nothing, and 2 would drop the user's prompt.
 */
export const blockingExit = (mode) => (mode === "claude-stop" ? 2 : 1);

export async function hook(root, config, [mode]) {
	if (!(mode in modes)) {
		console.error(`Usage: marram hook ${Object.keys(modes).join(" | ")}`);
		await exitWhenWritten(1);
	}
	// Every mode judges or notes a working tree; without one, a guarding mode blocks (blockingExit) and says why.
	if (!inWorkTree(root)) {
		console.error(`marram hook ${mode} needs a Git working tree, and ${root} isn't in one: \`git init\` it, or remove the hook.`);
		await exitWhenWritten(blockingExit(mode));
	}
	await modes[mode](root, config);
}
