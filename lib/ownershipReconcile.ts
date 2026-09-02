/**
 * Pure ownership-reconcile decision for staking auto-unstake. Kept in its own
 * dependency-free module (NO "server-only") so the one rule that decides whether
 * a staked Citizen is auto-unstaked is unit-testable in isolation
 * (tests/ownershipReconcile.test.ts) and shared verbatim by lib/hcLedger.
 */

/**
 * Is a staked position PROVABLY transferred away — i.e. safe to auto-unstake?
 *
 * SAFETY RULE (P0 fix): return true ONLY when a fresh, direct on-chain ownerOf
 * lookup positively reports a DIFFERENT owner. A `null`/`undefined` owner means
 * the lookup was undeterminable (ownerOf reverted, RPC error/rate-limit) and an
 * owner equal to the wallet means it is still ours — NEITHER is a transfer.
 *
 * This is the guard against the reported bug: the bulk ownership sweep can come
 * back empty or partial under RPC load, and treating a token's absence there as
 * "sold" would auto-unstake still-owned Citizens and (because a long-staked
 * position banks points only up to its last settle) discard all their
 * accrued-but-unbanked HC Points. Fail-closed: when in doubt, keep accruing and
 * retry on the next reconcile — never erase.
 */
export function isProvablyTransferred(
  confirmedOwner: string | null | undefined,
  walletLower: string
): boolean {
  return !!confirmedOwner && confirmedOwner.toLowerCase() !== walletLower.toLowerCase();
}
