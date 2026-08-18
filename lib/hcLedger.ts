/**
 * Server-only HC Points ledger operations. The ONLY place that combines trusted
 * chain ownership (lib/chainServer) with the atomic DB RPCs (migration
 * 20260817). Every balance returned here is derived from server state +
 * on-chain ownership — never from anything the browser sent.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import {
  getOwnedTokenIdsCached,
  invalidateOwnership,
  verifyOwnership,
  getTransferOutTimestamp,
  getListedTokenIds,
} from "./chainServer";
import { HC_CONTRACT } from "./chain";
import { HC_POINTS_PER_NFT_PER_DAY } from "./hoodmap";
import {
  MICRO_PER_DAY_PER_NFT,
  positionBalanceMicro,
  walletStakingMicro,
  type LedgerPosition,
} from "./points";

const CONTRACT = HC_CONTRACT.toLowerCase();
const RATE = MICRO_PER_DAY_PER_NFT.toString();

type PositionRow = {
  id: string;
  token_id: number;
  status: "active" | "closed";
  staked_at: string;
  last_settled_at: string;
  settled_micro: string;
};

export type ActivePosition = {
  tokenId: number;
  stakedAtMs: number;
  earnedMicro: string;
};

export type WalletState = {
  wallet: string;
  serverTimeMs: number;
  balanceMicro: string; // staking-only (unchanged meaning)
  adjustmentsMicro: string; // one-time mission rewards etc.
  totalMicro: string; // balanceMicro + adjustmentsMicro (the headline total)
  activeCount: number;
  ratePerDay: number; // HC / day across active positions
  ownedTokenIds: number[];
  positions: ActivePosition[];
};

/** Sum of a wallet's point adjustments (mission rewards) in micro-HC. */
export async function getAdjustmentsMicro(walletInput: string): Promise<bigint> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data, error } = await supabaseAdmin()
    .from("hc_points_adjustments")
    .select("amount_micro")
    .eq("wallet", wallet);
  if (error) return 0n;
  let sum = 0n;
  for (const r of (data ?? []) as { amount_micro: string }[]) sum += BigInt(r.amount_micro || "0");
  return sum;
}

function toMs(iso: string): number {
  return new Date(iso).getTime();
}

async function fetchPositions(wallet: string): Promise<PositionRow[]> {
  const { data, error } = await supabaseAdmin()
    .from("hc_staking_positions")
    .select("id, token_id, status, staked_at, last_settled_at, settled_micro")
    .eq("wallet", wallet)
    .eq("contract", CONTRACT);
  if (error) throw new Error("ledger_read_failed");
  return (data ?? []) as PositionRow[];
}

/** A DB row reduced to the pure balance-math shape (single source of truth in points.ts). */
function toLedgerPosition(p: PositionRow): LedgerPosition {
  return {
    status: p.status === "active" ? "active" : "closed",
    settledMicro: BigInt(p.settled_micro || "0"),
    lastSettledMs: toMs(p.last_settled_at),
  };
}

/** Live micro-HC for a position at nowMs (settled + accrual since last settle). */
function positionEarnedMicro(p: PositionRow, nowMs: number): bigint {
  return positionBalanceMicro(toLedgerPosition(p), nowMs);
}

/**
 * Reconcile ownership + marketplace listings, then return the authoritative
 * wallet state. Two independent auto-unstake reconcilers run here — the ONLY
 * thing either does is STOP FUTURE ACCRUAL; already-earned points (settled_micro
 * on every past/closed position, plus adjustments) are never touched:
 *
 *   (a) Sale / transfer: any active position whose token the wallet no longer
 *       owns on-chain is settled (best-effort to the transfer time, else
 *       conservatively to its last settle) and closed. Guaranteed.
 *   (b) Listing: any still-owned active position that has been delegated to a
 *       configured marketplace operator (listed for sale) is settled to NOW —
 *       the holder still owns it, so it keeps every point up to detection — and
 *       closed. Inert unless HC_MARKETPLACE_OPERATORS is configured.
 */
export async function getWalletState(walletInput: string): Promise<WalletState> {
  const wallet = getAddress(walletInput).toLowerCase();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 1) trusted on-chain ownership (short-lived cache; see getOwnedTokenIdsCached)
  const owned = await getOwnedTokenIdsCached(wallet);
  const ownedSet = new Set(owned);

  // 2) current active positions
  const positions = await fetchPositions(wallet);
  const active = positions.filter((p) => p.status === "active");

  // 3a) reconcile sale/transfer: close any active position no longer owned
  const lost = active.filter((p) => !ownedSet.has(p.token_id));
  for (const p of lost) {
    let effectiveIso = p.last_settled_at; // conservative default (no extra credit)
    const outTs = await getTransferOutTimestamp(wallet, p.token_id);
    if (outTs) {
      const outMs = outTs * 1000;
      if (outMs > toMs(p.last_settled_at)) {
        effectiveIso = new Date(Math.min(outMs, nowMs)).toISOString();
      }
    }
    await supabaseAdmin().rpc("hc_close_lost", {
      p_id: p.id,
      p_effective_ts: effectiveIso,
      p_now: nowIso,
      p_micro_per_day: RATE,
    });
  }

  // 3b) reconcile listing: auto-unstake still-owned positions listed for sale.
  //     Returns an empty set (no RPC) when listing detection is not configured.
  const stillActive = active.filter((p) => ownedSet.has(p.token_id));
  const listed =
    stillActive.length > 0
      ? await getListedTokenIds(wallet, stillActive.map((p) => p.token_id))
      : new Set<number>();
  for (const p of stillActive) {
    if (!listed.has(p.token_id)) continue;
    // Full credit up to now: ownership is intact, only future accrual stops.
    await supabaseAdmin().rpc("hc_close_listed", {
      p_id: p.id,
      p_now: nowIso,
      p_micro_per_day: RATE,
    });
  }

  // 4) recompute from fresh state if either reconciler closed anything
  const changed = lost.length > 0 || listed.size > 0;
  const fresh = changed ? await fetchPositions(wallet) : positions;
  const freshActive = fresh.filter((p) => p.status === "active");

  const balance = walletStakingMicro(fresh.map(toLedgerPosition), nowMs);

  const adjustments = await getAdjustmentsMicro(wallet);

  const outPositions: ActivePosition[] = freshActive.map((p) => ({
    tokenId: p.token_id,
    stakedAtMs: toMs(p.staked_at),
    earnedMicro: positionEarnedMicro(p, nowMs).toString(),
  }));

  return {
    wallet,
    serverTimeMs: nowMs,
    balanceMicro: balance.toString(),
    adjustmentsMicro: adjustments.toString(),
    totalMicro: (balance + adjustments).toString(),
    activeCount: freshActive.length,
    ratePerDay: freshActive.length * HC_POINTS_PER_NFT_PER_DAY,
    ownedTokenIds: owned,
    positions: outPositions,
  };
}

/**
 * Per-wallet staking totals for the leaderboard. READ-ONLY: computes each
 * position's live micro-HC (settled + accrual, same math as the Hub) WITHOUT
 * settling or mutating anything. A wallet that lost ownership since its last
 * settle is reconciled on its next Hub load, not here.
 */
export type StakingLeaderboardRow = {
  wallet: string;
  stakingMicro: string;
  stakedCount: number;
  firstStakedAtMs: number | null;
};

export async function getStakingLeaderboardRows(): Promise<StakingLeaderboardRow[]> {
  const nowMs = Date.now();
  const { data, error } = await supabaseAdmin()
    .from("hc_staking_positions")
    .select("wallet, token_id, status, staked_at, last_settled_at, settled_micro")
    .eq("contract", CONTRACT);
  if (error) throw new Error("ledger_read_failed");

  const rows = (data ?? []) as unknown as (PositionRow & { wallet: string })[];
  const byWallet = new Map<string, { micro: bigint; active: number; firstMs: number | null }>();
  for (const p of rows) {
    const key = p.wallet;
    const agg = byWallet.get(key) ?? { micro: 0n, active: 0, firstMs: null };
    agg.micro += positionEarnedMicro(p, nowMs);
    if (p.status === "active") {
      agg.active += 1;
      const sMs = toMs(p.staked_at);
      if (agg.firstMs == null || sMs < agg.firstMs) agg.firstMs = sMs;
    }
    byWallet.set(key, agg);
  }

  return Array.from(byWallet.entries()).map(([wallet, agg]) => ({
    wallet,
    stakingMicro: agg.micro.toString(),
    stakedCount: agg.active,
    firstStakedAtMs: agg.firstMs,
  }));
}

/**
 * Stake tokenIds after verifying the wallet owns them RIGHT NOW on-chain.
 * Non-owned ids are dropped. Returns the refreshed wallet state.
 */
export async function stakeTokens(walletInput: string, tokenIds: number[]): Promise<WalletState> {
  const wallet = getAddress(walletInput).toLowerCase();
  const clean = Array.from(new Set(tokenIds.filter((t) => Number.isInteger(t) && t >= 0)));
  if (clean.length > 0) {
    const owned = await verifyOwnership(wallet, clean);
    const verified = clean.filter((t) => owned.has(t));
    if (verified.length > 0) {
      await supabaseAdmin().rpc("hc_stake", {
        p_wallet: wallet,
        p_contract: CONTRACT,
        p_token_ids: verified,
        p_now: new Date().toISOString(),
        p_micro_per_day: RATE,
      });
      // Force a fresh ownership sweep on the state read below so the newly
      // staked (freshly verified) tokens are present in the owned set and the
      // reconcile step cannot mistake them for lost against a stale cache.
      invalidateOwnership(wallet);
    }
  }
  return getWalletState(wallet);
}

/** Unstake tokenIds (only the wallet's own active positions). Returns refreshed state. */
export async function unstakeTokens(walletInput: string, tokenIds: number[]): Promise<WalletState> {
  const wallet = getAddress(walletInput).toLowerCase();
  const clean = Array.from(new Set(tokenIds.filter((t) => Number.isInteger(t) && t >= 0)));
  if (clean.length > 0) {
    await supabaseAdmin().rpc("hc_unstake", {
      p_wallet: wallet,
      p_contract: CONTRACT,
      p_token_ids: clean,
      p_now: new Date().toISOString(),
      p_micro_per_day: RATE,
    });
  }
  return getWalletState(wallet);
}
