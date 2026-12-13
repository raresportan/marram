// Every gate, doctor and hook command in the setups that crashed it before (outside Git, R08; a cache input that is a
// folder, R11; a nested project, R06) and their neighbours. With MARRAM_DEBUG set, an error nobody handled prints its
// stack, so a command that crashed shows here even when the CLI's last-resort handler kept it from failing open.
// Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../../bin/marram.mjs", import.meta.url));
const STACK = /\n\s+at .+:\d+:\d+/;
const stage = { name: "check", run: ["node", "-e", ""] };
const configText = (gate = {}) => `export default ${JSON.stringify({ gate: { logs: "logs", tiers: { fast: [stage], default: [stage], full: [stage] }, ...gate } })};\n`;
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** A folder with a project in it; `cwd` is where marram runs, `judgeable` whether a gate can record a verdict there. */
const ENVIRONMENTS = {
	"outside Git": (root) => ({ cwd: root, files: { "marram.config.mjs": configText() }, judgeable: false }),
	"a repository with no commits": (root) => ({ cwd: root, git: true, files: { "marram.config.mjs": configText() }, judgeable: true }),
	"a committed repository": (root) => ({ cwd: root, git: true, commit: true, files: { "marram.config.mjs": configText() }, judgeable: true }),
	"a nested project": (root) => ({ cwd: join(root, "app"), top: root, git: true, commit: true, files: { "app/marram.config.mjs": configText() }, judgeable: true }),
	"a path with spaces": (root) => ({ cwd: join(root, "my project"), top: join(root, "my project"), git: true, commit: true, files: { "my project/marram.config.mjs": configText() }, judgeable: true }),
	"a missing cache input": (root) => ({ cwd: root, git: true, commit: true, files: { "marram.config.mjs": configText({ cache: { inputs: { files: [".toolchain"] } } }) }, judgeable: true }),
	"a cache input that is a folder": (root) => ({ cwd: root, git: true, commit: true, folders: [".toolchain"], files: { "marram.config.mjs": configText({ cache: { inputs: { files: [".toolchain"] } } }) }, judgeable: false }),
	"a config that throws": (root) => ({ cwd: root, git: true, commit: true, files: { "marram.config.mjs": 'throw new Error("config exploded");\n' }, judgeable: false }),
	"no config": (root) => ({ cwd: root, git: true, commit: true, files: {}, judgeable: false }),
};

/** Each command, what it's given on stdin, and the exit codes it may end with: a hook's failure code is the one that blocks. */
const COMMANDS = [
	{ args: ["gate", "fast"], codes: [0, 1] },
	{ args: ["gate"], codes: [0, 1] },
	{ args: ["gate", "full", "--json"], codes: [0, 1] },
	{ args: ["gate", "--explain"], codes: [0, 1] },
	{ args: ["gate", "full", "--explain", "--json"], codes: [0, 1] },
	{ args: ["doctor"], codes: [0, 1] },
	{ args: ["hook", "claude-turn"], stdin: () => JSON.stringify({ session_id: "s" }), codes: [0, 1] },
	{ args: ["hook", "finish"], codes: [0, 1], guards: true },
	{ args: ["hook", "claude-stop"], stdin: () => JSON.stringify({ session_id: "a turn that started before marram noted it" }), codes: [0, 2], guards: true },
	{ args: ["hook", "pre-push"], stdin: (sha) => `refs/heads/main ${sha} refs/heads/main ${"0".repeat(40)}\n`, codes: [0, 1], guards: true },
];

function setUp(make) {
	const root = mkdtempSync(join(tmpdir(), "marram-env-"));
	const env = make(root);
	const top = env.top ?? root;
	mkdirSync(env.cwd, { recursive: true });
	for (const folder of env.folders ?? []) mkdirSync(join(root, folder), { recursive: true });
	for (const [path, text] of Object.entries(env.files)) writeFileSync(join(root, path), text);
	writeFileSync(join(top, ".gitignore"), "logs/\n.toolchain\n");
	let sha = "1".repeat(40);
	if (env.git) git(top, "init", "-q");
	if (env.commit) {
		git(top, "add", "-A");
		git(top, "commit", "-qm", "start");
		sha = git(top, "rev-parse", "HEAD");
	}
	return { root, sha, ...env };
}

const marram = (cwd, args, input) => new Promise((done) => {
	const child = spawn(process.execPath, [BIN, ...args], { cwd, env: { ...process.env, MARRAM_DEBUG: "1" } });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk) => (stdout += chunk));
	child.stderr.on("data", (chunk) => (stderr += chunk));
	child.on("close", (status, signal) => done({ status, signal, stdout, stderr }));
	child.stdin.end(input);
});

// The setups are apart from each other, so they run side by side; within one, commands run in order, as a hook's would.
test("every command, in each setup, ends with a code it documents and no unhandled error", { concurrency: true }, async (t) => {
	await Promise.all(Object.entries(ENVIRONMENTS).map(([name, make]) => t.test(name, async () => {
		const env = setUp(make);
		try {
			const found = [];
			for (const { args, stdin, codes, guards } of COMMANDS) {
				const result = await marram(env.cwd, args, stdin?.(env.sha) ?? "");
				const label = `marram ${args.join(" ")}`;
				if (STACK.test(result.stderr)) found.push(`${label} crashed: ${result.stderr.trim().split("\n").slice(0, 3).join(" | ")}`);
				else if (!codes.includes(result.status)) found.push(`${label} exited ${result.status ?? result.signal}, not ${codes.join(" or ")}: ${result.stderr.trim().split("\n")[0]}`);
				// Where no gate can judge the code, a hook that guards something must stop it.
				else if (guards && !env.judgeable && result.status === 0) found.push(`${label} let work through where no gate can judge it`);
			}
			assert.deepEqual(found, []);
		} finally {
			rmSync(env.root, { recursive: true, force: true });
		}
	})));
});
