/**
 * Lifetime-earned score math — PURE and integer-exact (micro-HC). Zero I/O.
 *
 * LIFETIME EARNED = staking earned (all time) + every EARNING ledger adjustment.
 *
 * Store purchases are debits (STORE_PURCHASE / negative amounts). They are
 * EXCLUDED from the earned score, so spending HC never lowers a wallet's
 * leaderboard rank — only its spendable balance. This is the single invariant the
 * whole economy leans on, so it lives here and is unit-tested in isolation.
 */

/** A ledger row reduced to what the earned score needs. */
export type EarnedAdjustment = {
  amountMicro: bigint;
  txType: string;
};

/** An adjustment counts toward EARNED score when it is a positive, non-Store credit. */
export function isEarningAdjustment(a: { amountMicro: bigint; txType: string }): boolean {
  return a.txType !== "STORE_PURCHASE" && a.amountMicro > 0n;
}

/** Sum of every EARNING adjustment — the lifetime non-staking earned total. */
export function earnedAdjustmentsMicro(adjustments: EarnedAdjustment[]): bigint {
  let sum = 0n;
  for (const a of adjustments) if (isEarningAdjustment(a)) sum += a.amountMicro;
  return sum;
}
