import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPurchase, storeButtonState, type StoreItemView } from "../lib/storeRules.ts";

const NOW = 1_800_000_000_000;
const HC = 1_000_000n; // micro per HC

function item(over: Partial<StoreItemView> = {}): StoreItemView {
  return {
    key: "title_hood_og",
    name: "HOOD OG",
    description: "",
    itemType: "title",
    unlockId: "hood_og",
    priceMicro: (1_000_000n * HC).toString(), // 1,000,000 HC
    image: null,
    active: true,
    stock: null,
    perWalletLimit: 1,
    genesisOnly: false,
    startsAtMs: null,
    endsAtMs: null,
    category: "cosmetics",
    sortOrder: 0,
    owned: 0,
    ...over,
  };
}

const ctx = (over: Partial<{ spendableMicro: bigint; genesisActive: boolean; nowMs: number }> = {}) => ({
  spendableMicro: 5_000_000n * HC,
  genesisActive: false,
  nowMs: NOW,
  ...over,
});

test("a purchasable item passes", () => {
  assert.deepEqual(checkPurchase(item(), ctx()), { ok: true });
});

test("insufficient balance is rejected", () => {
  const r = checkPurchase(item(), ctx({ spendableMicro: 999_999n * HC }));
  assert.deepEqual(r, { ok: false, code: "insufficient_balance" });
});

test("exact balance is enough (>= price)", () => {
  assert.deepEqual(checkPurchase(item(), ctx({ spendableMicro: 1_000_000n * HC })), { ok: true });
});

test("inactive / sale-window / sold-out are rejected in RPC order", () => {
  assert.deepEqual(checkPurchase(item({ active: false }), ctx()), { ok: false, code: "item_inactive" });
  assert.deepEqual(checkPurchase(item({ startsAtMs: NOW + 1000 }), ctx()), { ok: false, code: "not_started" });
  assert.deepEqual(checkPurchase(item({ endsAtMs: NOW - 1000 }), ctx()), { ok: false, code: "ended" });
  assert.deepEqual(checkPurchase(item({ stock: 0 }), ctx()), { ok: false, code: "sold_out" });
});

test("genesis-only requires active genesis", () => {
  assert.deepEqual(checkPurchase(item({ genesisOnly: true }), ctx({ genesisActive: false })), {
    ok: false,
    code: "genesis_only",
  });
  assert.deepEqual(checkPurchase(item({ genesisOnly: true }), ctx({ genesisActive: true })), { ok: true });
});

test("per-wallet limit blocks re-purchase", () => {
  assert.deepEqual(checkPurchase(item({ owned: 1, perWalletLimit: 1 }), ctx()), { ok: false, code: "limit_reached" });
  // limit 2 still allows a second
  assert.deepEqual(checkPurchase(item({ owned: 1, perWalletLimit: 2 }), ctx()), { ok: true });
});

test("button state maps each situation to the right label", () => {
  assert.equal(storeButtonState(item(), ctx()), "buy");
  assert.equal(storeButtonState(item({ owned: 1 }), ctx()), "owned");
  assert.equal(storeButtonState(item({ stock: 0 }), ctx()), "sold_out");
  assert.equal(storeButtonState(item({ genesisOnly: true }), ctx({ genesisActive: false })), "genesis_only");
  assert.equal(storeButtonState(item(), ctx({ spendableMicro: 0n })), "insufficient");
});
