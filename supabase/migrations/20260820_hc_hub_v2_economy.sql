-- ============================================================================
-- Hood Citizens — Hub V2 ECONOMY UPDATE
--   * Rebalance the HC Store prices (much higher vs staking emission).
--   * Retire the Season system's Store item (Season 1 Participant) safely.
--   * Add the HC PIONEER limited badge.
-- ----------------------------------------------------------------------------
-- Run ONCE in the Supabase SQL Editor, AFTER 20260819_hc_hub_v2.sql (which is
-- already applied in production). FULLY IDEMPOTENT and ADDITIVE — it only UPDATES
-- store item pricing/availability and INSERTS one new item. It NEVER:
--   * resets or mutates any HC balance / spendable / lifetime-earned score,
--   * touches hc_store_purchases (existing purchases stay valid — wallets that
--     already bought an item are NOT re-charged and KEEP their unlocks),
--   * touches staking positions, mission claims, achievements, Genesis state,
--     profiles or Discord links,
--   * drops any table or column (the season tables/columns remain, just unused).
--
-- Prices are micro-HC (1 HC = 1,000,000 micro). Staking emission is UNCHANGED at
-- 100,000 HC / Citizen / 24h.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Rebalanced Store prices (server-authoritative; the client never sends them)
-- ----------------------------------------------------------------------------
-- Setting each price to a fixed value is naturally idempotent. Stock and
-- per-wallet limits are intentionally left untouched.
update public.hc_store_items as it
   set price_micro = v.price_micro
  from (values
    ('title_hood_og',           5000000000000::numeric),
    ('title_deep_in_the_hood',  7500000000000::numeric),
    ('title_night_citizen',    10000000000000::numeric),
    ('title_green_hand',       12500000000000::numeric),
    ('title_builder',          20000000000000::numeric),
    ('frame_neon',             15000000000000::numeric),
    ('frame_glitch',           25000000000000::numeric),
    ('frame_void',             40000000000000::numeric),
    ('frame_genesis',          50000000000000::numeric),
    ('badge_early_hood',       20000000000000::numeric)
  ) as v(key, price_micro)
 where it.key = v.key;

-- ----------------------------------------------------------------------------
-- 2. Retire the Season 1 Participant item — the Season system was removed.
-- ----------------------------------------------------------------------------
-- Deactivate only (never delete): listStore() shows active items only and the
-- purchase RPC rejects inactive items, so it can no longer be bought or shown.
-- Historical purchases in hc_store_purchases and their unlocks remain valid.
update public.hc_store_items
   set active = false
 where key = 'badge_season_1';

-- ----------------------------------------------------------------------------
-- 3. Add HC PIONEER — a new limited badge replacing Season 1 Participant.
-- ----------------------------------------------------------------------------
-- Insert if missing. On re-run, update the display/price fields but NEVER reset
-- `stock` (that would refill inventory already sold to buyers). Keep in sync with
-- lib/storeCatalog.ts.
insert into public.hc_store_items
  (key, name, description, item_type, unlock_id, price_micro, category, genesis_only, stock, per_wallet_limit, sort_order)
values
  ('badge_hc_pioneer', 'HC PIONEER', 'Limited early Hood Citizens ecosystem badge.',
   'badge', 'hc_pioneer', 10000000000000::numeric, 'badges', false, 1000, 1, 220)
on conflict (key) do update
  set name         = excluded.name,
      description  = excluded.description,
      item_type    = excluded.item_type,
      unlock_id    = excluded.unlock_id,
      price_micro  = excluded.price_micro,
      category     = excluded.category,
      genesis_only = excluded.genesis_only,
      per_wallet_limit = excluded.per_wallet_limit,
      sort_order   = excluded.sort_order;
-- NOTE: stock intentionally NOT in the update set — a re-run keeps live inventory.

-- ============================================================================
-- Done. Verify (optional):
--   select key, name, price_micro, active, stock from public.hc_store_items
--    order by sort_order;
-- ============================================================================
