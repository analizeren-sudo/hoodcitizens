/**
 * Canonical HC Store catalog — PURE, framework-free, the single source of truth
 * for item keys / prices / stock / eligibility. Zero I/O.
 *
 * The authoritative runtime values live in the DB (seeded + updated by the
 * migrations); this catalog MUST stay in sync with the latest store migration
 * (currently supabase/migrations/20260820_hc_hub_v2_economy.sql). It is used to
 * unit-test the economy (prices, HC Pioneer, the disabled Season 1 item) without
 * a database, mirroring how lib/missionsCriteria.ts mirrors the missions seed.
 *
 * Prices are intentionally large relative to the 100,000 HC / Citizen / day
 * staking baseline — the Store is the primary HC sink.
 */

export const MICRO_PER_HC = 1_000_000n;

export type StoreItemType = "title" | "frame" | "badge";

export type StoreCatalogItem = {
  key: string;
  name: string;
  description: string;
  itemType: StoreItemType;
  unlockId: string;
  /** Price in WHOLE HC (micro = priceHc * 1,000,000). */
  priceHc: number;
  category: "cosmetics" | "badges";
  genesisOnly: boolean;
  /** null = unlimited stock. */
  stock: number | null;
  perWalletLimit: number;
  /** Inactive items are hidden from the Store and cannot be purchased. */
  active: boolean;
  sortOrder: number;
};

/** Whole-HC price → integer micro-HC (BigInt-exact). */
export function priceMicro(item: StoreCatalogItem): bigint {
  return BigInt(item.priceHc) * MICRO_PER_HC;
}

/** The full catalog, including the retired (inactive) Season 1 item. */
export const STORE_CATALOG: StoreCatalogItem[] = [
  // Titles (cosmetics, unlimited, one per wallet)
  { key: "title_hood_og", name: "HOOD OG", description: "Unlock the HOOD OG profile title.",
    itemType: "title", unlockId: "hood_og", priceHc: 5_000_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 10 },
  { key: "title_deep_in_the_hood", name: "DEEP IN THE HOOD", description: "Unlock the DEEP IN THE HOOD profile title.",
    itemType: "title", unlockId: "deep_in_the_hood", priceHc: 7_500_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 20 },
  { key: "title_night_citizen", name: "NIGHT CITIZEN", description: "Unlock the NIGHT CITIZEN profile title.",
    itemType: "title", unlockId: "night_citizen", priceHc: 10_000_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 30 },
  { key: "title_green_hand", name: "GREEN HAND", description: "Unlock the GREEN HAND profile title.",
    itemType: "title", unlockId: "green_hand", priceHc: 12_500_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 40 },
  { key: "title_builder", name: "BUILDER", description: "Unlock the BUILDER profile title.",
    itemType: "title", unlockId: "builder", priceHc: 20_000_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 50 },

  // Frames (cosmetics; Genesis frame is Genesis-only)
  { key: "frame_neon", name: "NEON Frame", description: "A neon profile frame.",
    itemType: "frame", unlockId: "neon", priceHc: 15_000_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 110 },
  { key: "frame_glitch", name: "GLITCH Frame", description: "A glitch profile frame.",
    itemType: "frame", unlockId: "glitch", priceHc: 25_000_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 120 },
  { key: "frame_void", name: "VOID Frame", description: "A void profile frame.",
    itemType: "frame", unlockId: "void", priceHc: 40_000_000, category: "cosmetics", genesisOnly: false, stock: null, perWalletLimit: 1, active: true, sortOrder: 130 },
  { key: "frame_genesis", name: "GENESIS Frame", description: "Genesis-only profile frame.",
    itemType: "frame", unlockId: "genesis", priceHc: 50_000_000, category: "cosmetics", genesisOnly: true, stock: null, perWalletLimit: 1, active: true, sortOrder: 140 },

  // Limited badges
  { key: "badge_early_hood", name: "EARLY HOOD", description: "Limited Early Hood badge.",
    itemType: "badge", unlockId: "early_hood", priceHc: 20_000_000, category: "badges", genesisOnly: false, stock: 500, perWalletLimit: 1, active: true, sortOrder: 210 },
  { key: "badge_hc_pioneer", name: "HC PIONEER", description: "Limited early Hood Citizens ecosystem badge.",
    itemType: "badge", unlockId: "hc_pioneer", priceHc: 10_000_000, category: "badges", genesisOnly: false, stock: 1000, perWalletLimit: 1, active: true, sortOrder: 220 },

  // Retired — the Season system was removed. Kept INACTIVE so historical
  // purchases stay valid, but it can never be bought or shown again.
  { key: "badge_season_1", name: "SEASON 1 PARTICIPANT", description: "Retired badge.",
    itemType: "badge", unlockId: "season_1", priceHc: 500_000, category: "badges", genesisOnly: false, stock: 1000, perWalletLimit: 1, active: false, sortOrder: 230 },
];

/** Items the Store actually offers (active only), by sort order. */
export const ACTIVE_STORE_CATALOG: StoreCatalogItem[] = STORE_CATALOG
  .filter((i) => i.active)
  .sort((a, b) => a.sortOrder - b.sortOrder);

/** Look up a catalog item by key. */
export function storeItem(key: string): StoreCatalogItem | undefined {
  return STORE_CATALOG.find((i) => i.key === key);
}
