import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateGenesis,
  genesisPhase,
  isTerminal,
  type GenesisMember,
  type GenesisEvalInput,
} from "../lib/genesisState.ts";

const NOW = "2026-08-18T00:00:00.000Z";

// `ownsAnyGenesis` means the wallet currently holds ANY token in the frozen
// 489-token cohort — NOT necessarily one it originally minted.
function base(over: Partial<GenesisEvalInput>): GenesisEvalInput {
  return {
    phase: "recovery",
    isOriginalMinter: true,
    ownsAnyGenesis: true,
    freshOwnershipVerified: true,
    existing: null,
    nowIso: NOW,
    ...over,
  };
}

const lockedActive: GenesisMember = {
  qualifiedDuringRecovery: true,
  lockedEligible: true,
  currentlyActive: true,
  lockedAt: NOW,
  revokedAt: null,
  revocationReason: null,
};

const revoked: GenesisMember = {
  qualifiedDuringRecovery: true,
  lockedEligible: true,
  currentlyActive: false,
  lockedAt: NOW,
  revokedAt: NOW,
  revocationReason: "ownership_lost",
};

const ineligible: GenesisMember = {
  qualifiedDuringRecovery: false,
  lockedEligible: false,
  currentlyActive: false,
  lockedAt: NOW,
  revokedAt: null,
  revocationReason: null,
};

// 1. original minter + owns during recovery → qualifies
test("recovery: original minter owning a minted token qualifies", () => {
  const d = evaluateGenesis(base({ phase: "recovery" }));
  assert.equal(d.badgeActive, true);
  assert.equal(d.state, "recovery_eligible");
  assert.equal(d.next?.currentlyActive, true);
  assert.equal(d.next?.qualifiedDuringRecovery, true);
});

// 2. non-original buyer → never qualifies
test("buyer who is not the original minter never qualifies", () => {
  for (const phase of ["recovery", "locked"] as const) {
    const d = evaluateGenesis(base({ phase, isOriginalMinter: false, ownsAnyGenesis: true }));
    assert.equal(d.badgeActive, false);
    assert.equal(d.state, "none");
    assert.equal(d.transition, "none");
  }
});

// 3. original minter sold → not active during recovery
test("recovery: original minter not currently owning is pending, no badge", () => {
  const d = evaluateGenesis(base({ phase: "recovery", ownsAnyGenesis: false }));
  assert.equal(d.badgeActive, false);
  assert.equal(d.state, "recovery_pending");
});

// 4. buys back during recovery → qualifies again
test("recovery: buying back before close re-qualifies", () => {
  const droppedRow: GenesisMember = {
    qualifiedDuringRecovery: true,
    lockedEligible: false,
    currentlyActive: false,
    lockedAt: null,
    revokedAt: null,
    revocationReason: null,
  };
  const d = evaluateGenesis(base({ phase: "recovery", ownsAnyGenesis: true, existing: droppedRow }));
  assert.equal(d.badgeActive, true);
  assert.equal(d.state, "recovery_eligible");
  assert.equal(d.transition, "recovery_qualify");
});

// 5. recovery closes while qualified → locked active
test("lock: owning at close locks as active", () => {
  const d = evaluateGenesis(base({ phase: "locked", existing: null, ownsAnyGenesis: true }));
  assert.equal(d.transition, "lock_active");
  assert.equal(d.state, "locked_active");
  assert.equal(d.next?.lockedEligible, true);
  assert.equal(d.next?.currentlyActive, true);
  assert.equal(d.badgeActive, true);
});

// 6. recovery closes while not qualified → permanently ineligible
test("lock: not owning at close is permanently ineligible", () => {
  const d = evaluateGenesis(base({ phase: "locked", existing: null, ownsAnyGenesis: false }));
  assert.equal(d.transition, "lock_ineligible");
  assert.equal(d.state, "ineligible");
  assert.equal(d.next?.lockedEligible, false);
  assert.equal(isTerminal(d.next), true);
});

// 6b. an ineligible record is terminal even if the wallet later owns again
test("ineligible is terminal — later ownership does not revive", () => {
  const d = evaluateGenesis(base({ phase: "locked", existing: ineligible, ownsAnyGenesis: true }));
  assert.equal(d.badgeActive, false);
  assert.equal(d.state, "ineligible");
  assert.equal(d.transition, "none");
});

// 7. locked genesis sells all minted → permanently revoked
test("locked active losing all minted tokens revokes (fresh check)", () => {
  const d = evaluateGenesis(
    base({ phase: "locked", existing: lockedActive, ownsAnyGenesis: false, freshOwnershipVerified: true })
  );
  assert.equal(d.transition, "revoke");
  assert.equal(d.state, "permanently_revoked");
  assert.equal(d.next?.currentlyActive, false);
  assert.equal(d.next?.revokedAt, NOW);
  assert.equal(d.next?.revocationReason, "ownership_lost");
});

// 8. revoked user buys back → STILL revoked
test("revoked never reactivates even when owning again", () => {
  const d = evaluateGenesis(
    base({ phase: "locked", existing: revoked, ownsAnyGenesis: true, freshOwnershipVerified: true })
  );
  assert.equal(d.badgeActive, false);
  assert.equal(d.state, "permanently_revoked");
  assert.equal(d.transition, "none");
});

// 9. future minted NFT cannot grant Genesis (not an original genesis minter)
test("future minter (not in genesis cohort) can never be Genesis", () => {
  const d = evaluateGenesis(base({ phase: "recovery", isOriginalMinter: false, ownsAnyGenesis: true }));
  assert.equal(d.state, "none");
  assert.equal(d.badgeActive, false);
});

// 10. minted multiple, retains one → remains active
test("locked active retaining >=1 minted token stays active", () => {
  const d = evaluateGenesis(
    base({ phase: "locked", existing: lockedActive, ownsAnyGenesis: true })
  );
  assert.equal(d.badgeActive, true);
  assert.equal(d.state, "locked_active");
  assert.equal(d.transition, "none");
});

// 11. loses last qualifying NFT → revoked
test("locked active losing the last token revokes", () => {
  const d = evaluateGenesis(
    base({ phase: "locked", existing: lockedActive, ownsAnyGenesis: false, freshOwnershipVerified: true })
  );
  assert.equal(d.transition, "revoke");
});

// 12. stale cache cannot cause permanent revocation
test("stale ownership (not fresh) never revokes a locked member", () => {
  const d = evaluateGenesis(
    base({ phase: "locked", existing: lockedActive, ownsAnyGenesis: false, freshOwnershipVerified: false })
  );
  assert.equal(d.transition, "none");
  assert.equal(d.badgeActive, true);
  assert.equal(d.state, "locked_active");
  assert.equal(d.next?.revokedAt ?? null, null);
});

// 12b. stale cache cannot mark ineligible at the lock boundary either
test("stale ownership defers lock-ineligible instead of making it terminal", () => {
  const d = evaluateGenesis(
    base({ phase: "locked", existing: null, ownsAnyGenesis: false, freshOwnershipVerified: false })
  );
  assert.equal(d.transition, "none");
  assert.notEqual(d.state, "ineligible");
});

// --- New rule: an eligible original minter qualifies by holding ANY token in
// the frozen cohort, NOT necessarily one of the exact tokens they minted. At
// this layer that is expressed by `ownsAnyGenesis` (the server derives it by
// intersecting the wallet's on-chain holdings with the whole 489-token cohort,
// see lib/genesis.ts). The original-minter gate is still required and can never
// be obtained by buying. ---

// A. original minter buys a DIFFERENT Genesis token during recovery → qualifies
test("recovery: original minter holding ANY cohort token (not one they minted) qualifies", () => {
  const d = evaluateGenesis(base({ phase: "recovery", isOriginalMinter: true, ownsAnyGenesis: true }));
  assert.equal(d.badgeActive, true);
  assert.equal(d.state, "recovery_eligible");
  assert.equal(d.transition, "recovery_qualify");
  assert.equal(d.next?.currentlyActive, true);
});

// B. non-original minter buys a Genesis token → NEVER qualifies (any phase)
test("non-minter holding a Genesis token never qualifies (any phase)", () => {
  for (const phase of ["recovery", "locked"] as const) {
    const d = evaluateGenesis(base({ phase, isOriginalMinter: false, ownsAnyGenesis: true }));
    assert.equal(d.badgeActive, false);
    assert.equal(d.state, "none");
    assert.equal(d.transition, "none");
  }
});

// C. original minter owns ANY Genesis token when window closes → locked Genesis
test("lock: original minter holding ANY cohort token at close locks in", () => {
  const d = evaluateGenesis(base({ phase: "locked", existing: null, isOriginalMinter: true, ownsAnyGenesis: true }));
  assert.equal(d.transition, "lock_active");
  assert.equal(d.state, "locked_active");
  assert.equal(d.badgeActive, true);
  assert.equal(d.next?.lockedEligible, true);
});

// D. eligible original minter owns NONE when window closes → permanently missed
test("lock: eligible original minter holding no cohort token at close is permanently ineligible", () => {
  const d = evaluateGenesis(base({ phase: "locked", existing: null, isOriginalMinter: true, ownsAnyGenesis: false }));
  assert.equal(d.transition, "lock_ineligible");
  assert.equal(d.state, "ineligible");
  assert.equal(isTerminal(d.next), true);
});

// phase derivation
test("genesisPhase reflects config timestamps", () => {
  const start = Date.parse("2026-08-18T00:00:00Z");
  const end = start + 24 * 3600 * 1000;
  assert.equal(genesisPhase(false, null, null, start), "pre_activation");
  assert.equal(genesisPhase(true, null, null, start), "pre_activation");
  assert.equal(genesisPhase(true, start, end, start - 1), "pre_activation");
  assert.equal(genesisPhase(true, start, end, start), "recovery");
  assert.equal(genesisPhase(true, start, end, end - 1), "recovery");
  assert.equal(genesisPhase(true, start, end, end), "locked");
});
