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

// Generated tiers against an oracle written apart from the planner: four of this branch's defects (M02, M04, M06 and
// the interleaved-stage coverage before them) were reuse rules that hand-picked cases missed.
const random = (seed) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** What a stage does when it runs: its command and arguments, its environment and whether it runs alongside others. */
const identity = ({ run, env = {}, concurrent }) => JSON.stringify([run, Object.entries(env).sort(), concurrent === true]);
const groupsOf = (stages) => stages.reduce((found, stage) => {
	if (stage.concurrent && found.at(-1)?.[0].concurrent) found.at(-1).push(stage);
	else found.push([stage]);
	return found;
}, []);
const sameGroup = (a, b) => a?.length === b?.length && a.every((stage, i) => identity(stage) === identity(b[i]));

function generated(next) {
	const pick = (list) => list[Math.floor(next() * list.length)];
	const stageAt = (tier, i) => ({
		name: `${tier}${i}`,
		run: ["node", pick(["a", "b", "c"])],
		...(next() < 0.2 ? { env: { MODE: pick(["x", "y"]) } } : {}),
		...(next() < 0.4 ? { concurrent: true } : {}),
	});
	const defaults = Array.from({ length: Math.floor(next() * 5) }, (_, i) => stageAt("d", i));
	// Most full tiers start from the default one, some with a change in its middle, so reuse comes up often.
	const kept = next() < 0.7 ? defaults.slice(0, Math.floor(next() * (defaults.length + 1))) : [];
	const full = [...kept.map((stage, i) => ({ ...stage, name: `f${i}` })), ...Array.from({ length: Math.floor(next() * 4) }, (_, i) => stageAt("f", kept.length + i))];
	if (full.length > 0 && next() < 0.2) {
		const i = Math.floor(next() * full.length);
		full[i] = { ...full[i], concurrent: !full[i].concurrent };
	}
	return { default: defaults, full: full.length > 0 ? full : [stageAt("f", 0)] };
}

/** Each generated full-tier plan, with what's needed to judge it and the case as text for a failure's second line. */
function* fullPlans(seed, count) {
	const next = random(seed);
	for (let run = 0; run < count; run++) {
		const tiers = generated(next);
		const passed = next() < 0.8;
		const fresh = next() < 0.15;
		const plan = planGate(tiers, "full", { defaultVerdict: { passed }, fresh });
		const defaults = groupsOf(tiers.default);
		const expected = groupsOf(tiers.full);
		let leading = 0;
		while (leading < defaults.length && sameGroup(expected[leading], defaults[leading])) leading++;
		const skipped = plan.groups.map((group) => group.some(({ action }) => action === "skip"));
		yield { tiers, plan, defaults, expected, leading, skipped, allowed: passed && !fresh, context: JSON.stringify({ run, tiers, passed, fresh }) };
	}
}
// A failure's first line is the claim, which a probe names; the generated case follows it.
const claim = (text, context) => `${text}\n${context}`;

test("generated tiers: a full gate skips only whole leading groups that a passing default gate ran the same way", () => {
	for (const { tiers, plan, defaults, expected, skipped, allowed, context } of fullPlans(0x6a7e, 3000)) {
		assert.deepEqual(plan.groups.flat().map(({ stage }) => stage), tiers.full, claim("the plan doesn't list each full stage once, in order", context));
		assert.deepEqual(plan.groups.map((group) => group.length), expected.map((group) => group.length), claim("the plan groups stages differently from how they run", context));
		assert.deepEqual(plan.groups.flat().map(({ occurrence }) => occurrence), tiers.full.map((_, i) => i + 1), claim("occurrences aren't numbered 1 to n", context));
		for (const group of plan.groups) {
			// Skipping part of a group would run the rest without the stages that ran beside them.
			assert.equal(new Set(group.map(({ action }) => action)).size, 1, claim("a group is split between run and skip", context));
			for (const item of group) assert.equal(item.action === "skip", item.reason === "default-pass", claim("a skip isn't explained by the default pass", context));
		}
		const reused = skipped.filter(Boolean).length;
		if (!allowed) assert.equal(reused, 0, claim("a full gate skipped a group without a passing default gate to reuse", context));
		assert.deepEqual(skipped, skipped.map((_, i) => i < reused), claim("a full gate skipped a group after one that runs", context));
		for (let i = 0; i < reused; i++) assert.ok(sameGroup(expected[i], defaults[i]), claim("a full gate skipped a group the default gate didn't run at that place", context));
	}
});

test("generated tiers: a full gate skips every leading group a passing default gate ran the same way", () => {
	for (const { plan, defaults, leading, skipped, allowed, context } of fullPlans(0x6a7e, 3000)) {
		const reused = allowed ? leading : 0;
		assert.equal(skipped.filter(Boolean).length, reused, claim("a full gate reran a group the passing default gate already ran there", context));
		assert.equal(plan.reusedGroups, reused, claim("reusedGroups doesn't count the skipped groups", context));
		assert.equal(plan.coversDefault, defaults.length > 0 && leading === defaults.length, claim("coversDefault doesn't say whether full starts with every default group", context));
	}
});

test("generated tiers: a hook reuses a verdict on every stage, or plans what the gate it starts will run", () => {
	const next = random(0x400c);
	for (let run = 0; run < 500; run++) {
		const tiers = generated(next);
		for (const tier of ["default", "full"]) {
			if (tiers[tier].length === 0) continue;
			const verdict = next() < 0.5 ? undefined : { passed: next() < 0.5 };
			const defaultVerdict = { passed: next() < 0.5 };
			const context = JSON.stringify({ run, tier, tiers, verdict, defaultVerdict });
			const plan = planGate(tiers, tier, { mode: "hook", verdict, defaultVerdict });
			const actions = plan.groups.flat().map(({ action }) => action);
			assert.equal(plan.action, verdict ? "reuse" : "run", context);
			if (verdict) assert.deepEqual(new Set(actions), new Set(["skip"]), context);
			else assert.deepEqual(actions, planGate(tiers, tier, { defaultVerdict }).groups.flat().map(({ action }) => action), context);
		}
	}
});
