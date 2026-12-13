import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { load } from "../../src/core/config.mjs";
import { planGate } from "../../src/core/gate-plan.mjs";
import { treeOf, verdictOf } from "../../src/core/gate-state.mjs";

const PKG = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(import.meta.url);
const BIN = join(PKG, "bin", "marram.mjs");

test("real configuration, plans, cached verdicts and JSON reports satisfy their declarations", async () => {
	const root = mkdtempSync(join(tmpdir(), "marram-gate-contracts-"));
	try {
		execFileSync("git", ["init", "-q"], { cwd: root });
		writeFileSync(join(root, ".gitignore"), ".verify/\nmarram\nobserved.mts\n");
		writeFileSync(join(root, "broken"), "");
		writeFileSync(join(root, "marram.config.mjs"), `
			const check = { name: "check", run: ["node", "-e", ""], env: { CI: "1" } };
			const build = { name: "build", run: ["node", "-e",
				'const fs = require("node:fs"); ' +
				'if (fs.existsSync("broken")) { console.error("not ok: broken build"); process.exitCode = 1; } ' +
				'if (fs.existsSync("break-cache")) fs.mkdirSync(".stamp");'
			] };
			export default { gate: {
				tiers: { default: [check], full: [check, build] },
				progress: /not ok/, prePush: "full",
				cache: { maxAgeMs: 300_000, inputs: { runtime: true, files: [".stamp"] } },
			} };
		`);
		const loaded = await load(root);
		assert.equal(loaded.config.gate.cache.maxAgeMs, 300_000);
		const { gate } = loaded.config;
		const run = (status, ...args) => {
			const result = spawnSync(process.execPath, [BIN, "gate", ...args, "--json"], { cwd: root, encoding: "utf8" });
			assert.equal(result.status, status, result.stdout + result.stderr);
			return JSON.parse(result.stdout);
		};
		const first = run(0);
		const tree = treeOf(root);
		const defaultPass = verdictOf(root, tree, "default", gate);
		const prefixPlan = planGate(gate.tiers, "full", { defaultVerdict: defaultPass });
		const preview = run(0, "full", "--explain");
		const failed = run(1, "full");
		const failure = verdictOf(root, tree, "full", gate);
		const rejectedPlan = planGate(gate.tiers, "full", { mode: "hook", verdict: failure });
		const unconfigured = run(1, "fast");

		rmSync(join(root, "broken"));
		const passed = run(0, "full");
		const fullPass = verdictOf(root, treeOf(root), "full", gate);
		const reusedPlan = planGate(gate.tiers, "full", { mode: "hook", verdict: fullPass });
		writeFileSync(join(root, "break-cache"), "");
		const unreadable = run(1, "full", "--fresh");

		// Check the observed values as fresh TypeScript literals. Assigning the result
		// of a declared function directly would only check the declaration against itself.
		const observations = [
			["loaded", loaded, "Awaited<ReturnType<typeof load>>"],
			["prefixPlan", prefixPlan, 'Extract<GatePlan, { action: "run" }>'],
			["prefixStage", prefixPlan.groups[0][0], 'Extract<PlannedStage, { action: "skip" }>'],
			["rejectedPlan", rejectedPlan, 'Extract<GatePlan, { action: "reuse" }>'],
			["reusedPlan", reusedPlan, 'Extract<GatePlan, { action: "reuse" }>'],
			["defaultPass", defaultPass, "CachedPass"],
			["fullPass", fullPass, "CachedPass & { coversDefault: string; verifiedAt: number }"],
			["failure", failure, "CachedFailure"],
			["first", first, "Extract<GateJsonReport, { passed: true }>"],
			["passed", passed, "Extract<GateJsonReport, { passed: true }>"],
			["failed", failed, "Extract<GateJsonReport, { failedAt: string }>"],
			["unconfigured", unconfigured, "Extract<GateJsonReport, { error: string }>"],
			["unreadable", unreadable, "Extract<GateJsonReport, { error: string; logs: string }>"],
			["reusedStage", failed.stages[0], "ReusedStage"],
			["failedStage", failed.stages[1], "ExecutedStage"],
			["preview", preview, "GatePreview"],
		];
		symlinkSync(PKG, join(root, "marram"), "junction");
		const fixture = join(root, "observed.mts");
		writeFileSync(fixture, [
			'import type { load } from "./marram/src/core/config.mjs";',
			'import type { CachedFailure, CachedPass, GatePlan, PlannedStage } from "./marram/src/core/gate-plan.mjs";',
			'import type { ExecutedStage, GateJsonReport, GatePreview, ReusedStage } from "./marram/src/core/gate.mjs";',
			...observations.map(([name, value, type]) =>
				`export const ${name} = ${inspect(value, { depth: null, maxArrayLength: null, maxStringLength: null })} satisfies ${type};`),
		].join("\n"));
		const tsc = join(dirname(require.resolve("typescript/package.json")), "bin", "tsc");
		const result = spawnSync(process.execPath, [tsc, "--module", "nodenext", "--strict", "--noEmit", fixture], { cwd: root, encoding: "utf8" });
		assert.equal(result.status, 0, result.stdout + result.stderr);
	} finally {
		rmSync(root, { force: true, recursive: true });
	}
});
