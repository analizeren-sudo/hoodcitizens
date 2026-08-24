import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isMissionEligible,
  missionState,
  missionProgress,
  evaluateRecurringClaim,
  resolveMissionState,
  INITIAL_MISSIONS,
  V2_MISSIONS,
  SOCIAL_MISSIONS,
  ALL_MISSIONS,
  MICRO_PER_HC,
  type MissionContext,
} from "../lib/missionsCriteria.ts";

const DAY_MS = 86_400_000;
const DAY_S = 86_400;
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

test("social missions have exact keys/rewards (5k/10k/15k) + 24h recurring", () => {
  assert.deepEqual(
    SOCIAL_MISSIONS.map((m) => [m.key, m.rewardHc, m.category, m.recurringSeconds]),
    [
      ["like_latest_x_post", 5_000, "social", DAY_S],
      ["repost_latest_x_post", 10_000, "social", DAY_S],
      ["comment_latest_x_post", 15_000, "social", DAY_S],
    ]
  );
  // rewardMicro is exactly rewardHc × 1,000,000 (whole-HC integers).
  for (const m of SOCIAL_MISSIONS) {
    assert.equal(m.rewardMicro, (BigInt(m.rewardHc) * MICRO_PER_HC).toString());
  }
});

test("social mission rewards are graded like < repost < comment", () => {
  const r = Object.fromEntries(SOCIAL_MISSIONS.map((m) => [m.key, m.rewardHc]));
  assert.ok(r["like_latest_x_post"] < r["repost_latest_x_post"]);
  assert.ok(r["repost_latest_x_post"] < r["comment_latest_x_post"]);
});

test("social_action is always eligible (recurring cooldown is the gate)", () => {
  for (const m of SOCIAL_MISSIONS) {
    assert.equal(m.criteria.kind, "social_action");
    assert.equal(isMissionEligible(m.criteria, ctxNone), true);
  }
});

test("social missions are included in ALL_MISSIONS and keep keys unique", () => {
  for (const m of SOCIAL_MISSIONS) {
    assert.ok(ALL_MISSIONS.some((x) => x.key === m.key), "missing " + m.key);
  }
  const keys = ALL_MISSIONS.map((m) => m.key);
  assert.equal(new Set(keys).size, keys.length);
});

/* --- Recurring claim behaviour (pure mirror of the SQL RPC) ---------------- */

test("first recurring claim succeeds (never claimed) with next_claim_at = now + 24h", () => {
  const now = 1_000_000_000_000;
  const d = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: null, nowMs: now });
  assert.equal(d.allowed, true);
  assert.equal(d.nextClaimAtMs, now + DAY_MS);
});

test("second immediate claim fails (on cooldown) and returns lastClaim + 24h", () => {
  const now = 1_000_000_000_000;
  const d = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: now, nowMs: now });
  assert.equal(d.allowed, false);
  assert.equal(d.code, "on_cooldown");
  assert.equal(d.nextClaimAtMs, now + DAY_MS);
});

test("claim succeeds again exactly 24h after the last claim, not a second earlier", () => {
  const last = 1_000_000_000_000;
  // 1 ms before the window closes → still on cooldown.
  const before = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: last, nowMs: last + DAY_MS - 1 });
  assert.equal(before.allowed, false);
  // exactly at the boundary → claimable.
  const at = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: last, nowMs: last + DAY_MS });
  assert.equal(at.allowed, true);
  assert.equal(at.nextClaimAtMs, last + DAY_MS + DAY_MS);
});

test("each social mission has an INDEPENDENT cooldown (like does not gate repost)", () => {
  const now = 2_000_000_000_000;
  // Like just claimed; Repost never claimed. Their decisions are independent.
  const like = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: now, nowMs: now });
  const repost = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: null, nowMs: now });
  assert.equal(like.allowed, false); // on cooldown
  assert.equal(repost.allowed, true); // still claimable
});

test("server/DB time is authoritative: the same lastClaim flips with the supplied now", () => {
  const last = 5_000_000_000_000;
  // Advancing only the authoritative nowMs (never a client field) flips the gate.
  assert.equal(evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: last, nowMs: last + 1 }).allowed, false);
  assert.equal(evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: last, nowMs: last + DAY_MS }).allowed, true);
});

test("concurrent double-claim cannot double-credit: once lastClaim is set, an immediate re-eval is on cooldown", () => {
  // Models the SQL ON CONFLICT loser: after the winner writes claimed_at = now,
  // the second concurrent claimer re-evaluates against that timestamp → cooldown.
  const now = 7_000_000_000_000;
  const afterWinnerWrote = evaluateRecurringClaim({ recurringSeconds: DAY_S, lastClaimAtMs: now, nowMs: now });
  assert.equal(afterWinnerWrote.allowed, false);
  assert.equal(afterWinnerWrote.code, "on_cooldown");
});

/* --- resolveMissionState: recurring never permanently "claimed" ------------ */

test("resolveMissionState: recurring flips ready → cooldown → ready; one-time stays claimed", () => {
  const now = 9_000_000_000_000;
  // recurring, never claimed → ready
  assert.deepEqual(
    resolveMissionState({ eligible: true, recurringSeconds: DAY_S, lastClaimAtMs: null, nowMs: now }),
    { state: "ready", nextClaimAtMs: null }
  );
  // recurring, just claimed → cooldown with a nextClaimAtMs
  assert.deepEqual(
    resolveMissionState({ eligible: true, recurringSeconds: DAY_S, lastClaimAtMs: now, nowMs: now }),
    { state: "cooldown", nextClaimAtMs: now + DAY_MS }
  );
  // recurring, cooldown elapsed → back to ready (NOT permanently claimed)
  assert.deepEqual(
    resolveMissionState({ eligible: true, recurringSeconds: DAY_S, lastClaimAtMs: now - DAY_MS, nowMs: now }),
    { state: "ready", nextClaimAtMs: null }
  );
  // one-time, claimed → permanently claimed
  assert.deepEqual(
    resolveMissionState({ eligible: true, recurringSeconds: null, lastClaimAtMs: now, nowMs: now }),
    { state: "claimed", nextClaimAtMs: null }
  );
  // one-time, claimed but NO LONGER eligible → STILL claimed (precedence preserved).
  assert.deepEqual(
    resolveMissionState({ eligible: false, recurringSeconds: null, lastClaimAtMs: now, nowMs: now }),
    { state: "claimed", nextClaimAtMs: null }
  );
});

/* --- Migration guards (production-data safety) ----------------------------- */

const recurringSql = readFileSync(
  new URL("../supabase/migrations/20260824_hc_recurring_social_missions.sql", import.meta.url),
  "utf8"
);
const firstSeedSql = readFileSync(
  new URL("../supabase/migrations/20260824_hc_social_missions.sql", import.meta.url),
  "utf8"
);

test("recurring migration is additive and never resets claims or points", () => {
  // No destructive statements at all.
  assert.equal(/delete\s+from/i.test(recurringSql), false);
  assert.equal(/truncate/i.test(recurringSql), false);
  assert.equal(/drop\s+table/i.test(recurringSql), false);
  // Additive column + 24h cooldown + the three new reward amounts.
  assert.ok(/add column if not exists recurring_seconds/i.test(recurringSql));
  assert.ok(recurringSql.includes("86400"));
  assert.ok(recurringSql.includes("5000000000")); // like 5k
  assert.ok(recurringSql.includes("10000000000")); // repost 10k
  assert.ok(recurringSql.includes("15000000000")); // comment 15k
});

test("recurring migration touches ONLY the three social mission keys", () => {
  for (const k of ["like_latest_x_post", "repost_latest_x_post", "comment_latest_x_post"]) {
    assert.ok(recurringSql.includes(k), "must mention " + k);
  }
  // It must not re-seed or alter any other mission key.
  for (const other of ["welcome_to_the_hood", "holder", "collector", "discord_connected", "stake_7_days"]) {
    assert.equal(recurringSql.includes(other), false, "must NOT touch " + other);
  }
});

test("first social seed migration is left UNCHANGED (history not rewritten)", () => {
  // Still the original one-time 15k/25k/35k rewards, no recurring column.
  assert.ok(firstSeedSql.includes("15000000000"));
  assert.ok(firstSeedSql.includes("25000000000"));
  assert.ok(firstSeedSql.includes("35000000000"));
  assert.equal(/recurring_seconds/i.test(firstSeedSql), false);
});

test("existing one-time missions remain one-time (recurringSeconds null)", () => {
  for (const m of [...INITIAL_MISSIONS, ...V2_MISSIONS]) {
    assert.equal(m.recurringSeconds, null, m.key + " must stay one-time");
    // A one-time mission with a claim is permanently claimed.
    assert.equal(
      resolveMissionState({ eligible: true, recurringSeconds: null, lastClaimAtMs: 1, nowMs: 2 }).state,
      "claimed"
    );
  }
  // missionState (one-time helper) is unchanged.
  assert.equal(missionState(true, true), "claimed");
  assert.equal(missionState(true, false), "ready");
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
