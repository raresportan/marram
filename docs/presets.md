# Initialization presets

Run `npx marram init` from the project directory for automatic discovery of `typecheck`, `lint` and `test`
scripts. Use `--preset` to choose another starting configuration. Init preserves existing configuration, ignore
entries and hooks.

| Command | Generated checks |
| --- | --- |
| `npx marram init --preset generic` | Editable empty tiers for commands you configure yourself. |
| `npx marram init --preset node` | Available `typecheck` and `lint` scripts in fast, `test` in default and `build` in full. Each tier includes the checks from the preceding tier. |
| `npx marram init --preset react` | Node checks plus `lint:effects` in fast and `test:components` in default when those scripts exist. |
| `npx marram init --preset electron` | Available `typecheck`, `lint` and `rules` in fast, then `test` and static feature map verification in default, then build and journeys in full. |

Script discovery ignores empty scripts and npm's starter test placeholder. Init tells you when it leaves
`gate.tiers.default` empty. Add project checks to any empty enforcement tier, then run `npx marram doctor`
and `npx marram gate`. The [quickstart](quickstart.md#configure-a-command-by-hand)
shows how to fill a generic tier.

## Adopt the React effect finder

The React preset runs scripts you provide. To add Marram's effect finder, save this as `scripts/react-effects.mjs`.

```js
import { runRules, finish } from "@raresportan/marram/core/ratchet";
import { effectSets } from "@raresportan/marram/react/effect-lint";

const problems = runRules({
  root: process.cwd(),
  folder: "src",
  match: /^(?!.*\.d\.ts$).*\.[jt]sx?$/,
  list: "scripts/react-effects.mjs",
  rules: [{
    find: (source) => effectSets(source).map(({ line, setter }) => ({
      line,
      what: `an effect calls ${setter}`,
    })),
    allowed: {},
    fix: "derive the value during render",
    stale: "no longer sets state in an effect",
  }],
});
await finish("effects", problems, "no effects copy state");
```

Set `npm pkg set 'scripts.lint:effects=node scripts/react-effects.mjs'` before running the React preset. In an
existing configuration, add `{ name: "effects", run: ["npm", "run", "lint:effects"] }` to each tier that should
check effects. Run `npx marram gate` to see the file and setter if an effect copies a prop into component state.
Derive the value during render and rerun the gate. If your script needs an optional tool, install it in your project
and try the script directly. Init only discovers scripts and writes configuration.

## Set up Electron verification

The Electron preset follows Tally's ordering. Give your project a `verify` script that runs static checks
with `npm run verify -- feature-map` and opens Electron to run all journeys with `npm run verify`.
The generated full tier runs journeys when it finds both `build` and `verify`. If your project uses
different script names or arguments, edit the generated stages to match. See the [Tally configuration](../examples/tally/marram.config.mjs)
and [journey setup](journeys.md) for examples.

Install the project's Electron and verification dependencies before running the gate. Journeys need a
desktop session. On a headless Linux runner, install Xvfb and use `xvfb-run --auto-servernum npx marram gate full`.
If you're still writing journeys, run `npx marram gate` for the available checks and add the journey
stage after you can build and launch the app.
