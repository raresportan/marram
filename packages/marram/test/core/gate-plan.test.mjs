import assert from "node:assert/strict";
import { test } from "node:test";
import { planGate } from "../../src/core/gate-plan.mjs";

const stage = (name, command = name, concurrent = false) => ({ name, run: ["node", command], concurrent });
const check = stage("check");
const recheck = stage("recheck", "check");
const change = stage("change");
const parallel = (item) => ({ ...item, concurrent: true });

test("the gate plan assigns reuse to ordered occurrences in matching leading groups", () => {
	for (const { defaultTier, full, skipped, covers, fresh } of [
		{ defaultTier: [check], full: [check, change, recheck], skipped: ["check"], covers: true },
		{ defaultTier: [check, change], full: [check, recheck, change], skipped: ["check"], covers: false },
		{ defaultTier: [check], full: [change, check], skipped: [], covers: false },
		{ defaultTier: [parallel(check), parallel(recheck)], full: [parallel(check), parallel(recheck), change], skipped: ["check", "recheck"], covers: true },
		{ defaultTier: [parallel(check), parallel(recheck)], full: [parallel(check), parallel(recheck), parallel(change)], skipped: [], covers: false },
		{ defaultTier: [check], full: [check], fresh: true, skipped: [], covers: true },
	]) {
		const plan = planGate({ default: defaultTier, full }, "full", { defaultVerdict: { passed: true }, fresh });
		const stages = plan.groups.flat();
		assert.equal(plan.coversDefault, covers);
		assert.deepEqual(stages.map(({ occurrence }) => occurrence), stages.map((_, index) => index + 1));
		assert.deepEqual(stages.filter(({ reason }) => reason === "default-pass").map(({ stage: { name } }) => name), skipped);
	}
});

test("an explicit gate runs despite its own verdict, while a hook may use it", () => {
	const tiers = { default: [check] };
	for (const passed of [true, false]) {
		const verdict = { passed };
		const explicit = planGate(tiers, "default", { verdict });
		assert.equal(explicit.action, "run");
		assert.equal(explicit.groups[0][0].action, "run");
		const hook = planGate(tiers, "default", { mode: "hook", verdict });
		assert.equal(hook.action, "reuse");
		assert.equal(hook.groups[0][0].action, "skip");
		assert.equal(hook.reason, passed ? "cached-pass" : "cached-failure");
	}
});
