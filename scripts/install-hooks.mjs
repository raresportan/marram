import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defaultHooks, git } from "../packages/marram/src/core/init.mjs";

const root = process.cwd();
if (
	git(root, "rev-parse", "--show-prefix") === "" &&
	git(root, "rev-parse", "--is-inside-work-tree") === "true" &&
	existsSync(join(root, ".githooks", "pre-push")) &&
	git(root, "config", "--get", "core.hooksPath") === undefined &&
	defaultHooks(root).names.length === 0
) {
	execFileSync("git", ["config", "--local", "core.hooksPath", ".githooks"], { cwd: root });
}
