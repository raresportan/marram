// Judging a journey, and refusing a stale build. Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { failed, judge, runJourneys, staleInput } from "../../src/electron/run.ts";

const session = ({ checks = [{ label: "x", ok: true }], unsettled = [], pageErrors = [] } = {}) => ({ checks, unsettled: new Set(unsettled), pageErrors });

test("a journey fails on a failed check, an error, a page error, an unawaited check, or checking nothing", () => {
	assert.equal(failed(judge("j", session(), undefined)), false);
	assert.equal(failed(judge("j", session({ checks: [{ label: "x", ok: false }] }), undefined)), true);
	assert.equal(failed(judge("j", session(), "boom")), true);
	assert.equal(failed(judge("j", session({ pageErrors: ["TypeError"] }), undefined)), true);
	assert.equal(judge("j", session({ unsettled: ["polled"] }), undefined).error, "ended with checks nobody awaited: polled");
	assert.equal(judge("j", session({ checks: [] }), undefined).error, "checked nothing");
	assert.equal(judge("j", session({ checks: [] }), "boom").error, "boom");
});

test("a build is stale when any of its inputs is newer than its oldest output, or an output is missing", () => {
	const root = mkdtempSync(join(tmpdir(), "marram-stale-"));
	try {
		mkdirSync(join(root, "src", "deep"), { recursive: true });
		const at = (file, seconds) => { writeFileSync(join(root, file), "x"); utimesSync(join(root, file), seconds, seconds); };
		at("src/deep/a.ts", 100);
		at("config.ts", 100);
		at("out-1.js", 200);
		at("out-2.js", 300);
		const build = { outputs: [join(root, "out-1.js"), join(root, "out-2.js")], inputs: [join(root, "src"), join(root, "config.ts")] };
		assert.equal(staleInput(root, [build]), undefined);
		at("src/deep/a.ts", 250);
		assert.equal(staleInput(root, [build]), join("src", "deep", "a.ts"));
		at("src/deep/a.ts", 100);
		at("config.ts", 250);
		assert.equal(staleInput(root, [build]), "config.ts");
		assert.equal(staleInput(root, [{ outputs: [join(root, "missing.js")], inputs: [join(root, "src")] }]), join("src", "deep", "a.ts"));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("a full run requires the cited restart check even when the other checks pass", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-observations-"));
	try {
		const path = join(evidence, "map.md");
		writeFileSync(path, '- **Counting**\n  - ✅ counts › "survives restart"');
		const checkRestart = (s) => s.checks.push({ label: "survives restart", ok: true });
		const options = {
			chosen: ["counts"], evidence, featureMap: { path },
			open: () => ({ ...session(), dispose: async () => {} }),
			run: async () => {},
		};
		assert.equal(await runJourneys(options), false);
		assert.match(readFileSync(join(evidence, "missing-citations.json"), "utf8"), /survives restart/);
		assert.equal(await runJourneys({ ...options, run: async (_, s) => checkRestart(s) }), true);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("a project's citation pattern with the g or y flag covers every citation it matches at runtime too", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-observations-"));
	try {
		const path = join(evidence, "map.md");
		writeFileSync(path, "- **Server**\n  - ✅ server › a.ts\n  - ✅ server › b.ts\n  - ✅ server › c.ts");
		for (const pattern of [/^server › /g, /server › /y]) {
			const options = { chosen: [], evidence, featureMap: { path, custom: [pattern] }, open: () => ({ ...session(), dispose: async () => {} }), run: async () => {} };
			assert.equal(await runJourneys(options), true, `${pattern}: ${readFileSync(join(evidence, "missing-citations.json"), "utf8")}`);
		}
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("a sticky citation pattern counts only citations that start with it at runtime", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-observations-"));
	try {
		const path = join(evidence, "map.md");
		writeFileSync(path, '- **Checkout**\n  - ✅ checkout › "external integration"\n  - ✅ external › payments');
		const options = { chosen: [], evidence, featureMap: { path, custom: [/external/y] }, open: () => ({ ...session(), dispose: async () => {} }), run: async () => {} };
		assert.equal(await runJourneys(options), false);
		assert.match(readFileSync(join(evidence, "missing-citations.json"), "utf8"), /checkout › \\"external integration\\"/);
		assert.doesNotMatch(readFileSync(join(evidence, "missing-citations.json"), "utf8"), /external › payments/);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("a journey that throws doesn't stop the run when its session's shot isn't async", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-shot-"));
	try {
		const ran = [];
		const passed = await runJourneys({
			chosen: ["throws", "after"], evidence,
			open: () => ({ ...session(), shot() {}, dispose: async () => {} }),
			run: async (journey) => {
				ran.push(journey);
				if (journey === "throws") throw new Error("boom");
			},
		});
		assert.equal(passed, false);
		assert.deepEqual(ran, ["throws", "after"]);
		assert.deepEqual(JSON.parse(readFileSync(join(evidence, "report.json"), "utf8")).map((row) => row.error), ["boom", undefined]);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("a session that can't be closed, or opened, fails its journey, and the run goes on and writes its report", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-dispose-"));
	try {
		const ran = [];
		const passed = await runJourneys({
			chosen: ["won't close", "won't open", "after"], evidence,
			open: (journey) => {
				if (journey === "won't open") throw new Error("no window");
				return { ...session(), dispose: async () => { if (journey === "won't close") throw new Error("still running"); } };
			},
			run: async (journey) => { ran.push(journey); },
		});
		assert.equal(passed, false);
		assert.deepEqual(ran, ["won't close", "after"]);
		const report = JSON.parse(readFileSync(join(evidence, "report.json"), "utf8"));
		assert.deepEqual(report.map(({ journey, error, cleanup }) => ({ journey, error, cleanup })), [
			{ journey: "won't close", error: undefined, cleanup: "still running" },
			{ journey: "won't open", error: "couldn't open its session: no window", cleanup: undefined },
			{ journey: "after", error: undefined, cleanup: undefined },
		]);
		assert.deepEqual(report.map(failed), [true, true, false]);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

/**
 * Journeys that each yield once before they end, recording how many ran at once and in what order: every worker starts
 * its journey before any journey's yield returns, so those meant to overlap do, with nothing left running if the run
 * rejects.
 */
function overlapping() {
	let running = 0;
	const seen = { most: 0, started: [], alongside: new Map() };
	const run = async (journey, s) => {
		running++;
		seen.most = Math.max(seen.most, running);
		seen.started.push(journey);
		seen.alongside.set(journey, running - 1);
		await new Promise((resolve) => setImmediate(resolve));
		s.log(`  ✓ ${journey} checked`);
		running--;
	};
	return { run, seen };
}

/** Console lines printed while `work` runs. */
async function printed(work) {
	const lines = [];
	const original = console.log;
	console.log = (...args) => lines.push(args.join(" "));
	try {
		await work();
	} finally {
		console.log = original;
	}
	return lines.join("\n");
}

/** A session `open` makes, sending its lines to the journey's log. */
const logged = (journey, _, log) => ({ ...session(), log, dispose: async () => {} });

test("concurrency runs that many journeys at once, and the report keeps their order", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-concurrency-"));
	try {
		const { run, seen } = overlapping();
		const output = await printed(() => runJourneys({ chosen: ["a", "b", "c", "d", "e"], evidence, concurrency: 3, open: logged, run }));
		assert.match(output, /5\/5 journeys passed/);
		assert.equal(seen.most, 3);
		assert.deepEqual(JSON.parse(readFileSync(join(evidence, "report.json"), "utf8")).map((row) => row.journey), ["a", "b", "c", "d", "e"]);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("a journey alone runs after the others, with nothing beside it", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-alone-"));
	try {
		const { run, seen } = overlapping();
		await printed(() => runJourneys({ chosen: ["focus", "a", "b", "fps", "c"], evidence, concurrency: 3, alone: (journey) => journey === "focus" || journey === "fps", open: logged, run }));
		assert.deepEqual(seen.started.slice(3), ["focus", "fps"]);
		assert.equal(seen.alongside.get("focus"), 0);
		assert.equal(seen.alongside.get("fps"), 0);
		assert.deepEqual(JSON.parse(readFileSync(join(evidence, "report.json"), "utf8")).map((row) => row.journey), ["focus", "a", "b", "fps", "c"]);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("each chosen journey runs once, however alone answers when asked again", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-alone-once-"));
	try {
		// Alone the first time each is asked, and not after: asked twice, it would land in neither group.
		const asked = new Map();
		const alone = (journey) => { asked.set(journey, (asked.get(journey) ?? 0) + 1); return asked.get(journey) === 1; };
		const ran = [];
		const passed = await printed(() => runJourneys({
			chosen: ["a", "b"], evidence, concurrency: 2, alone, open: logged,
			run: async (journey) => { ran.push(journey); },
		}));
		assert.match(passed, /2\/2 journeys passed/);
		assert.deepEqual(ran.sort(), ["a", "b"]);
		assert.deepEqual(JSON.parse(readFileSync(join(evidence, "report.json"), "utf8")).map((row) => row?.journey), ["a", "b"]);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("a journey chosen twice gets an evidence folder per run, apart from any other journey's", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-repeat-"));
	try {
		const folders = [];
		await printed(() => runJourneys({
			chosen: ["a", "a", "a-2", "a"], evidence, concurrency: 2,
			open: (journey, folder, log) => { folders.push(folder); return logged(journey, folder, log); },
			run: async () => {},
		}));
		assert.deepEqual(folders.map((folder) => folder.slice(evidence.length + 1)).sort(), ["a", "a-2", "a-3", "a-4"]);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("journeys run at once print each one's lines together, under its name", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-held-"));
	try {
		const { run } = overlapping();
		const output = await printed(() => runJourneys({
			chosen: ["a", "b"], evidence, concurrency: 2, open: logged,
			run: async (journey, s) => {
				s.log(`  ✓ ${journey} started`);
				await run(journey, s);
			},
		}));
		for (const journey of ["a", "b"])
			assert.match(output, new RegExp(`\\n${journey}\\n  ✓ ${journey} started\\n  ✓ ${journey} checked`), output);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("each journey's result has how long it took, and the run ends naming the longest first", async () => {
	const evidence = mkdtempSync(join(tmpdir(), "marram-timed-"));
	try {
		const output = await printed(() => runJourneys({
			chosen: ["quick", "slow", "middling"], evidence, concurrency: 2, open: logged,
			run: async (journey, s) => {
				await new Promise((done) => setTimeout(done, { quick: 0, slow: 400, middling: 200 }[journey]));
				s.checks.push({ label: "x", ok: true });
			},
		}));
		const report = JSON.parse(readFileSync(join(evidence, "report.json"), "utf8"));
		const seconds = Object.fromEntries(report.map((row) => [row.journey, row.seconds]));
		assert.ok(seconds.slow >= 0.4 && seconds.middling >= 0.2 && seconds.quick < seconds.middling, JSON.stringify(seconds));
		assert.match(output, /Longest: slow [\d.]+s, middling [\d.]+s, quick [\d.]+s/);
	} finally {
		rmSync(evidence, { recursive: true, force: true });
	}
});

test("concurrency must be a whole number of at least 1", async () => {
	for (const concurrency of [0, 1.5, Number.NaN])
		await assert.rejects(runJourneys({ chosen: [], evidence: tmpdir(), concurrency, open: () => session(), run: async () => {} }), /concurrency must be a whole number/);
});
