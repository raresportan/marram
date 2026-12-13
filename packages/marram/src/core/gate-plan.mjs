import { STAGE_FIELDS } from "./config.mjs";

/**
 * Stage identity uses the fields that can affect execution. Names only label reports and logs.
 * @param {import("./config.mjs").Stage} stage
 */
export const stageText = (stage) => JSON.stringify(Object.entries(STAGE_FIELDS).flatMap(([field, { key }]) => (typeof key === "function" ? key(stage[field]) : [])));

/**
 * Consecutive stages marked concurrent execute together. Each other stage has its own group.
 * @param {readonly import("./config.mjs").Stage[]} stages
 */
export function groups(stages) {
	const found = [];
	for (const stage of stages) {
		if (stage.concurrent === true && found.at(-1)?.[0].concurrent === true) found.at(-1).push(stage);
		else found.push([stage]);
	}
	return found;
}

function commonLeadingGroups(defaults, full) {
	let count = 0;
	for (const expected of defaults) {
		const actual = full[count];
		if (actual?.length !== expected.length || !actual.every((stage, i) => stageText(stage) === stageText(expected[i]))) break;
		count++;
	}
	return count;
}

/**
 * Plan a gate or hook using the configuration and the current verdicts supplied by the caller.
 * @param {import("./config.mjs").Tiers | undefined} tiers
 * @param {import("./config.mjs").Tier} tier
 * @param {import("./gate-plan.mjs").PlanOptions} options
 * @returns {import("./gate-plan.mjs").GatePlan}
 */
export function planGate(tiers, tier, { mode = "explicit", fresh = false, verdict, defaultVerdict } = {}) {
	const selected = groups(tiers?.[tier] ?? []);
	const defaults = tier === "full" ? groups(tiers?.default ?? []) : [];
	const leading = commonLeadingGroups(defaults, selected);
	const known = mode === "hook" ? verdict : undefined;
	const coversDefault = defaults.length > 0 && leading === defaults.length;
	const reusedGroups = !fresh && known === undefined && defaultVerdict?.passed === true ? leading : 0;
	let reason = fresh ? "fresh" : "requested";
	if (!fresh && defaults.length > 0) reason = defaultVerdict?.passed ? "outside-default-prefix" : "cache-miss";
	if (mode === "hook") reason = known ? (known.passed ? "cached-pass" : "cached-failure") : "cache-miss";
	let occurrence = 0;
	const planned = selected.map((items, index) => items.map((stage) => {
		const reused = index < reusedGroups;
		return {
			stage, occurrence: ++occurrence, group: index + 1,
			action: known || reused ? "skip" : "run",
			reason: reused ? "default-pass" : reason,
		};
	}));
	return { action: known ? "reuse" : "run", reason, verdict: known, coversDefault, reusedGroups, groups: planned };
}

const FAILURE_TTL_MS = 15 * 60 * 1000;

/** Prefer a current direct verdict, then a current covering pass. */
export function selectVerdict(direct, covering, { now, maxAgeMs }) {
	const current = (verdict) => {
		if (!verdict.passed) return now - verdict.at < FAILURE_TTL_MS;
		if (maxAgeMs === undefined) return true;
		// Older full verdicts did not record the age of the checks they reused.
		const at = verdict.verifiedAt ?? (verdict.tier === "full" ? undefined : verdict.at);
		return at !== undefined && now - at < maxAgeMs;
	};
	return direct && current(direct) ? direct : covering.find(current);
}
