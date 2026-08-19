import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STORE_CATALOG,
  ACTIVE_STORE_CATALOG,
  storeItem,
  priceMicro,
  MICRO_PER_HC,
} from "../lib/storeCatalog.ts";

/** Expected WHOLE-HC prices for every active item (must match the migration). */
const EXPECTED_PRICE_HC: Record<string, number> = {
  title_hood_og: 5_000_000,
  title_deep_in_the_hood: 7_500_000,
  title_night_citizen: 10_000_000,
  title_green_hand: 12_500_000,
  title_builder: 20_000_000,
  frame_neon: 15_000_000,
  frame_glitch: 25_000_000,
  frame_void: 40_000_000,
  frame_genesis: 50_000_000,
  badge_early_hood: 20_000_000,
  badge_hc_pioneer: 10_000_000,
};

test("every active item has the rebalanced price (micro = HC * 1,000,000)", () => {
  for (const [key, hc] of Object.entries(EXPECTED_PRICE_HC)) {
    const item = storeItem(key);
    assert.ok(item, `missing catalog item ${key}`);
    assert.equal(item!.priceHc, hc, `wrong priceHc for ${key}`);
    assert.equal(priceMicro(item!), BigInt(hc) * MICRO_PER_HC, `wrong micro for ${key}`);
  }
});

test("HC PIONEER exists: limited badge, 10,000,000 HC, stock 1000", () => {
  const p = storeItem("badge_hc_pioneer");
  assert.ok(p);
  assert.equal(p!.name, "HC PIONEER");
  assert.equal(p!.itemType, "badge");
  assert.equal(p!.priceHc, 10_000_000);
  assert.equal(p!.stock, 1000);
  assert.equal(p!.active, true);
  assert.equal(p!.description, "Limited early Hood Citizens ecosystem badge.");
});

test("SEASON 1 PARTICIPANT is retired: present but INACTIVE (never offered)", () => {
  const s = storeItem("badge_season_1");
  assert.ok(s, "season badge row should still exist (historical purchases stay valid)");
  assert.equal(s!.active, false);
  // It never appears in the offered set.
  assert.ok(!ACTIVE_STORE_CATALOG.some((i) => i.key === "badge_season_1"));
  assert.ok(!ACTIVE_STORE_CATALOG.some((i) => i.unlockId === "season_1"));
});

test("no ACTIVE item references anything season-related", () => {
  for (const i of ACTIVE_STORE_CATALOG) {
    assert.ok(!/season/i.test(i.key), `active item ${i.key} mentions season`);
    assert.ok(!/season/i.test(i.name), `active item ${i.name} mentions season`);
    assert.ok(!/season/i.test(i.unlockId), `active unlock ${i.unlockId} mentions season`);
  }
});

test("GENESIS frame is the only Genesis-only item and stays at 50,000,000 HC", () => {
  const genesisOnly = ACTIVE_STORE_CATALOG.filter((i) => i.genesisOnly);
  assert.deepEqual(genesisOnly.map((i) => i.key), ["frame_genesis"]);
  assert.equal(storeItem("frame_genesis")!.priceHc, 50_000_000);
});

test("catalog keys are unique", () => {
  const keys = STORE_CATALOG.map((i) => i.key);
  assert.equal(new Set(keys).size, keys.length);
});
