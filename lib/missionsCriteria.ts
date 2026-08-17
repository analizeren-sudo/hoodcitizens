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
  | { kind: "genesis_active" };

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
    default: {
      // Exhaustiveness guard: an unknown criteria kind is never eligible.
      const _never: never = c;
      void _never;
      return false;
    }
  }
}

export type MissionState = "locked" | "ready" | "claimed";

/** Pure UI/logic state for a mission given server eligibility + claim status. */
export function missionState(eligible: boolean, claimed: boolean): MissionState {
  if (claimed) return "claimed";
  return eligible ? "ready" : "locked";
}

export type MissionDef = {
  key: string;
  title: string;
  description: string;
  criteria: MissionCriteria;
  rewardHc: number;
  /** rewardHc × 1,000,000 as a base-10 string (matches numeric(78,0) columns). */
  rewardMicro: string;
  sortOrder: number;
};

function def(
  key: string,
  title: string,
  description: string,
  criteria: MissionCriteria,
  rewardHc: number,
  sortOrder: number
): MissionDef {
  return {
    key,
    title,
    description,
    criteria,
    rewardHc,
    rewardMicro: (BigInt(rewardHc) * MICRO_PER_HC).toString(),
    sortOrder,
  };
}

/**
 * Canonical V1 missions. Reward sizes intentionally reference the staking
 * baseline (100,000 HC / Citizen / day) and are ONE-TIME. Keep in sync with the
 * seed in supabase/migrations/*_hc_missions.sql (same keys, criteria, rewards).
 */
export const INITIAL_MISSIONS: MissionDef[] = [
  def("welcome_to_the_hood", "Welcome to the Hood", "Connect your wallet and enter the Hood.", { kind: "profile_exists" }, 25_000, 10),
  def("holder", "Holder", "Own at least 1 Hood Citizen.", { kind: "own_count", min: 1 }, 50_000, 20),
  def("collector", "Collector", "Own at least 3 Hood Citizens.", { kind: "own_count", min: 3 }, 150_000, 30),
  def("staker", "Staker", "Have at least 1 Citizen actively staked.", { kind: "stake_count", min: 1 }, 100_000, 40),
  def("deep_in_the_hood", "Deep in the Hood", "Have at least 3 Citizens actively staked.", { kind: "stake_count", min: 3 }, 300_000, 50),
  def("genesis", "Genesis", "Be a currently-active Genesis Citizen.", { kind: "genesis_active" }, 100_000, 60),
];
