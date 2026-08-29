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

/**
 * Ledger types that NEVER count toward lifetime-earned, regardless of sign:
 *   • STORE_PURCHASE — a spend (debit); spending must never lower earned rank.
 *   • MARKET_ENTRY   — a Hood Markets entry-fee spend (debit).
 *   • MARKET_REFUND  — a reversal of a cancelled entry; it returns spendable
 *     points but is NOT new earnings (the entry debit never reduced earned, so
 *     its refund must not inflate earned).
 * MARKET_REWARD (won prize points) IS earning, like mission/achievement rewards.
 */
export const NON_EARNING_TX_TYPES: ReadonlySet<string> = new Set([
  "STORE_PURCHASE",
  "MARKET_ENTRY",
  "MARKET_REFUND",
]);

/** An adjustment counts toward EARNED score when it is a positive, earning-type credit. */
export function isEarningAdjustment(a: { amountMicro: bigint; txType: string }): boolean {
  return !NON_EARNING_TX_TYPES.has(a.txType) && a.amountMicro > 0n;
}

/** Sum of every EARNING adjustment — the lifetime non-staking earned total. */
export function earnedAdjustmentsMicro(adjustments: EarnedAdjustment[]): bigint {
  let sum = 0n;
  for (const a of adjustments) if (isEarningAdjustment(a)) sum += a.amountMicro;
  return sum;
}
