import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RANK_BPS,
  RANK_BPS_TOTAL,
  MIN_PARTICIPANTS,
  MAX_PARTICIPANTS,
  SCORE_SCALE,
  lobbySlots,
  prizePoolMicro,
  burnMicro,
  distributePrizeMicro,
  assetReturnScaled,
  portfolioScoreScaled,
  scaledToPercent,
  compareMarketEntries,
  rankMarketEntries,
  poolView,
  pickClosestSnapshot,
  type RankableEntry,
  type PriceHistoryPoint,
} from "../lib/marketsScoring.ts";
import { ENTRY_FEE_MICRO } from "../lib/marketsConfig.ts";

const HC = 1_000_000n; // micro per whole HC
const hc = (n: number | bigint) => BigInt(n) * HC;

/* ------------------------------ pool + burn ------------------------------- */

test("Top-10 basis points total exactly 10,000", () => {
  assert.equal(RANK_BPS_TOTAL, 10000);
  assert.equal(RANK_BPS.length, 10);
});

test("minimum participation is 10 and default capacity is 25", () => {
  assert.equal(MIN_PARTICIPANTS, 10);
  assert.equal(MAX_PARTICIPANTS, 25);
});

test("a confirmed pool allocates exactly 80% to rewards and 20% to burn", () => {
  const total = ENTRY_FEE_MICRO * 100n; // 100 entries
  const prize = prizePoolMicro(total);
  const burn = burnMicro(total);
  assert.equal(prize, (total * 8000n) / 10000n);
  assert.equal(burn, total - prize);
  assert.equal(prize + burn, total); // nothing disappears
});

test("live pool increases by exactly 200,000 HC per entry; burn reserve by 50,000 HC", () => {
  for (let n = 0; n < 5; n++) {
    const a = poolView(n, ENTRY_FEE_MICRO);
    const b = poolView(n + 1, ENTRY_FEE_MICRO);
    assert.equal(BigInt(b.prizePoolMicro) - BigInt(a.prizePoolMicro), hc(200_000));
    assert.equal(BigInt(b.burnMicro) - BigInt(a.burnMicro), hc(50_000));
  }
});

test("poolView reports the 80% winner pool, total pool and reserve for burn", () => {
  const v = poolView(100, ENTRY_FEE_MICRO);
  assert.equal(v.participants, 100);
  assert.equal(BigInt(v.totalEntryPoolMicro), hc(25_000_000)); // 100 × 250k
  assert.equal(BigInt(v.prizePoolMicro), hc(20_000_000)); // 80%
  assert.equal(BigInt(v.burnMicro), hc(5_000_000)); // 20%
  assert.equal(v.minReached, true);
});

test("below the minimum, minReached is false and progress is fractional", () => {
  const v = poolView(7, ENTRY_FEE_MICRO);
  assert.equal(v.minReached, false);
  assert.equal(v.minProgress, 0.7);
});

test("poolView reports configurable min/max capacity (defaults 10/25)", () => {
  const d = poolView(5, ENTRY_FEE_MICRO);
  assert.equal(d.minParticipants, 10);
  assert.equal(d.maxParticipants, 25);
  // Configurable per competition.
  const c = poolView(3, ENTRY_FEE_MICRO, 5, 12);
  assert.equal(c.minParticipants, 5);
  assert.equal(c.maxParticipants, 12);
  assert.equal(c.minProgress, 3 / 5);
  assert.equal(c.minReached, false);
  assert.equal(poolView(5, ENTRY_FEE_MICRO, 5, 12).minReached, true);
});

/* ------------------------------ lobby slots ------------------------------- */

test("lobbySlots renders exactly `min` slots, not a hardcoded 10", () => {
  const s = lobbySlots(7, 10);
  assert.equal(s.total, 10);
  assert.equal(s.filled, 7);
  assert.equal(s.empty, 3);
  assert.equal(s.remaining, 3);
  // A different configured minimum drives a different grid.
  const s5 = lobbySlots(2, 5);
  assert.deepEqual([s5.total, s5.filled, s5.empty, s5.remaining], [5, 2, 3, 3]);
});

test("lobbySlots clamps: full lobby has no empty slots and 0 remaining", () => {
  const full = lobbySlots(10, 10);
  assert.deepEqual([full.filled, full.empty, full.remaining], [10, 0, 0]);
  // Never negative / never overfilled even if the count somehow exceeds the min.
  const over = lobbySlots(13, 10);
  assert.deepEqual([over.total, over.filled, over.empty, over.remaining], [10, 10, 0, 0]);
  const zero = lobbySlots(0, 10);
  assert.deepEqual([zero.filled, zero.empty, zero.remaining], [0, 10, 10]);
});

test("the 9→10 fill boundary flips minReached and empties the remaining slots", () => {
  const nine = poolView(9, ENTRY_FEE_MICRO);
  const nineSlots = lobbySlots(9, nine.minParticipants);
  assert.equal(nine.minReached, false);
  assert.equal(nineSlots.remaining, 1); // one more Citizen needed to start

  const ten = poolView(10, ENTRY_FEE_MICRO);
  const tenSlots = lobbySlots(10, ten.minParticipants);
  assert.equal(ten.minReached, true); // lobby full → competition starts
  assert.equal(tenSlots.remaining, 0);
});

/* --------------------------- prize distribution --------------------------- */

test("the entire integer prize pool is distributed exactly (clean pool)", () => {
  const prize = hc(20_000_000);
  const rewards = distributePrizeMicro(prize, 10);
  const sum = rewards.reduce((a, b) => a + b, 0n);
  assert.equal(sum, prize);
  // rank 1 = 30% of 20,000,000 = 6,000,000 HC
  assert.equal(rewards[0], hc(6_000_000));
  assert.equal(rewards[9], hc(300_000)); // rank 10 = 1.5%
});

test("any rounding remainder goes to Rank 1 and the whole pool is paid", () => {
  // A pool that does not divide evenly by the basis points.
  const prize = 1_000_003n; // micro
  const rewards = distributePrizeMicro(prize, 10);
  const sum = rewards.reduce((a, b) => a + b, 0n);
  assert.equal(sum, prize); // exact, no micro-HC lost
  // rank 1 carries at least its floored share plus the remainder
  const floor1 = (prize * BigInt(RANK_BPS[0])) / 10000n;
  assert.ok(rewards[0] >= floor1);
});

test("fewer than 10 winners caps the distribution length", () => {
  const rewards = distributePrizeMicro(hc(1000), 3);
  assert.equal(rewards.length, 3);
});

test("zero pool distributes zero", () => {
  const rewards = distributePrizeMicro(0n, 10);
  assert.deepEqual(
    rewards,
    Array(10).fill(0n)
  );
});

/* ------------------------------- scoring ---------------------------------- */

test("asset return is exact fixed-point: +10% and -10%", () => {
  assert.equal(assetReturnScaled(100n, 110n), SCORE_SCALE / 10n); // +0.1
  assert.equal(assetReturnScaled(100n, 90n), -(SCORE_SCALE / 10n)); // -0.1
  assert.equal(assetReturnScaled(0n, 110n), 0n); // guarded divide-by-zero
});

test("Conviction Pick counts 2X in the normalized score", () => {
  const rA = SCORE_SCALE / 10n; // +10%
  const rB = -(SCORE_SCALE / 10n); // -10%
  const rConv = (SCORE_SCALE * 2n) / 10n; // +20%
  // (0.1 + (-0.1) + 2*0.2) / 4 = 0.4/4 = 0.1 → +10%
  const score = portfolioScoreScaled([rA, rB], rConv);
  assert.equal(score, SCORE_SCALE / 10n);
  assert.equal(Math.round(scaledToPercent(score)), 10);
});

test("the conviction asset is not counted twice outside the 2X weight", () => {
  // All three flat → score 0.
  assert.equal(portfolioScoreScaled([0n, 0n], 0n), 0n);
  // Only conviction moves +40%; score = (0 + 0 + 2*0.4)/4 = 0.2.
  const rConv = (SCORE_SCALE * 4n) / 10n;
  assert.equal(portfolioScoreScaled([0n, 0n], rConv), (SCORE_SCALE * 2n) / 10n);
});

/* ---------------------------- tie-breaking -------------------------------- */

const base = (over: Partial<RankableEntry>): RankableEntry => ({
  entryId: "z",
  scoreScaled: 0n,
  convictionReturnScaled: 0n,
  nonConvictionCombinedScaled: 0n,
  lockedAtMs: 0,
  ...over,
});

test("tie-break order is deterministic across all five levels", () => {
  // 1) score
  assert.ok(compareMarketEntries(base({ scoreScaled: 2n }), base({ scoreScaled: 1n })) < 0);
  // 2) conviction return (equal score)
  assert.ok(
    compareMarketEntries(base({ convictionReturnScaled: 2n }), base({ convictionReturnScaled: 1n })) < 0
  );
  // 3) non-conviction combined (equal score + conviction)
  assert.ok(
    compareMarketEntries(base({ nonConvictionCombinedScaled: 2n }), base({ nonConvictionCombinedScaled: 1n })) < 0
  );
  // 4) earlier lock wins
  assert.ok(compareMarketEntries(base({ lockedAtMs: 100 }), base({ lockedAtMs: 200 })) < 0);
  // 5) stable entry id fallback
  assert.ok(compareMarketEntries(base({ entryId: "a" }), base({ entryId: "b" })) < 0);
  // fully equal → 0
  assert.equal(compareMarketEntries(base({ entryId: "x" }), base({ entryId: "x" })), 0);
});

test("rankMarketEntries assigns dense 1-based ranks and does not mutate input", () => {
  const rows = [base({ entryId: "a", scoreScaled: 1n }), base({ entryId: "b", scoreScaled: 3n }), base({ entryId: "c", scoreScaled: 2n })];
  const ranked = rankMarketEntries(rows);
  assert.deepEqual(ranked.map((r) => r.entryId), ["b", "c", "a"]);
  assert.deepEqual(ranked.map((r) => r.rank), [1, 2, 3]);
  assert.equal(rows[0].entryId, "a"); // original order untouched
});

/* --------------------------- 24h change selection ------------------------- */

const HOUR = 3_600_000;
const now = 1_000_000_000_000;
const p = (hoursAgo: number, priceRaw: string): PriceHistoryPoint => ({ atMs: now - hoursAgo * HOUR, priceRaw });

test("missing history returns null (UI shows —, never manufactured)", () => {
  assert.equal(pickClosestSnapshot([], now - 24 * HOUR, 6 * HOUR), null);
});

test("a point near 24h ago within tolerance is selected", () => {
  const hist = [p(1, "100"), p(24, "90"), p(30, "80")];
  const got = pickClosestSnapshot(hist, now - 24 * HOUR, 6 * HOUR);
  assert.equal(got?.priceRaw, "90"); // exactly 24h ago is the closest to target
});

test("only-recent history (no ~24h point) returns null", () => {
  // Newest points are 1h and 3h old — 21h+ from the 24h target, beyond ±6h.
  const hist = [p(1, "100"), p(3, "99")];
  assert.equal(pickClosestSnapshot(hist, now - 24 * HOUR, 6 * HOUR), null);
});

test("closest wins even when both sides are within tolerance", () => {
  const hist = [p(20, "70"), p(26, "60")]; // 4h and 2h from target
  const got = pickClosestSnapshot(hist, now - 24 * HOUR, 6 * HOUR);
  assert.equal(got?.priceRaw, "60"); // 26h ago (2h off) beats 20h ago (4h off)
});

test("exact-tie deltas are broken deterministically by the earlier timestamp", () => {
  const hist = [p(22, "50"), p(26, "40")]; // both exactly 2h from target
  const got = pickClosestSnapshot(hist, now - 24 * HOUR, 6 * HOUR);
  assert.equal(got?.priceRaw, "40"); // earlier (26h ago) wins
});
