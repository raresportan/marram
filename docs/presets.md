# Initialization presets

Run `npx marram init` from the project directory for automatic discovery of `typecheck`, `lint` and `test`
scripts. Use `--preset` to choose another starting configuration. Init preserves existing configuration, ignore
entries and hooks.

| Command | Generated checks |
| --- | --- |
| `npx marram init --preset generic` | Editable empty tiers for commands you configure yourself. |
| `npx marram init --preset node` | Available `typecheck` and `lint` scripts in fast, `test` in default and `build` in full. Each tier includes the checks from the preceding tier. |

The Node preset ignores empty scripts and npm's starter test placeholder. Add project checks to any empty
enforcement tier, then run `npx marram doctor` and `npx marram gate`. The [quickstart](quickstart.md#configure-a-command-by-hand)
shows how to fill a generic tier.
