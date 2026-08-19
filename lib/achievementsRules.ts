/**
 * Achievements — PURE definitions + eligibility. Zero I/O. Achievements are
 * permanent reputation badges: once earned they are persisted and NEVER revoked
 * (see lib/achievements.ts), even if the wallet's current state later changes.
 * They grant NO HC (reputation only), so they can never inflate the economy.
 *
 * Every check runs ONLY on trusted, server-computed context — never on values
 * supplied by the browser. Keep keys in sync with the seed in
 * supabase/migrations/20260819_hc_hub_v2.sql.
 */

export const MICRO_PER_HC = 1_000_000n;

/** Trusted context assembled by the server (lib/achievements.ts). */
export type AchievementContext = {
  /** Wallet is an original minter in the frozen Genesis cohort. */
  isOriginalMinter: boolean;
  /** Wallet currently holds active Genesis status. */
  genesisActive: boolean;
  /** Wallet has ever opened a staking position (active or closed). */
  everStaked: boolean;
  /** Longest single-position continuous stake ever reached, in whole days. */
  maxStakeDurationDays: number;
  /** Citizens currently owned on-chain (authoritative sweep). */
  ownedCount: number;
  /** Lifetime EARNED micro-HC (staking + earning adjustments; excludes spends). */
  lifetimeEarnedMicro: bigint;
  /** Discord linked within a defensible early window (server-gated; else false). */
  earlyDiscord: boolean;
};

export type AchievementDef = {
  key: string;
  title: string;
  description: string;
  icon: string;
  check: (c: AchievementContext) => boolean;
};

const hc = (whole: number): bigint => BigInt(whole) * MICRO_PER_HC;

/** Canonical achievement catalog. `check` is the ONLY grant condition. */
export const ACHIEVEMENTS: AchievementDef[] = [
  { key: "og_minter", title: "OG Minter", description: "Minted an original Hood Citizen from the Genesis cohort.", icon: "crown",
    check: (c) => c.isOriginalMinter },
  { key: "genesis_citizen", title: "Genesis Citizen", description: "Holds active Genesis Citizen status.", icon: "star",
    check: (c) => c.genesisActive },
  { key: "first_stake", title: "First Stake", description: "Staked your first Hood Citizen.", icon: "anchor",
    check: (c) => c.everStaked },
  { key: "staker_7d", title: "7 Day Staker", description: "Kept a Citizen staked for 7 continuous days.", icon: "flame",
    check: (c) => c.maxStakeDurationDays >= 7 },
  { key: "staker_30d", title: "30 Day Staker", description: "Kept a Citizen staked for 30 continuous days.", icon: "flame",
    check: (c) => c.maxStakeDurationDays >= 30 },
  { key: "staker_90d", title: "90 Day Staker", description: "Kept a Citizen staked for 90 continuous days.", icon: "flame",
    check: (c) => c.maxStakeDurationDays >= 90 },
  { key: "collector_3", title: "Collector 3+", description: "Held at least 3 Hood Citizens at once.", icon: "layers",
    check: (c) => c.ownedCount >= 3 },
  { key: "whale_10", title: "Whale 10+", description: "Held at least 10 Hood Citizens at once.", icon: "gem",
    check: (c) => c.ownedCount >= 10 },
  { key: "hc_1m", title: "1M HC Club", description: "Earned 1,000,000 lifetime HC Points.", icon: "coins",
    check: (c) => c.lifetimeEarnedMicro >= hc(1_000_000) },
  { key: "hc_10m", title: "10M HC Club", description: "Earned 10,000,000 lifetime HC Points.", icon: "coins",
    check: (c) => c.lifetimeEarnedMicro >= hc(10_000_000) },
  { key: "hc_50m", title: "50M HC Club", description: "Earned 50,000,000 lifetime HC Points.", icon: "coins",
    check: (c) => c.lifetimeEarnedMicro >= hc(50_000_000) },
  { key: "hc_100m", title: "100M HC Club", description: "Earned 100,000,000 lifetime HC Points.", icon: "coins",
    check: (c) => c.lifetimeEarnedMicro >= hc(100_000_000) },
  { key: "early_discord", title: "Early Discord", description: "Linked Discord during the early window.", icon: "bolt",
    check: (c) => c.earlyDiscord },
];

/** Keys the context currently qualifies for (grant set). Order = catalog order. */
export function eligibleAchievementKeys(ctx: AchievementContext): string[] {
  return ACHIEVEMENTS.filter((a) => a.check(ctx)).map((a) => a.key);
}
