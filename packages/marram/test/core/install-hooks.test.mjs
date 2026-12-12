import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { spawnable } from "../../src/core/command.mjs";

const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
const { scripts: { hooks, prepare } } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));

for (const existing of ["none", "local", "inherited", "default hook", "outside Git"]) {
	test(`installing bundled hooks preserves the repo setup with ${existing}`, () => {
		const scratch = mkdtempSync(join(tmpdir(), "marram-install-hooks-"));
		try {
			const global = join(scratch, "gitconfig");
			const root = join(scratch, "repo");
			mkdirSync(join(root, ".githooks"), { recursive: true });
			writeFileSync(join(root, ".githooks", "pre-push"), "#!/bin/sh\n", { mode: 0o755 });
			writeFileSync(global, "");
			const workspace = join(root, "packages", "marram");
			mkdirSync(workspace, { recursive: true });
			writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["packages/*"], scripts: { hooks, prepare } }));
			writeFileSync(join(workspace, "package.json"), JSON.stringify({ name: "@raresportan/marram", scripts: { build: "node build.cjs" } }));
			writeFileSync(join(workspace, "build.cjs"), 'require("node:fs").writeFileSync("built", "yes");\n');
			symlinkSync(join(REPO, "scripts"), join(root, "scripts"), "junction");
			const env = { ...process.env, GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: "1" };
			const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
			if (existing !== "outside Git") git("init", "--quiet");
			if (existing === "local") git("config", "--local", "core.hooksPath", "local-hooks");
			if (existing === "inherited") git("config", "--global", "core.hooksPath", "shared-hooks");
			if (existing === "default hook") {
				mkdirSync(join(root, ".git", "hooks"), { recursive: true });
				writeFileSync(join(root, ".git", "hooks", "pre-commit"), "#!/bin/sh\n", { mode: 0o755 });
			}
			const npm = spawnable("npm", ["run", "prepare"], { cwd: root, env });
			for (let run = 0; run < 2; run++) {
				const result = spawnSync(npm.file, npm.args, { ...npm.options, cwd: root, env, encoding: "utf8" });
				assert.equal(result.status, 0, result.stderr);
				assert.equal(existsSync(join(workspace, "built")), true);
				rmSync(join(workspace, "built"));
				if (existing === "outside Git") continue;
				const local = spawnSync("git", ["config", "--local", "--get", "core.hooksPath"], { cwd: root, env, encoding: "utf8" });
				assert.equal(local.stdout.trim(), { none: ".githooks", local: "local-hooks" }[existing] ?? "");
				if (existing === "inherited") assert.equal(git("config", "core.hooksPath"), "shared-hooks");
			}
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
	});
}
