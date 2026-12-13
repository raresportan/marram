# Check an agent's work before completion

Install Marram locally and configure at least one check in `gate.tiers.default`. The
[quickstart](../quickstart.md) shows how to set up a project. In your agent's completion
instructions or callback, run this command from the project directory.

```sh
npx marram hook finish
```

Exit status `0` means the default gate passed, possibly in an earlier run on the same
tree and configuration. Exit status `1` means it could not confirm a pass. A stage
failure prints its name, a failure excerpt and the path to its log. Ask the agent
to fix what the check reports and run the same command again. An unchanged failure
can be reused for 15 minutes. Run `npx marram gate` to rerun the default checks immediately.

## Try a failure and recovery

In a scratch Git repository with Marram installed, add this `marram.config.mjs`.

```js
const checks = [{ name: "message", run: ["node", "check.mjs"] }];
export default { gate: { tiers: { default: checks, full: checks } } };
```

Add `.verify/` to `.gitignore` so gate logs do not change the tree being checked.
Save this as `check.mjs`.

```js
import { readFileSync } from "node:fs";

if (readFileSync("message.txt", "utf8").trim() !== "hello") {
  console.error("not ok: message.txt must contain hello");
  process.exitCode = 1;
}
```

Run `printf 'goodbye\n' > message.txt`, then `npx marram hook finish`. The command
exits `1` and shows `not ok: message.txt must contain hello`. Run
`printf 'hello\n' > message.txt` and retry. The command now exits `0`.

## Where it applies

The exit status is available to any client that runs the command. A client with a
blocking completion callback can use it to keep a task open. When you put it in
agent instructions, the agent can skip the command or end a turn while it is red.
Run `npx marram gate full --fresh` in CI and require its check before merging to
enforce the full tier independently.
