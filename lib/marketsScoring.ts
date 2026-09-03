/**
 * HOOD MARKETS — PURE scoring, ranking/tie-breaking, pool + prize distribution.
 *
 * Zero imports, no I/O, integer-exact where money is involved. Reused verbatim by
 * the server engine (lib/markets.ts) and the finalize path, and unit-tested
 * (tests/marketsScoring.test.ts). NOTHING here trusts a client-supplied price,
 * return, score, participant count or rank — callers pass server-derived values.
 *
 * HC Points accounting is integer micro-HC (1 HC = 1,000,000 micro), same unit as
 * the rest of the ledger (lib/points.ts).
 *
 * --------------------------------------------------------------------------
 * SCORE
 *   Each asset's return over the competition = (endPrice − startPrice)/startPrice.
 *   Prices are Chainlink integers with a fixed decimals; the SAME feed/decimals
 *   is used for the start snapshot and the live/end read, so a raw integer ratio
 *   is exact and unit-free. We scale returns to a fixed-point integer (SCORE_SCALE
 *   = 1e9) so ranking is fully deterministic (no float drift) and BigInt-exact.
 *
 *   Normalized portfolio score (spec):
 *       score = (rA + rB + 2·rConviction) / 4
 *   where rConviction is the single Conviction Pick (counts 2×) and rA, rB are the
 *   two non-conviction assets. The conviction asset is NEVER counted twice outside
 *   this formula.
 * --------------------------------------------------------------------------
 */

/* -------------------------------------------------------------------------- */
/*  Entry pool + burn (integer micro-HC).                                     */
/* -------------------------------------------------------------------------- */

/** 80% of every entry pool becomes the winner prize pool. */
export const PRIZE_POOL_BPS = 8000n;
/** 20% of every entry pool is permanently burned (only after confirmation). */
export const BURN_BPS = 2000n;
/** A competition needs at least this many valid participants to start. */
export const MIN_PARTICIPANTS = 10;
/** Configurable capacity ceiling (per competition; default). See lib note. */
export const MAX_PARTICIPANTS = 25;

/**
 * Exact Top-10 prize shares in basis points. Sum = 10,000. Rank index 0 = 1st.
 * (30/20/15/10/8/6/4/3/2.5/1.5 %.)
 */
export const RANK_BPS: readonly number[] = [
  3000, 2000, 1500, 1000, 800, 600, 400, 300, 250, 150,
] as const;

/** Fixed-point scale for returns/scores. 1e9 → 1.0 = +100%. */
export const SCORE_SCALE = 1_000_000_000n;

/** Assert-at-import: the ten shares total exactly 10,000 bps. */
export const RANK_BPS_TOTAL = RANK_BPS.reduce((a, b) => a + b, 0); // === 10000

/** Winner prize pool (micro-HC) = totalEntryPool × 80%, integer floor. */
export function prizePoolMicro(totalEntryPoolMicro: bigint): bigint {
  return (totalEntryPoolMicro * PRIZE_POOL_BPS) / 10_000n;
}

/**
 * Burn amount (micro-HC) = the remainder after the prize pool, so
 * prizePool + burn === totalEntryPool exactly (no micro-HC ever disappears).
 * This equals ⌈20%⌉ vs the floored 80%; for whole-HC entry fees they coincide.
 */
export function burnMicro(totalEntryPoolMicro: bigint): bigint {
  return totalEntryPoolMicro - prizePoolMicro(totalEntryPoolMicro);
}

/**
 * Distribute the WHOLE integer prize pool across the Top-10 by RANK_BPS.
 * Any rounding remainder from integer division is assigned to Rank 1 so the sum
 * of the returned amounts equals `prizePoolMicro` exactly. `winnerCount` caps the
 * distribution when fewer than 10 winners exist (unused shares are NOT paid out;
 * with the ≥10 minimum this is only relevant defensively).
 *
 * Returns an array of length min(winnerCount, 10); index i = rank i+1 reward.
 */
export function distributePrizeMicro(
  prizePoolMicro: bigint,
  winnerCount: number
): bigint[] {
  const n = Math.max(0, Math.min(winnerCount, RANK_BPS.length));
  if (n === 0 || prizePoolMicro <= 0n) return new Array(n).fill(0n);

  const rewards: bigint[] = [];
  let distributed = 0n;
  for (let i = 0; i < n; i++) {
    const share = (prizePoolMicro * BigInt(RANK_BPS[i]!)) / 10_000n; // floor
    rewards.push(share);
    distributed += share;
  }
  // Remainder (pool − Σ floored shares) → Rank 1, so the full pool is paid.
  const remainder = prizePoolMicro - distributed;
  if (remainder > 0n) rewards[0] = rewards[0]! + remainder;
  return rewards;
}

/* -------------------------------------------------------------------------- */
/*  Returns + score (fixed-point integer, deterministic).                     */
/* -------------------------------------------------------------------------- */

/**
 * Scaled fractional return for one asset. (end − start)/start × SCORE_SCALE.
 * BigInt division truncates toward zero — deterministic for gains and losses.
 * A non-positive start price is invalid (caller must exclude the asset); we
 * return 0 defensively rather than divide by zero.
 */
export function assetReturnScaled(startPrice: bigint, endPrice: bigint): bigint {
  if (startPrice <= 0n) return 0n;
  return ((endPrice - startPrice) * SCORE_SCALE) / startPrice;
}

/**
 * Normalized portfolio score (scaled). `convictionReturn` counts 2×; the two
 * other returns count 1× each; the whole is divided by 4. Integer-exact.
 */
export function portfolioScoreScaled(
  nonConvictionReturns: [bigint, bigint],
  convictionReturn: bigint
): bigint {
  return (
    (nonConvictionReturns[0] +
      nonConvictionReturns[1] +
      2n * convictionReturn) /
    4n
  );
}

/** Scaled fixed-point → a percentage Number for DISPLAY only (never ranking). */
export function scaledToPercent(scaled: bigint): number {
  return (Number(scaled) / Number(SCORE_SCALE)) * 100;
}

/* -------------------------------------------------------------------------- */
/*  Ranking + deterministic tie-breaking (addendum §8).                        */
/* -------------------------------------------------------------------------- */

export type RankableEntry = {
  /** Stable entry id — the final, always-unique tie-break. */
  entryId: string;
  /** Normalized portfolio score, scaled (higher = better). */
  scoreScaled: bigint;
  /** Conviction Pick return, scaled (tie-break #2). */
  convictionReturnScaled: bigint;
  /** Combined return of the two NON-conviction assets, scaled (tie-break #3). */
  nonConvictionCombinedScaled: bigint;
  /** ms since epoch the portfolio was locked (tie-break #4, earlier wins). */
  lockedAtMs: number;
};

export type RankedMarketEntry<T extends RankableEntry> = T & { rank: number };

/**
 * Tie-break order (all deterministic; the last two guarantee total order):
 *   1. higher normalized score
 *   2. higher Conviction Pick return
 *   3. higher non-conviction combined return
 *   4. earlier valid lock timestamp
 *   5. stable entry id (lexicographic) — final fallback
 * Returns <0 when `a` ranks above `b`.
 */
export function compareMarketEntries(a: RankableEntry, b: RankableEntry): number {
  if (a.scoreScaled !== b.scoreScaled) return a.scoreScaled > b.scoreScaled ? -1 : 1;
  if (a.convictionReturnScaled !== b.convictionReturnScaled)
    return a.convictionReturnScaled > b.convictionReturnScaled ? -1 : 1;
  if (a.nonConvictionCombinedScaled !== b.nonConvictionCombinedScaled)
    return a.nonConvictionCombinedScaled > b.nonConvictionCombinedScaled ? -1 : 1;
  if (a.lockedAtMs !== b.lockedAtMs) return a.lockedAtMs - b.lockedAtMs; // earlier first
  if (a.entryId < b.entryId) return -1;
  if (a.entryId > b.entryId) return 1;
  return 0;
}

/** Sort + assign dense 1-based ranks. Input is not mutated. */
export function rankMarketEntries<T extends RankableEntry>(rows: T[]): RankedMarketEntry<T>[] {
  return [...rows].sort(compareMarketEntries).map((r, i) => ({ ...r, rank: i + 1 }));
}

/* -------------------------------------------------------------------------- */
/*  24-hour change — pure snapshot selection.                                  */
/* -------------------------------------------------------------------------- */

export type PriceHistoryPoint = {
  /** ms since epoch of the recorded price (the feed's updatedAt). */
  atMs: number;
  /** Raw Chainlink answer (integer, its own decimals) as a base-10 string. */
  priceRaw: string;
};

/**
 * Pick the recorded price closest to `targetMs` (≈ now − 24h), but only if a
 * point exists within `toleranceMs` of the target. Returns null when history is
 * insufficient — the caller then shows "—" and NEVER manufactures a value.
 * Pure + deterministic (ties broken by the earlier timestamp).
 */
export function pickClosestSnapshot(
  history: PriceHistoryPoint[],
  targetMs: number,
  toleranceMs: number
): PriceHistoryPoint | null {
  let best: PriceHistoryPoint | null = null;
  let bestDelta = Infinity;
  for (const p of history) {
    const delta = Math.abs(p.atMs - targetMs);
    if (delta < bestDelta || (delta === bestDelta && best != null && p.atMs < best.atMs)) {
      best = p;
      bestDelta = delta;
    }
  }
  if (!best || bestDelta > toleranceMs) return null;
  return best;
}

/* -------------------------------------------------------------------------- */
/*  Pool projection helpers (server-computed, for the live pool card).         */
/* -------------------------------------------------------------------------- */

export type PoolView = {
  participants: number;
  /** Players required to START (the waiting-lobby target). Per competition. */
  minParticipants: number;
  /** Configurable capacity ceiling. Per competition. */
  maxParticipants: number;
  entryFeeMicro: string;
  totalEntryPoolMicro: string;
  prizePoolMicro: string;
  burnMicro: string;
  /** 0..1 progress toward the minimum (capped at 1). */
  minProgress: number;
  /** True once the minimum participant count is reached (lobby full → starts). */
  minReached: boolean;
};

/**
 * Derive the public pool view from a trusted participant count + entry fee.
 * `participants` and `entryFeeMicro` MUST be server-derived (from real locked
 * entries) — never a client-supplied number. `minParticipants`/`maxParticipants`
 * come from the competition row (configurable), defaulting to the constants.
 */
export function poolView(
  participants: number,
  entryFeeMicro: bigint,
  minParticipants: number = MIN_PARTICIPANTS,
  maxParticipants: number = MAX_PARTICIPANTS
): PoolView {
  const p = Math.max(0, Math.floor(participants));
  const min = Math.max(1, Math.floor(minParticipants));
  const max = Math.max(min, Math.floor(maxParticipants));
  const total = entryFeeMicro * BigInt(p);
  const prize = prizePoolMicro(total);
  const burn = burnMicro(total);
  return {
    participants: p,
    minParticipants: min,
    maxParticipants: max,
    entryFeeMicro: entryFeeMicro.toString(),
    totalEntryPoolMicro: total.toString(),
    prizePoolMicro: prize.toString(),
    burnMicro: burn.toString(),
    minProgress: Math.min(1, p / min),
    minReached: p >= min,
  };
}

/* -------------------------------------------------------------------------- */
/*  Waiting-lobby slot model (pure — drives the participant-slot UI).          */
/* -------------------------------------------------------------------------- */

export type LobbySlots = {
  /** Total slots to render = the players required to start. */
  total: number;
  /** Filled slots = min(participants, total). */
  filled: number;
  /** Empty outlined slots = total − filled. */
  empty: number;
  /** How many more valid players are needed to start (never negative). */
  remaining: number;
};

/**
 * Pure derivation of the waiting-lobby slot grid from a trusted participant
 * count and the start threshold. Never hardcodes 10 — the UI renders exactly
 * `total` slots, driven by the competition's configurable minimum.
 */
export function lobbySlots(participants: number, minParticipants: number): LobbySlots {
  const total = Math.max(1, Math.floor(minParticipants));
  const p = Math.max(0, Math.floor(participants));
  const filled = Math.min(p, total);
  return { total, filled, empty: total - filled, remaining: Math.max(0, total - p) };
}
