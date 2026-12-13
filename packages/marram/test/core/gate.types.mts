import { planGate } from "../../src/core/gate-plan.mjs";
import type { CachedVerdict, GatePlan } from "../../src/core/gate-plan.mjs";
import type { GateJsonReport, StageReport } from "../../src/core/gate.mjs";

export function summarize(report: GateJsonReport): string | number | undefined {
	if (report.passed) return report.seconds;
	if (report.failedAt !== undefined) return report.log.toUpperCase();
	if (report.interrupted) return report.logs;
	return report.error;
}

export function code(stage: StageReport) {
	if (stage.passedByDefault) {
		const reused: 0 = stage.code;
		return reused;
	}
	return stage.code;
}

export function cachedFailure(verdict: CachedVerdict) {
	if (!verdict.passed) return verdict.log.toUpperCase();
	// @ts-expect-error A passing cache entry cannot carry a failure log.
	return verdict.log.toUpperCase();
}

const known = { at: 1, passed: true, tier: "default", stages: "key" } satisfies CachedVerdict;
const plan: GatePlan = planGate({ default: [{ name: "test", run: ["npm", "test"] }] }, "default", { mode: "hook", verdict: known });
if (plan.action === "reuse") plan.verdict.at;

// @ts-expect-error A reused stage is always a pass with zero elapsed time.
const failedReuse: StageReport = { name: "broken", code: 1, seconds: 1, passedByDefault: true };
// @ts-expect-error A stage failure report requires a log and excerpt.
const missingLog: GateJsonReport = { passed: false, tier: "fast", failedAt: "test", stages: [], logs: "logs", startedAt: "now" };
