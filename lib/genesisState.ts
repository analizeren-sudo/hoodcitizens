/**
 * Genesis Citizen state machine — PURE, self-contained, zero imports.
 *
 * This is the single authoritative definition of the Genesis eligibility rules.
 * It is intentionally free of any DB / chain / server dependency so it can be
 * unit-tested in isolation (tests/genesis.test.ts) and reused verbatim by the
 * server layer (lib/genesis.ts). It NEVER performs I/O and NEVER trusts input
 * it did not receive explicitly.
 *
 * Lifecycle (one-way, irreversible):
 *
 *   PRE_ACTIVATION ── (recovery window activated) ──► RECOVERY
 *   RECOVERY (owns ANY Genesis NFT from the cohort)  ──► locked_active
 *   RECOVERY (owns NO Genesis NFT at window close)   ──► ineligible  (terminal)
 *   locked_active (holds NO Genesis NFT anymore)     ──► permanently_revoked (terminal)
 *   permanently_revoked ─► (NOTHING — can never reactivate)
 *   ineligible          ─► (NOTHING — can never become Genesis)
 *
 * Eligibility has TWO independent parts:
 *   1. Historical, PERMANENT, NON-TRANSFERABLE: the wallet must be the
 *      `original_minter` of >= 1 token in the frozen 489-token cohort. This can
 *      never be bought, sold, or transferred — a wallet that never minted can
 *      NEVER become Genesis, no matter what it buys.
 *   2. Current ownership, DYNAMIC during the window: an eligible original minter
 *      qualifies by currently holding ANY Genesis NFT from the frozen 489-token
 *      cohort — NOT necessarily one of the exact tokens it originally minted.
 */

/** Where the Genesis system is in its lifecycle at evaluation time. */
export type GenesisPhase = "pre_activation" | "recovery" | "locked";

/**
 * The persisted per-original-minter record (mirrors hc_genesis_members). `null`
 * means no record exists yet. All booleans are authoritative server state.
 */
export type GenesisMember = {
  qualifiedDuringRecovery: boolean;
  lockedEligible: boolean;
  currentlyActive: boolean;
  lockedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
};

/** Inputs to a single evaluation. All ownership facts are supplied by the caller. */
export type GenesisEvalInput = {
  phase: GenesisPhase;
  /** True iff the wallet is the original_minter of >= 1 frozen Genesis token. */
  isOriginalMinter: boolean;
  /**
   * True iff the wallet CURRENTLY owns >= 1 token in the frozen Genesis cohort —
   * ANY of the 489 tokens, NOT necessarily one it originally minted.
   */
  ownsAnyGenesis: boolean;
  /**
   * True iff `ownsAnyGenesis` came from a FRESH authoritative
   * on-chain read (not a stale display cache). Required before any permanent,
   * one-way transition (lock-ineligible / revoke) may fire.
   */
  freshOwnershipVerified: boolean;
  /** Existing persisted record for this wallet, or null. */
  existing: GenesisMember | null;
  /** Timestamp to stamp onto any new transition (ISO 8601). */
  nowIso: string;
};

/** A publicly meaningful lifecycle label for the wallet after evaluation. */
export type GenesisStateLabel =
  | "none" // not an original minter / system not active
  | "recovery_eligible" // in the window and currently qualifies
  | "recovery_pending" // original minter, in the window, not currently owning
  | "locked_active" // locked in and still holding — badge shows
  | "ineligible" // window closed without qualifying — terminal
  | "permanently_revoked"; // was Genesis, lost all — terminal

export type GenesisTransition =
  | "none"
  | "recovery_qualify"
  | "recovery_drop"
  | "lock_active"
  | "lock_ineligible"
  | "revoke";

export type GenesisDecision = {
  /**
   * The record to persist. `null` = nothing to persist (no record needed). When
   * equal (by value) to `existing`, callers may skip the write.
   */
  next: GenesisMember | null;
  /** Whether the GENESIS CITIZEN badge should be shown right now. */
  badgeActive: boolean;
  /** Human/lifecycle label. */
  state: GenesisStateLabel;
  /** What changed (drives whether/what the server persists). */
  transition: GenesisTransition;
};

/** True when the record is in a terminal (irreversible) state. */
export function isTerminal(m: GenesisMember | null): boolean {
  if (!m) return false;
  if (m.revokedAt) return true; // permanently revoked
  if (m.lockedAt && m.lockedEligible === false) return true; // locked ineligible
  return false;
}

function activeLockedRecord(nowIso: string): GenesisMember {
  return {
    qualifiedDuringRecovery: true,
    lockedEligible: true,
    currentlyActive: true,
    lockedAt: nowIso,
    revokedAt: null,
    revocationReason: null,
  };
}

/**
 * Evaluate a wallet's Genesis status and the (idempotent) record to persist.
 *
 * Safety invariants enforced here:
 *  - A non-original-minter can NEVER be Genesis.
 *  - A revoked or ineligible record is terminal and never reconsidered.
 *  - No permanent transition (lock-ineligible / revoke) fires without
 *    `freshOwnershipVerified` — a stale cache can never permanently downgrade.
 */
export function evaluateGenesis(input: GenesisEvalInput): GenesisDecision {
  const { phase, isOriginalMinter, ownsAnyGenesis, freshOwnershipVerified, existing, nowIso } = input;

  // --- Terminal states: never reconsidered, never reactivated. ---
  if (existing?.revokedAt) {
    return { next: existing, badgeActive: false, state: "permanently_revoked", transition: "none" };
  }
  if (existing?.lockedAt && existing.lockedEligible === false) {
    return { next: existing, badgeActive: false, state: "ineligible", transition: "none" };
  }

  // --- Buyers / non-minters / future minters can never qualify. ---
  if (!isOriginalMinter) {
    return { next: existing ?? null, badgeActive: false, state: "none", transition: "none" };
  }

  // --- System not activated yet. ---
  if (phase === "pre_activation") {
    return { next: existing ?? null, badgeActive: false, state: "none", transition: "none" };
  }

  // --- Recovery window: eligibility is DYNAMIC with current ownership. ---
  if (phase === "recovery") {
    if (ownsAnyGenesis) {
      const next: GenesisMember = {
        qualifiedDuringRecovery: true,
        lockedEligible: false,
        currentlyActive: true,
        lockedAt: null,
        revokedAt: null,
        revocationReason: null,
      };
      const changed = !existing || !existing.currentlyActive || !existing.qualifiedDuringRecovery;
      return { next, badgeActive: true, state: "recovery_eligible", transition: changed ? "recovery_qualify" : "none" };
    }
    // Original minter, not currently holding ANY Genesis token: may still
    // acquire one (need not be an exact token they minted) before close.
    if (existing && existing.currentlyActive) {
      const next: GenesisMember = { ...existing, currentlyActive: false };
      return { next, badgeActive: false, state: "recovery_pending", transition: "recovery_drop" };
    }
    return { next: existing ?? null, badgeActive: false, state: "recovery_pending", transition: "none" };
  }

  // --- Locked phase. ---
  // Already locked-in and eligible: monitor for revocation only.
  if (existing?.lockedAt && existing.lockedEligible === true) {
    if (existing.currentlyActive) {
      if (!ownsAnyGenesis) {
        // Permanent revocation MUST use a fresh authoritative check.
        if (!freshOwnershipVerified) {
          return { next: existing, badgeActive: true, state: "locked_active", transition: "none" };
        }
        const next: GenesisMember = {
          ...existing,
          currentlyActive: false,
          revokedAt: nowIso,
          revocationReason: "ownership_lost",
        };
        return { next, badgeActive: false, state: "permanently_revoked", transition: "revoke" };
      }
      return { next: existing, badgeActive: true, state: "locked_active", transition: "none" };
    }
    // lockedEligible but not active and not revoked: defensive — never reactivate.
    return { next: existing, badgeActive: false, state: "permanently_revoked", transition: "none" };
  }

  // Locked phase, no lock record yet → this is the lock-snapshot moment.
  if (ownsAnyGenesis) {
    return { next: activeLockedRecord(nowIso), badgeActive: true, state: "locked_active", transition: "lock_active" };
  }
  // Would mark permanently ineligible → require a fresh check; otherwise defer.
  if (!freshOwnershipVerified) {
    return { next: existing ?? null, badgeActive: false, state: "recovery_pending", transition: "none" };
  }
  const next: GenesisMember = {
    qualifiedDuringRecovery: false,
    lockedEligible: false,
    currentlyActive: false,
    lockedAt: nowIso,
    revokedAt: null,
    revocationReason: null,
  };
  return { next, badgeActive: false, state: "ineligible", transition: "lock_ineligible" };
}

/**
 * Derive the lifecycle phase from the Genesis config timestamps. Pure.
 * `startedAtMs`/`endsAtMs` are null until the recovery window is activated.
 */
export function genesisPhase(
  finalized: boolean,
  startedAtMs: number | null,
  endsAtMs: number | null,
  nowMs: number
): GenesisPhase {
  if (!finalized || startedAtMs == null || endsAtMs == null) return "pre_activation";
  if (nowMs < startedAtMs) return "pre_activation";
  if (nowMs < endsAtMs) return "recovery";
  return "locked";
}
