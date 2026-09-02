import { test } from "node:test";
import assert from "node:assert/strict";
import { isProvablyTransferred } from "../lib/ownershipReconcile.ts";

const WALLET = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";

// ---------------------------------------------------------------------------
// The P0 regression: a still-owned token that is merely ABSENT from the bulk
// ownership sweep (empty/partial under RPC load) must NEVER be auto-unstaked.
// The direct ownerOf re-check resolves it to the wallet → NOT transferred.
// ---------------------------------------------------------------------------
test("still-owned token (re-check confirms wallet) is NOT transferred", () => {
  assert.equal(isProvablyTransferred(WALLET, WALLET), false);
  // casing must not matter — sweep/lookup and session wallet may differ in case
  assert.equal(isProvablyTransferred(WALLET.toUpperCase(), WALLET), false);
});

// ---------------------------------------------------------------------------
// Undeterminable ownership (ownerOf reverted / RPC error / rate-limited) must
// fail-closed: keep the stake active and retry later, never erase points.
// ---------------------------------------------------------------------------
test("undeterminable owner (null/undefined) is NOT transferred (fail-closed)", () => {
  assert.equal(isProvablyTransferred(null, WALLET), false);
  assert.equal(isProvablyTransferred(undefined, WALLET), false);
  assert.equal(isProvablyTransferred("", WALLET), false);
});

// ---------------------------------------------------------------------------
// The legitimate auto-unstake path: the chain positively reports a DIFFERENT
// owner → the Citizen was genuinely sold/transferred → close it.
// ---------------------------------------------------------------------------
test("provably different owner IS transferred (legit auto-unstake)", () => {
  assert.equal(isProvablyTransferred(OTHER, WALLET), true);
  assert.equal(isProvablyTransferred(OTHER.toUpperCase(), WALLET), true);
});
