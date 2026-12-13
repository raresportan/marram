// The pre-push hook against the gate a project asks of a push (`gate.prePush`), reusing what a gate already passed.
// Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { projectTreeKey, stageKeys, updateState, verdictKey } from "../../src/core/gate-state.mjs";

const BIN = fileURLToPath(new URL("../../bin/marram.mjs", import.meta.url));

/** A stage that notes its run in an ignored file, then exits with `code`. */
const stage = (name, { code = 0, env } = {}) => ({ name, run: ["node", "-e", `require("fs").appendFileSync("runs", ${JSON.stringify(name)}); process.exit(${code})`], ...(env ? { env } : {}) });

/** A repository whose default gate runs stage "d" and full gate "d" then "f", unless `tiers` says otherwise. */
function project({ prePush, tiers = { fast: [], default: [stage("d")], full: [stage("d"), stage("f")] } } = {}) {
	const root = mkdtempSync(join(tmpdir(), "marram-hook-"));
	const configure = (tiers) => writeFileSync(join(root, "marram.config.mjs"), `export default ${JSON.stringify({ gate: { logs: "logs", tiers, ...(prePush === undefined ? {} : { prePush }) } })};`);
	configure(tiers);
	writeFileSync(join(root, ".gitignore"), "logs/\nruns\nmarker\n.toolchain*\n");
	const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	git("init", "-q");
	const commit = (content) => {
		writeFileSync(join(root, "code.txt"), content);
		git("add", "-A");
		git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", content);
		return git("rev-parse", "HEAD");
	};
	const marram = (args, input = "") => spawnSync("node", [BIN, ...args], { cwd: root, input, encoding: "utf8" });
	return {
		root,
		configure,
		commit,
		runs: () => (existsSync(join(root, "runs")) ? readFileSync(join(root, "runs"), "utf8") : ""),
		push: (sha) => marram(["hook", "pre-push"], `refs/heads/main ${sha} refs/heads/main ${"0".repeat(40)}\n`),
		gate: (...tier) => marram(["gate", ...tier]),
		finish: () => marram(["hook", "finish"]),
		remove: () => rmSync(root, { recursive: true, force: true }),
	};
}

test("the documented Claude hooks skip unchanged turns, retry failures, and allow a corrected tree", () => {
	const source = new URL("../../../../docs/agents/claude-code.md", import.meta.url);
	const { hooks } = JSON.parse(readFileSync(source, "utf8").match(/```json\n([\s\S]*?)\n```/)[1]);
	const repo = project({ tiers: { default: [{
		name: "message",
		run: ["node", "-e", `if (require("node:fs").readFileSync("code.txt", "utf8") === "broken") {
			console.error("not ok: fix the message"); process.exitCode = 1;
		}`],
	}] } });
	try {
		const modules = join(repo.root, "node_modules", "@raresportan");
		mkdirSync(modules, { recursive: true });
		symlinkSync(fileURLToPath(new URL("../..", import.meta.url)), join(modules, "marram"), "junction");
		writeFileSync(join(repo.root, ".gitignore"), "logs/\nnode_modules/\n");
		repo.commit("initial");
		const call = (event, details = {}) => {
			const [{ type, command, args }] = hooks[event][0].hooks;
			assert.equal(type, "command");
			return spawnSync(command, args.map((arg) => arg.replace("${CLAUDE_PROJECT_DIR}", repo.root)), {
				cwd: repo.root, encoding: "utf8",
				input: JSON.stringify({ session_id: "fixture", cwd: repo.root, hook_event_name: event, ...details }),
			});
		};
		assert.equal(call("UserPromptSubmit").status, 0);
		assert.equal(call("Stop", { stop_hook_active: false }).status, 0);
		assert.equal(existsSync(join(repo.root, "logs")), false);
		writeFileSync(join(repo.root, "code.txt"), "broken");
		for (let attempt = 0; attempt < 3; attempt++) {
			const red = call("Stop", { stop_hook_active: attempt > 0 });
			assert.equal(red.status, 2, red.stderr);
			assert.match(red.stderr, /not ok: fix the message/);
		}
		const exhausted = call("Stop", { stop_hook_active: true });
		assert.equal(exhausted.status, 0);
		assert.match(JSON.parse(exhausted.stdout).systemMessage, /still red after 3 tries at message/);
		assert.equal(readdirSync(join(repo.root, "logs")).length, 1, "the failed tree was checked once");
		writeFileSync(join(repo.root, "code.txt"), "fixed");
		const green = call("Stop", { stop_hook_active: true });
		assert.equal(green.status, 0, green.stderr);
		assert.equal(green.stdout, "");
		assert.equal(readdirSync(join(repo.root, "logs")).length, 2, "the corrected tree was checked");
	} finally {
		repo.remove();
	}
});

test("a push the project asks the full gate of runs it, once", () => {
	const repo = project({ prePush: "full" });
	try {
		const sha = repo.commit("one");
		const first = repo.push(sha);
		assert.equal(first.status, 0, first.stderr);
		assert.equal(repo.runs(), "df");
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "df", "the full pass is reused");
	} finally {
		repo.remove();
	}
});

test("a default pass doesn't do for a push that needs the full gate, whose run skips the default stages it passed", () => {
	const repo = project({ prePush: "full" });
	try {
		const sha = repo.commit("one");
		assert.equal(repo.gate().status, 0);
		assert.equal(repo.runs(), "d");
		const pushed = repo.push(sha);
		assert.equal(pushed.status, 0, pushed.stderr);
		assert.equal(repo.runs(), "df", "the full gate runs only what the default one didn't");
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "df", "and its pass is reused");
	} finally {
		repo.remove();
	}
});

test("a full gate skips the default stages only on the tree the default gate passed, and --fresh runs them anyway", () => {
	const repo = project();
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const full = repo.gate("full");
		assert.equal(full.status, 0, full.stderr);
		assert.match(full.stdout, /✓ d \(the default gate passed this tree\)/);
		assert.equal(repo.runs(), "df");
		const report = JSON.parse(readFileSync(join(/Logs: (.+)/.exec(full.stdout)[1], "report.json"), "utf8"));
		assert.deepEqual(report.stages.map(({ name, passedByDefault }) => [name, passedByDefault === true]), [["d", true], ["f", false]]);
		assert.equal(repo.gate("full", "--fresh").status, 0);
		assert.equal(repo.runs(), "dfdf", "--fresh runs every stage");
		repo.commit("two");
		assert.equal(repo.gate("full").status, 0);
		assert.equal(repo.runs(), "dfdfdf", "a tree the default gate didn't pass runs them");
	} finally {
		repo.remove();
	}
});

test("gate explain previews execution and hook reuse without running or writing anything", () => {
	const d = { ...stage("d", { env: { TOKEN: "secret-environment" } }) };
	d.run = [...d.run, "secret-command-argument"];
	const repo = project({ prePush: "full", tiers: { default: [d], full: [d, stage("f")] } });
	try {
		repo.commit("one");
		writeFileSync(join(repo.root, "dirty.txt"), "not staged");
		const gitDir = join(repo.root, ".git");
		const snapshot = () => readdirSync(gitDir, { recursive: true }).sort();
		const before = snapshot();
		const missing = repo.gate("full", "--explain", "--json");
		assert.equal(missing.status, 0, missing.stderr);
		assert.equal(JSON.parse(missing.stdout).push.reason, "cache-miss");
		assert.equal(repo.runs(), "");
		assert.equal(existsSync(join(repo.root, "logs")), false);
		assert.deepEqual(snapshot(), before);
		assert.equal(repo.gate().status, 0);

		const statePath = join(gitDir, "marram-gate.json");
		const state = readFileSync(statePath, "utf8");
		const logs = readdirSync(join(repo.root, "logs"));
		const normal = JSON.parse(repo.gate("--explain", "--json").stdout);
		assert.equal(normal.stages[0].action, "run");
		assert.equal(normal.finish.action, "reuse");
		const text = repo.gate("full", "--explain");
		assert.match(text.stdout, /Push requires full/);
		assert.match(text.stdout, /skip d.*default/);
		const result = repo.gate("full", "--explain", "--json");
		assert.equal(result.status, 0, result.stderr);
		assert.doesNotMatch(result.stdout + result.stderr, /secret-environment|secret-command-argument/);
		const preview = JSON.parse(result.stdout);
		assert.equal(preview.tier, "full");
		assert.deepEqual(preview.stages.map(({ name, action, group }) => [name, action, group]), [["d", "skip", 1], ["f", "run", 2]]);
		assert.deepEqual(JSON.parse(repo.gate("full", "--fresh", "--explain", "--json").stdout).stages.map(({ action }) => action), ["run", "run"]);
		assert.equal(repo.runs(), "d");
		assert.equal(readFileSync(statePath, "utf8"), state);
		assert.deepEqual(readdirSync(join(repo.root, "logs")), logs);

		const actual = JSON.parse(repo.gate("full", "--json").stdout);
		assert.deepEqual(actual.stages.map(({ name, passedByDefault }) => [name, passedByDefault ? "skip" : "run"]), preview.stages.map(({ name, action }) => [name, action]));
		const covered = JSON.parse(repo.gate("full", "--explain", "--json").stdout);
		assert.equal(covered.push.action, "reuse");
		assert.equal(covered.stages[1].action, "run");
	} finally {
		repo.remove();
	}
});

test("a full gate runs the default stages after a default pass with other stages, or after a default failure", () => {
	const repo = project({ tiers: { fast: [], default: [stage("d")], full: [stage("d"), stage("f")] } });
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		repo.configure({ fast: [], default: [stage("d", { env: { CHANGED: "1" } })], full: [stage("d", { env: { CHANGED: "1" } }), stage("f")] });
		assert.equal(repo.gate("full").status, 0);
		assert.equal(repo.runs(), "ddf", "the pass was for stages the configuration no longer gives");
		repo.commit("two");
		repo.configure({ fast: [], default: [stage("d", { code: 1 })], full: [stage("d", { code: 1 }), stage("f")] });
		assert.equal(repo.gate().status, 1);
		assert.equal(repo.gate("full").status, 1);
		assert.equal(repo.runs(), "ddfdd", "a failed default gate is run again, not skipped");
	} finally {
		repo.remove();
	}
});

const checkMarker = {
	name: "check",
	run: ["node", "-e", 'process.exit(require("node:fs").existsSync("marker") ? 1 : 0)'],
};
const makeMarker = {
	name: "change",
	run: ["node", "-e", 'require("node:fs").writeFileSync("marker", "")'],
};
const recheck = { ...checkMarker, name: "recheck" };

test("a full gate runs a repeated check after an intervening stage changes its input", () => {
	const repo = project({ tiers: { default: [checkMarker], full: [checkMarker, makeMarker, recheck] } });
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const fresh = repo.gate("full", "--fresh", "--json");
		assert.equal(fresh.status, 1, fresh.stderr);
		assert.equal(JSON.parse(fresh.stdout).failedAt, "recheck");
		rmSync(join(repo.root, "marker"));
		const reused = repo.gate("full", "--json");
		assert.equal(reused.status, 1, "full gate skipped the repeated check");
		const report = JSON.parse(reused.stdout);
		assert.equal(report.failedAt, "recheck");
		assert.deepEqual(report.stages.filter((stage) => stage.passedByDefault), [{ name: "check", code: 0, seconds: 0, passedByDefault: true }]);
	} finally {
		repo.remove();
	}
});

test("a full gate reuses matching occurrences in a concurrent group once", () => {
	const parallel = (item) => ({ ...item, concurrent: true });
	const first = parallel(checkMarker);
	const second = parallel({ ...checkMarker, name: "check_again" });
	const repo = project({
		tiers: { default: [first, second], full: [first, second, makeMarker, parallel(recheck), parallel(stage("other"))] },
	});
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const reused = repo.gate("full", "--json");
		assert.equal(reused.status, 1, reused.stderr);
		const report = JSON.parse(reused.stdout);
		assert.equal(report.failedAt, "recheck");
		assert.deepEqual(report.stages.filter((stage) => stage.passedByDefault).map((stage) => stage.name), ["check", "check_again"]);
	} finally {
		repo.remove();
	}
});

test("full reuse stops at the first changed group, including an inserted setup step", () => {
	const ready = stage("ready");
	const repo = project({ tiers: { default: [ready, checkMarker], full: [ready, makeMarker, checkMarker] } });
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const full = repo.gate("full", "--json");
		assert.equal(full.status, 1, "full must run a check after a changed group");
		const report = JSON.parse(full.stdout);
		assert.equal(report.failedAt, "check");
		assert.deepEqual(report.stages.filter((stage) => stage.passedByDefault).map((stage) => stage.name), ["ready"]);
		rmSync(join(repo.root, "marker"));
		const fresh = repo.gate("full", "--fresh", "--json");
		assert.equal(fresh.status, 1);
		assert.equal(JSON.parse(fresh.stdout).failedAt, "check");
		assert.equal(JSON.parse(fresh.stdout).stages.some((stage) => stage.passedByDefault), false);
	} finally {
		repo.remove();
	}
});

test("matching leading groups can be reused before reordered or differently grouped checks", () => {
	const first = stage("first");
	const parallel = (item) => ({ ...item, concurrent: true });
	const [a, b, extra] = [stage("a"), stage("b"), stage("extra")].map(parallel);
	for (const suffix of [[b, a], [a, b, extra], [a, { ...b, concurrent: false }]]) {
		const repo = project({ tiers: { default: [first, a, b], full: [first, ...suffix] } });
		try {
			repo.commit("one");
			assert.equal(repo.gate().status, 0);
			const full = repo.gate("full", "--json");
			assert.equal(full.status, 0, full.stderr);
			assert.deepEqual(JSON.parse(full.stdout).stages.filter((stage) => stage.passedByDefault).map((stage) => stage.name), ["first"]);
		} finally {
			repo.remove();
		}
	}
});

test("an old full pass cannot satisfy a hook for full or default", () => {
	const tiers = { default: [checkMarker], full: [checkMarker, makeMarker, recheck] };
	const repo = project({ prePush: "full", tiers });
	try {
		const sha = repo.commit("one");
		const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: repo.root, encoding: "utf8" }).trim();
		const project = projectTreeKey(repo.root, tree);
		const key = stageKeys(repo.root, {}, { create: true });
		const stages = key(tiers.full);
		updateState(repo.root, (state) => {
			state.trees[verdictKey(project, "full", stages)] = {
				passed: true, tier: "full", stages, coversDefault: key(tiers.default, "covers-default:2"), at: Date.now(),
			};
		});
		writeFileSync(join(repo.root, "marker"), "");
		assert.equal(repo.finish().status, 1, "finish reused the old full pass");
		rmSync(join(repo.root, "marker"));
		const pushed = repo.push(sha);
		assert.equal(pushed.status, 1, "pre-push reused the old full pass");
		assert.match(pushed.stderr, /failed at recheck|failed at check/);
	} finally {
		repo.remove();
	}
});

test("a full pass counts for the default gate, and a default run after it doesn't replace it", () => {
	const repo = project({ prePush: "full" });
	try {
		const sha = repo.commit("one");
		assert.equal(repo.gate("full").status, 0);
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "df", "finish reuses the full pass");
		assert.equal(repo.gate().status, 0);
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "dfd", "the push still finds the full pass");
	} finally {
		repo.remove();
	}
});

test("without gate.prePush, a push needs the default gate", () => {
	const repo = project();
	try {
		const sha = repo.commit("one");
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "d");
	} finally {
		repo.remove();
	}
});

test("gate.prePush names a gate a push can require", () => {
	const repo = project({ prePush: "fast" });
	try {
		const refused = repo.push(repo.commit("one"));
		assert.equal(refused.status, 1);
		assert.match(refused.stderr, /a push can require the default gate or the full one/);
	} finally {
		repo.remove();
	}
});

test("a nested project's full pass cannot satisfy the root project's finish hook", () => {
	const repo = project();
	try {
		const nested = join(repo.root, "example");
		mkdirSync(nested);
		copyFileSync(join(repo.root, "marram.config.mjs"), join(nested, "marram.config.mjs"));
		repo.commit("one");
		const full = spawnSync("node", [BIN, "gate", "full"], { cwd: nested, encoding: "utf8" });
		assert.equal(full.status, 0, full.stderr);
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "d", "finish must run the root project's stage");
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "d", "finish reuses the root project's own pass");
	} finally {
		repo.remove();
	}
});

test("a full pass counts for the default gate only when it ran the default stages, in order, as configured", () => {
	const unlike = {
		"a different stage": { default: [stage("t", { code: 1 })], full: [stage("b")] },
		"the same stage with another environment": { default: [stage("d", { env: { MODE: "strict" } })], full: [stage("d"), stage("f")] },
		"the default stages in another order": { default: [stage("d"), stage("f")], full: [stage("f"), stage("d")] },
		// Run together, e's test could read d's build from before: the default gate runs e after d.
		"the default stages run together": { default: [stage("d"), stage("e")], full: [{ ...stage("d"), concurrent: true }, { ...stage("e"), concurrent: true }] },
		// Marked the same in both, but a stage between them in full splits their group: run apart there, together by default.
		"the default's group split in the full gate": { default: [{ ...stage("d"), concurrent: true }, { ...stage("e"), concurrent: true }], full: [{ ...stage("d"), concurrent: true }, stage("x"), { ...stage("e"), concurrent: true }] },
	};
	for (const [difference, tiers] of Object.entries(unlike)) {
		const repo = project({ tiers: { fast: [], ...tiers } });
		try {
			repo.commit("one");
			const full = repo.gate("full");
			assert.equal(full.status, 0, full.stdout + full.stderr);
			const runs = repo.runs();
			const finish = repo.finish();
			assert.notEqual(repo.runs(), runs, `${difference}: finish must run the default gate`);
			assert.equal(finish.status, tiers.default.some(({ run }) => run[2].includes("exit(1)")) ? 1 : 0, `${difference}: finish reports the default gate's result\n${finish.stdout}`);
		} finally {
			repo.remove();
		}
	}
	const repo = project({ tiers: { fast: [], default: [stage("d"), stage("e")], full: [stage("d"), stage("x"), stage("e")] } });
	try {
		repo.commit("one");
		assert.equal(repo.gate("full").status, 0);
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "dxede", "finish runs default when full inserted a group between its checks");
	} finally {
		repo.remove();
	}
});

test("a full pass recorded before coverage compared groups (0.3.0) no longer answers for the default gate", () => {
	const repo = project();
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const statePath = join(repo.root, ".git", "marram-gate.json");
		const before = JSON.parse(readFileSync(statePath, "utf8"));
		const [defaultSlot, defaultPass] = Object.entries(before.trees).find(([, verdict]) => verdict.tier === "default");
		assert.equal(repo.gate("full").status, 0);
		// As 0.3.0 recorded it: the full pass covering the default with the default stages' own key, and no default pass.
		const state = JSON.parse(readFileSync(statePath, "utf8"));
		delete state.trees[defaultSlot];
		for (const verdict of Object.values(state.trees)) if (verdict.tier === "full") verdict.coversDefault = defaultPass.stages;
		writeFileSync(statePath, JSON.stringify(state));
		const runs = repo.runs();
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), runs + "d", "finish runs the default gate rather than reuse the old full pass");
	} finally {
		repo.remove();
	}
});

test("a push is judged by the configuration of the tree the full gate ran on, not the one checked out now", () => {
	const build = stage("b");
	const repo = project({ tiers: { fast: [], default: [stage("t", { code: 1 })], full: [build] } });
	try {
		const sha = repo.commit("one");
		assert.equal(repo.gate("full").status, 0);
		repo.configure({ fast: [], default: [build], full: [build] });
		const push = repo.push(sha);
		assert.equal(push.status, 1, "the pushed commit's own default gate fails");
	} finally {
		repo.remove();
	}
});

test("a verdict counts only while the configuration gives the stages it ran, which the environment can change", () => {
	const repo = project();
	try {
		// Stages built from the environment: with EXTRA set, the default gate also runs a stage that fails.
		const [d, f, x] = [stage("d"), stage("f"), stage("x", { code: 1 })];
		writeFileSync(join(repo.root, "marram.config.mjs"), `const extra = process.env.EXTRA ? [${JSON.stringify(x)}] : [];\nexport default { gate: { logs: "logs", tiers: { fast: [], default: [${JSON.stringify(d)}, ...extra], full: [${JSON.stringify(d)}, ${JSON.stringify(f)}] } } };\n`);
		repo.commit("one");
		const finish = (env = {}) => spawnSync("node", [BIN, "hook", "finish"], { cwd: repo.root, encoding: "utf8", env: { ...process.env, ...env } });

		assert.equal(repo.gate("full").status, 0);
		assert.equal(finish().status, 0, "the full pass covers the default stages as configured");
		assert.equal(repo.runs(), "df");
		const extra = finish({ EXTRA: "1" });
		assert.equal(extra.status, 1, "with EXTRA the default gate has a stage the full pass didn't run");
		assert.equal(repo.runs(), "dfdx");

		assert.equal(repo.gate().status, 0);
		assert.equal(repo.runs(), "dfdxd");
		assert.equal(finish().status, 0, "the default pass is reused for the same stages");
		assert.equal(finish({ EXTRA: "1" }).status, 1, "but not for others");
		assert.equal(repo.runs(), "dfdxd", "whose own failure, under 15 minutes old, is reused");
	} finally {
		repo.remove();
	}
});

test("an inherited variable gate.env names decides whether a verdict counts, and one it doesn't name doesn't", () => {
	const repo = project();
	try {
		// The stage fails when FAIL is set, which it inherits rather than being given.
		const d = { name: "d", run: ["node", "-e", 'require("fs").appendFileSync("runs", "d"); process.exit(process.env.FAIL ? 1 : 0)'] };
		const configure = (env) => writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({ gate: { logs: "logs", ...env, tiers: { fast: [], default: [d], full: [d] } } })};\n`);
		const finish = (env = {}) => spawnSync("node", [BIN, "hook", "finish"], { cwd: repo.root, encoding: "utf8", env: { ...process.env, ...env } });
		configure({ env: ["FAIL"] });
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		assert.equal(finish({ FAIL: "1" }).status, 1, "FAIL is named, so the pass made without it doesn't count");
		assert.equal(repo.runs(), "dd");

		configure({});
		repo.commit("two");
		assert.equal(repo.gate().status, 0);
		assert.equal(finish({ FAIL: "1" }).status, 0, "unnamed, an inherited variable doesn't count: the pass is reused");
		assert.equal(repo.runs(), "ddd");
	} finally {
		repo.remove();
	}
});

test("an ignored cache file invalidates direct and covering passes and missing is a separate fingerprint", () => {
	const repo = project();
	try {
		const stamp = join(repo.root, ".toolchain");
		const unrelated = join(repo.root, ".toolchain.other");
		const [d, f] = [stage("d"), stage("f")];
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", prePush: "full", cache: { inputs: { files: [".toolchain"] } }, tiers: { default: [d], full: [d, f] } },
		})};\n`);
		const sha = repo.commit("one");
		assert.equal(repo.gate("full").status, 0);
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "df");
		writeFileSync(unrelated, "something else");
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "df", "an unselected ignored file preserves reuse");
		writeFileSync(stamp, "secret stamp content");
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "dfd", "creating the selected file invalidates coverage");
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "dfdf", "full reruns its suffix with the new stamp");
		writeFileSync(stamp, "new stamp");
		const result = repo.gate("full", "--json");
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout).stages.map(({ passedByDefault }) => passedByDefault), [undefined, undefined]);
		assert.equal(repo.runs(), "dfdfdf", "full runs both stages after the stamp changes");
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "dfdfdf");
		rmSync(stamp);
		assert.equal(repo.push(sha).status, 0);
		assert.equal(repo.runs(), "dfdfdf", "the original missing-file verdict matches again");
		assert.doesNotMatch(result.stdout + readFileSync(join(repo.root, ".git", "marram-gate.json"), "utf8"), /secret stamp content|new stamp/);
	} finally {
		repo.remove();
	}
});

test("a gate that restores an ignored input cannot borrow an older pass for either hook", () => {
	for (const hook of ["finish", "pre-push"]) {
		const repo = project();
		try {
			const stamp = join(repo.root, ".toolchain");
			const stage = { name: "stamp", run: ["node", "-e", `
				const fs = require("node:fs");
				const mode = fs.readFileSync(".toolchain", "utf8");
				fs.appendFileSync("runs", "s");
				fs.writeFileSync(".toolchain", "A");
				if (mode === "fail") {
					console.error("not ok: bad toolchain");
					process.exitCode = 1;
				}
			`] };
			writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
				// The stage writes .toolchain on every run, so it says so: what's checked here is the input's content.
				gate: { logs: "logs", rewrites: [".toolchain"], cache: { inputs: { files: [".toolchain"] } }, tiers: { default: [stage] } },
			})};\n`);
			const earlyExit = join(repo.root, "signal.mjs");
			writeFileSync(earlyExit, `import { writeFileSync } from "node:fs";
				if (process.argv[2] === "gate") {
					writeFileSync(".toolchain", "A");
					process.kill(process.pid, "SIGKILL");
				}
			`);
			const sha = repo.commit("clean");
			const input = hook === "pre-push" ? `refs/heads/main ${sha} refs/heads/main ${"0".repeat(sha.length)}\n` : "";
			const invoke = (env = {}) => spawnSync(process.execPath, [BIN, "hook", hook], {
				cwd: repo.root, input, encoding: "utf8", env: { ...process.env, ...env },
			});
			writeFileSync(stamp, "A");
			assert.equal(repo.gate().status, 0);
			assert.equal(invoke().status, 0, "a valid pass still counts before execution");
			assert.equal(repo.runs(), "s");

			writeFileSync(stamp, "fail");
			const failed = invoke();
			assert.equal(readFileSync(stamp, "utf8"), "A");
			assert.equal(failed.status, 1, `${hook} accepted a failed stage after an input changed`);
			assert.equal(repo.runs(), "ss");

			writeFileSync(stamp, "success");
			assert.equal(invoke().status, 1, `${hook} borrowed a stale pass after a successful child changed inputs`);
			assert.equal(repo.runs(), "sss");
			writeFileSync(stamp, "signal");
			assert.equal(invoke({ NODE_OPTIONS: `--import=${pathToFileURL(earlyExit).href}` }).status, 1, `${hook} accepted a signalled child`);
			assert.equal(readFileSync(stamp, "utf8"), "A");
			assert.equal(repo.runs(), "sss");
			assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: repo.root, encoding: "utf8" }), "");
		} finally {
			repo.remove();
		}
	}
});

test("selecting runtime identity makes a verdict depend on the Node version", () => {
	const repo = project();
	try {
		const [d, f] = [stage("d"), stage("f")];
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", cache: { inputs: { runtime: true } }, tiers: { default: [d], full: [d, f] } },
		})};\n`);
		const runtime = join(repo.root, "runtime.mjs");
		writeFileSync(runtime, 'Object.defineProperty(process, "version", { value: "private-version-fixture" });\n');
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const full = spawnSync(process.execPath, ["--import", pathToFileURL(runtime).href, BIN, "gate", "full", "--json"], { cwd: repo.root, encoding: "utf8" });
		assert.equal(full.status, 0, full.stderr);
		assert.equal(repo.runs(), "ddf", "the other runtime cannot reuse the default pass");
		assert.doesNotMatch(full.stdout + readFileSync(join(repo.root, ".git", "marram-gate.json"), "utf8"), /private-version-fixture/);
	} finally {
		repo.remove();
	}
});

test("direct and covering passes expire at the configured age in hooks", () => {
	for (const { initial, hook, expected } of [
		{ initial: ["gate"], hook: "finish", expected: ["d", "dd", "ddd"] },
		{ initial: ["gate", "full"], hook: "finish", expected: ["df", "dfd", "dfdd"] },
		{ initial: ["gate", "full"], hook: "pre-push", expected: ["df", "dfdf", "dfdfdf"] },
	]) {
		const repo = project();
		try {
			const [d, f] = [stage("d"), stage("f")];
			writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
				gate: { logs: "logs", prePush: "full", cache: { maxAgeMs: 100 }, tiers: { default: [d], full: [d, f] } },
			})};\n`);
			const clock = join(repo.root, "clock.mjs");
			writeFileSync(clock, "Date.now = () => Number(process.env.GATE_NOW);\n");
			const sha = repo.commit("one");
			const input = hook === "pre-push" ? `refs/heads/main ${sha} refs/heads/main ${"0".repeat(sha.length)}\n` : "";
			const run = (now, args) => spawnSync(process.execPath, [BIN, ...args], {
				cwd: repo.root, input, encoding: "utf8", env: { ...process.env, GATE_NOW: String(now), NODE_OPTIONS: `--import=${pathToFileURL(clock).href}` },
			});
			const first = run(1000, initial);
			assert.equal(first.status, 0, first.stderr);
			for (const [index, time] of [1099, 1100, 1201].entries()) {
				const result = run(time, ["hook", hook]);
				assert.equal(result.status, 0, result.stderr);
				assert.equal(repo.runs(), expected[index], `${hook} at ${time}`);
			}
		} finally {
			repo.remove();
		}
	}
});

test("a fresh child satisfies the invoking hook even if its cache entry expires before handoff", () => {
	for (const hook of ["finish", "pre-push"]) {
		const repo = project();
		try {
			repo.configure({ default: [stage("d")] });
			const path = join(repo.root, "marram.config.mjs");
			writeFileSync(path, readFileSync(path, "utf8").replace('"logs":"logs"', '"logs":"logs","cache":{"maxAgeMs":1}'));
			const clock = join(repo.root, "clock.mjs");
			writeFileSync(clock, 'Date.now = () => process.argv[2] === "gate" ? 1_000 : 1_001;');
			const sha = repo.commit("clean");
			const input = hook === "pre-push" ? `refs/heads/main ${sha} refs/heads/main ${"0".repeat(sha.length)}\n` : "";
			const invoke = () => spawnSync(process.execPath, [BIN, "hook", hook], {
				cwd: repo.root, input, encoding: "utf8",
				env: { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(clock).href}` },
			});
			const first = invoke();
			assert.equal(first.status, 0, first.stdout + first.stderr);
			assert.equal(repo.runs(), "d");
			assert.equal(invoke().status, 0);
			assert.equal(repo.runs(), "dd", "a later hook reruns the expired pass");
		} finally {
			repo.remove();
		}
	}
});

test("a prefix valid at planning satisfies that full push and retains its original age", () => {
	const repo = project();
	try {
		const d = stage("d");
		const f = { name: "f", run: ["node", "-e", 'const fs = require("node:fs"); fs.appendFileSync("runs", "f"); fs.writeFileSync(".toolchain.clock", "1010");'] };
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", prePush: "full", cache: { maxAgeMs: 10 }, tiers: { default: [d], full: [d, f] } },
		})};\n`);
		const clock = join(repo.root, "clock.mjs");
		writeFileSync(clock, 'import { readFileSync } from "node:fs"; Date.now = () => Number(readFileSync(".toolchain.clock", "utf8"));');
		const stamp = join(repo.root, ".toolchain.clock");
		const sha = repo.commit("clean");
		const run = (args, input = "") => spawnSync(process.execPath, [BIN, ...args], {
			cwd: repo.root, input, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(clock).href}` },
		});
		const push = () => run(["hook", "pre-push"], `refs/heads/main ${sha} refs/heads/main ${"0".repeat(sha.length)}\n`);
		writeFileSync(stamp, "1000");
		assert.equal(run(["gate"]).status, 0);
		writeFileSync(stamp, "1009");
		const first = push();
		assert.equal(first.status, 0, first.stdout + first.stderr);
		assert.equal(repo.runs(), "df");
		const { trees } = JSON.parse(readFileSync(join(repo.root, ".git", "marram-gate.json"), "utf8"));
		const full = Object.values(trees).find((verdict) => verdict.tier === "full");
		assert.equal(full.at, 1010);
		assert.equal(full.verifiedAt, 1000);
		assert.equal(push().status, 0);
		assert.equal(repo.runs(), "dfdf", "the subsequent push reruns the expired prefix");
	} finally {
		repo.remove();
	}
});

test("reusing a default pass in full does not extend the lifetime of those checks", () => {
	const repo = project();
	try {
		const [d, f] = [stage("d"), stage("f")];
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", cache: { maxAgeMs: 100 }, tiers: { default: [d], full: [d, f] } },
		})};\n`);
		const clock = join(repo.root, "clock.mjs");
		writeFileSync(clock, "Date.now = () => Number(process.env.GATE_NOW);\n");
		repo.commit("one");
		const run = (now, args) => spawnSync(process.execPath, [BIN, ...args], {
			cwd: repo.root, encoding: "utf8", env: { ...process.env, GATE_NOW: String(now), NODE_OPTIONS: `--import=${pathToFileURL(clock).href}` },
		});
		assert.equal(run(1000, ["gate"]).status, 0);
		assert.equal(run(1099, ["gate", "full"]).status, 0);
		assert.equal(repo.runs(), "df");
		assert.equal(run(1100, ["hook", "finish"]).status, 0);
		assert.equal(repo.runs(), "dfd");
	} finally {
		repo.remove();
	}
});

test("finish in a folder of the project judges the config as the gate does, from the project's root", () => {
	const repo = project();
	try {
		// A stage built from the folder the config is evaluated in.
		writeFileSync(join(repo.root, "marram.config.mjs"), 'const d = { name: "d", run: ["node", "-e", `require("fs").appendFileSync("runs", "d")`, process.cwd()] };\nexport default { gate: { logs: "logs", tiers: { fast: [], default: [d], full: [d] } } };\n');
		mkdirSync(join(repo.root, "sub"));
		writeFileSync(join(repo.root, "sub", "file.txt"), "x");
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const finish = spawnSync("node", [BIN, "hook", "finish"], { cwd: join(repo.root, "sub"), encoding: "utf8" });
		assert.equal(finish.status, 0, finish.stdout + finish.stderr);
		assert.equal(repo.runs(), "d", "the pass is reused");
	} finally {
		repo.remove();
	}
});

test("gates run with different stages on the same tree keep a verdict each, and the secret isn't kept with them", () => {
	const repo = project();
	try {
		const d = { name: "d", run: ["node", "-e", 'require("fs").appendFileSync("runs", process.env.MODE)'] };
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({ gate: { logs: "logs", env: ["MODE"], tiers: { fast: [], default: [d], full: [d] } } })};\n`);
		repo.commit("one");
		const run = (args, MODE) => spawnSync("node", [BIN, ...args], { cwd: repo.root, encoding: "utf8", env: { ...process.env, MODE } });
		assert.equal(run(["gate"], "a").status, 0);
		assert.equal(run(["gate"], "b").status, 0);
		assert.equal(run(["hook", "finish"], "a").status, 0);
		assert.equal(run(["hook", "finish"], "b").status, 0);
		assert.equal(repo.runs(), "ab", "each environment's pass is still there");

		const key = join(repo.root, ".git", "marram-gate.key");
		const secret = readFileSync(key, "utf8");
		assert.doesNotMatch(readFileSync(join(repo.root, ".git", "marram-gate.json"), "utf8"), new RegExp(secret));
		if (process.platform !== "win32") assert.equal(statSync(key).mode & 0o777, 0o600);
	} finally {
		repo.remove();
	}
});

test("the gate records its verdict for the stages it ran, though a getter would give others afterwards", () => {
	const repo = project();
	try {
		// The default tier is a getter: stage d until "runs" exists (d makes it), then x, which fails.
		const [d, x] = [stage("d"), stage("x", { code: 1 })];
		writeFileSync(join(repo.root, "marram.config.mjs"), `import { existsSync } from "node:fs";\nexport default { gate: { logs: "logs", tiers: { fast: [], full: [], get default() { return existsSync("runs") ? [${JSON.stringify(x)}] : [${JSON.stringify(d)}]; } } } };\n`);
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		assert.equal(repo.runs(), "d");
		const finish = repo.finish();
		assert.equal(finish.status, 1, "the default tier is x now, which the pass for d doesn't answer for");
		assert.equal(repo.runs(), "dx");
	} finally {
		repo.remove();
	}
});

test("the secret is published whole: a cut-short one is replaced, and gates starting at once share one", async () => {
	const repo = project();
	try {
		repo.commit("one");
		const key = join(repo.root, ".git", "marram-gate.key");
		writeFileSync(key, "0123abc");
		assert.equal(repo.gate().status, 0);
		assert.match(readFileSync(key, "utf8"), /^[0-9a-f]{64}$/);
		assert.equal(repo.finish().status, 0, "the pass recorded with the new secret is reused");
		assert.equal(repo.runs(), "d");

		rmSync(key);
		const state = new URL("../../src/core/gate-state.mjs", import.meta.url).href;
		const make = `import { stageKeys } from ${JSON.stringify(state)};\nconsole.log(stageKeys(process.cwd(), {}, { create: true })([]));`;
		const keys = await Promise.all([0, 1, 2, 3].map(() => new Promise((done) => {
			const child = spawn(process.execPath, ["--input-type=module", "-e", make], { cwd: repo.root, stdio: ["ignore", "pipe", "inherit"] });
			let output = "";
			child.stdout.on("data", (chunk) => { output += chunk; });
			child.on("exit", () => done(output.trim()));
		})));
		assert.equal(new Set(keys).size, 1, keys.join("\n"));
		assert.match(keys[0], /^[0-9a-f]{64}$/);
		assert.deepEqual(readdirSync(join(repo.root, ".git")).filter((name) => name.startsWith("marram-gate.key.")), [], "no staged secret is left");
	} finally {
		repo.remove();
	}
});

test("on Windows the secret is its owner's only", { skip: process.platform !== "win32" && "Windows permissions" }, () => {
	const repo = project();
	try {
		repo.commit("one");
		assert.equal(repo.gate().status, 0);
		const acl = execFileSync("icacls", [join(repo.root, ".git", "marram-gate.key")], { encoding: "utf8" });
		assert.doesNotMatch(acl, /\(I\)/, `nothing inherited:\n${acl}`);
		assert.match(acl, new RegExp(process.env.USERNAME, "i"));
		assert.doesNotMatch(acl, /Everyone|BUILTIN\\Users|Authenticated Users/i, acl);
	} finally {
		repo.remove();
	}
});

test("a verdict doesn't keep the commands or environment of the stages it ran", () => {
	const repo = project({ tiers: { fast: [], default: [stage("d", { env: { TOKEN: "synthetic-secret-value" } })], full: [stage("d", { env: { TOKEN: "synthetic-secret-value" } })] } });
	try {
		repo.commit("one");
		assert.equal(repo.gate("full").status, 0);
		const state = readFileSync(join(repo.root, ".git", "marram-gate.json"), "utf8");
		assert.doesNotMatch(state, /synthetic-secret-value|appendFileSync/);
	} finally {
		repo.remove();
	}
});

test("without a default tier, a full pass doesn't answer for the default gate", () => {
	const repo = project({ tiers: { fast: [], full: [stage("f")] } });
	try {
		repo.commit("one");
		assert.equal(repo.gate("full").status, 0);
		const finish = repo.finish();
		assert.equal(finish.status, 1);
		assert.match(finish.stderr, /has no gate\.tiers\.default/);
	} finally {
		repo.remove();
	}
});

test("a cache input that can't be fingerprinted blocks the gate and every hook with its name, not a crash", () => {
	const repo = project();
	try {
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", cache: { inputs: { files: [".toolchain"] } }, tiers: { fast: [], default: [stage("d")] } },
		})};\n`);
		const sha = repo.commit("one");
		mkdirSync(join(repo.root, ".toolchain"));
		const named = /Cannot fingerprint gate\.cache\.inputs\.files entry "\.toolchain"/;
		const run = (args, input = "") => spawnSync(process.execPath, [BIN, ...args], { cwd: repo.root, input, encoding: "utf8" });
		const crashed = (result) => /\n\s+at /.test(result.stderr);
		for (const [label, result] of [["gate", repo.gate()], ["finish", repo.finish()], ["pre-push", repo.push(sha)]]) {
			assert.equal(result.status, 1, label);
			assert.match(result.stdout + result.stderr, named, label);
			assert.ok(!crashed(result), `${label} crashed: ${result.stderr}`);
		}
		const json = repo.gate("--json");
		assert.match(JSON.parse(json.stdout).error, named);
		run(["hook", "claude-turn"], JSON.stringify({ session_id: "s" }));
		writeFileSync(join(repo.root, "code.txt"), "changed");
		const stop = run(["hook", "claude-stop"], JSON.stringify({ session_id: "s" }));
		assert.equal(stop.status, 2, "claude-stop sends the turn back instead of letting it end");
		assert.match(stop.stderr, named);
		assert.ok(!crashed(stop), stop.stderr);
		assert.equal(repo.gate("fast").status, 0, "the fast gate records no verdict, so it doesn't read cache inputs");
		assert.equal(repo.runs(), "", "no stage ran with an unreadable input");
		const doctor = run(["doctor"]);
		assert.equal(doctor.status, 1, doctor.stdout + doctor.stderr);
		assert.match(doctor.stdout, /(?:^|\n)✗ Cannot fingerprint gate\.cache\.inputs\.files entry "\.toolchain"/);
		assert.ok(!crashed(doctor), doctor.stderr);
	} finally {
		repo.remove();
	}
});

test("in Git a preview reports an unreadable cache input for every tier without running checks", () => {
	const repo = project();
	try {
		const check = stage("d");
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", cache: { inputs: { files: [".toolchain"] } }, tiers: { fast: [check], default: [check], full: [check] } },
		})};\n`);
		repo.commit("one");
		mkdirSync(join(repo.root, ".toolchain"));
		const named = /Cannot fingerprint gate\.cache\.inputs\.files entry "\.toolchain"/;
		for (const [tier, args] of [["fast", ["fast"]], ["default", []], ["full", ["full"]]]) {
			const text = repo.gate(...args, "--explain");
			assert.equal(text.status, 1, tier);
			assert.match(text.stderr, named);
			assert.doesNotMatch(text.stderr, /\n\s+at /);
			const machine = repo.gate(...args, "--explain", "--json");
			assert.equal(machine.status, 1, tier);
			assert.doesNotMatch(machine.stderr, /\n\s+at /);
			const report = JSON.parse(machine.stdout);
			assert.deepEqual(report, { tier, stages: [], passed: false, error: report.error });
			assert.match(report.error, named);
		}
		assert.equal(repo.runs(), "");
		assert.equal(existsSync(join(repo.root, "logs")), false);
	} finally {
		repo.remove();
	}
});

test("a cache input that becomes unreadable during passing checks fails the run and explains why", () => {
	const repo = project();
	try {
		const mutate = { name: "mutate", run: ["node", "-e", `
			const fs = require("node:fs");
			fs.unlinkSync(".toolchain");
			fs.mkdirSync(".toolchain");
		`] };
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({
			gate: { logs: "logs", cache: { inputs: { files: [".toolchain"] } }, tiers: { default: [mutate], full: [mutate] } },
		})};\n`);
		repo.commit("one");
		const stamp = join(repo.root, ".toolchain");
		const named = /Cannot fingerprint gate\.cache\.inputs\.files entry "\.toolchain"/;
		for (const args of [[], ["full", "--fresh"]]) {
			writeFileSync(stamp, "regular file");
			const run = repo.gate(...args, "--json");
			assert.equal(run.status, 1, run.stdout + run.stderr);
			assert.doesNotMatch(run.stderr, /Gate passed|\n\s+at /);
			const report = JSON.parse(run.stdout);
			assert.equal(report.passed, false);
			assert.match(report.error, named);
			assert.deepEqual(report.stages.map(({ name, code }) => [name, code]), [["mutate", 0]]);
			const disk = JSON.parse(readFileSync(join(report.logs, "report.json"), "utf8"));
			assert.equal(disk.passed, false);
			assert.equal(disk.error, report.error);
			rmSync(stamp, { recursive: true });
		}
		assert.equal(existsSync(join(repo.root, ".git", "marram-gate.json")), false);
		writeFileSync(stamp, "regular file");
		const finish = repo.finish();
		assert.equal(finish.status, 1, finish.stdout + finish.stderr);
		assert.match(finish.stdout, named, "the running gate sends the cause back to the hook");
	} finally {
		repo.remove();
	}
});

test("a hook that errors blocks what it guards, with one line saying why", () => {
	const cases = [
		["a config that throws as it loads", (repo) => writeFileSync(join(repo.root, "marram.config.mjs"), 'throw new Error("config exploded");\n'), /config exploded/],
		// Inside a repository, so the hook gets past its checks and throws reading the tree: nothing handles that.
		["an index git can't read mid-run", (repo) => {
			rmSync(join(repo.root, ".git", "index"));
			mkdirSync(join(repo.root, ".git", "index"));
		}, /EISDIR|index/],
	];
	for (const [label, breakIt, why] of cases) {
		const repo = project();
		try {
			const sha = repo.commit("one");
			breakIt(repo);
			for (const [mode, input, code] of [
				["pre-push", `refs/heads/main ${sha} refs/heads/main ${"0".repeat(40)}\n`, 1],
				["finish", "", 1],
				["claude-stop", JSON.stringify({ session_id: "s" }), 2],
			]) {
				const result = spawnSync(process.execPath, [BIN, "hook", mode], { cwd: repo.root, input, encoding: "utf8", env: { ...process.env, MARRAM_DEBUG: "" } });
				assert.equal(result.status, code, `${mode} with ${label} must block with ${code}: ${result.stderr}`);
				assert.match(result.stderr, why, `${mode} with ${label}`);
				assert.doesNotMatch(result.stderr, /\n\s+at /, `${mode} with ${label} printed a stack trace`);
			}
		} finally {
			repo.remove();
		}
	}
});

test("a pass on files written while the gate ran isn't recorded, though they're back as they were", () => {
	const repo = project();
	try {
		const write = (name, file, text) => ({ name, run: ["node", "-e", `require("fs").writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(text)})`] });
		const check = { name: "check", run: ["node", "-e", 'if (require("fs").readFileSync("code.txt", "utf8") !== "good") { console.error("not ok: code.txt is bad"); process.exit(1); }'] };
		// One check puts good code in, the next passes on it, and the last puts the bad code back: the tree ends as it began.
		writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({ gate: { logs: "logs", tiers: { default: [write("in", "code.txt", "good"), check, write("out", "code.txt", "bad")] } } })};\n`);
		const sha = repo.commit("bad");
		const gate = repo.gate();
		assert.equal(gate.status, 0, gate.stderr);
		// What the hooks decide comes first: it's what a probe of this test checks.
		const finish = repo.finish();
		assert.equal(finish.status, 1, "finish accepted a pass on a file written while the gate ran");
		assert.equal(repo.push(sha).status, 1, "pre-push accepted a pass on a file written while the gate ran");
		assert.match(gate.stdout, /code\.txt was written while they ran, so the pass isn't recorded/);
		assert.match(finish.stdout, /code\.txt was written while they ran[\s\S]*gate\.rewrites/);
	} finally {
		repo.remove();
	}
});

test("a check that rewrites a file the same way blocks until gate.rewrites lists it, and the list keys the verdict", () => {
	const repo = project();
	try {
		mkdirSync(join(repo.root, "gen"));
		writeFileSync(join(repo.root, "gen", "out.txt"), "generated");
		const generate = { name: "generate", run: ["node", "-e", 'require("fs").writeFileSync("gen/out.txt", "generated"); require("fs").appendFileSync("runs", "g")'] };
		const configure = (rewrites) => writeFileSync(join(repo.root, "marram.config.mjs"), `export default ${JSON.stringify({ gate: { logs: "logs", ...(rewrites ? { rewrites } : {}), tiers: { default: [generate] } } })};\n`);
		configure();
		repo.commit("one");
		assert.equal(repo.finish().status, 1, "an identical rewrite of a tracked file left the verdict standing");
		assert.equal(repo.runs(), "g");
		configure(["gen/**"]);
		assert.equal(repo.finish().status, 0, "a listed rewrite still voided the verdict");
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "gg", "the listed rewrite's pass was recorded and reused");
		configure(["gen/**", "fixtures/**"]);
		assert.equal(repo.finish().status, 0);
		assert.equal(repo.runs(), "ggg", "a pass made under another list of rewrites still counted");
	} finally {
		repo.remove();
	}
});
