// The effect lint's finder: an effect that sets its component's state in its own body. Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "../../src/core/typescript.mjs";
import { effectSets } from "../../src/react/effect-lint.mjs";

const sets = (code) => effectSets(ts.createSourceFile("x.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)).map(({ line, effect, setter }) => `${line} ${effect} ${setter}`);

for (const extension of ["js", "jsx", "ts", "tsx"]) {
	test(`the React preset guide checks a .${extension} component and accepts the repaired version`, () => {
		const guide = readFileSync(new URL("../../../../docs/presets.md", import.meta.url), "utf8");
		const [, script] = guide.match(/## Adopt the React effect finder[\s\S]*?```js\n([\s\S]*?)\n```/);
		const root = mkdtempSync(join(tmpdir(), "marram-react-guide-"));
		try {
			const modules = join(root, "node_modules", "@raresportan");
			mkdirSync(modules, { recursive: true });
			symlinkSync(fileURLToPath(new URL("../..", import.meta.url)), join(modules, "marram"), "junction");
			mkdirSync(join(root, "scripts"));
			mkdirSync(join(root, "src"));
			writeFileSync(join(root, "scripts", "react-effects.mjs"), script);
			const file = join(root, "src", `App.${extension}`);
			const props = extension.startsWith("ts") ? "{ count }: { count: number }" : "{ count }";
			const output = extension.endsWith("x") ? "<span>{value}</span>" : "value";
			const component = (state) => `function App(${props}) {\n${state}\nreturn ${output};\n}\n`;
			const run = () => spawnSync(process.execPath, ["scripts/react-effects.mjs"], { cwd: root, encoding: "utf8" });
			writeFileSync(file, component("const [value, setValue] = useState(0);\nuseEffect(() => { setValue(count); }, [count]);"));
			const red = run();
			assert.equal(red.status, 1, red.stdout + red.stderr);
			assert.match(red.stderr, new RegExp(`src/App\\.${extension}:3.*setValue`));
			writeFileSync(file, component("const value = count;"));
			const green = run();
			assert.equal(green.status, 0, green.stdout + green.stderr);
			assert.match(green.stdout, /ok: no effects copy state/);
		} finally {
			rmSync(root, { force: true, recursive: true });
		}
	});
}

test("an effect that copies state into state in its own body is found", () => {
	assert.deepEqual(sets(`const [a, setA] = useState(0);\nuseEffect(() => { setA(b); }, [b]);`), ["2 useEffect setA"]);
	assert.deepEqual(sets(`const [a, setA] = React.useState(0);\nuseLayoutEffect(function () { if (x) setA(1); });`), ["2 useLayoutEffect setA"]);
});

test("a setter called in what the effect hands on, or another component's setter, isn't", () => {
	assert.deepEqual(sets(`const [a, setA] = useState(0);\nuseEffect(() => { const off = listen(() => setA(1)); return off; });`), []);
	assert.deepEqual(sets(`const [a, setA] = useState(0);\nuseEffect(() => { load().then((v) => setA(v)); });`), []);
	assert.deepEqual(sets(`useEffect(() => { setOther(1); });`), []);
	assert.deepEqual(sets(`const [a, setA] = useState(0);\nuseMemo(() => setA(1));`), []);
});

test("an effect called on React's namespace, or with an arrow's expression for a body, is found", () => {
	assert.deepEqual(sets(`const [a, setA] = React.useState(0);\nReact.useEffect(() => { setA(b); }, [b]);`), ["2 useEffect setA"]);
	assert.deepEqual(sets(`function C() {\n\tconst [a, setA] = useState(0);\n\tReact.useLayoutEffect(() => setA(1));\n}`), ["3 useLayoutEffect setA"]);
});

test("a setter is its own component's: another component's effect calling the same name isn't found", () => {
	const code = `function A() {\n\tconst [v, setValue] = useState(0);\n\treturn v;\n}\nfunction B({ setValue }) {\n\tuseEffect(() => { setValue(1); }, []);\n}\nconst C = () => {\n\tconst [w, setValue] = useState(0);\n\tuseEffect(() => { setValue(2); });\n};`;
	assert.deepEqual(sets(code), ["10 useEffect setValue"]);
});

test("a useEffect or useState method on another object isn't React's", () => {
	assert.deepEqual(sets(`const [a, setA] = useState(0);\nstore.useEffect(() => { setA(1); });\nthis.useLayoutEffect(() => setA(2));`), []);
	assert.deepEqual(sets(`const [a, setA] = store.useState(0);\nuseEffect(() => { setA(1); });`), []);
	assert.deepEqual(sets(`import * as R from "react";\nconst [a, setA] = R.useState(0);\nR.useEffect(() => { setA(1); });`), ["3 useEffect setA"]);
	assert.deepEqual(sets(`import Re, { useState } from "react";\nconst [a, setA] = useState(0);\nRe.useEffect(() => { setA(1); });`), ["3 useEffect setA"]);
});
