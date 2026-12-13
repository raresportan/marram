// What the gate said about each state of the working tree, so a hook doesn't run it again for code it has judged.
// Kept in the repository's git folder (shared by its worktrees): marram-gate.json.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { closeSync, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, posix, relative, resolve } from "node:path";
import { selectVerdict, stageText } from "./gate-plan.mjs";
import { withLock, writeWhole } from "./owned.mjs";

export { stageText } from "./gate-plan.mjs";

const KEEP = 50;
// What the lock guards takes milliseconds, so a lock this old was left by a hook that was killed.

/** Whether `cwd` is in a Git working tree, where a verdict has a tree to be kept for. */
export const inWorkTree = (cwd) => spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd, encoding: "utf8" }).stdout?.trim() === "true";

export const git = (cwd, args, env = {}) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...env } }).replace(/\r?\n$/, "");

/** The working tree as a git tree hash: tracked and untracked files, not ignored ones. Same hash, same code. */
export function treeOf(cwd, { readOnly = false } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "marram-gate-"));
	const index = join(dir, "index");
	try {
		// A copy of the real index, so unchanged files aren't hashed again.
		const real = resolve(cwd, git(cwd, ["rev-parse", "--git-path", "index"]));
		if (existsSync(real)) copyIndex(real, index);
		const env = { GIT_INDEX_FILE: index };
		if (readOnly) {
			const objects = resolve(cwd, git(cwd, ["rev-parse", "--git-path", "objects"]));
			env.GIT_OBJECT_DIRECTORY = join(dir, "objects");
			mkdirSync(env.GIT_OBJECT_DIRECTORY);
			env.GIT_ALTERNATE_OBJECT_DIRECTORIES = [JSON.stringify(objects), process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES].filter(Boolean).join(delimiter);
		}
		git(cwd, ["add", "-A"], env);
		return git(cwd, ["write-tree"], env);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * Copy the index at `real` to `copy`, never newer than the index it copied. Git trusts a file whose size and mtime match
 * its entry unless the entry is as new as the index file, so a newer copy would hide a same-size edit made in the second
 * that entry was recorded. The contents and the time come from one open file: git replaces its index by renaming a new
 * one over it, and reading the time by path could take the new index's time for the old contents. The time is that
 * file's whole second, since a Date would round 0.9999 s up to the next one. Older only means more files are read again.
 * `afterRead` runs between reading the contents and the time, for a test to replace the index there.
 */
export function copyIndex(real, copy, afterRead = () => {}) {
	const fd = openSync(real, "r");
	try {
		const contents = readFileSync(fd);
		afterRead();
		const second = Number(fstatSync(fd, { bigint: true }).mtimeNs / 1_000_000_000n);
		writeFileSync(copy, contents);
		utimesSync(copy, second, second);
	} finally {
		closeSync(fd);
	}
}

const statePath = (cwd) => join(resolve(cwd, git(cwd, ["rev-parse", "--git-common-dir"])), "marram-gate.json");

export function readState(cwd) {
	try {
		const state = JSON.parse(readFileSync(statePath(cwd), "utf8"));
		return { trees: state.trees ?? {}, sessions: state.sessions ?? {} };
	} catch {
		return { trees: {}, sessions: {} };
	}
}

/**
 * Read, change and write the state under its lock, so hooks running at once don't lose each other's changes; returns
 * what `change` returns. Written whole, so a reader never sees half a file. The lock names its holder (owned.mjs), so a
 * gate that died holding it doesn't keep others out.
 * Only the newest entries are kept.
 */
export function updateState(cwd, change) {
	const path = statePath(cwd);
	// .locks, not 0.3's .lock folder: a 0.3 process could remove that whole, generations and all.
	return withLock(`${path}.locks`, () => {
		const state = readState(cwd);
		const result = change(state);
		const newest = (rows) => Object.fromEntries(Object.entries(rows).sort(([, a], [, b]) => b.at - a.at).slice(0, KEEP));
		writeWhole(path, JSON.stringify({ trees: newest(state.trees), sessions: newest(state.sessions) }, null, 2));
		return result;
	});
}

// The secret that stage keys are made with, in its own file beside the state and readable only by its owner: the state
// holds keys, and with the secret beside them a reader could check guesses at a stage's low-entropy values.
const keyPath = (cwd) => join(resolve(cwd, git(cwd, ["rev-parse", "--git-common-dir"])), "marram-gate.key");

const SECRET = /^[0-9a-f]{64}$/;

/** The secret at `path` if it's a whole one, or undefined. */
function readSecret(path) {
	try {
		const text = readFileSync(path, "utf8");
		return SECRET.test(text) ? text : undefined;
	} catch (error) {
		if (error.code === "ENOENT") return undefined;
		throw error;
	}
}

/**
 * Leave `file` readable by its owner only. On Windows a file's mode doesn't do that, so its inherited permissions are
 * removed and its owner given full control (icacls); where that fails, the file keeps what its folder gives.
 */
function ownerOnly(file) {
	if (process.platform !== "win32") return;
	const user = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
	if (user) spawnSync("icacls", [file, "/inheritance:r", "/grant:r", `${user}:F`], { stdio: "ignore" });
}

/**
 * The secret for stage keys, or undefined when there's none yet; `create` makes it then. It's written whole to a file
 * of its own, made owner-only, and only then published under its name with a hard link, which fails if a secret is
 * already there: a gate starting at the same moment reads a whole secret or none, and both end up with the same one.
 * One that isn't whole (written some other way, or cut short) counts as none, and `create` replaces it.
 */
function secretOf(cwd, create) {
	const path = keyPath(cwd);
	const found = readSecret(path);
	if (found !== undefined || !create) return found;
	const staged = `${path}.${process.pid}.tmp`;
	try {
		writeFileSync(staged, randomBytes(32).toString("hex"), { mode: 0o600 });
		ownerOnly(staged);
		try {
			linkSync(staged, path);
		} catch {
			// Another gate published one first (keep theirs), or what's there isn't whole, or the file system has no hard
			// links: then a rename puts this one there.
			if (readSecret(path) === undefined) renameSync(staged, path);
		}
	} finally {
		rmSync(staged, { force: true });
	}
	return readSecret(path);
}

/** The opted-in inputs and their fingerprints. Missing files have a distinct, reusable value. */
export function cacheInputs(cwd, gate) {
	const { runtime, files = [] } = gate?.cache?.inputs ?? {};
	const selected = [];
	if (runtime) selected.push(["runtime", process.version, process.platform, process.arch]);
	for (const file of [...new Set(files)].sort()) {
		const path = join(cwd, file);
		try {
			if (!statSync(path).isFile()) throw new Error("not a file");
			selected.push(["file", file, createHash("sha256").update(readFileSync(path)).digest("hex")]);
		} catch (error) {
			if (error.code !== "ENOENT") throw new Error(`Cannot fingerprint gate.cache.inputs.files entry ${JSON.stringify(file)}: use a readable regular file.`);
			selected.push(["file", file, null]);
		}
	}
	return selected;
}

/**
 * Each file a verdict depends on, as how it was last written: the files the tree holds (tracked, and untracked but not
 * ignored) and the selected cache inputs. A gate compares the tree at its start and end, so an edit undone while it ran
 * (a check that writes a file and puts it back, or a person who tries a change and reverts it) leaves the same tree, but
 * not the same stamps: the file was written. A file made and removed within the run leaves no stamp at either end.
 */
export function stamps(cwd, gate) {
	// One spelling for both lists: Git names the top by its real path, past a link or a Windows short name (RUNNER~1).
	const root = canonical(cwd);
	const top = canonical(git(cwd, ["rev-parse", "--show-toplevel"]));
	const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: top, encoding: "utf8", maxBuffer: 1 << 30 });
	const files = [...listed.split("\0").filter(Boolean).map((file) => join(top, file)), ...(gate?.cache?.inputs?.files ?? []).map((file) => join(root, file))];
	const found = new Map();
	for (const file of files) {
		try {
			const { mtimeNs, ctimeNs, size, ino } = lstatSync(file, { bigint: true });
			found.set(file, `${mtimeNs}:${ctimeNs}:${size}:${ino}`);
		} catch (error) {
			if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
			found.set(file, null);
		}
	}
	return found;
}

/** The files written since `before` (stamps), project-relative with /, less those `gate.rewrites` says a check rewrites. */
export function touched(cwd, gate, before, after = stamps(cwd, gate)) {
	const excused = (file) => !file.startsWith("../") && (gate?.rewrites ?? []).some((pattern) => posix.matchesGlob(file, pattern));
	const changed = [...new Set([...before.keys(), ...after.keys()])].filter((file) => (before.get(file) ?? null) !== (after.get(file) ?? null));
	const root = canonical(cwd);
	return [...new Set(changed.map((file) => relative(root, file).split("\\").join("/")))].filter((file) => !excused(file)).sort();
}

/** A folder's path as the file system spells it: no links, and on Windows, long names. */
const canonical = (folder) => realpathSync.native(folder);

/** `{ inputs }`, or `{ error }` naming the cache input that can't be fingerprinted, so callers report it, not crash. */
export function readCacheInputs(cwd, gate) {
	try {
		return { inputs: cacheInputs(cwd, gate) };
	} catch (error) {
		return { error: error.message };
	}
}

/**
 * A function from a tier's stages to the key a verdict on them keeps, for the project's `gate` configuration. The key is
 * an HMAC over each stage's command, arguments and `env`, and over the inherited variables `gate.env` names (each one's
 * value, or that it's unset): what decides whether a verdict still answers for the stages as the gate would run them
 * now. Other inherited variables don't count, since PATH, the terminal's and a hook's own differ from run to run. The key
 * gives away nothing of what it's over, which may hold secrets. With no secret yet and `create` unset, there are no keys.
 */
export function stageKeys(cwd, gate, { create = false, inputs = cacheInputs(cwd, gate) } = {}) {
	const secret = secretOf(cwd, create);
	if (secret === undefined) return () => undefined;
	const inherited = [...(gate?.env ?? [])].sort().map((name) => [name, process.env[name] ?? null]);
	const rewrites = [...new Set(gate?.rewrites ?? [])].sort();
	return (stages, purpose) => {
		if (!Array.isArray(stages)) return undefined;
		const over = [stages.map(stageText), inherited];
		if (inputs.length > 0) over.push(inputs);
		// What a pass forgave: one recorded while a check could rewrite a path doesn't count once it can't.
		if (rewrites.length > 0) over.push(["rewrites", rewrites]);
		return createHmac("sha256", secret).update(JSON.stringify(purpose === undefined ? over : [purpose, ...over])).digest("hex");
	};
}

// Versions invalidate full verdicts recorded with earlier stage reuse or coverage rules.
export const FULL_VERDICT = "full:3";
export const COVERS_DEFAULT = "covers-default:4";

/**
 * `{ passed, tier, stage?, log?, stages, coversDefault?, at }` for a tree `tier` (the default gate, or the full one)
 * passed, or failed less than 15 minutes ago, running the stages the project's `gate` configuration (as loaded now)
 * gives it. The configuration may build its stages from the environment, so the same tree can need other stages than
 * a verdict ran: that verdict doesn't count. A full pass counts for the default gate when it ran the default stages the
 * configuration gives now.
 */
export function verdictOf(cwd, tree, tier, gate, { inputs } = {}) {
	const key = stageKeys(cwd, gate, { inputs });
	const wanted = key(gate?.tiers?.[tier], tier === "full" ? FULL_VERDICT : undefined);
	if (wanted === undefined) return undefined;
	const { trees } = readState(cwd);
	const project = projectTreeKey(cwd, tree);
	const own = trees[verdictKey(project, tier, wanted)];
	const covering = [];
	if (tier === "default") {
		const full = `${verdictKey(project, "full")}:`;
		const covers = key(gate?.tiers?.[tier], COVERS_DEFAULT);
		for (const [slot, verdict] of Object.entries(trees)) {
			if (slot.startsWith(full) && verdict.passed && verdict.coversDefault === covers) covering.push(verdict);
		}
	}
	return selectVerdict(own, covering, { now: Date.now(), maxAgeMs: gate?.cache?.maxAgeMs });
}

/** The config directory within the worktree distinguishes projects sharing the same Git tree and state file. */
export const projectTreeKey = (cwd, tree) => JSON.stringify([git(cwd, ["rev-parse", "--show-prefix"]), tree]);

/**
 * Where a verdict is kept: per project and tree, tier, and the key of the stages it ran, so gates running other stages on
 * the same tree (another environment, at the same time) keep a verdict each.
 */
export const verdictKey = (projectTree, tier, stages) => `${tier === "full" ? `${projectTree}:full` : projectTree}${stages === undefined ? "" : `:${stages}`}`;
