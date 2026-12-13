// What Marram's own gate runs. Tally, the example, is a second project on these packages: its gate is part of this one.
const npm = (name, ...args) => ({ name, run: ["npm", ...args] });
// The package's TypeScript is compiled first: Tally, like any project on it, imports what it publishes. What reads it
// then runs together.
const together = (stage) => ({ ...stage, concurrent: true });
const fast = [
	npm("build", "run", "build", "-w", "@raresportan/marram"),
	...[npm("typecheck", "run", "typecheck"), npm("unit", "test"), { name: "independent", run: ["node", "scripts/independent.mjs"] }, { name: "rules", run: ["node", "scripts/rules.mjs"] },
		// The setup as marram doctor reads it, each probe's patch included: an edit that stops one applying is found
		// before a push, not in CI's full gate.
		{ name: "doctor", run: ["node", "packages/marram/bin/marram.mjs", "doctor"] }].map(together),
];
const tally = (tier) => ({ name: "tally", run: ["npm", "run", tier, "-w", "tally"] });
// The TLA+ models (models/), checked over every interleaving: seconds, so not in the fast tier.
const models = together({ name: "models", run: ["node", "scripts/models.mjs"] });

export default {
	gate: {
		logs: ".verify",
		tiers: { fast: [...fast, tally("gate:fast")], default: [...fast, models, tally("gate")], full: [...fast, models, tally("gate:full"), npm("probes", "run", "probes")] },
	},
	// Known defects each guard was built to catch, put back one at a time in a copy of the working tree (marram probe).
	probes: {
		link: ["node_modules"],
		setup: ["npm", "run", "build", "-w", "@raresportan/marram", "-w", "tally"],
		// Tally's build and journeys can take minutes on a cold CI machine.
		timeoutMs: Number(process.env.PROBE_TIMEOUT_MS) || 300_000,
		faults: [
			{
				name: "an empty tier cannot pass the gate",
				patch: "probes/empty-enforcement-tier.patch",
				test: { file: "packages/marram/test/core/setup.test.mjs", name: "an empty default tier cannot pass the gate", assertion: "an empty gate returned success" },
			},
			{
				name: "a repeated full stage still runs after an input changes",
				patch: "probes/duplicate-stage-reuse.patch",
				test: { file: "packages/marram/test/core/hook.test.mjs", name: "a full gate runs a repeated check after an intervening stage changes its input", assertion: "full gate skipped the repeated check" },
			},
			{
				name: "a full gate skips only the default groups it starts with",
				patch: "probes/scattered-default-reuse.patch",
				test: { file: "packages/marram/test/core/gate-plan.test.mjs", name: "generated tiers: a full gate skips only whole leading groups that a passing default gate ran the same way", assertion: "a full gate skipped a group the default gate didn't run at that place" },
			},
			{
				name: "an edit undone while the gate runs cannot pass it",
				patch: "probes/unseen-undone-edit.patch",
				test: { file: "packages/marram/test/core/hook.test.mjs", name: "a pass on files written while the gate ran isn't recorded, though they're back as they were", assertion: "finish accepted a pass on a file written while the gate ran" },
			},
			{
				name: "a probe whose patch no longer applies is found before a push",
				patch: "probes/unchecked-stale-patch.patch",
				test: { file: "packages/marram/test/core/setup.test.mjs", name: "doctor names each problem in the setup, with what to do about it", assertion: "✗ probe \"stale\": probes/stale.patch no longer applies (error: patch failed: value.txt:1), so the probe can't run: make the same fault in the current code and write the patch again" },
			},
			{
				name: "a failed hook gate cannot borrow a stale pass",
				patch: "probes/stale-hook-pass.patch",
				test: { file: "packages/marram/test/core/hook.test.mjs", name: "a gate that restores an ignored input cannot borrow an older pass for either hook", assertion: "finish accepted a failed stage after an input changed" },
			},
			{
				name: "nested projects must run their own gate",
				patch: "probes/nested-project-verdict.patch",
				test: { file: "packages/marram/test/core/hook.test.mjs", name: "a nested project's full pass cannot satisfy the root project's finish hook", assertion: "finish must run the root project's stage" },
			},
			{
				name: "an IPC operation requires a host handler",
				patch: "probes/missing-ipc-handler.patch",
				cwd: "examples/tally",
				run: ["npm", "run", "typecheck"],
				expect: /error TS2345:[\s\S]*Property 'increment' is missing/,
			},
			{
				name: "the counting journey must observe persistence after restart",
				patch: "probes/uncalled-restart-check.patch",
				cwd: "examples/tally",
				run: ["npm", "run", "verify"],
				expect: /expected counts › "The count survives a restart"\. Passed checks: It starts at zero, One click counts one/,
			},
		],
	},
	// Review fixes here are numbered R01, R02…: the default subjects pattern, which looks for "review findings" and the
	// like, doesn't see them, so they'd go in without a class or rung.
	review: { classes: "docs/mistake-classes.md", subjects: /^R\d+ / },
};
