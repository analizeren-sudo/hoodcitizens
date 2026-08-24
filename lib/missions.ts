/**
 * Server-only Missions operations. Eligibility is ALWAYS computed here from
 * trusted data (on-chain ownership via the ledger + Genesis status) — never from
 * anything the browser sends. Claims go through the atomic hc_claim_mission RPC,
 * which re-prices the reward from the mission row and enforces single-claim.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { getWalletState, getStakeDurations } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import { getProfile } from "./profile";
import { LINKS } from "./links";
import {
  isMissionEligible,
  missionProgress,
  resolveMissionState,
  type MissionContext,
  type MissionCriteria,
  type MissionState,
} from "./missionsCriteria";

export type MissionView = {
  key: string;
  title: string;
  description: string;
  rewardMicro: string;
  rewardHc: number;
  state: MissionState;
  eligible: boolean;
  claimed: boolean;
  category: string;
  sortOrder: number;
  progress: { current: number; target: number; unit: string } | null;
  /**
   * External action link for community/social missions (e.g. the X profile) —
   * null for verifiable missions. Sourced from the shared LINKS constant; the
   * client opens it in a new tab, then the user claims. NOT a verification.
   */
  externalUrl: string | null;
  externalLabel: string | null;
  /** True for recurring missions (claimable again after a cooldown). */
  recurring: boolean;
  /** When a recurring mission next becomes claimable (ms epoch); null otherwise. */
  nextClaimAtMs: number | null;
};

type MissionRow = {
  id: string;
  key: string;
  title: string;
  description: string;
  criteria: MissionCriteria;
  reward_micro: string;
  active: boolean;
  category: string;
  sort_order: number;
  recurring_seconds: number | null;
};

async function loadContext(wallet: string): Promise<MissionContext> {
  const [state, genesis, durations, profile] = await Promise.all([
    getWalletState(wallet),
    evaluateWalletGenesis(wallet), // read path (cached, non-fresh)
    getStakeDurations(wallet),
    getProfile(wallet),
  ]);
  return {
    profileExists: true, // an authenticated SIWE session implies a wallet identity
    ownedCount: state.ownedTokenIds.length,
    stakedCount: state.activeCount,
    genesisActive: genesis.badgeActive,
    discordLinked: Boolean(profile?.discord_user_id),
    maxActiveStakeDays: durations.maxActiveDays,
  };
}

async function activeMissions(): Promise<MissionRow[]> {
  const { data, error } = await supabaseAdmin()
    .from("hc_missions")
    .select("id, key, title, description, criteria, reward_micro, active, category, sort_order, recurring_seconds")
    .eq("active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error("missions_read_failed");
  return (data ?? []) as MissionRow[];
}

/** Per-wallet map of mission key → last successful claim time (ms epoch). */
async function claimTimes(wallet: string): Promise<Map<string, number>> {
  const { data } = await supabaseAdmin()
    .from("hc_mission_claims")
    .select("claimed_at, hc_missions!inner(key)")
    .eq("wallet", wallet);
  const map = new Map<string, number>();
  for (const r of (data ?? []) as { claimed_at: string; hc_missions: { key: string } | { key: string }[] }[]) {
    const m = Array.isArray(r.hc_missions) ? r.hc_missions[0] : r.hc_missions;
    if (m?.key && r.claimed_at) map.set(m.key, new Date(r.claimed_at).getTime());
  }
  return map;
}

/** All active missions with per-wallet eligibility + claim/cooldown state. */
export async function listMissionsForWallet(walletInput: string): Promise<MissionView[]> {
  const wallet = getAddress(walletInput).toLowerCase();
  const [missions, claims, ctx] = await Promise.all([activeMissions(), claimTimes(wallet), loadContext(wallet)]);
  const nowMs = Date.now();
  return missions.map((m) => {
    const eligible = isMissionEligible(m.criteria, ctx);
    const lastClaimAtMs = claims.get(m.key) ?? null;
    const recurringSeconds = m.recurring_seconds ?? null;
    const recurring = recurringSeconds != null && recurringSeconds > 0;
    // resolveMissionState mirrors the SQL RPC: recurring missions return to
    // "ready" after their cooldown and are NEVER permanently "claimed".
    const { state, nextClaimAtMs } = resolveMissionState({
      eligible,
      recurringSeconds,
      lastClaimAtMs,
      nowMs,
    });
    // Social/community missions send the user to the official X PROFILE HOMEPAGE
    // (so they reach whatever post is currently latest), using the shared
    // LINKS.xProfile constant — never a hardcoded/duplicated URL.
    const isSocial = m.criteria.kind === "social_action";
    return {
      key: m.key,
      title: m.title,
      description: m.description,
      rewardMicro: m.reward_micro,
      rewardHc: Math.floor(Number(BigInt(m.reward_micro) / 1_000_000n)),
      state,
      eligible,
      claimed: !recurring && lastClaimAtMs != null,
      category: m.category,
      sortOrder: m.sort_order,
      progress: recurring ? null : missionProgress(m.criteria, ctx),
      externalUrl: isSocial ? LINKS.xProfile : null,
      externalLabel: isSocial ? "Open X Profile" : null,
      recurring,
      nextClaimAtMs,
    };
  });
}

export type ClaimResult =
  | { ok: true; missionKey: string; rewardMicro: string; nextClaimAt: string | null }
  | { ok: false; code: string; nextClaimAt?: string | null };

/**
 * Claim a mission. Re-verifies eligibility server-side, then commits the claim +
 * point adjustment atomically via the RPC. The RPC is the sole authority for the
 * 24h recurring cooldown (using DATABASE now()) and for single-claim / no
 * double-credit — it ignores any client-supplied amount or timestamp. On
 * cooldown it returns code "on_cooldown" plus the authoritative next_claim_at.
 */
export async function claimMission(walletInput: string, missionKey: string): Promise<ClaimResult> {
  const wallet = getAddress(walletInput).toLowerCase();

  const { data: mrow } = await supabaseAdmin()
    .from("hc_missions")
    .select("key, criteria, active")
    .eq("key", missionKey)
    .maybeSingle();
  const mission = mrow as { key: string; criteria: MissionCriteria; active: boolean } | null;
  if (!mission || !mission.active) return { ok: false, code: "mission_unavailable" };

  const ctx = await loadContext(wallet);
  if (!isMissionEligible(mission.criteria, ctx)) return { ok: false, code: "not_eligible" };

  // p_now is retained for signature compatibility only — the RPC uses DB now()
  // as the authority for the cooldown window and stored claim timestamp.
  const { data, error } = await supabaseAdmin().rpc("hc_claim_mission", {
    p_wallet: wallet,
    p_mission_key: missionKey,
    p_now: new Date().toISOString(),
  });
  if (error) return { ok: false, code: "claim_failed" };
  const res = data as { success: boolean; code?: string; reward_micro?: string; next_claim_at?: string | null };
  if (!res?.success) return { ok: false, code: res?.code ?? "claim_failed", nextClaimAt: res?.next_claim_at ?? null };
  return { ok: true, missionKey, rewardMicro: res.reward_micro ?? "0", nextClaimAt: res.next_claim_at ?? null };
}

/** Admin monitoring aggregates. */
export async function missionStats(): Promise<{
  activeMissions: number;
  totalClaims: number;
  totalAwardedMicro: string;
  perMission: { key: string; title: string; claims: number }[];
}> {
  const sb = supabaseAdmin();
  const [missions, claims, adjustments] = await Promise.all([
    sb.from("hc_missions").select("id, key, title").eq("active", true),
    sb.from("hc_mission_claims").select("mission_id"),
    sb.from("hc_points_adjustments").select("amount_micro").like("reason", "mission:%"),
  ]);
  const missionRows = (missions.data ?? []) as { id: string; key: string; title: string }[];
  const claimRows = (claims.data ?? []) as { mission_id: string }[];
  const counts = new Map<string, number>();
  for (const c of claimRows) counts.set(c.mission_id, (counts.get(c.mission_id) ?? 0) + 1);
  let awarded = 0n;
  for (const a of (adjustments.data ?? []) as { amount_micro: string }[]) awarded += BigInt(a.amount_micro || "0");
  return {
    activeMissions: missionRows.length,
    totalClaims: claimRows.length,
    totalAwardedMicro: awarded.toString(),
    perMission: missionRows.map((m) => ({ key: m.key, title: m.title, claims: counts.get(m.id) ?? 0 })),
  };
}
