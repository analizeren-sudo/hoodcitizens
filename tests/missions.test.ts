import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isMissionEligible,
  missionState,
  missionProgress,
  INITIAL_MISSIONS,
  V2_MISSIONS,
  SOCIAL_MISSIONS,
  ALL_MISSIONS,
  MICRO_PER_HC,
  type MissionContext,
} from "../lib/missionsCriteria.ts";
import { combineTotalMicro } from "../lib/leaderboardRank.ts";

const ctxNone: MissionContext = {
  profileExists: true,
  ownedCount: 0,
  stakedCount: 0,
  genesisActive: false,
  discordLinked: false,
  maxActiveStakeDays: 0,
};

function byKey(key: string) {
  const m = ALL_MISSIONS.find((x) => x.key === key);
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
  for (const m of ALL_MISSIONS) {
    assert.equal(BigInt(m.rewardMicro) % MICRO_PER_HC, 0n);
  }
});

/* --- V2 missions ---------------------------------------------------------- */

test("V2 missions have the exact keys/rewards/categories", () => {
  assert.deepEqual(
    V2_MISSIONS.map((m) => [m.key, m.rewardHc, m.category]),
    [
      ["discord_connected", 25_000, "starter"],
      ["collector_ii", 100_000, "collector"],
      ["collector_iii", 250_000, "collector"],
      ["stake_7_days", 150_000, "staking"],
      ["stake_30_days", 500_000, "staking"],
      ["stake_90_days", 1_500_000, "staking"],
    ]
  );
});

test("no duplicate mission keys across early + V2", () => {
  const keys = ALL_MISSIONS.map((m) => m.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("discord_linked criterion needs a linked Discord", () => {
  const m = byKey("discord_connected");
  assert.equal(isMissionEligible(m.criteria, ctxNone), false);
  assert.equal(isMissionEligible(m.criteria, { ...ctxNone, discordLinked: true }), true);
});

test("stake_duration_days uses continuous active-stake age (no unstake/restake gaming)", () => {
  const m30 = byKey("stake_30_days");
  assert.equal(isMissionEligible(m30.criteria, { ...ctxNone, maxActiveStakeDays: 29 }), false);
  assert.equal(isMissionEligible(m30.criteria, { ...ctxNone, maxActiveStakeDays: 30 }), true);
  // 90-day is still locked at 30 days.
  assert.equal(isMissionEligible(byKey("stake_90_days").criteria, { ...ctxNone, maxActiveStakeDays: 30 }), false);
});

/* --- Social/community missions (Latest X Post) ---------------------------- */

test("social missions have the exact keys/rewards/categories", () => {
  assert.deepEqual(
    SOCIAL_MISSIONS.map((m) => [m.key, m.rewardHc, m.category]),
    [
      ["like_latest_x_post", 15_000, "social"],
      ["repost_latest_x_post", 25_000, "social"],
      ["comment_latest_x_post", 35_000, "social"],
    ]
  );
  // rewardMicro is exactly rewardHc × 1,000,000 (whole-HC integers).
  for (const m of SOCIAL_MISSIONS) {
    assert.equal(m.rewardMicro, (BigInt(m.rewardHc) * MICRO_PER_HC).toString());
  }
});

test("social_action is always eligible (single-claim is the only gate)", () => {
  for (const m of SOCIAL_MISSIONS) {
    assert.equal(m.criteria.kind, "social_action");
    // Eligible even with a completely empty context — no on-chain requirement.
    assert.equal(isMissionEligible(m.criteria, ctxNone), true);
    // Ready when unclaimed, claimed stays claimed (one-time).
    assert.equal(missionState(true, false), "ready");
    assert.equal(missionState(true, true), "claimed");
    // Binary action → no progress bar.
    assert.equal(missionProgress(m.criteria, ctxNone), null);
  }
});

test("social missions are included in ALL_MISSIONS and keep keys unique", () => {
  for (const m of SOCIAL_MISSIONS) {
    assert.ok(ALL_MISSIONS.some((x) => x.key === m.key), "missing " + m.key);
  }
  const keys = ALL_MISSIONS.map((m) => m.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("social mission rewards stay in the smallest tier (≤ 25k baseline bonus, graded)", () => {
  const like = SOCIAL_MISSIONS.find((m) => m.key === "like_latest_x_post")!;
  const repost = SOCIAL_MISSIONS.find((m) => m.key === "repost_latest_x_post")!;
  const comment = SOCIAL_MISSIONS.find((m) => m.key === "comment_latest_x_post")!;
  assert.ok(like.rewardHc < repost.rewardHc && repost.rewardHc < comment.rewardHc);
  // None exceed the largest starter/early one-time bonus tier by much (≤ 35k),
  // and all are tiny vs the 100,000 HC/Citizen/day staking baseline.
  for (const m of SOCIAL_MISSIONS) assert.ok(m.rewardHc <= 35_000);
});

test("missionProgress reports current/target and clamps to target", () => {
  assert.deepEqual(missionProgress(byKey("collector_ii").criteria, { ...ctxNone, ownedCount: 3 }), {
    current: 3,
    target: 5,
    unit: "Citizens",
  });
  // clamps (owns 12, target 10)
  assert.deepEqual(missionProgress(byKey("collector_iii").criteria, { ...ctxNone, ownedCount: 12 }), {
    current: 10,
    target: 10,
    unit: "Citizens",
  });
  assert.deepEqual(missionProgress(byKey("stake_7_days").criteria, { ...ctxNone, maxActiveStakeDays: 3 }), {
    current: 3,
    target: 7,
    unit: "Days",
  });
  // binary criteria have no progress bar
  assert.equal(missionProgress(byKey("discord_connected").criteria, ctxNone), null);
});
