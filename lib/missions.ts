/**
 * Server-only Missions operations. Eligibility is ALWAYS computed here from
 * trusted data (on-chain ownership via the ledger + Genesis status) — never from
 * anything the browser sends. Claims go through the atomic hc_claim_mission RPC,
 * which re-prices the reward from the mission row and enforces single-claim.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { getWalletState } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import { isMissionEligible, missionState, type MissionCriteria, type MissionState } from "./missionsCriteria";

export type MissionView = {
  key: string;
  title: string;
  description: string;
  rewardMicro: string;
  rewardHc: number;
  state: MissionState;
  eligible: boolean;
  claimed: boolean;
  sortOrder: number;
};

type MissionRow = {
  id: string;
  key: string;
  title: string;
  description: string;
  criteria: MissionCriteria;
  reward_micro: string;
  active: boolean;
  sort_order: number;
};

async function loadContext(wallet: string) {
  const state = await getWalletState(wallet);
  const genesis = await evaluateWalletGenesis(wallet); // read path (cached, non-fresh)
  return {
    profileExists: true, // an authenticated SIWE session implies a wallet identity
    ownedCount: state.ownedTokenIds.length,
    stakedCount: state.activeCount,
    genesisActive: genesis.badgeActive,
  };
}

async function activeMissions(): Promise<MissionRow[]> {
  const { data, error } = await supabaseAdmin()
    .from("hc_missions")
    .select("id, key, title, description, criteria, reward_micro, active, sort_order")
    .eq("active", true)
    .order("sort_order", { ascending: true });
  if (error) throw new Error("missions_read_failed");
  return (data ?? []) as MissionRow[];
}

async function claimedKeys(wallet: string): Promise<Set<string>> {
  const { data } = await supabaseAdmin()
    .from("hc_mission_claims")
    .select("mission_id, hc_missions!inner(key)")
    .eq("wallet", wallet);
  const set = new Set<string>();
  for (const r of (data ?? []) as { hc_missions: { key: string } | { key: string }[] }[]) {
    const m = Array.isArray(r.hc_missions) ? r.hc_missions[0] : r.hc_missions;
    if (m?.key) set.add(m.key);
  }
  return set;
}

/** All active missions with per-wallet eligibility + claim state. */
export async function listMissionsForWallet(walletInput: string): Promise<MissionView[]> {
  const wallet = getAddress(walletInput).toLowerCase();
  const [missions, claimed, ctx] = await Promise.all([activeMissions(), claimedKeys(wallet), loadContext(wallet)]);
  return missions.map((m) => {
    const eligible = isMissionEligible(m.criteria, ctx);
    const isClaimed = claimed.has(m.key);
    return {
      key: m.key,
      title: m.title,
      description: m.description,
      rewardMicro: m.reward_micro,
      rewardHc: Math.floor(Number(BigInt(m.reward_micro) / 1_000_000n)),
      state: missionState(eligible, isClaimed),
      eligible,
      claimed: isClaimed,
      sortOrder: m.sort_order,
    };
  });
}

export type ClaimResult =
  | { ok: true; missionKey: string; rewardMicro: string }
  | { ok: false; code: string };

/**
 * Claim a mission. Re-verifies eligibility server-side, then commits the claim +
 * point adjustment atomically via the RPC (which also prevents double-claims and
 * ignores any client-supplied amount).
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

  const { data, error } = await supabaseAdmin().rpc("hc_claim_mission", {
    p_wallet: wallet,
    p_mission_key: missionKey,
    p_now: new Date().toISOString(),
  });
  if (error) return { ok: false, code: "claim_failed" };
  const res = data as { success: boolean; code?: string; reward_micro?: string };
  if (!res?.success) return { ok: false, code: res?.code ?? "claim_failed" };
  return { ok: true, missionKey, rewardMicro: res.reward_micro ?? "0" };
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
