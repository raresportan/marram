# Ratchet rules

Tally keeps the count in one place. So the count's file is read and written only in `host/store.ts`:

```js
import { importsOf } from "@raresportan/marram/core/boundaries";
import { restrict, finish } from "@raresportan/marram/core/ratchet";

const problems = restrict({
	root: process.cwd(),
	folder: "src",
	owners: ["features/counter/host/store.ts"],
	find: importsOf("fs"),
	allowed: {},
	list: "scripts/rules.mjs",
	fix: "go through the counter's store",
	stale: "no longer touches files",
});
await finish("rules", problems, "files are touched only in the store");
```

`finish` prints the problems and fails once they're all written, so a long list isn't cut short on its way through a
pipe; it returns a promise, so await it.

Run the script from the project root with `node scripts/rules.mjs`. An import of `node:fs/promises` outside the store
now fails with the file, line and instruction to go through the store. `importsOf(...names)` matches literal ES imports
(including type-only imports), re-exports and dynamic imports of named modules and their subpaths. A builtin matches
with or without `node:` (`fs`, `node:fs`), but one only reachable as `node:` (`node:sqlite`) doesn't match the package
of its bare name (`sqlite`).

`find` takes a parsed source file and returns where it does the thing, as `{ line, what }`. A string entry in `allowed` covers all matches in that file.

To keep a legacy file at its current count, use an entry like this with the `acquisitions` finder:

```js
allowed: { "legacy/poller.ts": { count: 3, reason: "Move the three timers to Scope as their callers migrate" } }
```

A fourth match fails with the rule's fix. Removing one asks you to lower the count to two. Removing the last one
asks you to delete the entry. The count tracks how many matches the finder reports, so replacing one with another
keeps the same count.

Add `acquisitions`, `effectSets` and `lintPromises` from its `node` and `react` parts the same way.

To keep agents from leaving explanations in place of fixes, `@raresportan/marram/core/no-comments` is a finder for the same rule.
It accepts doc comments on declarations outside a function's body (in a module, a class, an interface or an object), license
headers and comments with a link. A `/** … */` comment on a statement or inside a function is flagged like any other.

Each `restrict` walks and parses the folder again. With several rules over one folder, run them together with
`runRules` from `@raresportan/marram/core/ratchet`, which parses each file once for all of them and lets its tree go
before the next:

```js
runRules({
	root, folder: "src", list: "scripts/rules.mjs",
	rules: [
		importBoundaryRule({ layers }),   // from core/boundaries
		{ find: importsOf("fs"), owners: ["features/counter/host/store.ts"], allowed: {}, fix: "go through the store", stale: "no longer touches files" },
		{ find: comments, allowed: {}, fix: "say it in the code", stale: "has no comments any more" },
	],
});
```

A rule takes what `restrict` takes. `find` also gets `{ file, files }`: the file's path from the folder, and every
file's. `match` picks the files by name (TypeScript's, declaration files aside, unless it's given), so
`match: /\.mjs$/` runs the rules over JavaScript modules. A site it returns with a `key` of its own (`${file} ${setter}`, as Tally's effects rule does) is listed and
counted on its own, rather than against its file.
