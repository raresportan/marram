# Check Codex work before completion

Install Marram in the repository and configure the default and full tiers.
See the [quickstart](../quickstart.md) for a working configuration.

Add this section to the repository's `AGENTS.md` and start a Codex session in
the repository. Codex loads the project instructions when the session starts.
See [how Codex discovers AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md).

```md
## Before completing a code change

From the Marram project directory, run `npx marram hook finish`.
If the command fails, use the named stage, excerpt and log path to diagnose it.
After a correction, rerun the command. Report any remaining failure as a blocker.
```

## Try a failure and recovery

Set up the [scratch example](generic.md#try-a-failure-and-recovery) with the
`AGENTS.md` section above. With `message.txt` containing `goodbye`, run
`npx marram hook finish` from the terminal or ask Codex to run it. The command
exits `1` and shows the message check's error. Set the file to `hello` and
rerun the completion command. It exits `0`.

## Enforce the full tier in CI

`AGENTS.md` gives Codex instructions. Codex can miss a step, and an unavailable
shell or missing dependencies can prevent the command from running. Set up a
[pull request CI job](../ci/github-actions.md) that installs the project dependencies and runs
`npx marram gate full --fresh`. Require the job's check on the target branch
to enforce the result independently of Codex.
