# Mistake classes

Marram's own defects, by class. A fix for a review finding names its class and the rung that now guards it, so each
finding either strengthens a rung or shows that one is missing.

| Class | What goes wrong | Rungs that guard it |
|---|---|---|
| **rule**: a rule that misses what it's for | A lint passes on the mistake it exists to catch, or flags what it should allow | unit: each rule's tests, each failing with its fix reverted |
| **seam**: a project's detail inside a package | A path, name or habit of one project makes a package useless to another | architecture: projects pass their details in; lint: `scripts/independent.mjs`; journey: Tally builds on the packages too |
| **check**: a check that can't fail or that flakes | A check that only prints; a hand-rolled wait; a clock bound; a pattern with the g or y flag that misses every other text; a test set up more leniently than the people it stands for: a release smoke test that only imports the package, so it can't see a declaration that doesn't compile, or a consumer compiled with `lib: esnext`, so it can't see one that needs it | lint: `@raresportan/marram/core/check-lint`, `@raresportan/marram/electron/journey-lint`, `scripts/rules.mjs` (patterns a file didn't write go through `pattern.mjs`) |
| **fail-open**: an enforcement point that lets work through when it can't decide | A tier with no stages passes; a hook whose own gate failed takes an older pass from the shared cache; a hook that throws exits 1, which Claude Code's Stop hook reads as an error to show, not a reason to keep the turn going | architecture: `bin/marram.mjs` turns any unexpected error, a config that throws as it loads included, into the exit `blockingExit` (`hook.mjs`) gives each mode; a hook trusts only the result its own gate sends back; `enforcementProblem` (`config.mjs`) refuses an empty tier; unit: `hook.test.mjs` makes each mode throw as its config loads and mid-run, and `environments.test.mjs` runs every gate, doctor and hook command outside Git, in a repository with no commits, in a nested project, under a path with spaces and with broken cache inputs or config, failing on any unhandled error and on a hook that passes where no gate can judge; check: the `empty-enforcement-tier` and `stale-hook-pass` probes, and `models/Handoff.tla`, every interleaving of a hook, the gate it starts, edits, other gates and expiry, in which a hook accepts only work whose checks pass and the designs R01, R03 and R18 fixed are each found again; the `unseen-undone-edit` probe |
| **guide**: an example a reader can't follow as written | A hook script that breaks in a nested project; a preset example that passes the defect it shows; advice to rerun with a flag that doesn't do what it says; setup steps that leave out the hook they rely on | unit: `docs.test.mjs` runs the quickstart and the generic agent guide as a reader would, loads each documented config, compares documented hooks with the repository's own and lists every other block with why it isn't run; a new block fails it until placed |
| **key**: a verdict kept under a key that misses what it depends on | A stage's setting, the folder a config is read from, or the version that wrote a verdict changes what a run does, but not its key, so a pass is reused for code or stages it never judged | architecture: `STAGE_FIELDS` in `config.mjs`, one list the key and the config check read; unit: `config.test.mjs` changes each field and checks the key; unit: `gate-plan.test.mjs` plans thousands of generated tiers against an oracle written apart from the planner; check: the `scattered-default-reuse` probe, reuse outside the leading groups, which that test must catch |
| **blind**: a comparison that reports nothing for a change it doesn't know | guard-diff lists what it compares, so a new kind of change (a setting, a rename into a test file's name, a new test syntax) shows as "No guard changes" | architecture: `FIELDS` in `config.mjs` says what guard-diff reports, and a field it doesn't know is reported as changed; unit: `guard-diff.test.mjs` changes each field, `test-inventory.test.mjs` |
| **lifetime**: a process taken as done before it is | A command counted as finished when it exits, while a process it started still holds its output; a process that exits before what it wrote has reached a slow reader | lint: `scripts/rules.mjs` allows `process.exit` only in `exitWhenWritten`; check: CI's full gate on macOS, where the slow-pipe tests fail; unit: `bounded.test.mjs`, the slow-pipe tests |
| **shared**: a place written to as if no one else used it | Two runs, builds or probes in one folder; a folder named by the time alone; a gate's logs pruned while it runs; a hook written into a folder other repositories or worktrees use | architecture: `owned.mjs` gives a run its own folder, writes a file whole, removes only what's done and takes a lock only from a holder that's gone; check: `models/Lock.tla`, every interleaving of the lock's steps with any process pausing or dying anywhere, checked by everystate in the gate (`scripts/models.mjs`); lint: `scripts/rules.mjs` lists every other write, rename or removal with why its place is the run's alone; unit: `owned.test.mjs`, `probe.test.mjs`, `build.test.mjs`, the overlapping-gate tests |
| **selection**: a run that doesn't do each thing it was given once | What decides where an item runs is asked more than once, and two answers put it in neither group (or both): a chosen journey is skipped, and the run passes without it | architecture: `runJourneys` asks `alone` once per chosen entry and keeps the answer with it; check: a chosen journey left without a result fails the run; unit: `run.test.mjs` answers `alone` differently when asked again |
| **attribution**: a verdict right for the wrong reason | A probe reports a fault caught because its check failed on something else; replay takes a base that failed for another reason as proof | check: a probe counts a fault caught only if its check passes again without it; unit: `probe.test.mjs`, `replay.test.mjs` |
| **state**: a state machine nobody wrote down | A lifecycle kept in flags that callbacks set: some combination no one meant can happen, and some event in some state has no outcome anyone chose (a second report, a timeout that no longer covers what's left) | architecture: `machine.mjs`, a table with every event's outcome in every state; unit: `machine.test.mjs` goes through the table's pairs and checks the timers alone end it; lint: `scripts/rules.mjs` flags a function whose callbacks set two or more of its variables |
| **leak**: a value kept where it outlives its use | A stage's command or `env`, which may hold a token, written to state, a command line or a token a pull request's code can read; text served to the compiler for one parse and still served when a program reads the file later; a compiler snapshot or project nobody disposes, two for every file a scan parses | unit: tests that read the state a command writes for a known value; `typescript.test.mjs` parses, edits and lints a file in one process and counts the snapshots a scan leaves; check: zizmor over the workflows in CI |
| **platform**: code that assumes one operating system | A path compared in one spelling or with one separator (a file served to TypeScript 7's compiler as `C:\work\a.ts`, which it asks for as `C:/work/a.ts`), a command started as one platform starts it, a signal or rename only POSIX has | check: CI's full gate on Linux, Windows and macOS, and its TypeScript 7.0 unit tests on Linux and Windows; unit: tests that give the other platform's paths or a fake of its environment |
| **version**: code that assumes one version of a dependency it supports | The peer range takes TypeScript 5 and 7.0, but declarations name types only 5's entry exports, or pull in 7's API declarations, which need `lib: esnext`; the adapter that gives the lints 5's API on 7's drops an argument 5 takes (the script kind) or returns another name than 5 would (`rule.es6.js` for `rule.es6`); a public function takes only the checker Marram builds, not the one a consumer has, or a type admits 7's async checker, which it can't read | check: CI's TypeScript 7.0 unit tests, which run the suite on the other version (one install has one TypeScript, so no type can be checked against both); unit: `declarations.test.mjs` compiles a consumer against the installed TypeScript with its defaults and library checks on, passes the consumer's own checker, and runs it; `typescript.test.mjs` |

`fail-open` is the guard deciding wrongly that nothing is wrong; `check` is a check in the project that can't fail.
A hook that can't tell whether work passed blocks it.

`check` is only a check that can't fail or that flakes. A tool that judges wrongly is in the class for how it does: a
wrong key, a change it can't see, a process it stops waiting for, a place it shares, a cause it gets wrong, or an event
it never decided about.

`platform` is about the operating system; `version` is code that works only on the version of a dependency the
repository installs. A defect at both, such as TypeScript 7.0 on Windows, is `platform/version`, and needs CI to run
that pair, not each half on its own.

## Naming a fix

For each finding, the commit body has a line:

```
Class: rule. Rung: unit (ratchet.test.mjs fails without it)
```

In this repository a review fix's subject starts with its backlog number, `R<n> `, which `review.subjects` in
`marram.config.mjs` matches, so `commit-msg` checks the line.

A defect that fits no class is `Class: new`, and its class is added here in the same change. If nothing could catch it,
write `Rung: none, because …`: that's a missing rung.

A unit test pins the case found. When the rung is `unit`, say what rung above it would catch the class (a type, a lint,
an architecture that can't express the mistake) and why it isn't there yet. If the same class comes up again in the
same place, build that rung instead of adding another unit test.

## Before writing the fix

Most fixes so far needed a second or third round, each for a case close to the last one. Before committing, try the fix
on the other forms of what it handles:

- **A setup the commands meet:** add it to `ENVIRONMENTS` in `environments.test.mjs`, so every command is tried in it
  from then on, not only the one the fix is for.
- **A path:** relative, absolute, a link, on another drive, inside `.git`, in another worktree, a global setting.
- **A process:** exits at once, ignores SIGTERM, starts a detached process, leaves a grandchild, is interrupted, runs on
  Windows.
- **A change to files:** added, renamed into or out of a name, deleted, edited to the same size, an empty folder.
- **A configuration:** a getter, a value from `process.cwd()`, state written by the previous version.
- **A pattern:** with the g or y flag.
- **A dependency's version:** each one the peer range takes, through its types as well as its runtime, on each
  platform CI runs.
- **A stand-in for an API:** every argument the original takes, every name and value it returns, and what it frees or
  forgets after a call.
- **A consumer:** what they have (their checker, their file names, their compiler settings at their defaults, library
  checks on), not what the package builds for itself or the test sets up.
- **A fix in one place:** every other place with the same code. Better, one function they all call.
