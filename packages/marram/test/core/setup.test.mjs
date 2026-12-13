// marram init sets a project up without touching what's there, and marram doctor names what's missing or wrong.
// Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { projectTreeKey, stageKeys, updateState, verdictKey } from "../../src/core/gate-state.mjs";

const PKG = fileURLToPath(new URL("../..", import.meta.url));
const BIN = join(PKG, "bin", "marram.mjs");

/** A Git repository in a temporary folder, read with no global or system git config, and a way to run Marram in it. */
function repository() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "marram-setup-")));
	const empty = join(root, "..", `${root.split(/[\\/]/).at(-1)}.gitconfig`);
	writeFileSync(empty, "");
	const env = { ...process.env, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: "1" };
	const gitResult = (...args) => spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
	const git = (...args) => gitResult(...args).stdout.trim();
	git("init", "-q");
	const run = (cwd, args, input) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, input, encoding: "utf8" });
	const marram = (cwd, ...args) => run(cwd, args);
	const push = (sha) => run(root, ["hook", "pre-push"], `refs/heads/main ${sha} refs/heads/main ${"0".repeat(sha.length)}\n`);
	/** Marram installed as a project installs it, in node_modules at `folder`. */
	const install = (folder = root) => {
		mkdirSync(join(folder, "node_modules", "@raresportan"), { recursive: true });
		symlinkSync(PKG, join(folder, "node_modules", "@raresportan", "marram"), "junction");
	};
	const remove = () => {
		rmSync(root, { recursive: true, force: true });
		rmSync(empty, { force: true });
	};
	return { root, git, gitResult, marram, push, install, remove };
}

test("init writes the config from package.json's scripts, ignores the logs, and installs a pre-push hook; a second run changes nothing", () => {
	const repo = repository();
	try {
		writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc", test: "node --test", build: "x" } }));
		repo.install();
		const first = repo.marram(repo.root, "init");
		assert.equal(first.status, 0, first.stderr);
		const config = readFileSync(join(repo.root, "marram.config.mjs"), "utf8");
		assert.match(config, /const fast = \[npm\("typecheck"\)\];/);
		assert.match(config, /const checks = \[\.\.\.fast, npm\("test"\)\];/);
		assert.match(readFileSync(join(repo.root, ".gitignore"), "utf8"), /^\.verify\/$/m);
		assert.equal(repo.git("config", "core.hooksPath"), ".githooks");
		const hook = join(repo.root, ".githooks", "pre-push");
		assert.equal(readFileSync(hook, "utf8"), '#!/bin/sh\nexec node "$(git rev-parse --show-toplevel)/node_modules/@raresportan/marram/bin/marram.mjs" hook pre-push\n');
		if (process.platform !== "win32") assert.equal(statSync(hook).mode & 0o111, 0o111);

		writeFileSync(join(repo.root, "marram.config.mjs"), config + "// mine\n");
		const second = repo.marram(repo.root, "init");
		assert.match(second.stdout, /marram\.config\.mjs is already there/);
		assert.match(second.stdout, /\.githooks\/pre-push already gates a push/);
		assert.doesNotMatch(second.stdout, /\.gitignore/);
		assert.match(readFileSync(join(repo.root, "marram.config.mjs"), "utf8"), /\/\/ mine/);

		const doctor = repo.marram(repo.root, "doctor");
		assert.equal(doctor.status, 0, doctor.stdout);
		assert.match(doctor.stdout, /✓ \.githooks\/pre-push gates a push/);
		assert.match(doctor.stdout, /Nothing to fix/);
	} finally {
		repo.remove();
	}
});

test("without scripts to go by, init leaves the tiers empty, and doctor says the gate checks nothing", () => {
	const repo = repository();
	try {
		repo.install();
		assert.equal(repo.marram(repo.root, "init").status, 0);
		assert.match(readFileSync(join(repo.root, "marram.config.mjs"), "utf8"), /tiers: \{ fast: \[\], default: \[\], full: \[\] \}/);
		const doctor = repo.marram(repo.root, "doctor");
		assert.equal(doctor.status, 1);
		assert.match(doctor.stdout, /! gate\.tiers\.fast runs nothing: `marram gate fast` passes without checking anything/);
		assert.match(doctor.stdout, /✗ gate\.tiers\.default.*Add a first stage/);
		assert.match(doctor.stdout, /1 problem\(s\) to fix/);
	} finally {
		repo.remove();
	}
});

test("the generic preset leaves an editable scaffold even when npm scripts are present", () => {
	const repo = repository();
	try {
		writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		const result = repo.marram(repo.root, "init", "--preset", "generic");
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /empty tiers/);
		assert.match(readFileSync(join(repo.root, "marram.config.mjs"), "utf8"), /tiers: \{ fast: \[\], default: \[\], full: \[\] \}/);
	} finally {
		repo.remove();
	}
});

test("the Node preset runs only available npm checks and preserves existing setup", () => {
	const repo = repository();
	try {
		writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts: { lint: 'node -e ""', test: 'node -e ""', build: 'node -e ""' } }));
		const first = repo.marram(repo.root, "init", "--preset", "node");
		assert.equal(first.status, 0, first.stderr);
		const full = repo.marram(repo.root, "gate", "full", "--json");
		assert.equal(full.status, 0, full.stderr);
		assert.deepEqual(JSON.parse(full.stdout).stages.map(({ name }) => name), ["lint", "test", "build"]);
		const path = join(repo.root, "marram.config.mjs");
		const existing = readFileSync(path, "utf8") + "// custom setup\n";
		writeFileSync(path, existing);
		assert.equal(repo.marram(repo.root, "init", "--preset", "generic").status, 0);
		assert.equal(readFileSync(path, "utf8"), existing);
	} finally {
		repo.remove();
	}
});

test("build-only presets warn that the default gate needs a check and still configure the full gate", () => {
	for (const preset of ["node", "react", "electron"]) {
		const repo = repository();
		try {
			writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts: { build: 'node -e ""' } }));
			const result = repo.marram(repo.root, "init", "--preset", preset);
			assert.equal(result.status, 0, result.stderr);
			assert.match(result.stdout, /Add a check to gate\.tiers\.default/, preset);
			const full = repo.marram(repo.root, "gate", "full", "--json");
			assert.equal(full.status, 0, full.stderr);
			assert.deepEqual(JSON.parse(full.stdout).stages.map(({ name }) => name), ["build"]);
		} finally {
			repo.remove();
		}
	}
});

test("automatic and Node discovery both skip blank scripts and npm's starter test placeholder", () => {
	for (const flags of [[], ["--preset", "node"]]) {
		const repo = repository();
		try {
			const scripts = { typecheck: " ", lint: 'node -e ""', test: 'echo "Error: no test specified" && exit 1' };
			writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts }));
			const result = repo.marram(repo.root, "init", ...flags);
			assert.equal(result.status, 0, result.stderr);
			assert.doesNotMatch(result.stdout, /Add a check to gate\.tiers\.default/);
			const gate = repo.marram(repo.root, "gate", "--json");
			assert.equal(gate.status, 0, gate.stderr);
			assert.deepEqual(JSON.parse(gate.stdout).stages.map(({ name }) => name), ["lint"]);
		} finally {
			repo.remove();
		}
	}
});

test("the React preset runs discovered checks and suggests missing effect lint setup", () => {
	for (const effects of [true, false]) {
		const repo = repository();
		try {
			const pass = 'node -e ""';
			const scripts = { lint: pass, test: pass, "test:components": pass, ...(effects ? { "lint:effects": pass } : {}) };
			writeFileSync(join(repo.root, "package.json"), JSON.stringify({ dependencies: { react: "^19" }, scripts }));
			const result = repo.marram(repo.root, "init", "--preset", "react");
			assert.equal(result.status, 0, result.stderr);
			if (effects) assert.doesNotMatch(result.stdout, /Add a lint:effects/);
			else assert.match(result.stdout, /Add a lint:effects.*effectSets/);
			const report = repo.marram(repo.root, "gate", "--json");
			assert.equal(report.status, 0, report.stderr);
			assert.deepEqual(JSON.parse(report.stdout).stages.map(({ name }) => name), effects
				? ["lint", "lint-effects", "test", "test-components"]
				: ["lint", "test", "test-components"]);
			assert.equal(existsSync(join(repo.root, "node_modules")), false);
		} finally {
			repo.remove();
		}
	}
});

test("the Electron preset checks the feature map before building and starts journeys after build", () => {
	for (const verify of [true, false]) {
		const repo = repository();
		try {
			const pass = 'node -e ""';
			const scripts = { typecheck: pass, rules: pass, test: pass, build: "node build.mjs" };
			if (verify) scripts.verify = "node verify.mjs";
			writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts }));
			writeFileSync(join(repo.root, "build.mjs"), 'import { writeFileSync } from "node:fs"; writeFileSync("built", "");');
			writeFileSync(join(repo.root, "verify.mjs"), `
				import assert from "node:assert/strict";
				import { existsSync } from "node:fs";
				assert.equal(existsSync("built"), process.argv[2] !== "feature-map");
			`);
			const result = repo.marram(repo.root, "init", "--preset", "electron");
			assert.equal(result.status, 0, result.stderr);
			if (verify) assert.doesNotMatch(result.stdout, /Add a verify npm script/);
			else assert.match(result.stdout, /Add a verify npm script.*journeys/);
			const report = repo.marram(repo.root, "gate", "full", "--json");
			assert.equal(report.status, 0, report.stdout + report.stderr);
			assert.deepEqual(JSON.parse(report.stdout).stages.map(({ name }) => name), verify
				? ["typecheck", "rules", "test", "feature-map", "build", "journeys"]
				: ["typecheck", "rules", "test", "build"]);
		} finally {
			repo.remove();
		}
	}
});

test("a missing or unknown preset fails before any files are written", () => {
	const repo = repository();
	try {
		for (const preset of [[], ["unknown"]]) {
			const result = repo.marram(repo.root, "init", "--preset", ...preset);
			assert.equal(result.status, 1);
			assert.match(result.stderr, /--preset.*generic.*node/);
			assert.equal(existsSync(join(repo.root, "marram.config.mjs")), false);
		}
		writeFileSync(join(repo.root, "package.json"), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
		assert.equal(repo.marram(repo.root, "init", "--preset", "node").status, 0);
		assert.match(readFileSync(join(repo.root, "marram.config.mjs"), "utf8"), /tiers: \{ fast: \[\], default: \[\], full: \[\] \}/);
	} finally {
		repo.remove();
	}
});

test("an empty default tier cannot pass the gate", () => {
	const repo = repository();
	try {
		assert.equal(repo.marram(repo.root, "init").status, 0);
		const result = repo.marram(repo.root, "gate");
		assert.ifError(result.error);
		assert.notEqual(result.status, 0, "an empty gate returned success");
		assert.equal(result.status, 1);
		assert.match(result.stderr, /gate\.tiers\.default.*Add a first stage/);
	} finally {
		repo.remove();
	}
});

for (const tier of ["default", "full"]) {
	test(`an empty ${tier} tier blocks enforcement even with an old pass`, () => {
		const repo = repository();
		try {
			repo.install();
			assert.equal(repo.marram(repo.root, "init").status, 0);
			const path = join(repo.root, "marram.config.mjs");
			const other = tier === "default" ? "full" : "default";
			const check = { name: "check", run: [process.execPath, "-e", ""] };
			const configure = (stages) => writeFileSync(path, `export default ${JSON.stringify({ gate: { prePush: tier, tiers: { [tier]: stages, [other]: [check] } } })};\n`);
			const commit = () => {
				repo.git("add", "-A");
				repo.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Configure the gate");
				return repo.git("rev-parse", "HEAD");
			};
			configure([]);
			const sha = commit();
			const project = projectTreeKey(repo.root, repo.git("rev-parse", "HEAD^{tree}"));
			const stages = stageKeys(repo.root, {}, { create: true })([]);
			updateState(repo.root, (state) => {
				state.trees[verdictKey(project, tier, stages)] = { passed: true, tier, stages, at: Date.now() };
			});
			const args = tier === "default" ? [] : ["full"];
			const result = repo.marram(repo.root, "gate", ...args, "--json");
			assert.equal(result.status, 1, "an empty gate returned success");
			assert.equal(JSON.parse(result.stdout).passed, false);
			assert.match(JSON.parse(result.stdout).error, new RegExp(`gate\\.tiers\\.${tier}.*Add a first stage`));
			assert.equal(repo.push(sha).status, 1);
			assert.match(repo.push(sha).stderr, new RegExp(`gate\\.tiers\\.${tier}`));
			assert.equal(repo.marram(repo.root, "hook", "finish").status, tier === "default" ? 1 : 0);
			assert.match(repo.marram(repo.root, "doctor").stdout, new RegExp(`✗ gate\\.tiers\\.${tier}`));
			assert.equal(repo.marram(repo.root, "gate", ...(other === "full" ? ["full"] : [])).status, 0);
			configure([check]);
			assert.equal(repo.push(commit()).status, 0);
			assert.equal(repo.marram(repo.root, "hook", "finish").status, 0);
		} finally {
			repo.remove();
		}
	});
}

test("init leaves core.hooksPath alone when git already runs hooks of its own", () => {
	const repo = repository();
	try {
		const own = join(repo.root, ".git", "hooks", "pre-commit");
		writeFileSync(own, "#!/bin/sh\n");
		const result = repo.marram(repo.root, "init");
		assert.match(result.stdout, /git runs hooks from .* \(pre-commit\), so core\.hooksPath is left unset/);
		assert.equal(repo.git("config", "core.hooksPath"), "");
		assert.ok(!existsSync(join(repo.root, ".githooks")));
		assert.match(repo.marram(repo.root, "doctor").stdout, /✗ No pre-push hook in \.git\/hooks \(core\.hooksPath isn't set\) runs `marram hook pre-push`/);
	} finally {
		repo.remove();
	}
});

test("init writes no hook into a hooks folder outside the repository, which other repositories may share", () => {
	const repo = repository();
	const shared = realpathSync(mkdtempSync(join(tmpdir(), "marram-shared-hooks-")));
	try {
		// A global core.hooksPath: every repository on the machine runs its hooks from there.
		repo.git("config", "--global", "core.hooksPath", shared);
		const result = repo.marram(repo.root, "init");
		assert.match(result.stdout, /core\.hooksPath is .*, outside this repository, so other repositories may run its hooks too: no pre-push written there/);
		assert.ok(!existsSync(join(shared, "pre-push")));
	} finally {
		repo.remove();
		rmSync(shared, { recursive: true, force: true });
	}
});

test("init writes no hook into a hooks folder that links outside the repository", () => {
	const repo = repository();
	const shared = realpathSync(mkdtempSync(join(tmpdir(), "marram-shared-hooks-")));
	try {
		symlinkSync(shared, join(repo.root, ".githooks"), "junction");
		const result = repo.marram(repo.root, "init");
		assert.match(result.stdout, /outside this repository, so other repositories may run its hooks too: no pre-push written there/);
		assert.ok(!existsSync(join(shared, "pre-push")));
		assert.equal(repo.git("config", "core.hooksPath"), "", "nothing is set for a folder it won't write to");
	} finally {
		repo.remove();
		rmSync(shared, { recursive: true, force: true });
	}
});

test("a project in a folder of the repository gets a hook that gates it from its folder, with Marram from its node_modules", () => {
	const repo = repository();
	try {
		const app = join(repo.root, "app");
		mkdirSync(app);
		writeFileSync(join(app, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
		repo.install(app);
		const result = repo.marram(app, "init");
		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(join(repo.root, ".githooks", "pre-push"), "utf8"), '#!/bin/sh\ncd "$(git rev-parse --show-toplevel)/app" || exit 1\nexec node "$(git rev-parse --show-toplevel)/app/node_modules/@raresportan/marram/bin/marram.mjs" hook pre-push\n');
		assert.match(readFileSync(join(app, ".gitignore"), "utf8"), /^\.verify\/$/m);
		const doctor = repo.marram(app, "doctor");
		assert.equal(doctor.status, 0, doctor.stdout);
		assert.match(doctor.stdout, /✓ \.githooks\/pre-push gates a push/);
		// Installed at the top instead, the hook still names app's, which isn't there.
		rmSync(join(app, "node_modules"), { recursive: true });
		repo.install();
		const moved = repo.marram(app, "doctor");
		assert.equal(moved.status, 1);
		assert.match(moved.stdout, /✗ \.githooks\/pre-push runs app\/node_modules\/@raresportan\/marram\/bin\/marram\.mjs, which isn't installed/);
		assert.doesNotMatch(moved.stdout, /✓ \.githooks\/pre-push/);
	} finally {
		repo.remove();
	}
});

test("init says when Marram isn't installed yet, and doctor that the hook can't run", () => {
	const repo = repository();
	try {
		assert.match(repo.marram(repo.root, "init").stdout, /Marram isn't installed here yet/);
		assert.match(repo.marram(repo.root, "doctor").stdout, /✗ \.githooks\/pre-push runs node_modules\/@raresportan\/marram\/bin\/marram\.mjs, which isn't installed: `npm install`/);
	} finally {
		repo.remove();
	}
});

for (const nested of [false, true]) {
	test(`the documented ${nested ? "nested" : "root"} commit-msg hook accepts Git's relative and absolute message paths`, () => {
		const guide = readFileSync(new URL("../../../../docs/gate.md", import.meta.url), "utf8");
		const section = guide.split("### Install the commit-message hook")[1];
		const hooks = [...section.matchAll(/```sh\n(#![\s\S]*?)\n```/g)];
		const [, hook] = hooks[nested ? 1 : 0];
		const repo = repository();
		try {
			repo.install();
			repo.git("config", "user.name", "Guide fixture");
			repo.git("config", "user.email", "fixture@example.test");
			repo.git("config", "commit.gpgsign", "false");
			repo.git("config", "core.hooksPath", ".team-hooks");
			const folder = nested ? join(repo.root, "apps", "Example project") : repo.root;
			mkdirSync(folder, { recursive: true });
			writeFileSync(join(folder, "marram.config.mjs"), 'export default { review: { classes: "classes.md" } };');
			writeFileSync(join(folder, "classes.md"), "| Class | What goes wrong |\n| --- | --- |\n| **state**: state | state disagrees |\n");
			mkdirSync(join(repo.root, ".team-hooks"));
			const hookPath = join(repo.root, ".team-hooks", "commit-msg");
			writeFileSync(hookPath, hook + "\n");
			chmodSync(hookPath, 0o755);
			const commit = (...args) => repo.gitResult("commit", "--allow-empty", ...args);
			const ordinary = commit("-m", "Update the counter");
			assert.equal(ordinary.status, 0, ordinary.stdout + ordinary.stderr);
			const review = "Fix review findings";
			const annotation = "Class: state. Rung: lint (the rule catches the defect)";
			const rejected = commit("-m", review);
			assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
			assert.match(rejected.stderr, /Class: <state-state>\. Rung:/);
			const corrected = commit("-m", review, "-m", annotation);
			assert.equal(corrected.status, 0, corrected.stdout + corrected.stderr);
			const absolute = join(repo.root, "message with spaces.txt");
			writeFileSync(absolute, `${review}\n`);
			const run = () => repo.gitResult("hook", "run", "commit-msg", "--", absolute);
			const absoluteRejected = run();
			assert.equal(absoluteRejected.status, 1, absoluteRejected.stdout + absoluteRejected.stderr);
			assert.match(absoluteRejected.stderr, /Class: <state-state>\. Rung:/);
			writeFileSync(absolute, `${review}\n\n${annotation}\n`);
			const absoluteCorrected = run();
			assert.equal(absoluteCorrected.status, 0, absoluteCorrected.stdout + absoluteCorrected.stderr);
		} finally {
			repo.remove();
		}
	});
}

test("doctor names each problem in the setup, with what to do about it", () => {
	const repo = repository();
	try {
		assert.match(repo.marram(repo.root, "doctor").stdout, /✗ No marram\.config\.mjs in .* or above it: `marram init` writes one/);

		writeFileSync(join(repo.root, "marram.config.mjs"), 'export default { gate: { tiers: { defualt: [] } } };');
		const invalid = repo.marram(repo.root, "doctor");
		assert.equal(invalid.status, 1);
		assert.match(invalid.stdout, /✗ marram\.config\.mjs: gate\.tiers\.defualt isn't something Marram reads: did you mean gate\.tiers\.default\?/);

		repo.install();
		writeFileSync(join(repo.root, "marram.config.mjs"), [
			'const tests = [{ name: "tests", run: ["no-such-command-here", "x"] }, { name: "more", run: ["no-such-command-here"] }];',
			'export default {',
			'	gate: { tiers: { fast: tests, default: tests } },',
			'	review: { classes: "docs/classes.md" },',
			'	probes: { faults: [{ name: "gone", patch: "probes/gone.patch", run: ["node", "x"], expect: "y" }, { name: "stale", patch: "probes/stale.patch", run: ["node", "x"], expect: "y" }] },',
			'};',
		].join("\n"));
		// A patch made before the code it changes was edited: the probe would find it doesn't apply only when it runs.
		mkdirSync(join(repo.root, "probes"));
		writeFileSync(join(repo.root, "probes", "stale.patch"), "--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-old\n+faulty\n");
		writeFileSync(join(repo.root, "value.txt"), "edited\n");
		mkdirSync(join(repo.root, ".githooks"));
		writeFileSync(join(repo.root, ".githooks", "pre-push"), `#!/bin/sh\nexec node "$(git rev-parse --show-toplevel)/node_modules/@raresportan/marram/bin/marram.mjs" hook pre-push\n`);
		chmodSync(join(repo.root, ".githooks", "pre-push"), 0o644);
		repo.git("config", "core.hooksPath", ".githooks");
		const result = repo.marram(repo.root, "doctor");
		assert.equal(result.status, 1);
		const lines = result.stdout.split("\n");
		const expected = [
			"! gate.tiers.full isn't set: `marram gate full` refuses to run",
			`✗ no-such-command-here isn't on PATH, or a file from ${repo.root}, so the stages tests, more can't run`,
			"✗ .verify/ isn't ignored by Git: add it to .gitignore, or each run's logs show up as changes",
			...(process.platform === "win32" ? [] : ["✗ .githooks/pre-push isn't executable, so git skips it: `chmod +x .githooks/pre-push`"]),
			"! No commit-msg hook in .githooks runs `marram commit-lint \"$1\"`, so a review fix's classes and rungs are checked only by CI, if at all",
			"✗ review.classes is docs/classes.md, which doesn't exist",
			'✗ probe "gone": its patch, probes/gone.patch, doesn\'t exist',
			'✗ probe "stale": probes/stale.patch no longer applies (error: patch failed: value.txt:1), so the probe can\'t run: make the same fault in the current code and write the patch again',
		];
		for (const line of expected) assert.ok(lines.includes(line), `${line}\n---\n${result.stdout}`);
		// A hook git skips doesn't gate a push, whatever it says.
		if (process.platform !== "win32") assert.ok(!lines.some((line) => line.startsWith("✓ .githooks/pre-push")), result.stdout);
		writeFileSync(join(repo.root, "value.txt"), "old\n");
		assert.doesNotMatch(repo.marram(repo.root, "doctor").stdout, /probe "stale"/, "a patch that applies to the code as it is was reported");

		writeFileSync(join(repo.root, "marram.config.mjs"), 'export default { gate: { tiers: { fast: [], default: [{ name: "n", run: ["node", "-v"] }], full: [] } } };');
		writeFileSync(join(repo.root, ".githooks", "commit-msg"), '#!/bin/sh\nexec npx marram commit-lint "$1"\n');
		chmodSync(join(repo.root, ".githooks", "commit-msg"), 0o755);
		assert.match(repo.marram(repo.root, "doctor").stdout, /✗ \.githooks\/commit-msg runs commit-lint, but marram\.config\.mjs has no review\.classes for it to check against/);
	} finally {
		repo.remove();
	}
});
