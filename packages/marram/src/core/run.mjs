// Running journeys, and judging them: a journey fails on a failed check, an error, a page error, a polled check nobody
// awaited (it ended before the check was recorded, so it couldn't fail it), or checking nothing (it would pass
// whatever the app does). Journeys run the build, not the sources, so a build older than its sources is refused: a
// source changed since would go untested while its journey passed.
import { mkdirSync, existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { mapCitations } from "./map-citations.mjs";
import { matches } from "./pattern.mjs";
import { writeWhole } from "./owned.mjs";

/** A source file changed since the build that holds it (by path from `root`), if any. A missing output counts as old. */
export function staleInput(root, builds) {
	for (const { outputs, inputs } of builds) {
		const built = Math.min(...outputs.map((file) => (existsSync(file) ? statSync(file).mtimeMs : 0)));
		for (const input of inputs) {
			const files = statSync(input).isDirectory() ? readdirSync(input, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)) : [input];
			const newer = files.find((file) => statSync(file).mtimeMs > built);
			if (newer !== undefined)
				return relative(root, newer);
		}
	}
	return undefined;
}

/**
 * Each chosen entry's evidence folder: a journey's name for its first run, and for each run after, the name with the
 * next number no other entry's folder has.
 */
function foldersFor(chosen) {
	const taken = new Set(chosen);
	const seen = new Set();
	return chosen.map((journey) => {
		if (!seen.has(journey)) {
			seen.add(journey);
			return journey;
		}
		let run = 2;
		while (taken.has(`${journey}-${run}`))
			run++;
		taken.add(`${journey}-${run}`);
		return `${journey}-${run}`;
	});
}

/** Whether a journey's result fails it. */
export const failed = (result) => result.error !== undefined || result.cleanup !== undefined || result.pageErrors.length > 0 || result.checks.some((check) => !check.ok);

/** A thrown value's message. */
const messageOf = (thrown) => (thrown instanceof Error ? thrown.message : String(thrown));

/**
 * Run each of `chosen` with a session `open` makes for it (given its evidence folder under `evidence`, and the `log` its
 * lines go to), and write `report.json` there. Whether they all passed. A journey chosen twice gets a folder per run.
 *
 * `concurrency` journeys run at once (1 unless set); those `alone` says need the machine to themselves (window focus,
 * native menus, frame rates) run after the rest, one at a time. Run at once, a journey's lines are held and printed
 * together when it ends, so they don't interleave; one at a time, they print as they come.
 *
 * Each result has the `seconds` its journey took, and the run ends saying which took longest: what to start first in
 * `chosen`, as a run at once lasts at least as long as the last journey started.
 */
export async function runJourneys({ chosen, run, open, evidence, featureMap, concurrency = 1, alone = () => false }) {
	if (!Number.isInteger(concurrency) || concurrency < 1)
		throw new Error(`runJourneys: concurrency must be a whole number of at least 1, not ${concurrency}`);
	mkdirSync(evidence, { recursive: true });
	// Each chosen entry once: where it runs (asked of `alone` once, so it lands in one group whatever it answers next)
	// and its evidence folder (a journey chosen twice gets one per run, as two at once would overwrite each other's).
	const folders = foldersFor(chosen);
	const entries = chosen.map((journey, index) => ({ journey, index, alone: alone(journey) === true, folder: folders[index] }));
	const results = new Array(chosen.length);
	const shared = entries.filter((entry) => !entry.alone);
	const workers = Math.min(concurrency, shared.length);
	await Promise.all(Array.from({ length: workers }, async () => {
		for (let next = shared.shift(); next !== undefined; next = shared.shift())
			results[next.index] = await runOne(next, workers > 1);
	}));
	for (const entry of entries.filter((entry) => entry.alone))
		results[entry.index] = await runOne(entry, false);
	// Every chosen journey has run, or the run fails: one left out would otherwise pass unseen.
	for (const [index, journey] of chosen.entries())
		results[index] ??= { journey, checks: [], error: "didn't run", pageErrors: [] };

	/** One journey, from opening its session to judging it; its lines held until it ends when `held`. */
	async function runOne({ journey, folder }, held) {
		const lines = [];
		const log = held ? (line) => lines.push(line) : (line) => console.log(line);
		log(`\n${journey}`);
		const started = Date.now();
		try {
			return { ...(await runJourney(journey, join(evidence, folder), log)), seconds: Math.round((Date.now() - started) / 100) / 10 };
		} finally {
			if (held)
				console.log(lines.join("\n"));
		}
	}

	async function runJourney(journey, folder, log) {
		// A session that can't be opened, or closed, fails its journey, and the run goes on to the next one and its report.
		let session;
		try {
			session = open(journey, folder, log);
		} catch (failure) {
			const error = `couldn't open its session: ${messageOf(failure)}`;
			log(`  ✗ ${error}`);
			return { journey, checks: [], error, pageErrors: [] };
		}
		let error;
		try {
			await run(journey, session);
		} catch (failure) {
			error = messageOf(failure);
			log(`  ✗ ${error}`);
			// Evidence is best effort: a session's shot may throw, or not return a promise at all.
			await Promise.resolve().then(() => session.shot?.("failure")).catch(() => {});
		}
		let cleanup;
		try {
			await session.dispose?.();
		} catch (failure) {
			// It may have left a window or a process behind.
			cleanup = messageOf(failure);
			log(`  ✗ couldn't close its session: ${cleanup}`);
		}
		const result = judge(journey, session, error, log);
		return cleanup === undefined ? result : { ...result, cleanup };
	}
	const missing = [];
	if (featureMap) {
		const custom = featureMap.custom ?? [];
		for (const { feature, citation } of mapCitations(readFileSync(featureMap.path, "utf8"))) {
			if (custom.some((pattern) => matches(pattern, citation)))
				continue;
			const match = /^([\w-]+)(?: › "(.+)")?$/.exec(citation);
			const result = results.find((row) => row.journey === match?.[1]);
			const label = match?.[2];
			if (result && !failed(result) && (!label || result.checks.some((check) => check.ok && check.label === label)))
				continue;
			const observed = result?.checks.filter((check) => check.ok).map((check) => check.label).join(", ");
			missing.push(`${feature} expected ${citation}. Passed checks: ${observed || "(none)"}`);
		}
		writeWhole(join(evidence, "missing-citations.json"), JSON.stringify(missing, null, 2));
		for (const problem of missing)
			console.error(`  ✗ ${problem}`);
	}
	const failures = results.filter(failed);
	writeWhole(join(evidence, "report.json"), JSON.stringify(results, null, 2));
	console.log(`\n${results.length - failures.length}/${results.length} journeys passed. Evidence: ${evidence}`);
	const timed = results.filter((row) => row.seconds !== undefined).sort((a, b) => b.seconds - a.seconds);
	if (timed.length > 1)
		console.log(`Longest: ${timed.slice(0, 8).map((row) => `${row.journey} ${row.seconds}s`).join(", ")}`);
	return failures.length === 0 && missing.length === 0;
}

/** A journey's result, from its session once it ended, and the error it ended with, if any; why it failed goes to `log`. */
export function judge(journey, session, thrown, log = (line) => console.log(line)) {
	let error = thrown;
	if (session.pageErrors?.length)
		log(`  ✗ ${session.pageErrors.length} page error(s): ${session.pageErrors[0]}`);
	if (error === undefined && session.unsettled?.size) {
		error = `ended with checks nobody awaited: ${[...session.unsettled].join("; ")}`;
		log(`  ✗ ${error}`);
	}
	if (error === undefined && session.checks.length === 0) {
		error = "checked nothing";
		log(`  ✗ ${error}`);
	}
	return { journey, checks: [...session.checks], ...(error === undefined ? {} : { error }), pageErrors: [...(session.pageErrors ?? [])] };
}
