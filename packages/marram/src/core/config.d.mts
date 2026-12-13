export type Command = readonly [command: string, ...args: string[]];
export type Tier = "fast" | "default" | "full";
export type EnforcementTier = Exclude<Tier, "fast">;

export interface Stage {
	name: string;
	run: Command;
	env?: Readonly<Record<string, string>>;
	concurrent?: boolean;
}

export type Tiers = Partial<Record<Tier, readonly Stage[]>>;

export interface CacheOptions {
	inputs?: { runtime?: boolean; files?: readonly string[] };
	maxAgeMs?: number;
}

export interface GateConfig {
	tiers: Tiers;
	logs?: string;
	keep?: number;
	progress?: RegExp;
	sleepGapMs?: number;
	env?: readonly string[];
	cache?: CacheOptions;
	prePush?: EnforcementTier;
	rewrites?: readonly string[];
}

interface ReplayConfig {
	setup?: Command;
	timeoutMs?: number;
}

type ProbeFault = { name: string; patch: string; cwd?: string } & (
	| { run: Command; expect: string | RegExp; test?: never }
	| { test: { file: string; name: string; assertion: string }; run?: never; expect?: never }
);

interface ProbesConfig extends ReplayConfig {
	link?: readonly string[];
	faults: readonly [ProbeFault, ...ProbeFault[]];
}

export interface MarramConfig {
	gate?: GateConfig;
	probes?: ProbesConfig;
	replay?: ReplayConfig;
	review?: { classes: string; rungs?: readonly [string, ...string[]]; subjects?: RegExp };
}

type KeyFields<T> = { readonly [K in keyof T]-?: { key: string | ((value: T[K]) => unknown[]) } };
type FieldNames<T> = { readonly [K in keyof T]-?: true | string };

export const STAGE_FIELDS: KeyFields<Stage>;
export const FIELDS: {
	config: FieldNames<MarramConfig>;
	gate: FieldNames<GateConfig>;
	probes: FieldNames<ProbesConfig>;
	fault: FieldNames<ProbeFault>;
	test: FieldNames<NonNullable<ProbeFault["test"]>>;
	replay: FieldNames<ReplayConfig>;
	review: FieldNames<NonNullable<MarramConfig["review"]>>;
};

export function findRoot(from?: string): string | undefined;
export function importConfig(root: string): Promise<unknown>;
export function load(from?: string): Promise<{ root: string; config: MarramConfig }>;
export function isCommand(value: unknown): value is Command;
export function probesProblems(probes: unknown): string[];
export function replayProblems(replay: unknown): string[];
export function problems(config: unknown): string[];
export function enforcementProblem(gate: GateConfig | undefined, tier: Tier): string | undefined;
