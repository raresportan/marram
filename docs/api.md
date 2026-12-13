# Package API

Marram ships one npm package with the entry points below. Import the named module for the helper you need.
The [gate and hook guide](gate.md) covers the `marram` CLI.

| Entry point under `@raresportan/marram/` | Use |
| --- | --- |
| [`core/boundaries`](../packages/marram/src/core/boundaries.d.mts) | Define import layers and find imports for ownership rules. |
| [`core/check-lint`](../packages/marram/src/core/check-lint.d.mts) | Check that test code observes outcomes. |
| [`core/feature-map`](../packages/marram/src/core/feature-map.d.mts) | Parse and check a feature map. |
| [`core/journey-lint`](../packages/marram/src/core/journey-lint.d.mts) | Check journey assertions and their use of asynchronous observations. |
| [`core/no-comments`](../packages/marram/src/core/no-comments.d.mts) | Find comments that a project rule can restrict. |
| [`core/ratchet`](../packages/marram/src/core/ratchet.d.mts) | Run rules and report violations and stale exceptions. |
| [`core/run`](../packages/marram/src/core/run.d.mts) | Execute journeys and write evidence with a caller-provided session. |
| [`core/until`](../packages/marram/src/core/until.ts) | Poll a condition and compare timing samples. |
| [`node/background`](../packages/marram/src/node/background.ts) | Start owned background work. |
| [`node/promise-lint`](../packages/marram/src/node/promise-lint.d.mts) | Find floating promises. |
| [`node/resource-lint`](../packages/marram/src/node/resource-lint.d.mts) | Find acquisitions of resources that need cleanup. |
| [`node/scope`](../packages/marram/src/node/scope.ts) | Own resources and release them at teardown. |
| [`react/effect-lint`](../packages/marram/src/react/effect-lint.d.mts) | Find effects that copy state from their dependencies. |
| [`react/keyed`](../packages/marram/src/react/keyed.ts) | Keep state scoped to a key. |
| [`electron/feature-map`](../packages/marram/src/electron/feature-map.ts) | Check Electron feature coverage. |
| [`electron/frames`](../packages/marram/src/electron/frames.ts) | Measure renderer frame behavior. |
| [`electron/geometry`](../packages/marram/src/electron/geometry.ts) | Inspect layout geometry. |
| [`electron/ipc`](../packages/marram/src/electron/ipc.ts) | Define and wire typed host and renderer operations. |
| [`electron/journey-lint`](../packages/marram/src/electron/journey-lint.d.mts) | Check Electron journey code. |
| [`electron/run`](../packages/marram/src/electron/run.ts) | Run Electron journeys over a built app. |
| [`electron/session`](../packages/marram/src/electron/session.ts) | Start, observe and clean up Electron sessions. |

See the worked examples in the [Tally tutorial](tally.md), [ratchet guide](ratchets.md) and
[journey guide](journeys.md).
