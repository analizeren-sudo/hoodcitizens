import { test } from "node:test";
import assert from "node:assert/strict";
import { isEarningAdjustment, earnedAdjustmentsMicro, type EarnedAdjustment } from "../lib/earnedScore.ts";
import { MICRO_PER_HC } from "../lib/points.ts";

const hc = (n: number) => BigInt(n) * MICRO_PER_HC;

test("store purchases and negatives never count as earned", () => {
  assert.equal(isEarningAdjustment({ amountMicro: hc(100), txType: "MISSION_REWARD" }), true);
  assert.equal(isEarningAdjustment({ amountMicro: -hc(100), txType: "STORE_PURCHASE" }), false);
  // Even a (nonsensical) positive STORE_PURCHASE never counts as earned.
  assert.equal(isEarningAdjustment({ amountMicro: hc(100), txType: "STORE_PURCHASE" }), false);
  assert.equal(isEarningAdjustment({ amountMicro: -hc(1), txType: "ADMIN_ADJUSTMENT" }), false);
});

test("lifetime earned sums credits and ignores store debits", () => {
  const adj: EarnedAdjustment[] = [
    { amountMicro: hc(50_000), txType: "MISSION_REWARD" },
    { amountMicro: -hc(1_000_000), txType: "STORE_PURCHASE" },
    { amountMicro: hc(25_000), txType: "MISSION_REWARD" },
  ];
  assert.equal(earnedAdjustmentsMicro(adj), hc(75_000));
});

test("spending HC in the Store does NOT reduce lifetime earned / leaderboard score", () => {
  const earned: EarnedAdjustment[] = [{ amountMicro: hc(10_000_000), txType: "MISSION_REWARD" }];
  const earnedThenSpent: EarnedAdjustment[] = [
    ...earned,
    { amountMicro: -hc(8_000_000), txType: "STORE_PURCHASE" },
  ];
  // Identical whether or not the wallet spent 8M HC in the Store.
  assert.equal(earnedAdjustmentsMicro(earnedThenSpent), earnedAdjustmentsMicro(earned));
  assert.equal(earnedAdjustmentsMicro(earnedThenSpent), hc(10_000_000));
});
