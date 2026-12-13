import { load, problems } from "../../src/core/config.mjs";
import type { CacheOptions, GateConfig, MarramConfig, Stage, Tier } from "../../src/core/config.mjs";

const unit = { name: "test", run: ["npm", "test"], env: { CI: "1" }, concurrent: true } satisfies Stage;
const gate = {
	tiers: { default: [unit], full: [unit, { name: "build", run: ["npm", "run", "build"] }] },
	prePush: "full",
	cache: { inputs: { runtime: true, files: ["toolchain.json"] }, maxAgeMs: 120_000 },
} satisfies GateConfig;
const config = { gate, replay: { setup: ["npm", "ci"] } } satisfies MarramConfig;
problems(config);
problems(JSON.parse("{}") as unknown);

const select = async (tier: Tier): Promise<readonly Stage[] | undefined> => (await load()).config.gate?.tiers[tier];
void select;

// @ts-expect-error Commands are nonempty tuples.
const empty: Stage = { name: "test", run: [] };
// @ts-expect-error Stage environment values must be strings.
const env: Stage = { name: "test", run: ["npm", "test"], env: { CI: true } };
// @ts-expect-error Only the three tier names are accepted.
const unknownTier: GateConfig = { tiers: { nightly: [] } };
// @ts-expect-error A push can require only default or full.
const fastPush: GateConfig = { tiers: {}, prePush: "fast" };
// @ts-expect-error Cache duration is numeric.
const age: CacheOptions = { maxAgeMs: "5m" };
// @ts-expect-error Cache file inputs are a list of paths.
const file: CacheOptions = { inputs: { files: "toolchain.json" } };
