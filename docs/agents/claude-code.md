# Check Claude Code turns that change files

Install Marram in the project and configure `gate.tiers.default` with at least
one check. Open Claude Code from the project directory in the checkout you want
to verify. This example expects Marram in that checkout's `node_modules` and
`node` on the hook's PATH.

Merge these entries into the `hooks` object in `.claude/settings.json`. Both
commands receive Claude Code's event JSON on stdin. The timeout is in seconds.
Allow enough time for your default tier to run. [Claude Code hook configuration](https://code.claude.com/docs/en/hooks#configuration)

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node",
            "args": ["${CLAUDE_PROJECT_DIR}/node_modules/@raresportan/marram/bin/marram.mjs", "hook", "claude-turn"]
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node",
            "args": ["${CLAUDE_PROJECT_DIR}/node_modules/@raresportan/marram/bin/marram.mjs", "hook", "claude-stop"],
            "timeout": 300
          }
        ]
      }
    ]
  }
}
```

Open `/hooks` to check registration. If you use worktrees, start the session
inside the intended worktree after installing dependencies there. The project
path used to locate the executable points to the session's starting directory.
[Claude Code project path and worktrees](https://code.claude.com/docs/en/hooks#reference-scripts-by-path)

## Try a failure and recovery

Set up the [scratch example](generic.md#try-a-failure-and-recovery) with
`message.txt` initially containing `hello`. A question that edits no files
ends without running the gate. Ask Claude to change the file to `goodbye`.
At the end of that turn, the default gate fails, and `claude-stop` returns
exit `2` with the stage and excerpt on stderr. Claude Code uses that
output to continue the turn. Set the file to `hello` with an extra blank
line so the tree differs from the original and the check passes on the
next stop. [Claude Code Stop decision control](https://code.claude.com/docs/en/hooks#stop-decision-control)

## What it enforces

`claude-turn` records the Git working tree at prompt submit. A changed tree
at `Stop` needs a default verdict, which Marram can reuse when it still
applies. A failed gate can send Claude back up to three times per user
prompt. If it is still red on the next attempt, Marram allows the turn
to end and prints a warning. A user can also interrupt a turn, and hooks
must be enabled and able to run. Require a separate full gate in CI to
enforce the result before merge.
