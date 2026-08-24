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

export type MissionState = "locked" | "ready" | "claimed" | "cooldown";

/** Pure UI/logic state for a NON-recurring mission given eligibility + claim status. */
export function missionState(eligible: boolean, claimed: boolean): MissionState {
  if (claimed) return "claimed";
  return eligible ? "ready" : "locked";
}

/**
 * PURE mirror of the recurring-claim rule enforced atomically in the SQL RPC
 * (hc_claim_mission, supabase/migrations/20260824_hc_recurring_social_missions.sql).
 * A recurring mission is claimable when it has never been claimed OR when a full
 * cooldown window has elapsed since the last successful claim. The DATABASE time
 * is the authority at claim time — this function takes the authoritative `nowMs`
 * (server/DB supplied, never a client field) so the decision can be unit-tested
 * and reused for UI. `nextClaimAtMs` is when the mission next becomes claimable:
 *   - allowed  → nowMs + window   (matches the RPC's now() + interval)
 *   - cooldown → lastClaim + window (matches the RPC's stored claimed_at + interval)
 */
export type RecurringClaimDecision =
  | { allowed: true; nextClaimAtMs: number }
  | { allowed: false; code: "on_cooldown"; nextClaimAtMs: number };

export function evaluateRecurringClaim(input: {
  recurringSeconds: number;
  lastClaimAtMs: number | null;
  nowMs: number;
}): RecurringClaimDecision {
  const { recurringSeconds, lastClaimAtMs, nowMs } = input;
  const windowMs = recurringSeconds * 1000;
  if (lastClaimAtMs == null) {
    return { allowed: true, nextClaimAtMs: nowMs + windowMs };
  }
  const readyAtMs = lastClaimAtMs + windowMs;
  if (nowMs >= readyAtMs) {
    return { allowed: true, nextClaimAtMs: nowMs + windowMs };
  }
  return { allowed: false, code: "on_cooldown", nextClaimAtMs: readyAtMs };
}

/**
 * PURE UI state for a mission row, covering one-time AND recurring missions.
 * Recurring missions are NEVER permanently "claimed": once a cooldown elapses
 * they return to "ready". `recurringSeconds` null/≤0 ⇒ classic one-time.
 */
export function resolveMissionState(input: {
  eligible: boolean;
  recurringSeconds: number | null;
  lastClaimAtMs: number | null;
  nowMs: number;
}): { state: MissionState; nextClaimAtMs: number | null } {
  const { eligible, recurringSeconds, lastClaimAtMs, nowMs } = input;
  const recurring = recurringSeconds != null && recurringSeconds > 0;

  if (!recurring) {
    // One-time (unchanged semantics): a claim is PERMANENT and takes precedence
    // over current eligibility — a claimed mission stays "claimed" even if the
    // wallet is no longer eligible (e.g. it sold the NFT after claiming).
    if (lastClaimAtMs != null) return { state: "claimed", nextClaimAtMs: null };
    return { state: eligible ? "ready" : "locked", nextClaimAtMs: null };
  }

  // Recurring: never permanently "claimed". Eligibility still gates (social
  // actions are always eligible, but this stays correct for any future kind).
  if (!eligible) return { state: "locked", nextClaimAtMs: null };
  const d = evaluateRecurringClaim({ recurringSeconds, lastClaimAtMs, nowMs });
  return d.allowed
    ? { state: "ready", nextClaimAtMs: null }
    : { state: "cooldown", nextClaimAtMs: d.nextClaimAtMs };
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
  /**
   * Cooldown in seconds for a RECURRING mission (e.g. 86400 = every 24h). null
   * ⇒ classic one-time mission. Keep in sync with the hc_missions.recurring_seconds
   * column set by the migration.
   */
  recurringSeconds: number | null;
};

function def(
  key: string,
  title: string,
  description: string,
  criteria: MissionCriteria,
  rewardHc: number,
  category: MissionCategory,
  sortOrder: number,
  recurringSeconds: number | null = null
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
    recurringSeconds,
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
 * NEW social/community missions — RECURRING HC for engaging with the official
 * Hood Citizens X profile (like / repost / comment on the LATEST post). There is
 * no X API verification, so these are self-attested community actions. Each is
 * claimable once per rolling 24h (recurringSeconds = 86400) with an INDEPENDENT
 * per-mission cooldown, gated atomically by the RPC. Rewards are the smallest
 * tier, graded by effort, and tiny vs the 100,000 HC/Citizen/day staking
 * baseline. The link target is the X PROFILE HOMEPAGE (LINKS.xProfile) so users
 * always reach whatever post is currently latest. Keep in sync with the seed in
 * supabase/migrations/20260824_hc_recurring_social_missions.sql (same keys/rewards/cooldown).
 */
const DAY_SECONDS = 86_400;
export const SOCIAL_MISSIONS: MissionDef[] = [
  def("like_latest_x_post", "Like Our Latest X Post", "Open the Hood Citizens X profile and like our latest post. Self-confirmed community action — claim every 24h.", { kind: "social_action" }, 5_000, "social", 410, DAY_SECONDS),
  def("repost_latest_x_post", "Repost Our Latest X Post", "Open the Hood Citizens X profile and repost our latest post. Self-confirmed community action — claim every 24h.", { kind: "social_action" }, 10_000, "social", 420, DAY_SECONDS),
  def("comment_latest_x_post", "Comment on Our Latest X Post", "Open the Hood Citizens X profile and reply to our latest post. Self-confirmed community action — claim every 24h.", { kind: "social_action" }, 15_000, "social", 430, DAY_SECONDS),
];

/** All canonical missions (early + V2 + social). */
export const ALL_MISSIONS: MissionDef[] = [...INITIAL_MISSIONS, ...V2_MISSIONS, ...SOCIAL_MISSIONS];
