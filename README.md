# Marram

Marram helps teams prevent repeat defects in AI-assisted development. It runs the checks your project already has
and lets you turn a defect found in testing or review into a check that runs on the next change.

Take [Tally](examples/tally), a counter that should remember its value across restarts. Remove the write that publishes
the new count and the first click can still report one. The gate fails because a new store reads zero. Restore the
write and keep the regression test that reopens the store.

- **Gate.** Run the store test and the restart journey as part of the changes you verify. A failed stage exits nonzero
  and reports where it failed.
- **Ratchet.** Keep file access in the counter's store. Tally's rule fails if another feature file imports filesystem
  code. A project with existing exceptions can list them with reasons and remove them as it fixes those sites.
- **Probe.** Move the restart assertion into an uncalled helper in a temporary copy. The restart journey must fail
  because it recorded no restart check. If the faulty copy passes, the probe fails.

Marram came out of classifying defects from a real project and putting a guard for each class as high on this ladder
as it would go.

1. **Architecture** makes the mistake hard to express.
2. **Types and lints** catch it in source.
3. **Checks and journeys** catch it when the code runs.
4. **Review** catches what remains and identifies a guard to add above it.

Install the single [`@raresportan/marram` package](https://www.npmjs.com/package/@raresportan/marram) and use only
the parts your project needs. React and Playwright are needed by the helpers that use them.

| Import from | For | What's in it |
|---|---|---|
| `@raresportan/marram/core/…` | Any project | Project gates, feature maps, journey evidence, ratchet lints, import boundaries, the no-comments rule, the check lint, `until`, `sooner`, `scales`; the `marram` command runs the gate, its hooks and the review-fix commit lint |
| `@raresportan/marram/node/…` | [Node](packages/marram/src/node) | `background`, `Scope`, the promise lint, the resource finder |
| `@raresportan/marram/react/…` | [React](packages/marram/src/react) | `useKeyed`, the effect finder |
| `@raresportan/marram/electron/…` | [Electron](packages/marram/src/electron) | Electron session, typed IPC, layout geometry and frame rates |

## The ideas

[Concepts](docs/concepts.md) and [API reference](docs/api.md).

## Start with the checks your project already runs

[Five-minute quickstart](docs/quickstart.md) and [gate configuration](docs/gate.md).

## Tutorial: Tally

[Follow the Tally tutorial](docs/tally.md).

### 1. The gate

[Configure and run a gate](docs/gate.md).

### 2. The hooks

[Connect the Git and agent hooks](docs/gate.md#hooks).

### 3. Your mistakes

[Track mistake classes](docs/tally.md#3-name-the-mistakes).

### 4. One folder per feature

[Set import boundaries](docs/tally.md#4-one-folder-per-feature).

### 5. The first ratchet

[Write a ratchet rule](docs/ratchets.md).

### 6. The first journey

[Run a journey](docs/journeys.md#the-first-journey).

### 7. The feature map

[Link a journey to the feature map](docs/journeys.md#the-feature-map).

## Beyond the tutorial

[Verification and review](docs/verification.md).

### Journeys at once

[Set journey concurrency](docs/journeys.md#journeys-at-once).

### Runtime evidence for a feature map

[Collect journey evidence](docs/journeys.md#runtime-evidence-for-a-feature-map).

### What a green gate means after a change

[Review guard changes](docs/verification.md#what-a-green-gate-means-after-a-change).

### Replay a regression on two revisions

[Replay a regression](docs/verification.md#replay-a-regression-on-two-revisions).

### Typed Electron IPC

[Wire typed Electron IPC](docs/journeys.md#typed-electron-ipc).

### Probes: does the gate still catch what it was built to catch?

The full gate runs eight probes, including a failed hook gate that tries to borrow an older pass.
[Write and run probes](docs/verification.md#probes).

### JSON for CI

[Read CLI reports in CI](docs/gate.md#json-for-ci).

## Credit

The approach, and terms such as the trust ladder and the feature map, come from Lauren Tan's talk ["here's how i shipped
2,500 PRs last month to production"](https://x.com/poteto/status/2102050467505430555), about a framework called Dune.
Marram is a separate project, with no code from it.

## What Marram doesn't do

[Troubleshooting and limitations](docs/troubleshooting.md#limitations).

## Developing Marram

[Build, test and contribute](docs/developing.md).

## License

MIT
