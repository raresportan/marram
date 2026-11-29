export interface Check {
	readonly label: string;
	readonly ok: boolean;
	readonly detail?: string;
}
export interface JourneyEvidence {
	readonly checks: readonly Check[];
	readonly unsettled?: ReadonlySet<string>;
	readonly pageErrors?: readonly string[];
	shot?(name: string): Promise<void>;
	dispose?(): void | Promise<void>;
}
/** A build: the files it writes, and the files and folders it's made from. */
export interface Build {
	readonly outputs: readonly string[];
	readonly inputs: readonly string[];
}
/** A source file changed since the build that holds it (by path from `root`), if any. A missing output counts as old. */
export declare function staleInput(root: string, builds: readonly Build[]): string | undefined;
export interface Result {
	readonly journey: string;
	readonly checks: readonly Check[];
	readonly error?: string;
	/** Why its session couldn't be closed, which fails the journey too. */
	readonly cleanup?: string;
	readonly pageErrors: readonly string[];
	/** How long the journey took, from opening its session to judging it; none for one that didn't run. */
	readonly seconds?: number;
}
/** Whether a journey's result fails it. */
export declare const failed: (result: Result) => boolean;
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
export declare function runJourneys<S extends JourneyEvidence>({ chosen, run, open, evidence, featureMap, concurrency, alone }: {
	chosen: readonly string[];
	run: (journey: string, session: S) => Promise<void>;
	open: (journey: string, evidence: string, log: (line: string) => void) => S;
	evidence: string;
	/** How many journeys run at once: 1 unless set. */
	concurrency?: number;
	/** Whether a journey needs the machine to itself, so it runs after the others, alone. */
	alone?: (journey: string) => boolean;
	featureMap?: {
		path: string;
		custom?: readonly RegExp[];
	};
}): Promise<boolean>;
/** A journey's result, from its session once it ended, and the error it ended with, if any; why it failed goes to `log`. */
export declare function judge(journey: string, session: Pick<JourneyEvidence, "checks" | "unsettled" | "pageErrors">, thrown: string | undefined, log?: (line: string) => void): Result;
