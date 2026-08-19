import { test } from "node:test";
import assert from "node:assert/strict";
import {
  eligibleAchievementKeys,
  ACHIEVEMENTS,
  MICRO_PER_HC,
  type AchievementContext,
} from "../lib/achievementsRules.ts";

const base: AchievementContext = {
  isOriginalMinter: false,
  genesisActive: false,
  everStaked: false,
  maxStakeDurationDays: 0,
  ownedCount: 0,
  lifetimeEarnedMicro: 0n,
  earlyDiscord: false,
};

const hc = (n: number) => BigInt(n) * MICRO_PER_HC;

test("empty context earns nothing", () => {
  assert.deepEqual(eligibleAchievementKeys(base), []);
});

test("OG minter + genesis are their own trusted flags", () => {
  assert.ok(eligibleAchievementKeys({ ...base, isOriginalMinter: true }).includes("og_minter"));
  assert.ok(eligibleAchievementKeys({ ...base, genesisActive: true }).includes("genesis_citizen"));
});

test("staking duration achievements unlock at exact thresholds and stack", () => {
  const at7 = eligibleAchievementKeys({ ...base, everStaked: true, maxStakeDurationDays: 7 });
  assert.deepEqual(at7.sort(), ["first_stake", "staker_7d"].sort());
  const at90 = eligibleAchievementKeys({ ...base, everStaked: true, maxStakeDurationDays: 90 });
  assert.ok(["first_stake", "staker_7d", "staker_30d", "staker_90d"].every((k) => at90.includes(k)));
});

test("collector/whale by current ownership", () => {
  assert.ok(!eligibleAchievementKeys({ ...base, ownedCount: 2 }).includes("collector_3"));
  assert.ok(eligibleAchievementKeys({ ...base, ownedCount: 3 }).includes("collector_3"));
  assert.ok(!eligibleAchievementKeys({ ...base, ownedCount: 9 }).includes("whale_10"));
  assert.ok(eligibleAchievementKeys({ ...base, ownedCount: 10 }).includes("whale_10"));
});

test("HC clubs by lifetime EARNED (not spendable)", () => {
  assert.ok(eligibleAchievementKeys({ ...base, lifetimeEarnedMicro: hc(1_000_000) }).includes("hc_1m"));
  const at100m = eligibleAchievementKeys({ ...base, lifetimeEarnedMicro: hc(100_000_000) });
  assert.ok(["hc_1m", "hc_10m", "hc_50m", "hc_100m"].every((k) => at100m.includes(k)));
  // just under 10M does not grant hc_10m
  assert.ok(!eligibleAchievementKeys({ ...base, lifetimeEarnedMicro: hc(9_999_999) }).includes("hc_10m"));
});

test("early_discord only when the (server-gated) flag is set", () => {
  assert.ok(!eligibleAchievementKeys(base).includes("early_discord"));
  assert.ok(eligibleAchievementKeys({ ...base, earlyDiscord: true }).includes("early_discord"));
});

test("catalog keys are unique", () => {
  const keys = ACHIEVEMENTS.map((a) => a.key);
  assert.equal(new Set(keys).size, keys.length);
});
