# Gate configuration and hooks

## Configure a project

Follow the [five-minute quickstart](quickstart.md) for a failing check, a blocked push and a passing gate.

Choose an [initialization preset](presets.md) for a generic, Node, React or Electron project. Omitting `--preset`
keeps automatic discovery.

Marram runs on Node. A gate stage can launch any executable available in the project environment.
For example, a Python service can use this `marram.config.mjs` in its Git repository:

```js
const tests = [{ name: "tests", run: ["python", "-m", "pytest"] }];
export default { gate: { logs: ".verify", tiers: { fast: tests, default: tests, full: tests } } };
```

Ignore `.verify/` in Git, install Marram as a development tool, and run `npx marram gate`.

`npx marram init` does that setup from the project's folder and leaves alone what's already there:
- it writes `marram.config.mjs`, with tiers from the `typecheck`, `lint` and `test` scripts in `package.json`, or empty
  tiers to fill;
- it adds `.verify/` to `.gitignore`;
- it installs a pre-push hook that runs `marram hook pre-push`, in `core.hooksPath`. If that isn't set, init sets it to
  `.githooks`, unless git already runs hooks from `.git/hooks`.

`npx marram doctor` lists what's still missing or wrong, and how to fix each one:
- the config, checked in full;
- a tier that runs nothing;
- a stage command that isn't on PATH;
- logs that Git doesn't ignore;
- a hook that's missing, not executable, or points at a Marram that isn't installed;
- a mistake-classes doc or probe patch that doesn't exist;
- a probe patch that no longer applies to the code, because an edit near what it changes moved or changed those lines.
  Make the same fault in the current code and write the patch again. A project can run `marram doctor` as a gate stage,
  so this is found before a push rather than when the probes next run.

It exits 1 when there's a problem to fix.
For a plain Node CLI, a stage can run `["node", "--test"]`. The TypeScript lints and Electron adapter are optional.
For named behavioral checks, import `runJourneys` from `@raresportan/marram/core/run` and provide a session with
a `checks` array of `{ label, ok }` observations. The runner writes the report and checks feature-map citations. A
session that can't be opened, or whose `dispose` throws, fails its journey (the latter as `cleanup` in the report), and
the run goes on to the next journey.
Projects can supply their own CLI, HTTP or browser driver. The [Tally tutorial](tally.md) demonstrates the Electron adapter.

## Run a tier

```bash
npm install --save-dev @raresportan/marram
```

A project says what its gate runs in `marram.config.mjs`:

```js
const npm = (name, ...args) => ({ name, run: ["npm", ...args] });
const fast = [npm("typecheck", "run", "typecheck"), npm("rules", "run", "rules")];
const standard = [...fast, npm("unit", "test"), npm("feature-map", "run", "verify", "--", "feature-map")];

export default {
	gate: { logs: ".verify", tiers: { fast, default: standard, full: [...standard, npm("build", "run", "build"), npm("journeys", "run", "verify")] } },
	review: { classes: "docs/mistake-classes.md" },
};
```

`marram gate fast` takes seconds, for each edit. `marram gate` takes minutes, before a task counts as done. `marram gate
full` adds what's slow, before merging. Stages run in order, the first failure stops the gate, and each stage's output
is kept in its own log. On failure the terminal shows up to 60 lines starting at the first failure marker, or the last
60 lines when the log has no marker. A stage that fails after the machine slept during it runs again, because that failure says
nothing about the code.

Stages that don't depend on each other can run at the same time: mark each with `concurrent: true`, as in
`{ ...npm("rules", "run", "rules"), concurrent: true }`. Consecutive marked stages run together, and the next stage
starts once they've all finished, so leave a stage that needs another's output (a typecheck after a build) unmarked,
after it. In a group, every stage runs to the end and the gate fails at the first of them, in order, that failed.
Running stages together doesn't change what a pass covers.

Logs go in `gate.logs`, `.verify` unless set, one folder per run. The newest 20 runs are kept and older ones removed;
`gate.keep` sets how many (`Infinity` keeps them all). Only the gate's own `gate-<tier>-<time>-<pid>` folders are removed,
and never one whose gate is still running, such as a long gate in another terminal or hook.

Every command checks the whole config when it loads it. A misspelled key (`gate.tiers.defualt`, with the key it's likely
meant to be) or a value of the wrong kind (a stage's `run` given as one string) is listed, and nothing runs.

## Hooks

```sh
# .githooks/pre-push
exec node "$(git rev-parse --show-toplevel)/node_modules/@raresportan/marram/bin/marram.mjs" hook pre-push
```

A push needs the default gate unless `gate.prePush` is `"full"`. When a default pass exists for the same tree and
configured checks, a full run can skip the matching leading groups. A group matches if it contains the same ordered
commands, arguments, environments and concurrency settings. A changed or inserted group ends reuse for that run.
Skipped stages have `passedByDefault: true` in the report.

A full pass can answer for the default gate in a hook if the full tier begins with **all** the default groups.
For example, if default runs `[test]` and full runs `[test, build]`, the full pass covers default. If full runs
`[build, test]`, finish needs a default verdict from the default plan.

A verdict records the result of checks on the Git tree and their configured cache inputs. A gate records a pass only
if no file in the tree, and no selected cache input, was written while its checks ran, even if it ended as it began:
a check may have read the file as it was in between. The gate still reports the checks' result, names the files and
records nothing, and the hooks say why they didn't accept it. A file made and removed within one run isn't seen.
Outside a Git working tree the gates still run their checks but record no verdict, and the hooks stop and say they
need one.

A check that rewrites tracked files the same way on every run, such as code generation followed by
`git diff --exit-code`, or tests that edit a fixture and restore it, lists them in `gate.rewrites`, paths or globs from
the project's root:

```js
rewrites: ["src/generated/**", "test/fixtures/**"],
```

A write to a listed file doesn't stop a pass from being recorded, so an edit undone there goes unseen. Changing the list
voids passes recorded under the old one.

Gate logs contain the output from the original run. Reuse skips running a command again, so it leaves its side
effects and generated files as they currently are. Use `marram gate full --fresh` when a skipped build would leave
stale or missing output, or when later stages need a side effect to happen on every run. Put required setup and
verification in one stage when they must run together.

Run `marram gate full --explain` to preview groups, stage decisions and the finish and pre-push requirements for
the current working tree. Add `--fresh` to see an explicit run without stage reuse. Hooks still follow their own
cache rules. Add `--json` for the same decisions with their reason codes. The preview skips stage execution and
writes neither gate logs nor verdicts.

A pass counts only while the configuration gives the same stages: their commands, arguments and `env`. A configuration
can build its stages from the environment, so the same code can need other stages, and then the gate runs again.

Stages also inherit the gate's environment. An inherited variable counts only if `gate.env` names it, as in
`env: ["CI", "NODE_ENV"]`: then a pass made with one value doesn't count for another. Other inherited variables don't
count, because `PATH` and the variables a terminal or hook sets differ from run to run. Name each variable your checks
read.

Select other cache inputs in `gate.cache.inputs`. For example:

```js
cache: { inputs: { runtime: true, files: [".toolchain-stamp"] } },
```

`runtime: true` keys verdicts to Marram's Node version, platform and CPU architecture. `files` lists paths relative
to the project root. Marram fingerprints file contents even if Git ignores the file, and gives a missing file its
own fingerprint. A selected file must be readable if it exists. If it becomes unreadable during an otherwise
passing default or full run, the gate reports the path, exits nonzero and keeps the stage logs.
Keep selected inputs stable throughout a run.
The verdict stores a keyed digest. External services and tools launched by stages need an explicit input, such as a
toolchain stamp you refresh before gating. Use `--fresh` when you need to repeat checks against live services.

Set `gate.cache.maxAgeMs` to a positive finite number of milliseconds to expire passes. For example,
`cache: { maxAgeMs: 300_000 }` gives a pass five minutes. Age controls reuse on a later invocation.
A successful gate satisfies the hook that started it if the tree, stages and cache inputs still match.
When a full run reuses a default prefix that was current at planning, it can finish even if the prefix
expires during the run. The recorded full result keeps the prefix's original verification time.
Once expired, a later hook reruns the affected checks. Without this setting, passes have no time
limit. Failed verdicts still last 15 minutes.

Gates run on the same code with different stages keep a verdict each. The config is evaluated from the project's root,
wherever a command runs.

A verdict keeps a key for the stages it ran, not their commands or environment, which may hold secrets. The key is an
HMAC under a secret kept in its own owner-only file, `marram-gate.key` in the git folder. On Windows, where a file's mode
doesn't limit who reads it, its inherited permissions are removed with `icacls`. The gate reads its configuration once,
from the project's root, and records its verdict for the stages it ran.

See [Claude Code setup](agents/claude-code.md) for the `UserPromptSubmit` and `Stop` hooks,
[Codex setup](agents/codex.md) and [Cursor setup](agents/cursor.md) for project instructions,
or [the generic completion command](agents/generic.md) for other clients.
To require the full gate before merge, start with the [GitHub Actions example](ci/github-actions.md).

### Install the commit-message hook

`marram init` installs only pre-push. For commit message checks, create
`docs/mistake-classes.md` with the [review class table](tally.md#3-name-the-mistakes).
Add this property to the default export of `marram.config.mjs`.

```js
review: { classes: "docs/mistake-classes.md" },
```

From the Git root, run `git rev-parse --git-path hooks` to see the active
hooks directory. If it's shared with other repositories, use your shared
hook manager's per-project setup. If there's already a `commit-msg` hook,
preserve it and add the Marram command to its chain. Pass it the message
path (`"$1"` in a shell hook) and propagate its nonzero exit status.

If you're adding a new hook to a directory owned by this repository, save
the following as `commit-msg` in that directory. This example assumes Marram
and its configuration are at the Git root.

```sh
#!/bin/sh
exec node "$(git rev-parse --show-toplevel)/node_modules/@raresportan/marram/bin/marram.mjs" commit-lint "$1"
```

For a configuration in a nested project, use this version and replace
`apps/Example project` with the directory containing `marram.config.mjs`.
The hook resolves the message path from its starting directory before
changing directories so both relative and absolute paths work.

```sh
#!/bin/sh
message=$(node -p 'require("node:path").resolve(process.argv[1])' -- "$1") || exit 1
root=$(git rev-parse --show-toplevel) || exit 1
cd "$root/apps/Example project" || exit 1
exec node "$root/node_modules/@raresportan/marram/bin/marram.mjs" commit-lint "$message"
```

On Unix, run `chmod +x "$(git rev-parse --git-path hooks)/commit-msg"`.
Run `npx marram doctor` to check the setup. With Tally's `state` class
configured, `git commit --allow-empty -m "Fix review findings"` should fail.
Retry with the finding's annotation.

```sh
git commit --allow-empty -m "Fix review findings" -m "Class: state. Rung: lint (rules fails without it)"
```

## JSON for CI

`marram gate`, `marram probe`, `marram guard-diff` and `marram review-summary` take `--json`: the result goes to stdout
as one JSON document, and what the command says as it runs goes to stderr. The gate gives its run's report (each stage's
exit code and seconds, its logs folder) with `passed`, and on failure `failedAt`, `log` and the `excerpt` it showed.
Probe gives each fault's `state` (`caught`, `missed` or `inconclusive`), `detail` and `ms`. guard-diff gives the merge
base and its `sections`, each a `title` and its `lines`. review-summary gives each class's findings by rung, with their
commits. `marram replay` always prints JSON. Exit codes are the same with or without `--json`.
