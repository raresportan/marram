# Initialization presets

Run `npx marram init` from the project directory for automatic discovery of `typecheck`, `lint` and `test`
scripts. Use `--preset` to choose another starting configuration. Init preserves existing configuration, ignore
entries and hooks.

| Command | Generated checks |
| --- | --- |
| `npx marram init --preset generic` | Editable empty tiers for commands you configure yourself. |
| `npx marram init --preset node` | Available `typecheck` and `lint` scripts in fast, `test` in default and `build` in full. Each tier includes the checks from the preceding tier. |
| `npx marram init --preset react` | Node checks plus `lint:effects` in fast and `test:components` in default when those scripts exist. |

The Node preset ignores empty scripts and npm's starter test placeholder. Add project checks to any empty
enforcement tier, then run `npx marram doctor` and `npx marram gate`. The [quickstart](quickstart.md#configure-a-command-by-hand)
shows how to fill a generic tier.

## Adopt the React effect finder

The React preset runs scripts you provide. To add Marram's effect finder, save this as `scripts/react-effects.mjs`.

```js
import { restrict, finish } from "@raresportan/marram/core/ratchet";
import { effectSets } from "@raresportan/marram/react/effect-lint";

const problems = restrict({
  root: process.cwd(),
  folder: "src",
  match: /\.[jt]sx?$/,
  find: (source) => effectSets(source).map(({ line, setter }) => ({
    line,
    what: `an effect calls ${setter}`,
  })),
  allowed: {},
  list: "scripts/react-effects.mjs",
  fix: "derive the value during render",
  stale: "no longer sets state in an effect",
});
await finish("effects", problems, "no effects copy state");
```

Set `npm pkg set 'scripts.lint:effects=node scripts/react-effects.mjs'` before running the React preset. In an
existing configuration, add `{ name: "effects", run: ["npm", "run", "lint:effects"] }` to each tier that should
check effects. Run `npx marram gate` to see the file and setter if an effect copies a prop into component state.
Derive the value during render and rerun the gate. If your script needs an optional tool, install it in your project
and try the script directly. Init only discovers scripts and writes configuration.
