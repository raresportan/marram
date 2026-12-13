# Tally tutorial

We'll build [Tally](../examples/tally), a small Electron app with one button that counts and remembers the count, and fence
it as we go. The finished app is in the repository, and its gate is part of Marram's.

## 1. Install and configure the gate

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

See [Gate configuration](gate.md) for running tiers, inspecting logs and reusing passes.

## 2. Install the hooks

Run `npx marram init` in your Git project to set up pre-push. Init installs only
the pre-push hook. After creating the review class table below, use
[the commit-message hook guide](gate.md#install-the-commit-message-hook) to configure
review checks and install `commit-msg` in your active hooks directory.

## 3. Name the mistakes

`docs/mistake-classes.md` has one table row per class of mistake, each starting with its name in bold:

```md
| Class | What goes wrong | Rungs that guard it |
|---|---|---|
| **state**: UI state that disagrees with itself | An effect copies one value into another | lint: `rules` |
```

Start with the classes you've actually seen. A commit whose subject fixes review findings then needs a line per
finding, or the `commit-msg` hook refuses it. That's a subject naming review findings, gaps, comments, feedback, notes,
nits or suggestions (PR or pull request ones too), or addressing, applying, resolving or handling review or feedback. A
project that words these its own way sets `review.subjects` to a pattern:

```
Class: state. Rung: lint (rules fails without it)
```

Run `marram review-summary --since <tag>` to see annotated findings in commits since a release. Omit `--since` for
all history reachable from HEAD. Classes with the most findings appear first, grouped by rung, with the finding,
its recorded rationale and a commit reference. GitHub origins get commit URLs. A finding with two classes appears
under each and counts once in the overall total. The summary also counts findings marked `Rung: none`.

## 4. One folder per feature

Everything a feature has lives in its folder, split by where it runs:

```
src/features/counter/
  shared/           pure types and functions, for both sides
  host/             Electron's main process: files, processes
    index.ts        what the rest of the app may import
  client/           the renderer: React
    index.ts        what the rest of the app may import
```

An import from `client` into `host` would pull main-process code into the renderer, which is how a UI gets slow. So the
import graph is a rule:

```js
import { importBoundaries } from "@raresportan/marram/core/boundaries";

importBoundaries({
	root,
	folder: "src",
	layers: {
		"features/*/shared": { may: [] },
		"features/*/host": { may: ["features/*/shared"], builtins: true },
		"features/*/client": { may: ["features/*/shared"] },
		main: { may: ["features/*/host", "features/*/shared"], builtins: true },
		preload: { may: ["features/*/shared"], builtins: true },
		renderer: { may: ["features/*/client", "features/*/shared"] },
	},
	allowed: {},
	list: "scripts/rules.mjs",
});
```

A file may import from its own layer and from the layers it lists. Another feature is reached only through an
`index.ts`, either the feature's own or that of one of its sides. Each side has its own because the main process needs
the host and the renderer the client, and one index for both would pull the host into the renderer. An index only opens
the feature: its side must still be a layer the file may import. A file in no layer, such as a feature's own index, is no
way around that: importing it counts as importing what it imports. Only a layer with `builtins: true` may import Node's
modules, as `node:fs` or `fs`, or `electron`.

## 5. Add a ratchet

Follow [the store ownership rule](ratchets.md) and run it alongside the other rules.

## 6. Run the journey

Follow [the first journey](journeys.md#the-first-journey) to verify persistence through a restart.

## 7. Check the feature map

See [the feature map](journeys.md#the-feature-map) for recording the checks and evidence.
