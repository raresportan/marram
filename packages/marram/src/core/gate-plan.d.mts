import type { EnforcementTier, Stage, Tier, Tiers } from "./config.mjs";

interface VerdictRecord {
	tier: EnforcementTier;
	stages: string;
	at: number;
}

export interface FailureLocation {
	stage: string;
	log: string;
}

export type CachedPass = VerdictRecord & {
	passed: true;
	verifiedAt?: number;
	coversDefault?: string;
};
export type CachedFailure = VerdictRecord & FailureLocation & { passed: false };
export type CachedVerdict = CachedPass | CachedFailure;

type RunReason = "fresh" | "requested" | "outside-default-prefix" | "cache-miss";
type CacheReason = "cached-pass" | "cached-failure";

interface Occurrence {
	stage: Stage;
	occurrence: number;
	group: number;
}

export type PlannedStage = Occurrence & (
	| { action: "run"; reason: RunReason }
	| { action: "skip"; reason: "default-pass" | CacheReason }
);

interface GroupPlan {
	coversDefault: boolean;
	reusedGroups: number;
	groups: PlannedStage[][];
}

export type GatePlan = GroupPlan & (
	| { action: "run"; reason: RunReason; verdict: undefined }
	| { action: "reuse"; reason: CacheReason; verdict: CachedVerdict }
);

export interface PlanOptions {
	mode?: "explicit" | "hook";
	fresh?: boolean;
	verdict?: CachedVerdict;
	defaultVerdict?: CachedVerdict;
}

export function stageText(stage: Stage): string;
export function groups(stages: readonly Stage[]): Stage[][];
export function planGate(tiers: Tiers | undefined, tier: Tier, options?: PlanOptions): GatePlan;
export function selectVerdict(direct: CachedVerdict | undefined, covering: readonly CachedPass[], options: { now: number; maxAgeMs?: number }): CachedVerdict | undefined;
