import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accrueMicro,
  positionBalanceMicro,
  walletStakingMicro,
  MICRO_PER_DAY_PER_NFT,
  MICRO_PER_HC,
  type LedgerPosition,
} from "../lib/points.ts";

const DAY_S = 86_400;
const DAY_MS = DAY_S * 1000;
const T0 = 1_700_000_000_000; // fixed epoch anchor for deterministic tests

/** micro-HC one Citizen earns over `seconds` of active staking (floored). */
const perNft = (seconds: number) => accrueMicro(seconds, 1);

const active = (settledMicro: bigint, lastSettledMs: number): LedgerPosition => ({
  status: "active",
  settledMicro,
  lastSettledMs,
});
const closed = (settledMicro: bigint): LedgerPosition => ({
  status: "closed",
  settledMicro,
  lastSettledMs: T0, // irrelevant for a closed position
});

// ---------------------------------------------------------------------------
// Baseline accrual sanity: one Citizen, one full day = the configured rate.
// ---------------------------------------------------------------------------
test("one Citizen accrues exactly the configured daily rate over 24h", () => {
  assert.equal(accrueMicro(DAY_S, 1), MICRO_PER_DAY_PER_NFT);
  assert.equal(MICRO_PER_DAY_PER_NFT / MICRO_PER_HC, 100_000n); // 100,000 HC / day
});

// ---------------------------------------------------------------------------
// RULE: points belong permanently to the wallet/profile, NOT to the NFT.
// A CLOSED position is frozen at its banked amount forever — time never adds to
// it, so unstaking/selling/transferring can never grow OR shrink earned points.
// ---------------------------------------------------------------------------
test("closed position is frozen: banked points never change with time", () => {
  const banked = perNft(DAY_S); // earned one day, then unstaked/sold
  const p = closed(banked);
  assert.equal(positionBalanceMicro(p, T0), banked);
  assert.equal(positionBalanceMicro(p, T0 + DAY_MS), banked); // +1 day later: unchanged
  assert.equal(positionBalanceMicro(p, T0 + 365 * DAY_MS), banked); // +1 year: unchanged
});

// ---------------------------------------------------------------------------
// RULE: selling/transferring an NFT never transfers earned points to the buyer.
// Seller keeps a CLOSED position with their banked points; buyer gets a FRESH
// ACTIVE position starting at 0. The two balances are fully independent.
// ---------------------------------------------------------------------------
test("transfer: seller keeps banked points, buyer starts from zero", () => {
  const sellerBanked = perNft(3 * DAY_S); // seller earned 3 days before selling
  const sellerBalance = walletStakingMicro([closed(sellerBanked)], T0 + 10 * DAY_MS);
  assert.equal(sellerBalance, sellerBanked); // untouched by the sale or elapsed time

  // Buyer re-stakes the same token: a new position from the sale moment, base 0.
  const buyerBalance = walletStakingMicro([active(0n, T0)], T0 + DAY_MS);
  assert.equal(buyerBalance, perNft(DAY_S)); // only the buyer's own 1 day
  // Buyer inherited NONE of the seller's 3 days.
  assert.notEqual(buyerBalance, sellerBanked);
});

// ---------------------------------------------------------------------------
// RULE: a wallet with no staked Citizens keeps all historical points but earns
// no NEW staking points. An all-closed wallet's balance is constant over time.
// ---------------------------------------------------------------------------
test("fully unstaked wallet keeps history and earns nothing new", () => {
  const positions = [closed(perNft(DAY_S)), closed(perNft(2 * DAY_S))];
  const expected = perNft(DAY_S) + perNft(2 * DAY_S);
  assert.equal(walletStakingMicro(positions, T0), expected);
  assert.equal(walletStakingMicro(positions, T0 + 30 * DAY_MS), expected); // no growth
});

// ---------------------------------------------------------------------------
// RULE: re-staking later continues from the existing wallet balance with NO
// retroactive accrual. Old banked (closed) + new active from t2; the idle gap
// between unstake and re-stake is never credited.
// ---------------------------------------------------------------------------
test("re-staking continues from banked balance with no retroactive accrual", () => {
  const firstStint = perNft(DAY_S); // earned 1 day, then unstaked at T0
  const reStakeAtMs = T0 + 5 * DAY_MS; // idle for 5 days
  const nowMs = reStakeAtMs + DAY_MS; // then staked again for 1 day

  const positions = [closed(firstStint), active(0n, reStakeAtMs)];
  const balance = walletStakingMicro(positions, nowMs);

  // Exactly two active days of credit total — NOT the 5 idle days.
  assert.equal(balance, firstStint + perNft(DAY_S));
  assert.equal(balance, perNft(2 * DAY_S));
});

// ---------------------------------------------------------------------------
// RULE: multiple staked Citizens earn at the configured rate and add linearly;
// the same NFT is never double-counted. N independent positions == N × one.
// ---------------------------------------------------------------------------
test("multiple staked Citizens add linearly (no double-count)", () => {
  const one = active(0n, T0);
  const nowMs = T0 + DAY_MS;
  const single = walletStakingMicro([one], nowMs);
  const triple = walletStakingMicro([active(0n, T0), active(0n, T0), active(0n, T0)], nowMs);
  assert.equal(triple, single * 3n);
  assert.equal(triple, perNft(DAY_S) * 3n);
});

// ---------------------------------------------------------------------------
// RULE (no double-count across a token's lifetime): staking the same token
// across two NON-overlapping stints banks two distinct intervals; the wallet
// balance is their sum, never an overlapping / inflated amount.
// ---------------------------------------------------------------------------
test("same token across two stints sums distinct intervals only", () => {
  const stintA = closed(perNft(DAY_S)); // day 1..2
  const stintB = closed(perNft(2 * DAY_S)); // day 5..7
  assert.equal(walletStakingMicro([stintA, stintB], T0), perNft(3 * DAY_S));
});

// ---------------------------------------------------------------------------
// RULE: refreshing / reconnecting / calling APIs repeatedly must not duplicate
// accrual. positionBalanceMicro is a pure function of nowMs — repeated reads at
// the same instant are identical, and reads only ever move forward in lockstep
// with wall-clock time (never per-call increments).
// ---------------------------------------------------------------------------
test("repeated reads are idempotent at a fixed instant", () => {
  const p = active(perNft(DAY_S), T0);
  const at = T0 + 3600 * 1000; // +1h
  const a = positionBalanceMicro(p, at);
  const b = positionBalanceMicro(p, at);
  const c = positionBalanceMicro(p, at);
  assert.equal(a, b);
  assert.equal(b, c);
  // The value reflects wall-clock elapsed, not the number of reads.
  assert.equal(a, perNft(DAY_S) + perNft(3600));
});

// ---------------------------------------------------------------------------
// Never over-credit: accrual is floored to whole seconds and sub-micro amounts
// are dropped. A backwards clock (nowMs < lastSettled) credits nothing.
// ---------------------------------------------------------------------------
test("accrual is floored and never negative", () => {
  // Sub-second elapsed → zero extra credit.
  const p = active(0n, T0);
  assert.equal(positionBalanceMicro(p, T0 + 999), 0n); // <1s
  assert.equal(positionBalanceMicro(p, T0 + 1000), perNft(1)); // exactly 1s

  // Backwards clock never subtracts or goes negative.
  const banked = perNft(DAY_S);
  assert.equal(positionBalanceMicro(active(banked, T0), T0 - DAY_MS), banked);

  // Flooring: half a second of many NFTs still rounds down, never up.
  assert.equal(accrueMicro(0, 1000), 0n);
});

// ---------------------------------------------------------------------------
// Zero / empty guards.
// ---------------------------------------------------------------------------
test("empty position set is a zero balance", () => {
  assert.equal(walletStakingMicro([], T0), 0n);
});
