/**
 * HC Points accrual math — the ONE place the earning rate becomes numbers.
 *
 * Authoritative accounting is integer-only (BigInt) in "micro-HC" (1 HC =
 * 1,000,000 micro-HC) so there is no floating-point drift. The rate itself is
 * imported from lib/hoodmap.ts (HC_POINTS_PER_NFT_PER_DAY) — never re-typed.
 *
 * Accrual is timestamp-based: points(t) = settled + elapsedWholeSeconds ×
 * ratePerNftPerSecond × activeNftCount. Truncated (floored) so we NEVER
 * over-credit. The same functions run on the server (authoritative) and the
 * client (visual projection between syncs).
 */
import { HC_POINTS_PER_NFT_PER_DAY, SECONDS_PER_DAY } from "./hoodmap.ts";

/** Micro-HC per whole HC. Sub-point precision without floats. */
export const MICRO_PER_HC = 1_000_000n;

/** Micro-HC earned by ONE staked Citizen over a full 24h day. Integer. */
export const MICRO_PER_DAY_PER_NFT =
  BigInt(HC_POINTS_PER_NFT_PER_DAY) * MICRO_PER_HC;

/** Seconds in the accrual day, as BigInt. */
export const SECONDS_PER_DAY_BI = BigInt(SECONDS_PER_DAY);

/**
 * Micro-HC accrued by `nftCount` Citizens over `elapsedSeconds` whole seconds.
 * Floored — any sub-micro remainder is dropped (safe, never inflates).
 */
export function accrueMicro(
  elapsedSeconds: number | bigint,
  nftCount: number | bigint = 1n
): bigint {
  let secs = typeof elapsedSeconds === "bigint" ? elapsedSeconds : BigInt(Math.floor(elapsedSeconds));
  if (secs < 0n) secs = 0n;
  const count = typeof nftCount === "bigint" ? nftCount : BigInt(nftCount);
  if (count <= 0n) return 0n;
  return (secs * MICRO_PER_DAY_PER_NFT * count) / SECONDS_PER_DAY_BI;
}

/* -------------------------------------------------------------------------- */
/*  Wallet balance ledger — the ONE place a set of positions becomes a         */
/*  balance. Pure + integer-exact so the invariants below are unit-testable    */
/*  (tests/points.test.ts) and shared verbatim by the server (lib/hcLedger).   */
/*                                                                             */
/*  Invariants encoded here:                                                   */
/*   • Points live on the position (keyed by wallet), never on the NFT — a     */
/*     CLOSED position keeps exactly its banked `settledMicro` forever, so     */
/*     unstaking / selling / transferring never removes earned points and      */
/*     never hands them to anyone else.                                        */
/*   • Only an ACTIVE position accrues, and only from its own `lastSettledMs`  */
/*     forward — re-staking opens a NEW position, so there is no retroactive   */
/*     accrual for the idle gap.                                               */
/*   • A wallet's balance is the SUM over its positions; each position is one  */
/*     NFT for one non-overlapping interval, so multiple staked Citizens add   */
/*     linearly and the same NFT is never double-counted.                      */
/*   • Accrual is floored (accrueMicro), so the ledger never over-credits.     */
/* -------------------------------------------------------------------------- */

/** A position reduced to the only fields the balance math needs. */
export type LedgerPosition = {
  status: "active" | "closed";
  /** Banked micro-HC already settled onto this position. */
  settledMicro: bigint;
  /** ms-since-epoch the position was last settled to. */
  lastSettledMs: number;
};

/**
 * Live micro-HC for ONE position at `nowMs`.
 *   • closed → the banked `settledMicro` only (frozen; never accrues again).
 *   • active → banked + floored accrual for the whole seconds since last settle.
 * A `nowMs` earlier than the last settle credits nothing (never negative).
 */
export function positionBalanceMicro(p: LedgerPosition, nowMs: number): bigint {
  if (p.status !== "active") return p.settledMicro;
  const elapsedSec = Math.floor((nowMs - p.lastSettledMs) / 1000);
  return p.settledMicro + accrueMicro(elapsedSec, 1);
}

/**
 * A wallet's authoritative staking balance in micro-HC: the sum of every one of
 * its positions (active + closed) at `nowMs`. This is the value the Hub headline
 * and the leaderboard rank on — never anything the browser supplies.
 */
export function walletStakingMicro(positions: LedgerPosition[], nowMs: number): bigint {
  let sum = 0n;
  for (const p of positions) sum += positionBalanceMicro(p, nowMs);
  return sum;
}

/** Whole HC (floored) from a micro-HC amount, for the headline number. */
export function microToWholeHc(micro: bigint): bigint {
  return micro / MICRO_PER_HC;
}

/** Micro-HC → a JS number of HC (may be fractional) for smooth display only. */
export function microToHcNumber(micro: bigint): number {
  // Safe for display ranges; authoritative math stays in BigInt.
  return Number(micro) / 1_000_000;
}

/** Group-separated whole-HC string, e.g. 245821n → "245,821". */
export function formatWholeHc(micro: bigint): string {
  return microToWholeHc(micro).toLocaleString("en-US");
}

/**
 * Micro-HC accrued per second for the whole active set — used by the client to
 * advance the projected balance smoothly. Returned as a plain number (rate is
 * small and only drives animation, never the authoritative ledger).
 */
export function microPerSecond(nftCount: number): number {
  if (nftCount <= 0) return 0;
  return (HC_POINTS_PER_NFT_PER_DAY * 1_000_000 * nftCount) / SECONDS_PER_DAY;
}

/**
 * Project the live micro-HC balance on the client between server syncs.
 * `baseMicro` + rate × (clientNowMs − syncedAtClientMs). Presentation only —
 * every sync overwrites it with the server's authoritative value.
 */
export function projectMicro(
  baseMicro: bigint,
  activeNftCount: number,
  syncedAtClientMs: number,
  clientNowMs: number
): bigint {
  if (activeNftCount <= 0) return baseMicro;
  const elapsedSec = Math.max(0, (clientNowMs - syncedAtClientMs) / 1000);
  const addMicro = BigInt(
    Math.floor((elapsedSec * HC_POINTS_PER_NFT_PER_DAY * 1_000_000 * activeNftCount) / SECONDS_PER_DAY)
  );
  return baseMicro + addMicro;
}
