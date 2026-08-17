import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isMissionEligible,
  missionState,
  INITIAL_MISSIONS,
  MICRO_PER_HC,
  type MissionContext,
} from "../lib/missionsCriteria.ts";
import { combineTotalMicro } from "../lib/leaderboardRank.ts";

const ctxNone: MissionContext = { profileExists: true, ownedCount: 0, stakedCount: 0, genesisActive: false };

function byKey(key: string) {
  const m = INITIAL_MISSIONS.find((x) => x.key === key);
  if (!m) throw new Error("missing mission " + key);
  return m;
}

test("initial missions have the exact V1 keys and rewards", () => {
  assert.deepEqual(
    INITIAL_MISSIONS.map((m) => [m.key, m.rewardHc]),
    [
      ["welcome_to_the_hood", 25_000],
      ["holder", 50_000],
      ["collector", 150_000],
      ["staker", 100_000],
      ["deep_in_the_hood", 300_000],
      ["genesis", 100_000],
    ]
  );
  // rewardMicro is exactly rewardHc × 1,000,000
  for (const m of INITIAL_MISSIONS) {
    assert.equal(m.rewardMicro, (BigInt(m.rewardHc) * MICRO_PER_HC).toString());
  }
});

// 13. locked mission cannot claim (eligibility false → state locked)
test("ineligible mission is locked and never claimable", () => {
  const holder = byKey("holder");
  assert.equal(isMissionEligible(holder.criteria, ctxNone), false);
  assert.equal(missionState(false, false), "locked");
});

// 14. eligible mission can claim once
test("eligible unclaimed mission is ready", () => {
  const holder = byKey("holder");
  const ctx: MissionContext = { ...ctxNone, ownedCount: 1 };
  assert.equal(isMissionEligible(holder.criteria, ctx), true);
  assert.equal(missionState(true, false), "ready");
});

// 15. second claim → claimed state, not ready
test("claimed mission stays claimed even while still eligible", () => {
  assert.equal(missionState(true, true), "claimed");
});

test("own_count / stake_count thresholds", () => {
  assert.equal(isMissionEligible(byKey("collector").criteria, { ...ctxNone, ownedCount: 2 }), false);
  assert.equal(isMissionEligible(byKey("collector").criteria, { ...ctxNone, ownedCount: 3 }), true);
  assert.equal(isMissionEligible(byKey("staker").criteria, { ...ctxNone, stakedCount: 1 }), true);
  assert.equal(isMissionEligible(byKey("deep_in_the_hood").criteria, { ...ctxNone, stakedCount: 2 }), false);
  assert.equal(isMissionEligible(byKey("deep_in_the_hood").criteria, { ...ctxNone, stakedCount: 3 }), true);
});

test("genesis mission requires ACTIVE genesis status only", () => {
  assert.equal(isMissionEligible(byKey("genesis").criteria, { ...ctxNone, genesisActive: false }), false);
  assert.equal(isMissionEligible(byKey("genesis").criteria, { ...ctxNone, genesisActive: true }), true);
});

// 16 + 17. reward adjustment math: total = staking + adjustments (mission rewards)
test("leaderboard total includes mission adjustments (exact micro-HC)", () => {
  const staking = (123_456n * MICRO_PER_HC).toString();
  // welcome (25k) + holder (50k) claimed
  const adjustments = (BigInt(25_000) * MICRO_PER_HC + BigInt(50_000) * MICRO_PER_HC).toString();
  const total = combineTotalMicro(staking, adjustments);
  assert.equal(total, (BigInt(123_456 + 75_000) * MICRO_PER_HC).toString());
});

// 18. mission rewards are integer micro-HC and do not touch the per-day rate
test("mission rewards are whole-HC integers in micro precision", () => {
  for (const m of INITIAL_MISSIONS) {
    assert.equal(BigInt(m.rewardMicro) % MICRO_PER_HC, 0n);
  }
});
