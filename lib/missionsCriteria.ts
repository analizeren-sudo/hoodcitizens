/**
 * Missions — PURE criteria evaluation + the canonical V1 mission definitions.
 * Zero imports, no I/O. Reused by the server evaluator (lib/missions.ts), the
 * seed migration, and tests (tests/missions.test.ts).
 *
 * Rewards are expressed as whole HC and as micro-HC strings (1 HC = 1,000,000
 * micro-HC), matching the staking ledger's integer accounting. Mission rewards
 * are ONE-TIME and are credited via hc_points_adjustments — they NEVER touch
 * staking accrual math.
 */

export const MICRO_PER_HC = 1_000_000n;

/** Extensible criteria spec. New mission kinds are added here + in isMissionEligible. */
export type MissionCriteria =
  | { kind: "profile_exists" }
  | { kind: "own_count"; min: number }
  | { kind: "stake_count"; min: number }
  | { kind: "genesis_active" }
  | { kind: "discord_linked" }
  | { kind: "stake_duration_days"; days: number }
  /**
   * A self-attested community/social action (e.g. like/repost/comment on X).
   * There is NO API verification, so eligibility is ALWAYS true — the user opens
   * the official X profile, performs the action, and claims. The single-claim
   * guarantee (unique wallet+mission in the RPC) is what keeps it one-time. UI
   * must label these as community actions and must NOT imply "X Verified".
   */
  | { kind: "social_action" };

/** Everything the evaluator needs, all supplied by the trusted server layer. */
export type MissionContext = {
  /** An authenticated SIWE profile exists for the wallet. */
  profileExists: boolean;
  /** Hood Citizens currently owned on-chain (authoritative sweep). */
  ownedCount: number;
  /** Citizens currently in an ACTIVE staking position. */
  stakedCount: number;
  /** Wallet is a currently-active Genesis Citizen (badge would show). */
  genesisActive: boolean;
  /** A Discord account is linked to the wallet. */
  discordLinked: boolean;
  /**
   * Age in whole days of the wallet's OLDEST currently-active staking position.
   * Continuous-stake duration comes straight from staked_at — the staking model
   * opens a NEW position on re-stake, so unstake→restake resets this (no gaming).
   */
  maxActiveStakeDays: number;
};

/** Server-side eligibility. Never evaluated on, or trusted from, the client. */
export function isMissionEligible(c: MissionCriteria, ctx: MissionContext): boolean {
  switch (c.kind) {
    case "profile_exists":
      return ctx.profileExists;
    case "own_count":
      return ctx.ownedCount >= c.min;
    case "stake_count":
      return ctx.stakedCount >= c.min;
    case "genesis_active":
      return ctx.genesisActive;
    case "discord_linked":
      return ctx.discordLinked;
    case "stake_duration_days":
      return ctx.maxActiveStakeDays >= c.days;
    case "social_action":
      // Unverifiable community action: always claimable once. The RPC's
      // single-claim guarantee is the only gate.
      return true;
    default: {
      // Exhaustiveness guard: an unknown criteria kind is never eligible.
      const _never: never = c;
      void _never;
      return false;
    }
  }
}

/**
 * Progress toward a mission as `{ current, target }` (or null when a criterion
 * is binary, e.g. profile/discord/genesis). Presentation only — eligibility is
 * always the authoritative gate. Clamped so current never exceeds target.
 */
export function missionProgress(
  c: MissionCriteria,
  ctx: MissionContext
): { current: number; target: number; unit: string } | null {
  switch (c.kind) {
    case "own_count":
      return { current: Math.min(ctx.ownedCount, c.min), target: c.min, unit: "Citizens" };
    case "stake_count":
      return { current: Math.min(ctx.stakedCount, c.min), target: c.min, unit: "Staked" };
    case "stake_duration_days":
      return { current: Math.min(ctx.maxActiveStakeDays, c.days), target: c.days, unit: "Days" };
    default:
      return null;
  }
}

export type MissionState = "locked" | "ready" | "claimed";

/** Pure UI/logic state for a mission given server eligibility + claim status. */
export function missionState(eligible: boolean, claimed: boolean): MissionState {
  if (claimed) return "claimed";
  return eligible ? "ready" : "locked";
}

/** Mission grouping shown in the UI. `early` = the original V1 missions. */
export type MissionCategory = "early" | "starter" | "collector" | "staking" | "social" | "longterm";

export type MissionDef = {
  key: string;
  title: string;
  description: string;
  criteria: MissionCriteria;
  rewardHc: number;
  /** rewardHc × 1,000,000 as a base-10 string (matches numeric(78,0) columns). */
  rewardMicro: string;
  category: MissionCategory;
  sortOrder: number;
};

function def(
  key: string,
  title: string,
  description: string,
  criteria: MissionCriteria,
  rewardHc: number,
  category: MissionCategory,
  sortOrder: number
): MissionDef {
  return {
    key,
    title,
    description,
    criteria,
    rewardHc,
    rewardMicro: (BigInt(rewardHc) * MICRO_PER_HC).toString(),
    category,
    sortOrder,
  };
}

/**
 * Original V1 missions — now grouped as the "early" category. Kept exactly as
 * shipped (same keys/criteria/rewards) so existing claims stay valid. Keep in
 * sync with the seed in supabase/migrations/*_hc_missions.sql.
 */
export const INITIAL_MISSIONS: MissionDef[] = [
  def("welcome_to_the_hood", "Welcome to the Hood", "Connect your wallet and enter the Hood.", { kind: "profile_exists" }, 25_000, "early", 10),
  def("holder", "Holder", "Own at least 1 Hood Citizen.", { kind: "own_count", min: 1 }, 50_000, "early", 20),
  def("collector", "Collector", "Own at least 3 Hood Citizens.", { kind: "own_count", min: 3 }, 150_000, "early", 30),
  def("staker", "Staker", "Have at least 1 Citizen actively staked.", { kind: "stake_count", min: 1 }, 100_000, "early", 40),
  def("deep_in_the_hood", "Deep in the Hood", "Have at least 3 Citizens actively staked.", { kind: "stake_count", min: 3 }, 300_000, "early", 50),
  def("genesis", "Genesis", "Be a currently-active Genesis Citizen.", { kind: "genesis_active" }, 100_000, "early", 60),
];

/**
 * NEW V2 missions — non-overlapping extensions of the early set. Rewards are
 * ONE-TIME bonuses kept small relative to the 100,000 HC/Citizen/day staking
 * baseline so missions never destabilise the economy. Keep in sync with the seed
 * in supabase/migrations/20260819_hc_hub_v2.sql (same keys/criteria/rewards).
 */
export const V2_MISSIONS: MissionDef[] = [
  def("discord_connected", "Discord Connected", "Link your Discord account in Profile.", { kind: "discord_linked" }, 25_000, "starter", 110),
  def("collector_ii", "Collector II", "Own at least 5 Hood Citizens.", { kind: "own_count", min: 5 }, 100_000, "collector", 210),
  def("collector_iii", "Collector III", "Own at least 10 Hood Citizens.", { kind: "own_count", min: 10 }, 250_000, "collector", 220),
  def("stake_7_days", "Stake 7 Days", "Keep at least one Citizen continuously staked for 7 days.", { kind: "stake_duration_days", days: 7 }, 150_000, "staking", 310),
  def("stake_30_days", "Stake 30 Days", "Keep at least one Citizen continuously staked for 30 days.", { kind: "stake_duration_days", days: 30 }, 500_000, "staking", 320),
  def("stake_90_days", "Stake 90 Days", "Keep at least one Citizen continuously staked for 90 days.", { kind: "stake_duration_days", days: 90 }, 1_500_000, "staking", 330),
];

/**
 * NEW social/community missions — one-time HC for engaging with the official
 * Hood Citizens X profile (like / repost / comment on the LATEST post). There is
 * no X API verification, so these are self-attested community actions: always
 * claimable once, gated solely by the RPC's single-claim guarantee. Rewards are
 * intentionally the smallest tier (≤ the 25,000 HC Discord/Welcome bonus and
 * tiny vs the 100,000 HC/Citizen/day staking baseline), graded by effort. The
 * link target is the X PROFILE HOMEPAGE (LINKS.xProfile) so users always reach
 * whatever post is currently latest. Keep in sync with the seed in
 * supabase/migrations/20260824_hc_social_missions.sql (same keys/criteria/rewards).
 */
export const SOCIAL_MISSIONS: MissionDef[] = [
  def("like_latest_x_post", "Like Our Latest X Post", "Open the Hood Citizens X profile and like our latest post. Community action — no X verification.", { kind: "social_action" }, 15_000, "social", 410),
  def("repost_latest_x_post", "Repost Our Latest X Post", "Open the Hood Citizens X profile and repost our latest post. Community action — no X verification.", { kind: "social_action" }, 25_000, "social", 420),
  def("comment_latest_x_post", "Comment on Our Latest X Post", "Open the Hood Citizens X profile and reply to our latest post. Community action — no X verification.", { kind: "social_action" }, 35_000, "social", 430),
];

/** All canonical missions (early + V2 + social). */
export const ALL_MISSIONS: MissionDef[] = [...INITIAL_MISSIONS, ...V2_MISSIONS, ...SOCIAL_MISSIONS];
