import type { EnforcementTier, MarramConfig, Tier } from "./config.mjs";
import type { GatePlan, PlannedStage } from "./gate-plan.mjs";

export { groups } from "./gate-plan.mjs";

interface StageResult {
	name: string;
	code: number;
	seconds: number;
}

export type ExecutedStage = StageResult & { passedByDefault?: never };
export type ReusedStage = StageResult & { code: 0; seconds: 0; passedByDefault: true };
export type StageReport = ExecutedStage | ReusedStage;

export interface GateRunReport {
	tier: Tier;
	startedAt: string;
	stages: StageReport[];
	passed: boolean;
	completedAt?: string;
	error?: string;
}

export interface ReportFailure {
	failedAt: string;
	log: string;
	excerpt: string;
}

type ReportOutcome =
	| { passed: true; completedAt: string; seconds: number; failedAt?: never; interrupted?: never; error?: never }
	| (ReportFailure & { passed: false; interrupted?: never; error?: never })
	| { passed: false; interrupted: true; failedAt?: never; error?: never }
	| { passed: false; error: string; failedAt?: never; interrupted?: never };

export type GateJsonReport =
	| (GateRunReport & { logs: string } & ReportOutcome)
	| { tier: Tier; stages: []; passed: false; error: string; failedAt?: never; interrupted?: never };

type PreviewOf<S extends PlannedStage> = S extends PlannedStage ? Omit<S, "stage"> & { name: string } : never;
type PreviewStage = PreviewOf<PlannedStage>;
type HookPreview = { tier: EnforcementTier } & (
	| { action: "blocked"; reason: "tier-unconfigured" | "tree-unavailable" }
	| { action: "run"; reason: Extract<GatePlan, { action: "run" }>["reason"] }
	| { action: "reuse"; reason: Extract<GatePlan, { action: "reuse" }>["reason"] | "covering-pass" }
);

export interface GatePreview {
	tier: Tier;
	fresh: boolean;
	stages: PreviewStage[];
	finish: HookPreview;
	push: HookPreview;
}

export function pruneLogs(logs: string, keep: number): Promise<void>;
export function startRun(logs: string, tier: Tier, date?: Date): Promise<string>;
export function gate(root: string, config: MarramConfig, given: string[]): Promise<void>;
