# Check Cursor work before completion

Install Marram in the repository and configure a default gate with at least
one check. Open the project in Cursor and save this rule as
`.cursor/rules/marram-finish.mdc`. The `alwaysApply` setting loads the rule
as guidance for the agent. [Cursor Project Rules](https://prod.cursor.com/changelog/0-45-x) and [Always rules](https://cursor.com/en-US/changelog/0-49)

```mdc
---
description: Check the project gate before completing a code change
alwaysApply: true
---
Run `npx marram hook finish` from the Marram project directory before
reporting a code change complete. If it exits nonzero, inspect the named
stage and log. Correct the failure, rerun the command and report any
remaining failure.
```

If Cursor does not run the check, or terminal execution needs your approval,
run the same command yourself in the project terminal.

```sh
npx marram hook finish
```

## Try a failure and recovery

Set up the [scratch example](generic.md#try-a-failure-and-recovery). Write
`goodbye` to `message.txt` and run the completion command. The terminal
shows `not ok: message.txt must contain hello`, the log path and a nonzero
exit status. Change the file to `hello` and rerun the command. It exits `0`.

## Where it applies

The project rule prompts Cursor to run the check. It can be disabled or
missed, and a user can decline the terminal action or end the turn. Use
`npx marram gate full --fresh` in CI and require its check on the target
branch to enforce the full tier before merge.
