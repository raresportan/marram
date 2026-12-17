// Every code block in the docs is run, checked against what runs it for real, or listed with why it can't be. Four of
// this branch's fixes (R04, R05, R06, R10) were examples a reader couldn't follow as written, each found by hand.
// A block's key is its file and first line (after any shebang): an edited first line, or a new block, has to be placed in BLOCKS again.
// Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { problems as commitProblems, classesIn } from "../../src/core/commit-lint.mjs";
import { importConfig, problems } from "../../src/core/config.mjs";
import { spawnable } from "../../src/core/command.mjs";

const REPO = resolve(import.meta.dirname, "../../../..");
const read = (file) => readFileSync(join(REPO, file), "utf8");

/** Each fenced block in the repository's tracked Markdown, outside the example app: `{ file, line, lang, text, key }`. */
function inventory() {
	const files = execFileSync("git", ["ls-files", "-z", "--", "*.md", ":!examples/**"], { cwd: REPO, encoding: "utf8" }).split("\0").filter(Boolean);
	const blocks = [];
	for (const file of files) {
		const lines = read(file).split("\n");
		let open;
		for (const [i, line] of lines.entries()) {
			const fence = /^```(\S*)\s*$/.exec(line);
			if (!fence) continue;
			if (open === undefined) open = { line: i + 1, lang: fence[1] };
			else {
				const text = lines.slice(open.line, i).join("\n");
				// A shebang starts every shell hook, so it says nothing about which one this is.
				const first = text.split("\n").find((part) => part.trim() !== "" && !part.startsWith("#!"))?.trim() ?? "";
				blocks.push({ file, line: open.line, lang: open.lang, text, key: `${file} › ${first}` });
				open = undefined;
			}
		}
	}
	return blocks;
}

const exempt = (reason) => ({ exempt: reason });
const tested = (file, name) => ({ tested: { file, name } });

/**
 * How each block is verified. `config` loads a whole marram.config.mjs; `config:gate` and `config:root` load a fragment
 * inside `gate` or at the top; `hook` is the same as one of this repository's own hooks, which run on each commit and
 * push; `class-line` is a review fix's annotation commit-lint accepts; `quickstart` and `generic` are run by the scenario
 * tests below; `tested` names another test that runs it.
 */
const BLOCKS = {
	"docs/quickstart.md › mkdir marram-quickstart": "quickstart",
	"docs/quickstart.md › git add .": "quickstart",
	"docs/quickstart.md › printf 'export const total = 1;\\n' > total.mjs": "quickstart",
	"docs/quickstart.md › mkdir marram-manual": "quickstart",
	"docs/quickstart.md › cat > marram.config.mjs <<'EOF'": "quickstart",
	"docs/quickstart.md › touch ready.txt": "quickstart",
	"docs/agents/generic.md › npx marram hook finish": "generic",
	"docs/agents/generic.md › const checks = [{ name: \"message\", run: [\"node\", \"check.mjs\"] }];": "generic",
	"docs/agents/generic.md › import { readFileSync } from \"node:fs\";": "generic",
	"docs/gate.md › const tests = [{ name: \"tests\", run: [\"python\", \"-m\", \"pytest\"] }];": "config",
	"docs/gate.md › const npm = (name, ...args) => ({ name, run: [\"npm\", ...args] });": "config",
	"docs/tally.md › const npm = (name, ...args) => ({ name, run: [\"npm\", ...args] });": "config",
	"docs/gate.md › cache: { inputs: { runtime: true, files: [\".toolchain-stamp\"] } },": "config:gate",
	"docs/gate.md › review: { classes: \"docs/mistake-classes.md\" },": "config:root",
	"docs/gate.md › rewrites: [\"src/generated/**\", \"test/fixtures/**\"],": "config:gate",
	"docs/verification.md › probes: {": "config:root",
	"docs/gate.md › # .githooks/pre-push": { hook: ".githooks/pre-push" },
	"docs/gate.md › exec node \"$(git rev-parse --show-toplevel)/node_modules/@raresportan/marram/bin/marram.mjs\" commit-lint \"$1\"": { hook: ".githooks/commit-msg" },
	"docs/mistake-classes.md › Class: rule. Rung: unit (ratchet.test.mjs fails without it)": "class-line",
	"docs/tally.md › Class: state. Rung: lint (rules fails without it)": "class-line",
	"docs/gate.md › git commit --allow-empty -m \"Fix review findings\" -m \"Class: state. Rung: lint (rules fails without it)\"": "class-line",
	"docs/agents/claude-code.md › {": tested("packages/marram/test/core/hook.test.mjs", "the documented Claude hooks skip unchanged turns, retry failures, and allow a corrected tree"),
	"docs/presets.md › import { runRules, finish } from \"@raresportan/marram/core/ratchet\";": tested("packages/marram/test/react/effect-lint.test.mjs", "checks a .${extension} component and accepts the repaired version"),
	"docs/gate.md › message=$(node -p 'require(\"node:path\").resolve(process.argv[1])' -- \"$1\") || exit 1": tested("packages/marram/test/core/setup.test.mjs", "commit-msg hook accepts Git's relative and absolute message paths"),
	"docs/gate.md › npm install --save-dev @raresportan/marram": exempt("the registry install: the quickstart runs the same line against this package"),
	"docs/tally.md › npm install --save-dev @raresportan/marram": exempt("the registry install: the quickstart runs the same line against this package"),
	"README.md › npm install --save-dev @raresportan/marram": exempt("the registry install and init sequence: the quickstart runs the same commands against this package"),
	"README.md › Gate (default). Logs: .verify/gate-default-2026-12-17T08-42-10-123Z-4821": exempt("sample terminal output of a failed gate stage"),
	"README.md › %% Gate, hooks, and verdict cache": exempt("Mermaid diagram showing the gate, hook, and verdict cache flow"),
	"README.md › %%{init: {'flowchart': {'wrappingWidth': 400}}}%%": exempt("Mermaid diagram showing the trust ladder and defect-to-guard feedback loop"),
	"packages/marram/README.md › npm install --save-dev @raresportan/marram": exempt("the registry install and init sequence: the quickstart runs the same commands against this package"),
	"docs/agents/cursor.md › npx marram hook finish": exempt("the same command the generic guide's scenario runs"),
	"docs/agents/cursor.md › ---": exempt("a Cursor rule for an agent to read, not a command"),
	"docs/agents/codex.md › ## Before completing a code change": exempt("AGENTS.md text for an agent to read, not a command"),
	"docs/journeys.md › export async function counts(session: Session): Promise<void> {": exempt("Tally's counting journey, trimmed; Tally's journeys stage runs the original"),
	"docs/journeys.md › - **Counting.** Click the button; the count goes up and survives a restart.": exempt("the feature-map format; Tally's feature-map stage checks its own map"),
	"docs/journeys.md › await runJourneys({ chosen, run, evidence, concurrency: 2, alone: (journey) => JOURNEYS[journey].alone !== undefined,": exempt("a call inside an app's verify script; run.test.mjs covers concurrency and alone"),
	"docs/journeys.md › counterIpc.handle((channel, handler) => ipcMain.handle(channel, (event, ...args) => {": exempt("Electron main-process wiring, which needs Electron; Tally's journeys run it"),
	"docs/ratchets.md › import { importsOf } from \"@raresportan/marram/core/boundaries\";": exempt("a rule sketch for a project's rules script; boundaries.test.mjs covers importsOf"),
	"docs/ratchets.md › allowed: { \"legacy/poller.ts\": { count: 3, reason: \"Move the three timers to Scope as their callers migrate\" } }": exempt("one rule's allowed entry; ratchet.test.mjs covers counts"),
	"docs/ratchets.md › runRules({": exempt("a call shape; ratchet.test.mjs covers runRules"),
	"docs/tally.md › | Class | What goes wrong | Rungs that guard it |": exempt("a table header to copy; commit-lint.test.mjs covers classesIn"),
	"docs/tally.md › src/features/counter/": exempt("a folder layout, not code"),
	"docs/tally.md › import { importBoundaries } from \"@raresportan/marram/core/boundaries\";": exempt("Tally's boundary rule, trimmed; Tally's rules stage runs the original"),
	"docs/verification.md › marram replay main test/store.test.ts --expect \"stored value\" -- npx vitest run test/store.test.ts -t \"reads one\"": exempt("needs a vitest project; replay.test.mjs covers --expect with a command"),
};

const blocks = inventory();
const byKey = new Map(blocks.map((block) => [block.key, block]));
const blocksFor = (how) => blocks.filter((block) => BLOCKS[block.key] === how);

test("every documented code block is run, checked or says why it isn't", () => {
	const keys = blocks.map(({ key }) => key);
	assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), [], "two blocks in one file start with the same line: make one first line distinct");
	assert.deepEqual(blocks.filter(({ key }) => !(key in BLOCKS)).map(({ file, line, key }) => `${file}:${line} ${key}`), [], "a code block that nothing runs: add it to BLOCKS in docs.test.mjs with how it's verified");
	assert.deepEqual(Object.keys(BLOCKS).filter((key) => !byKey.has(key)), [], "a BLOCKS entry for a block that's gone or whose first line changed");
	for (const [key, how] of Object.entries(BLOCKS)) {
		if (how.tested === undefined) continue;
		const source = read(how.tested.file);
		assert.ok(source.includes(how.tested.name), `${key}: ${how.tested.file} has no test named "${how.tested.name}"`);
		assert.ok(source.includes(byKey.get(key).file.split("/").at(-1)), `${key}: ${how.tested.file} doesn't read ${byKey.get(key).file}`);
	}
});

test("documented configurations load and pass the config check", async () => {
	const root = mkdtempSync(join(tmpdir(), "marram-docs-config-"));
	try {
		const stage = '{ name: "check", run: ["node", "-e", ""] }';
		const module = {
			config: (text) => text,
			"config:gate": (text) => `export default { gate: { tiers: { default: [${stage}] }, ${text} } };\n`,
			"config:root": (text) => `export default { gate: { tiers: { default: [${stage}] } }, ${text} };\n`,
		};
		const checked = Object.keys(module).flatMap(blocksFor);
		assert.ok(checked.length >= 6, "the configuration blocks went missing from the inventory");
		for (const [i, { key, text }] of checked.entries()) {
			const folder = join(root, String(i));
			mkdirSync(folder);
			writeFileSync(join(folder, "marram.config.mjs"), module[BLOCKS[key]](text));
			assert.deepEqual(problems(await importConfig(folder)), [], key);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("documented hooks are the repository's own, which run on each commit and push", () => {
	for (const { key, text } of blocks.filter(({ key }) => BLOCKS[key]?.hook)) {
		const file = BLOCKS[key].hook;
		// The pre-push block opens with a comment naming where it goes.
		const lines = text.split("\n").filter((line) => line !== `# ${file}`);
		assert.deepEqual(lines.filter((line) => !line.startsWith("#!")), read(file).trimEnd().split("\n").filter((line) => !line.startsWith("#!")), `${key} differs from ${file}`);
	}
});

test("documented review annotations pass commit-lint", () => {
	const rules = { classes: classesIn(read("docs/mistake-classes.md")) };
	for (const { key, text } of blocksFor("class-line")) {
		const parts = [...text.matchAll(/-m "([^"]*)"/g)].map(([, part]) => part);
		const message = parts.length > 0 ? parts.join("\n\n") : `Fix review findings\n\n${text}`;
		assert.deepEqual(commitProblems(message, rules), [], key);
		// And the same message without the annotation is refused, so the block shows what the hook asks for.
		assert.notDeepEqual(commitProblems(message.split("\n\n")[0], rules), [], `${key} passes without its annotation`);
	}
});

// The scenarios install this package as a reader would install it from the registry: packed, offline, peers left out.
let scratch;
let tarball;
let env;
const INSTALL = "npm install --save-dev @raresportan/marram";

before(() => {
	scratch = mkdtempSync(join(tmpdir(), "marram-docs-"));
	const cache = join(scratch, ".npm");
	const pack = spawnable("npm", ["pack", "--offline", "--ignore-scripts", "--json", "--pack-destination", scratch, "--cache", cache]);
	const [packed] = JSON.parse(execFileSync(pack.file, pack.args, { ...pack.options, cwd: resolve(import.meta.dirname, "../.."), encoding: "utf8" }));
	tarball = join(scratch, packed.filename).split("\\").join("/");
	writeFileSync(join(scratch, "gitconfig"), "");
	// Not the test runner's own variables: node --test in a scratch project would report to this runner instead.
	const { NODE_TEST_CONTEXT, ...inherited } = process.env;
	env = {
		...inherited,
		GIT_CONFIG_GLOBAL: join(scratch, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
		GIT_AUTHOR_NAME: "Docs", GIT_AUTHOR_EMAIL: "docs@example.test", GIT_COMMITTER_NAME: "Docs", GIT_COMMITTER_EMAIL: "docs@example.test",
		npm_config_offline: "true", npm_config_cache: cache, npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false",
	};
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The sh a reader's shell would be: on Windows, Git's, beside the git on PATH. */
function sh() {
	if (process.platform !== "win32") return "sh";
	const core = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
	return join(dirname(dirname(dirname(core))), "bin", "sh.exe");
}

/** Run `script` from `cwd` as a reader would paste it: the folder it ends in, its last exit code and everything it said. */
function paste(script, cwd) {
	const where = join(scratch, "where");
	const installing = script.replace(INSTALL, `npm install --save-dev --legacy-peer-deps --ignore-scripts "${tarball}"`);
	// Git's sh on Windows says where it is as /d/a/…; -W says D:/a/…, which Node can start the next block in.
	const pwd = process.platform === "win32" ? "pwd -W" : "pwd -P";
	const result = spawnSync(sh(), ["-c", `${installing}\nstatus=$?\n${pwd} > "${where.split("\\").join("/")}"\nexit $status\n`], { cwd, env, encoding: "utf8", timeout: 120_000 });
	if (result.error !== undefined) throw new Error(`sh couldn't run this block in ${cwd}: ${result.error.message}\n${script}`);
	return { status: result.status, output: `${result.stdout}${result.stderr}`, cwd: readFileSync(where, "utf8").trim() };
}

test("the quickstart's commands do what it says, in order", () => {
	const work = join(scratch, "quickstart");
	mkdirSync(work);
	const steps = blocksFor("quickstart");
	assert.ok(steps.every(({ file }) => file === "docs/quickstart.md"));
	assert.ok(steps[0].text.includes(INSTALL) && steps[3].text.includes(INSTALL), "the quickstart's install line changed: update INSTALL");
	const remote = (...args) => spawnSync("git", ["--git-dir", join(work, "marram-quickstart-remote.git"), ...args], { env, encoding: "utf8" });
	// What the prose after each block says happens.
	const said = [
		{ status: 1, output: [/wrote \.githooks\/pre-push/, /Nothing to fix\./, /Gate failed at test\./, /0 !== 1/, /\.verify\//] },
		{ status: "not 0", output: [/The gate failed at test/], after: () => assert.notEqual(remote("rev-parse", "--verify", "--quiet", "main").status, 0, "the failing commit reached the remote") },
		{ status: 0, output: [/Gate passed/], after: (cwd) => assert.equal(remote("rev-parse", "main").stdout.trim(), execFileSync("git", ["rev-parse", "HEAD"], { cwd, env, encoding: "utf8" }).trim()) },
		{ from: work, status: 1, output: [/gate\.tiers\.default needs at least one check/] },
		{ status: 1, output: [/Nothing to fix\./, /Gate failed at ready\./, /Create ready\.txt to mark the project ready\./] },
		{ status: 0, output: [/Gate passed/] },
	];
	assert.equal(steps.length, said.length, "the quickstart has a block this test doesn't say the outcome of");
	let cwd = work;
	for (const [i, step] of steps.entries()) {
		const expected = said[i];
		const ran = paste(step.text, expected.from ?? cwd);
		const label = `quickstart block ${i + 1} (${step.file}:${step.line})`;
		if (expected.status === "not 0") assert.notEqual(ran.status, 0, `${label} should fail\n${ran.output}`);
		else assert.equal(ran.status, expected.status, `${label}\n${ran.output}`);
		for (const pattern of expected.output) assert.match(ran.output, pattern, label);
		expected.after?.(ran.cwd);
		cwd = ran.cwd;
	}
});

test("the generic completion guide's failure and recovery go as it says", () => {
	const project = join(scratch, "generic");
	mkdirSync(project);
	const guide = read("docs/agents/generic.md");
	const [command, config, check] = blocksFor("generic");
	const prepared = paste(`git init -q\n${INSTALL}\nprintf 'node_modules/\\n.verify/\\n' > .gitignore`, project);
	assert.equal(prepared.status, 0, prepared.output);
	writeFileSync(join(project, "marram.config.mjs"), `${config.text}\n`);
	writeFileSync(join(project, "check.mjs"), `${check.text}\n`);
	// The prose gives the steps inline: write the wrong message, run the command, then the right one.
	const [, wrong] = /Run `(printf 'goodbye\\n' > message\.txt)`/.exec(guide);
	const [, shown] = /shows `([^`]+)`/.exec(guide);
	const [, right] = /Run\s+`(printf 'hello\\n' > message\.txt)` and retry/.exec(guide);
	const failed = paste(`${wrong}\n${command.text}`, project);
	assert.equal(failed.status, 1, failed.output);
	assert.ok(failed.output.includes(shown), failed.output);
	const passed = paste(`${right}\n${command.text}`, project);
	assert.equal(passed.status, 0, passed.output);
});
