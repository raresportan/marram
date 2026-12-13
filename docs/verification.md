# Verification and review

## What a green gate means after a change

A change can weaken the checks that judge it and still pass them: move a journey from the default gate to the full one,
or add a flag to the script a stage runs. Run `marram guard-diff origin/main` in PR review to see what the branch
changed in its guards since the merge base:

- each project's gate tiers (every `marram.config.mjs` in the repository, including one deleted): stages removed,
  added, reordered, or running different arguments, and where a removed stage still runs with the same arguments and
  `env`;
- `env` changes, by variable name only, since a value may be a token;
- `gate.prePush`, and the inherited variables `gate.env` stops or starts counting for reusing a pass;
- the `package.json` scripts a stage runs, in each workspace its command names with `-w` (or every workspace the package lists, with
  `--workspaces`, and the root too with `--include-workspace-root`) and, for npm, the `pre` and
  `post` scripts around them. Each is found in its own revision and matched by the stage that runs it (its tier, name,
  and which of that name it is there), so a workspace renamed under an unchanged command, or a script changed along with
  the stage's arguments, shows what now runs, and stages of the same name in two tiers each have theirs compared;
- the files in `core.hooksPath`, and in each `--hooks <folder>` given, tracked or not. A fresh checkout, as in CI, has
  no `core.hooksPath`, so CI names the folder. Hooks outside the repository are listed as not compared;
- probes: faults removed or added, a field of one changed, or its patch's contents, and the `setup`, `link` and
  `timeoutMs` that prepare their copy;
- tests in the test files the branch changed: tests removed, newly skipped, newly run alone (`.only`), or making fewer
  assertions, and test files removed or renamed to a name that isn't a test file's;
- citations removed from each feature map named with `--map <path>`, relative to where you run it;
- any other field of the config it reports a change to (`gate.sleepGapMs`, `replay`'s and `review`'s), with its
  values, and a field Marram doesn't read, anywhere in the config, as changed, without its value. Only `gate.logs`,
  `keep` and `progress` aren't reported: they decide nothing that judges the code.

Like map-diff, it reports and exits 0, leaving the decision to the reviewer.

Tests are read from each revision's source, not run. A test file is one with the usual names: `*.test.*`, `*.spec.*`,
anything under a `test`, `tests`, `__tests__` or `spec` folder, `test_*.py`, `*_test.py` and `*_test.go`. Tests are
read in JavaScript and TypeScript (node:test, Jest, Vitest and Mocha: `describe`, `suite`, `context`, `test`, `it` and
`specify`, skipped with `.skip`, `.todo`, an `x` prefix or `{ skip }`, run alone with `.only`, an `f` prefix or
`{ only }`; a call on another object, such as `pattern.test("…")`, isn't a test unless it's on the enclosing test's
context, as node:test's subtests are; a parameterized `test.each(…)("…")` or Vitest `test.for(…)("…")` is one test,
named by its template; JSX in the file is skipped over), Python (pytest and unittest: `def test_…`, in
classes too, skipped with a `skip`, `skipif` or `xfail` decorator) and Go (`func TestX(t *testing.T)`, skipped with
`t.Skip`). An assertion is a call to `assert…` or `expect(…)`, `self.assert…` or `pytest.raises(…)`, or `t.Error…`,
`t.Fatal…`, `assert.…` and `require.…`. A skip or an assertion made as a test runs or in a helper it calls isn't seen,
and neither is a journey a script stops choosing or a script run by a stage's script. Each configuration is evaluated in its own process, from its project folder in a temporary checkout of
the merge base or in the working tree, so each side reads its own files. A temporary checkout has no `node_modules`,
so a configuration that imports a dependency may not load there; the output says which, and compares the rest.

## Replay a regression on two revisions

Commit the candidate fix and its regression test. From the project root, run
`marram replay <base-ref> <test-file> "<test name>" "<assertion message>"`, naming the node:test `test()` or `it()` that
makes the assertion (not a `describe()` around it).
Use an explicit message on the assertion that demonstrates the defect. The command copies the committed HEAD test
file into two temporary Git clones and runs the named test against each revision. Its JSON output records both
commit IDs and observations. Success requires the named assertion failure on the base, with nothing else in the run failing (a teardown hook, say), and a pass on HEAD.
Skipped tests, setup errors, other failures, and checks that pass on both revisions cannot demonstrate a fix.

For a test in any other runner (Vitest, Jest, pytest, go test), give the command that runs it after `--`, and text
the failure's output must contain:

```bash
marram replay main test/store.test.ts --expect "stored value" -- npx vitest run test/store.test.ts -t "reads one"
```

The test file is copied from HEAD into both checkouts as before, and the command runs from the project folder in each.
Success requires the command to fail on the base with the expected text in its output, and to exit 0 on HEAD. Have the
command run only the one test: replay can't tell another test's failure from this one's.

If the project needs dependencies or a build, configure a setup command such as `replay: { setup: ["npm", "ci"] }`; it can also run a project script, as in `["node", "scripts/setup.mjs"]`.
Setup runs independently in each checkout. The selected test file should exercise behavior available on both revisions.
The setup and the test each get five minutes on each side; set `replay: { timeoutMs }` to change that. One that runs
longer is stopped and that side is inconclusive. It and everything it started get SIGTERM, then SIGKILL five seconds
later if they're still running, so one that ignores SIGTERM can't hang replay. On Windows its whole tree is ended at
once. A probe's check is stopped the same way at `probes.timeoutMs`. One interrupted (Ctrl-C, a hook's timeout) is
inconclusive too, even if it cleans up and exits 0: it didn't run its course.

## Probes

Replay shows that a test caught a bug once. A probe keeps checking that the gate still catches it. Keep a patch that
puts the defect back, made with `git diff > probes/no-rollback.patch` and then reverted, and name the check that must
catch it:

```js
probes: {
  setup: ["npm", "ci"],        // optional: run once in the copy, before the faults
  link: ["node_modules"],      // optional: ignored paths shared from the working tree instead of rebuilt
  timeoutMs: 300000,           // optional: for each command
  faults: [
    { name: "a failed transfer rolls back", patch: "probes/no-rollback.patch",
      run: ["pytest", "tests/test_transfer.py"], expect: /balance unchanged/ },
    { name: "a stored zero", patch: "probes/zero.patch",
      test: { file: "test/store.test.mjs", name: "reads one", assertion: "stored value" } },
  ],
},
```

`marram probe` copies the working tree, uncommitted changes included, as the gate sees it. For each fault, the check
runs clean and must pass. It runs again with the patch applied and must fail: a `run` command with output matching
`expect` (a RegExp, or text it must contain), or a node:test `test` at the assertion with that message, judged as replay
judges it. Then it runs without the patch once more and must pass, so the failure is the patch's. Each fault is
reported caught, missed (the check passed with the defect in place, so that defect can pass the gate again), or
inconclusive (the clean run failed, the patch no longer applies, the check failed for another reason, or it failed
again without the patch). The command exits 1 unless every fault is caught. `marram probe "<name>"` runs the faults named.

Paths and commands are the project's; a fault's `cwd` changes where its command runs. Patches apply at the repository
root. Each fault then runs in the copy as setup left it, ignored build output included. Files a check made are removed,
and files it changed are put back, even a patched file a check rewrote. The patched files get their times back too
(renamed files included), so a build tool doesn't see stale sources. Linked paths are shared, so they aren't put back.

A linked path must exist in the working tree and be ignored there. It's shared, not copied, and git refuses a patch
that reaches through it. A linked folder with links in it, such as `node_modules` with its workspace packages, scopes
and `.bin`, is made again in the copy. Each of its links that leads into the repository leads to the same place in the
copy instead, so a fault patched into a workspace package is the one its check loads. A folder counts when it has a
link in it or one level below, as scoped packages do. Links nested deeper still lead to the working tree.

Marram probes nine of its own guards this way in the full gate. The patches cover an empty enforcement tier passing,
a repeated full stage skipped after an input changes, a full gate skipping default groups that aren't where it starts,
a failed hook gate borrowing a stale pass, an edit undone during a gate run passing it, a probe patch that no longer applies going unreported until the probes run, a shared cache verdict
across nested projects, a missing IPC handler, and a restart check left in an uncalled helper.
The patches are in `probes/`. Marram's own fast tier runs `marram doctor`, which reports a patch that no longer
applies, so an edit that breaks one is found before a push. They need the same Electron
environment as Tally's journeys. Each command gets five minutes. Set `PROBE_TIMEOUT_MS` to change that.
