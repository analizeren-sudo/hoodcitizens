/**
 * Server-only Genesis Citizen operations. Combines the frozen cohort
 * (hc_genesis_tokens), the persistent membership (hc_genesis_members) and
 * trusted on-chain ownership (lib/chainServer) with the pure state machine
 * (lib/genesisState). Never trusts client-provided Genesis state.
 *
 * Ownership economy:
 *   - READ path (Hub/profile load): reuses the wallet's short-lived cached
 *     ownership sweep — zero extra RPC — and can qualify / lock-active a wallet,
 *     but is marked NOT-fresh so it can NEVER permanently revoke or mark
 *     ineligible (both are one-way).
 *   - RECONCILE path (24h cron): one ownerOf multicall over all 489 tokens
 *     resolves every current owner, enabling fresh, authoritative lock-in and
 *     revocation for the whole cohort in a single call.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { getOwnedTokenIdsCached, verifyOwnership, ownersOf } from "./chainServer";
import {
  evaluateGenesis,
  genesisPhase,
  type GenesisMember,
  type GenesisPhase,
  type GenesisDecision,
} from "./genesisState";

export type GenesisConfig = {
  finalized: boolean;
  activated: boolean;
  count: number;
  startedAtMs: number | null;
  endsAtMs: number | null;
};

export async function getGenesisConfig(): Promise<GenesisConfig> {
  const { data } = await supabaseAdmin()
    .from("hc_genesis_config")
    .select("genesis_finalized, recovery_activated, genesis_count, recovery_window_started_at, recovery_window_ends_at")
    .eq("id", 1)
    .maybeSingle();
  return {
    finalized: Boolean(data?.genesis_finalized),
    activated: Boolean(data?.recovery_activated),
    count: Number(data?.genesis_count ?? 0),
    startedAtMs: data?.recovery_window_started_at ? new Date(data.recovery_window_started_at).getTime() : null,
    endsAtMs: data?.recovery_window_ends_at ? new Date(data.recovery_window_ends_at).getTime() : null,
  };
}

export async function currentPhase(cfg?: GenesisConfig, nowMs = Date.now()): Promise<GenesisPhase> {
  const c = cfg ?? (await getGenesisConfig());
  return genesisPhase(c.finalized, c.startedAtMs, c.endsAtMs, nowMs);
}

/** Genesis token IDs this wallet ORIGINALLY minted (frozen cohort). */
export async function mintedGenesisTokenIds(wallet: string): Promise<number[]> {
  const who = getAddress(wallet).toLowerCase();
  const { data } = await supabaseAdmin()
    .from("hc_genesis_tokens")
    .select("token_id")
    .eq("original_minter", who);
  return (data ?? []).map((r: { token_id: number }) => Number(r.token_id));
}

export async function getMember(wallet: string): Promise<GenesisMember | null> {
  const who = getAddress(wallet).toLowerCase();
  const { data } = await supabaseAdmin()
    .from("hc_genesis_members")
    .select("qualified_during_recovery, locked_eligible, currently_active, locked_at, revoked_at, revocation_reason")
    .eq("wallet", who)
    .maybeSingle();
  if (!data) return null;
  return {
    qualifiedDuringRecovery: Boolean(data.qualified_during_recovery),
    lockedEligible: Boolean(data.locked_eligible),
    currentlyActive: Boolean(data.currently_active),
    lockedAt: data.locked_at ?? null,
    revokedAt: data.revoked_at ?? null,
    revocationReason: data.revocation_reason ?? null,
  };
}

async function persistMember(wallet: string, next: GenesisMember, nowIso: string): Promise<void> {
  await supabaseAdmin().rpc("hc_genesis_persist_member", {
    p_wallet: wallet,
    p_qualified: next.qualifiedDuringRecovery,
    p_locked_eligible: next.lockedEligible,
    p_currently_active: next.currentlyActive,
    p_locked_at: next.lockedAt,
    p_revoked_at: next.revokedAt,
    p_revocation_reason: next.revocationReason,
    p_now: nowIso,
  });
}

export type GenesisStatus = {
  phase: GenesisPhase;
  badgeActive: boolean;
  state: GenesisDecision["state"];
  isOriginalMinter: boolean;
  startedAtMs: number | null;
  endsAtMs: number | null;
};

/**
 * Evaluate + (idempotently) persist a single wallet's Genesis status.
 * `fresh=false` (default, Hub read path) reuses the cached ownership sweep and
 * is forbidden from making any permanent downgrade. `fresh=true` (cron) uses an
 * authoritative on-chain check and may lock/revoke.
 */
export async function evaluateWalletGenesis(
  walletInput: string,
  opts: { fresh?: boolean; cfg?: GenesisConfig } = {}
): Promise<GenesisStatus> {
  const wallet = getAddress(walletInput).toLowerCase();
  const cfg = opts.cfg ?? (await getGenesisConfig());
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const phase = genesisPhase(cfg.finalized, cfg.startedAtMs, cfg.endsAtMs, nowMs);

  const minted = await mintedGenesisTokenIds(wallet);
  const isOriginalMinter = minted.length > 0;

  let ownsPersonallyMintedGenesis = false;
  const fresh = Boolean(opts.fresh);
  if (isOriginalMinter) {
    if (fresh) {
      const owned = await verifyOwnership(wallet, minted);
      ownsPersonallyMintedGenesis = owned.size > 0;
    } else {
      const cached = new Set(await getOwnedTokenIdsCached(wallet));
      ownsPersonallyMintedGenesis = minted.some((t) => cached.has(t));
    }
  }

  const existing = await getMember(wallet);
  const decision = evaluateGenesis({
    phase,
    isOriginalMinter,
    ownsPersonallyMintedGenesis,
    freshOwnershipVerified: fresh,
    existing,
    nowIso,
  });

  // Persist rules:
  //  - The READ path (fresh=false) may ONLY persist non-terminal recovery
  //    qualification/drop. Permanent transitions (lock-in, lock-ineligible,
  //    revoke) must come from the fresh cron reconcile so a stale cache can
  //    never start the revocation clock or permanently downgrade a wallet.
  //  - The FRESH path (cron) may persist any transition.
  const isRecoveryTransition =
    decision.transition === "recovery_qualify" || decision.transition === "recovery_drop";
  const mayPersist =
    decision.transition !== "none" && !!decision.next && (fresh || isRecoveryTransition);
  if (mayPersist && decision.next) {
    await persistMember(wallet, decision.next, nowIso);
  }

  return {
    phase,
    badgeActive: decision.badgeActive,
    state: decision.state,
    isOriginalMinter,
    startedAtMs: cfg.startedAtMs,
    endsAtMs: cfg.endsAtMs,
  };
}

/**
 * Global 24h reconcile over the entire frozen cohort using ONE ownerOf
 * multicall. Locks in / marks ineligible at the boundary and revokes members
 * who lost all their personally-minted tokens — all with fresh authoritative
 * ownership. Safe to run repeatedly (idempotent; terminal states are immutable).
 */
export async function reconcileAllGenesis(): Promise<{ processed: number; active: number }> {
  const cfg = await getGenesisConfig();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const phase = genesisPhase(cfg.finalized, cfg.startedAtMs, cfg.endsAtMs, nowMs);

  if (phase === "pre_activation") return { processed: 0, active: 0 };

  // All frozen tokens + their original minters.
  const { data: tokens } = await supabaseAdmin()
    .from("hc_genesis_tokens")
    .select("token_id, original_minter");
  const rows = (tokens ?? []) as { token_id: number; original_minter: string }[];
  if (rows.length === 0) return { processed: 0, active: 0 };

  const tokenIds = rows.map((r) => Number(r.token_id));
  const owners = await ownersOf(tokenIds); // one multicall over the whole cohort

  // Group each minter's tokens and whether they still own >= 1 of them.
  const mintedByWallet = new Map<string, number[]>();
  for (const r of rows) {
    const m = r.original_minter.toLowerCase();
    const arr = mintedByWallet.get(m) ?? [];
    arr.push(Number(r.token_id));
    mintedByWallet.set(m, arr);
  }

  let active = 0;
  let processed = 0;
  for (const [wallet, ids] of mintedByWallet) {
    const owns = ids.some((t) => owners.get(t) === wallet);
    const existing = await getMember(wallet);
    const decision = evaluateGenesis({
      phase,
      isOriginalMinter: true,
      ownsPersonallyMintedGenesis: owns,
      freshOwnershipVerified: true,
      existing,
      nowIso,
    });
    if (decision.transition !== "none" && decision.next) {
      await persistMember(wallet, decision.next, nowIso);
    }
    if (decision.badgeActive) active += 1;
    processed += 1;
  }
  return { processed, active };
}

/** Aggregate counts for admin monitoring. */
export async function genesisCounts(): Promise<{
  frozenTokens: number;
  originalMinters: number;
  lockedMembers: number;
  activeMembers: number;
  revokedMembers: number;
}> {
  const sb = supabaseAdmin();
  const [tokens, minters, locked, active, revoked] = await Promise.all([
    sb.from("hc_genesis_tokens").select("token_id", { count: "exact", head: true }),
    sb.from("hc_genesis_tokens").select("original_minter"),
    sb.from("hc_genesis_members").select("wallet", { count: "exact", head: true }).eq("locked_eligible", true),
    sb.from("hc_genesis_members").select("wallet", { count: "exact", head: true }).eq("currently_active", true),
    sb.from("hc_genesis_members").select("wallet", { count: "exact", head: true }).not("revoked_at", "is", null),
  ]);
  const uniqueMinters = new Set(
    ((minters.data ?? []) as { original_minter: string }[]).map((r) => r.original_minter.toLowerCase())
  ).size;
  return {
    frozenTokens: tokens.count ?? 0,
    originalMinters: uniqueMinters,
    lockedMembers: locked.count ?? 0,
    activeMembers: active.count ?? 0,
    revokedMembers: revoked.count ?? 0,
  };
}
