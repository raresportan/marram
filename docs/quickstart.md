# Five-minute quickstart

You need Git, npm and Node 22.19 or later. Run the commands from the root of your project.

## Start with an npm test script

Create a scratch project with one deliberately failing test. In an existing repository, start at the Marram install
and use your current `test`, `lint` and `typecheck` scripts.

```sh
mkdir marram-quickstart
cd marram-quickstart
git init
npm init -y
npm pkg set 'scripts.test=node --test'
printf 'node_modules/\n' > .gitignore
npm install --save-dev @raresportan/marram

printf 'export const total = 0;\n' > total.mjs
cat > total.test.mjs <<'EOF'
import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "./total.mjs";

test("the total starts at one", () => assert.equal(total, 1));
EOF

npx marram init
npx marram doctor
npx marram gate
```

`init` adds your test to the default and full tiers, ignores its logs and installs the pre-push hook in a clean
repository. `doctor` checks the setup. The gate exits 1 at `test`, shows the failed assertion and points to its log
under `.verify/`.

You can see the push block with a local bare remote. Run this from the same scratch repository after setting a Git
commit identity if you need one.

```sh
git add .
git commit -m "Add the first gate"
git init --bare ../marram-quickstart-remote.git
git remote add origin ../marram-quickstart-remote.git
git push origin HEAD:main
```

Git invokes the pre-push hook with the commit you are pushing. The default gate failure blocks this push. Repair the
code, run the gate and push the passing commit.

```sh
printf 'export const total = 1;\n' > total.mjs
npx marram gate
git add total.mjs
git commit -m "Initialize the total to one"
git push origin HEAD:main
```

## Configure a command by hand

For a project with no recognized npm scripts, install Marram for the CLI and fill in the tiers yourself. This example
uses Node for the check. A stage can instead launch a command such as `["python", "-m", "pytest"]` if it is available.
Start from the parent directory of the previous example or another clean directory.

```sh
mkdir marram-manual
cd marram-manual
git init
printf '{"private":true}\n' > package.json
printf 'node_modules/\n' > .gitignore
npm install --save-dev @raresportan/marram
npx marram init
npx marram doctor
```

`doctor` reports that the default tier needs a check. Replace the editable scaffold with these stages and add the
command they run.

```sh
cat > marram.config.mjs <<'EOF'
const check = { name: "ready", run: ["node", "check.mjs"] };
export default { gate: { tiers: { fast: [check], default: [check], full: [check] } } };
EOF
cat > check.mjs <<'EOF'
import { existsSync } from "node:fs";
if (!existsSync("ready.txt")) {
  console.error("Create ready.txt to mark the project ready.");
  process.exitCode = 1;
}
EOF
npx marram doctor
npx marram gate
```

The stage fails until the file exists. Add it and rerun the gate.

```sh
touch ready.txt
npx marram gate
```

The installed hook requires a passing default gate for the commit being pushed. Set `prePush: "full"` inside
`gate` to require the full tier. Git can skip a local hook with `--no-verify`. Run the full gate in required CI for
enforcement on the remote.
