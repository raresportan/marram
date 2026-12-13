# Integration adoption review

**Decision, 13 December 2026.** Defer another integration. The available
feedback identifies setup and runtime costs, but does not establish a
most requested unsupported workflow.

## What we found

- The Marram repository had no open or closed issues and had Discussions
  disabled. Its 57 pull requests came from one author and had no submitted
  GitHub reviews. The pull request conversation comments came from GitHub
  Actions. These sources give us limited evidence about independent adopters.
- Setting up the configuration, log ignore entry and push hook by hand
  made it possible to leave a push ungated. This is the setup friction
  addressed by `marram init` and `marram doctor`. [Marram PR #19](https://github.com/raresportan/marram/pull/19)
- A downstream Electron project reported repeated gate work after an agent
  turn and measured expensive journeys. Marram added verdict reuse and timing
  information for these cases. The reports show demand for faster feedback in
  an existing workflow. [Marram PR #54](https://github.com/raresportan/marram/pull/54),
  [Marram PR #56](https://github.com/raresportan/marram/pull/56)

The review used `gh issue list --state all`, `gh pr list --state all`,
`gh repo view`, the repository conversation comments endpoint via `gh api`,
and `gh pr view` for the reports above. The review covers the records
returned by those commands.

## What to collect before choosing

Ask adopters to include the client or CI provider and version, the OS,
the step that failed, and whether the [generic finish command](agents/generic.md)
or [GitHub Actions example](ci/github-actions.md) covered the workflow. Ask
for the missed enforcement event or recurring manual step and a minimal,
redacted reproduction. Look for independent reports of the same gap or
a reproducible problem that prevents a project from adopting Marram.

Once a workflow is supported by that evidence, record the expected benefit
in terms of a concrete step it removes or a failed check it surfaces.
Prove it in a scratch repository with one deliberately failing stage.
Verify that the failure reaches the intended client, correction permits
completion, and an independent full gate still enforces the merge result.
