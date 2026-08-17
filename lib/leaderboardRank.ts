/**
 * Leaderboard — PURE ranking, tie-breaking, total-combination and snapshot
 * selection. Zero imports, no I/O. Reused by the cron builder (lib/leaderboard.ts)
 * and tests (tests/leaderboard.test.ts).
 *
 * V1 ranking = TOTAL HC Points (staking settled+accrued PLUS one-time mission
 * adjustments), highest first. Genesis is a badge only — NEVER a multiplier.
 *
 * Tie-break order:
 *   1. higher pointsMicro
 *   2. earlier first staking activity (null = no stake = ranked last)
 *   3. deterministic wallet sort (lexicographic, ascending)
 */

/** Total points in micro-HC = staking micro + adjustments micro. BigInt-exact. */
export function combineTotalMicro(stakingMicro: string, adjustmentsMicro: string): string {
  const a = BigInt(stakingMicro || "0");
  const b = BigInt(adjustmentsMicro || "0");
  return (a + b).toString();
}

export type RankInput = {
  wallet: string;
  /** Total points (staking + adjustments) as a micro-HC base-10 string. */
  pointsMicro: string;
  stakedCount: number;
  /** ms since epoch of the wallet's earliest staking activity, or null. */
  firstStakedAtMs: number | null;
};

export type RankedEntry = RankInput & { rank: number };

/** Comparator implementing the V1 tie-break order. Returns <0 if a ranks above b. */
export function compareEntries(a: RankInput, b: RankInput): number {
  const pa = BigInt(a.pointsMicro || "0");
  const pb = BigInt(b.pointsMicro || "0");
  if (pa !== pb) return pa > pb ? -1 : 1; // higher points first

  // earlier first-stake wins; null sinks to the bottom
  const fa = a.firstStakedAtMs;
  const fb = b.firstStakedAtMs;
  if (fa !== fb) {
    if (fa == null) return 1;
    if (fb == null) return -1;
    return fa - fb;
  }

  // fully deterministic fallback
  const wa = a.wallet.toLowerCase();
  const wb = b.wallet.toLowerCase();
  if (wa < wb) return -1;
  if (wa > wb) return 1;
  return 0;
}

/** Sort + assign dense 1-based ranks. Input is not mutated. */
export function rankEntries(rows: RankInput[]): RankedEntry[] {
  return [...rows].sort(compareEntries).map((r, i) => ({ ...r, rank: i + 1 }));
}

export type SnapshotLike = { id: string; status: string; computedAtMs: number | null };

/**
 * Pick the newest COMPLETE snapshot. A failed/building snapshot never replaces
 * the last good one — this is how a failed cron run leaves the live board intact.
 */
export function pickLatestComplete<T extends SnapshotLike>(snapshots: T[]): T | null {
  const complete = snapshots.filter((s) => s.status === "complete");
  if (complete.length === 0) return null;
  return complete.reduce((best, s) => {
    const bt = best.computedAtMs ?? 0;
    const st = s.computedAtMs ?? 0;
    return st > bt ? s : best;
  });
}
