# Require the full gate in GitHub Actions

Copy the [consumer workflow](github-actions.yml) to `.github/workflows/marram.yml`.
Commit the npm lockfile, install Marram as a dev dependency and configure a
nonempty `gate.tiers.full` in `marram.config.mjs`. Change `main` if you use
a different default branch. For a project in a subdirectory, run the gate
from that directory and update the artifact path to match. For Electron,
set up the [display needed by journeys](../presets.md#set-up-electron-verification).

Every pull request runs `npm ci` and `npx marram gate full --fresh`. A failed
stage makes the job fail. The job log includes the failure excerpt and
the workflow uploads the run's `.verify/` directory on failure. Change the
artifact path if you set `gate.logs` to a different directory.

## Check the failure path

Use the [scratch example](../agents/generic.md#try-a-failure-and-recovery)
with the deliberate `goodbye` message. Run `npx marram gate full --fresh`.
Expect exit `1`, the stage name and the check's failure excerpt. Change
the message to `hello` and rerun. Expect exit `0`.

## Enforce the result before merge

After the first pull request run, add **Marram full gate** as a required
status check in the target branch's ruleset or protection rule. Require
the check from GitHub Actions if you select a source. The workflow itself
reports the result, and the branch rule enforces it for merges covered
by that rule. Keep the job name unique across workflows so GitHub can
resolve it. [GitHub required status checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
