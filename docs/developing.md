# Developing Marram

`npm run gate` runs the packages' tests and Tally's own gate. A change to a rule comes with a test that fails without it.

Each code block in the docs is listed in `BLOCKS` in `packages/marram/test/core/docs.test.mjs`, with how it's verified:
run (the quickstart and the generic agent guide, in order, against a packed copy of the package), loaded as a config,
compared with this repository's own hooks, or checked by commit-lint. A block that can't be run says why. A new block,
or a changed first line, fails the test until it's placed there.

The package's TypeScript modules are compiled in place, to `.js` and `.d.ts` beside each `.ts`, by
`npm run build -w @raresportan/marram`. A build compiles into a scratch folder of its own, then renames each file into
place, so builds that overlap don't delete each other's output and anything reading the package always finds every
file. Last, it removes what a deleted `.ts` left, so that leaves nothing to publish. `npm install` runs it, the gate runs it first, and `npm pack` runs it again.
Only the compiled files are published, so a project on Marram runs it in plain Node and with any bundler. Tally imports
the compiled files too, so after editing a `.ts` file outside the gate, build before running Tally.

`node scripts/lint-cost.mjs [files…]` measures the ratchet lints on a corpus of 1000 and 5000 files (or the sizes
given). It reports how long they take, how much of that is parsing the same files again, and the memory that keeping
every parsed file would take. Use it to decide whether a runner that parses each file once is worth building. Its header
has the last numbers: at most 0.6s saved per thousand files, so not yet.

CI (`.github/workflows/gate.yml`) runs `npm run gate:full` on every pull request and on main, on Ubuntu under
`xvfb-run`, on Windows and on macOS, and keeps each platform's gate logs when it fails. A job of its own runs
actionlint and zizmor over the workflows. On Windows, a command a stage, probe or
replay setup names that's installed as a `.cmd` or `.bat` script, such as `npm`, runs through `cmd.exe`, since Node
won't start one directly. For a pull request it also runs `marram guard-diff` against the
base branch and shows the result in the run's summary and in one comment on the pull request, edited on each push and
posted only once the branch changes a guard. guard-diff runs the pull request's code, so its job has a read-only token.
The comment comes from a second workflow, `guard-report.yml`, which runs from the default branch's definition when the
gate finishes. It posts the first job's output as text, for pull requests from forks too, and never runs the pull
request's code. A guard-diff that fails fails its job, and the comment says it failed.

A project using Marram can do the same: run its full gate where its UI checks can open a window, and report guard-diff
to the reviewer.

See the [integration adoption review](integration-adoption.md) for the current
decision and the feedback needed to choose the next integration.
