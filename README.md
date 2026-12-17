# Marram

[![npm version](https://img.shields.io/npm/v/@raresportan/marram)](https://www.npmjs.com/package/@raresportan/marram)
[![CI](https://github.com/raresportan/marram/actions/workflows/gate.yml/badge.svg)](https://github.com/raresportan/marram/actions/workflows/gate.yml)
[![Node.js >= 22.19](https://img.shields.io/badge/node-%3E%3D22.19-brightgreen)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Coding agents are fast at writing code and equally fast at reintroducing bugs you already fixed last week. Marram stops that from happening.

It wraps the checks your project already has into one **gate**, wires that gate into Git and agent hooks, and gives you tools to turn any bug found in review or testing into a permanent rule that runs on every future change.

## Quick start

Requires Node 22.19+, npm, and Git. From the root of your project:

```sh
npm install --save-dev @raresportan/marram
npx marram init
npx marram doctor
npx marram gate
```

`marram init` writes a `marram.config.mjs` from your existing `package.json` scripts (or a [preset](docs/presets.md) for Node, React, Electron, or generic commands), adds `.verify/` to `.gitignore`, and installs a `pre-push` hook. `marram doctor` flags anything missing or misconfigured.

Want to see a failing check block a push and pass once fixed? Follow the [five-minute quickstart](docs/quickstart.md).

When a stage fails, Marram stops the gate, prints the relevant failure excerpt, and points to the full log under `.verify/`:

```text
Gate (default). Logs: .verify/gate-default-2026-12-17T08-42-10-123Z-4821
✓ typecheck (2s)
✗ rules (1s) — log: .verify/gate-default-2026-12-17T08-42-10-123Z-4821/rules.log

Gate failed at rules.
  src/features/counter/client/Counter.tsx:14 — imports node:fs
    Fix: go through the counter's store
```

## How Marram works

### 1. One gate across edits, agents, pushes, and CI

You organize your project's checks into three tiers in `marram.config.mjs`:

- **`fast`** — seconds; typechecks, lints, and ratchet rules you run while editing.
- **`default`** — minutes; unit tests and static checks required before an agent finishes a turn or Git pushes a branch.
- **`full`** — slower checks like builds, end-to-end journeys, and probes run before merging in CI.

Marram caches each passing verdict against the current Git tree, config, and any extra cache inputs you declare. If the `default` gate already passed on the exact code you're pushing, the `pre-push` hook reuses that verdict instead of making you wait again.

```mermaid
%% Gate, hooks, and verdict cache
flowchart TD
    Edit["Edit code / agent turn"] --> Fast["marram gate fast<br/>typecheck, lints, ratchets"]
    Fast --> Hook["Agent finish / Stop hook<br/>or git push"]
    Hook --> Cache{"Cached verdict<br/>matches tree + config?"}
    Cache -->|"Yes (pass)"| Allow["Allow turn end / push"]
    Cache -->|"No"| DefaultTier["Run default tier<br/>stages in order or concurrent"]
    DefaultTier -->|"Fail"| Block["Block & print failure excerpt<br/>+ .verify/ log path"]
    Block --> Edit
    DefaultTier -->|"Pass"| Save["Record verdict for Git tree"]
    Save --> Allow
    Allow --> CI["Pull request CI<br/>marram gate full --fresh<br/>+ marram guard-diff"]
```

### 2. Turning every bug into a permanent guard

Fixing a bug once isn't enough if the next change can break it the same way. When something slips through, Marram pushes the guard as high up the **trust ladder** as it can go, then keeps checking that the guard still works:

1. **Architecture** — make the mistake hard or impossible to write (feature folder boundaries, typed IPC, scoped resources).
2. **Types & ratchets** — catch it statically in source. Existing violations can stay on an allowlist with a reason, and the list only shrinks.
3. **Checks & journeys** — catch it at runtime against the built app and link it to your feature map.
4. **Review** — catch what's left, label the mistake class in the fix commit, and add a rung above it.

```mermaid
%%{init: {'flowchart': {'wrappingWidth': 400}}}%%
flowchart TD
    Bug["Bug found in testing or review"] --> Name["Label mistake class & rung in commit<br/>(marram commit-lint)"]
    Name --> Replay["Prove test fails on base & passes on fix<br/>(marram replay)"]
    Replay --> TrustLadder

    subgraph TrustLadder ["Trust Ladder (highest leverage first)"]
        direction TB
        R1["1. Architecture<br/>import boundaries, typed IPC, Scope"]
        R2["2. Types & Ratchets<br/>static rules with shrinking allowlists"]
        R3["3. Checks & Journeys<br/>runtime tests + feature map evidence"]
        R4["4. Review<br/>catch remaining gaps & feed back up"]
        R1 ~~~ R2 ~~~ R3 ~~~ R4
    end

    TrustLadder --> Gate["Runs in marram gate"]
    Gate --> Probe["Re-inject known faults in a scratch copy<br/>(marram probe)"]
    Gate --> Diff["Flag weakened tests, stages, or hooks in PRs<br/>(marram guard-diff)"]
```

## Core concepts

- **One gate.** "Done" means `marram gate` passed. A `pre-push` hook rejects code that hasn't, and agent hooks like Claude Code's `Stop` hook send a turn back while the gate is red. Each project caches its verdict for the current Git tree so hooks can reuse a pass on the exact same code.
- **Ratchets.** Most rules can't be true across an entire codebase on day one. A ratchet fails on any unlisted violation with instructions on what to do instead, rejects allowlist entries that have no reason, and fails when an entry no longer matches so it gets deleted. The allowlist only shrinks.
- **Checks that can fail.** A check that only logs output passes no matter what the code does, and one that uses arbitrary sleeps flakes. Marram checks must be able to fail on what they observe, wait only through `until`, and bound timing against how long the broken behavior actually takes.
- **Named mistakes.** Commits that fix review findings record each finding's mistake class and the rung that now guards it (`Class: … Rung: …`). Without that, review only produces one-off patches and nobody notices a recurring class or a missing guard.

## Deterministic checks vs. human & agent judgment

Marram itself never calls an LLM. Every check it runs is deterministic code — you can use it with any coding agent, or with no agent at all. What varies is whether a step is **enforced automatically** or still depends on a **human or agent**:

| Part | Deterministic? | Needs an agent? | Notes |
| --- | --- | --- | --- |
| **Gate, ratchets, boundaries, journeys, probes, replay** | Yes | No | Pure CLI/AST/runtime checks judged by exit codes, assertions, and HMAC-keyed Git tree verdicts. |
| **`commit-lint`** | Format only | No | Deterministically checks that a review-fix commit names a known class and rung, but cannot judge whether the chosen class or guard is actually good. |
| **`guard-diff` & `map-diff`** | Detection only | No | Deterministically lists removed/weakened stages, tests, hooks, probes, and feature-map citations, then exits `0` — a human reviewer decides whether the change is intentional. |
| **Agent instructions** (Codex `AGENTS.md`, Cursor rules) | No | Yes | Prompt-level guidance asking the agent to run `marram hook finish`. An agent can skip or miss it. |
| **Local hooks** (Claude Code `Stop`, Git `pre-push`) | Triggered automatically | Optional | Run without asking the agent to remember, but can still be bypassed locally (interrupted turns, retry limit, or `git push --no-verify`). |
| **Required CI gate** (`marram gate full --fresh`) | Yes | No | The only non-bypassable enforcement point before merge. |

In short: Marram deterministically verifies the code and surfaces weakened guards, while humans (or agents) still decide what guards to write and review `guard-diff` output on PRs.

## What's in the box

Install the single [`@raresportan/marram`](https://www.npmjs.com/package/@raresportan/marram) package and import only what you use. React and Playwright are optional peer dependencies needed only by the helpers that use them.

| Import path | For | Includes |
| --- | --- | --- |
| `@raresportan/marram/core/*` | Any project | Gate CLI (`marram`), ratchet lints, import boundaries, feature maps, journey runner/lint, check lint, no-comments rule, `until` |
| `@raresportan/marram/node/*` | [Node](packages/marram/src/node) | `Scope`, `background`, floating-promise lint, resource acquisition finder |
| `@raresportan/marram/react/*` | [React](packages/marram/src/react) | `useKeyed`, state-copying effect finder |
| `@raresportan/marram/electron/*` | [Electron](packages/marram/src/electron) | Electron session runner, typed IPC contracts, layout geometry, frame rate checks |

See the full [API reference](docs/api.md) for every entry point.

## Documentation

### Getting started
- [Five-minute quickstart](docs/quickstart.md) — set up a gate, watch it block a broken push, and pass once fixed.
- [Initialization presets](docs/presets.md) — starting configs for generic, Node, React, and Electron projects.
- [Tally tutorial](docs/tally.md) — end-to-end walkthrough using [Tally](examples/tally), a small Electron counter app wired with gates, boundaries, ratchets, journeys, and a feature map.

### Guides
- [Gate configuration & hooks](docs/gate.md) — tiers, concurrency, verdict caching, `pre-push`, `commit-msg`, and `--json` CI output.
- [Ratchet rules](docs/ratchets.md) — writing custom ownership rules and shrinking legacy allowlists.
- [Journeys & feature maps](docs/journeys.md) — running behavioral checks, concurrency, runtime evidence, and typed Electron IPC.
- [Verification & review](docs/verification.md) — auditing PR guard changes (`guard-diff`), replaying regressions (`replay`), and fault-injection probes (`probe`).

### Agent & CI integrations
- [Claude Code](docs/agents/claude-code.md) — `UserPromptSubmit` and `Stop` hooks that send red turns back automatically.
- [Codex](docs/agents/codex.md) — `AGENTS.md` completion instructions.
- [Cursor](docs/agents/cursor.md) — `.cursor/rules` setup.
- [Generic agent / CLI hook](docs/agents/generic.md) — `marram hook finish` for any other tool.
- [GitHub Actions](docs/ci/github-actions.md) — requiring `marram gate full --fresh` before merge.

### Reference & help
- [API reference](docs/api.md) — all package entry points.
- [Troubleshooting & limitations](docs/troubleshooting.md) — common fixes and what Marram intentionally doesn't do.
- [Developing Marram](docs/developing.md) — building, testing, and contributing to this repo.

## Credit

The ideas behind Marram — including the trust ladder and feature maps — were inspired by Lauren Tan's talk ["here's how i shipped 2,500 PRs last month to production"](https://x.com/poteto/status/2102050467505430555) about Dune. Marram is an independent project with no code from it.

## License

MIT

