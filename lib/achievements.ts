/**
 * Server-only achievements: assemble the trusted context, GRANT newly-earned
 * badges idempotently (never revoked), and return the wallet's full badge list
 * (earned + locked). Achievements grant NO HC — reputation only.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { getWalletState, getStakeDurations } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import { getProfile } from "./profile";
import { ACHIEVEMENTS, eligibleAchievementKeys, type AchievementContext } from "./achievementsRules";

/**
 * Optional cutoff for the "Early Discord" badge. Only defensible when set to a
 * real deploy/community date via env; unset ⇒ the badge is NEVER granted (we do
 * not invent a historical claim). ISO-8601, e.g. "2026-08-01T00:00:00Z".
 */
const EARLY_DISCORD_CUTOFF_MS = (() => {
  const raw = process.env.HC_EARLY_DISCORD_CUTOFF;
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
})();

export type AchievementView = {
  key: string;
  title: string;
  description: string;
  icon: string;
  earned: boolean;
  earnedAtMs: number | null;
};

/** Build the trusted achievement context from server-authoritative sources. */
export async function buildAchievementContext(walletInput: string): Promise<AchievementContext> {
  const wallet = getAddress(walletInput).toLowerCase();
  const [state, genesis, durations, profile] = await Promise.all([
    getWalletState(wallet),
    evaluateWalletGenesis(wallet),
    getStakeDurations(wallet),
    getProfile(wallet),
  ]);
  let earlyDiscord = false;
  if (EARLY_DISCORD_CUTOFF_MS != null && profile?.discord_linked_at) {
    earlyDiscord = new Date(profile.discord_linked_at).getTime() <= EARLY_DISCORD_CUTOFF_MS;
  }
  return {
    isOriginalMinter: genesis.isOriginalMinter,
    genesisActive: genesis.badgeActive,
    everStaked: durations.everStaked,
    maxStakeDurationDays: durations.maxAnyDays,
    ownedCount: state.ownedTokenIds.length,
    lifetimeEarnedMicro: BigInt(state.earnedMicro),
    earlyDiscord,
  };
}

async function earnedMap(wallet: string): Promise<Map<string, number>> {
  const { data } = await supabaseAdmin()
    .from("hc_wallet_achievements")
    .select("achievement_key, earned_at")
    .eq("wallet", wallet);
  const m = new Map<string, number>();
  for (const r of (data ?? []) as { achievement_key: string; earned_at: string }[]) {
    m.set(r.achievement_key, new Date(r.earned_at).getTime());
  }
  return m;
}

/** Grant newly-earned achievements (idempotent; unique(wallet, key) dedupes). */
async function grant(wallet: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const rows = keys.map((k) => ({ wallet, achievement_key: k }));
  await supabaseAdmin()
    .from("hc_wallet_achievements")
    .upsert(rows, { onConflict: "wallet,achievement_key", ignoreDuplicates: true });
}

/**
 * Evaluate eligibility, persist any newly-earned badges (permanent), and return
 * the full catalog with per-wallet earned state (locked ones included so the
 * Profile can render progress subtly).
 */
export async function syncAndListAchievements(walletInput: string): Promise<AchievementView[]> {
  const wallet = getAddress(walletInput).toLowerCase();
  const ctx = await buildAchievementContext(wallet);
  const eligible = eligibleAchievementKeys(ctx);
  const already = await earnedMap(wallet);
  const toGrant = eligible.filter((k) => !already.has(k));
  await grant(wallet, toGrant);
  const earned = toGrant.length ? await earnedMap(wallet) : already;
  return ACHIEVEMENTS.map((a) => ({
    key: a.key,
    title: a.title,
    description: a.description,
    icon: a.icon,
    earned: earned.has(a.key),
    earnedAtMs: earned.get(a.key) ?? null,
  }));
}

/** Lightweight read: which achievement keys a wallet has earned (no grant/eval). */
export async function listEarnedAchievementKeys(walletInput: string): Promise<string[]> {
  const wallet = getAddress(walletInput).toLowerCase();
  const m = await earnedMap(wallet);
  return [...m.keys()];
}
