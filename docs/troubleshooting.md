# Troubleshooting and limitations

- Run `npx marram doctor` to check configuration, stage commands, logs and Git hook setup.
- Open the stage log under `.verify/` for the full check output. A failed gate prints the path.
- Use `npx marram gate full --explain` to review stage reuse and the current push requirement.
- Use `npx marram gate full --fresh` when you need to rebuild generated outputs.
- If the checks pass but the gate says files were written while they ran, run it again without editing. If a check
  rewrites those files itself, list them in `gate.rewrites` ([Gate configuration](gate.md)).
- An unexpected error prints one line and blocks what the hook guards. Set `MARRAM_DEBUG=1` to see its stack.

## Limitations

- **It has no runtime.** Feature discovery and routing are project-owned. Electron projects can opt into the typed IPC helper. The folder convention is enforced by rules,
  and you wire the features up yourself.
- **It can't judge.** The commit lint checks that a class and a rung are named, not that they're right.
- **Hooks can be skipped.** `--no-verify` skips them. There's no server-side enforcement unless your CI runs the gate,
  as Marram's own does (see [Developing Marram](developing.md)).
