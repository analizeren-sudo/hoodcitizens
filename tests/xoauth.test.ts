import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyOauthState, canLinkX, type StoredOauthState } from "../lib/xoauthState.ts";

const NOW = 1_000_000;
function stored(over: Partial<StoredOauthState> = {}): StoredOauthState {
  return { state: "abc", wallet: "0xWALLET", expiresAtMs: NOW + 60_000, usedAtMs: null, ...over };
}

// 20. OAuth state validation
test("valid state for the same wallet passes", () => {
  assert.deepEqual(verifyOauthState(stored(), "abc", "0xwallet", NOW), { ok: true });
});

test("unknown / mismatched / expired / replayed / cross-wallet states are rejected", () => {
  assert.equal(verifyOauthState(null, "abc", "0xwallet", NOW).ok, false);
  assert.equal(verifyOauthState(stored(), "different", "0xwallet", NOW).ok, false);
  assert.equal(verifyOauthState(stored({ expiresAtMs: NOW - 1 }), "abc", "0xwallet", NOW).ok, false);
  assert.equal(verifyOauthState(stored({ usedAtMs: NOW - 10 }), "abc", "0xwallet", NOW).ok, false);
  assert.equal(verifyOauthState(stored({ wallet: "0xother" }), "abc", "0xwallet", NOW).ok, false);
});

// 19 + 21. one X identity per wallet; cannot overwrite another wallet's binding
test("canLinkX allows unlinked or same-wallet, rejects cross-wallet", () => {
  assert.deepEqual(canLinkX(null, "0xabc"), { ok: true });
  assert.deepEqual(canLinkX("0xABC", "0xabc"), { ok: true }); // idempotent re-link, case-insensitive
  const denied = canLinkX("0xowner", "0xother");
  assert.equal(denied.ok, false);
  assert.equal(denied.ok === false && denied.reason, "linked_to_other_wallet");
});
