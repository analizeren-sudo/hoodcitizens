-- ============================================================================
-- Hood Citizens — Hub V2: economy ledger, missions V2, achievements, HC Store,
-- seasons, profile cosmetics.
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. FULLY IDEMPOTENT and ADDITIVE — safe to
-- run against production. It NEVER drops/wipes a table, never resets points, and
-- never mutates existing balances, staking positions, mission claims, Genesis
-- state, profiles or Discord links.
--
-- Design (see PR notes):
--   * hc_points_adjustments IS the point ledger. V2 extends it with tx_type /
--     reference / metadata instead of adding a redundant table. A wallet's:
--       - SPENDABLE balance = live staking micro + SUM(amount_micro)         [signed]
--       - LIFETIME EARNED   = live staking micro + SUM(amount_micro) over
--                             EARNING types only (excludes STORE_PURCHASE)
--     so spending in the Store lowers the spendable balance but NEVER the
--     earned/leaderboard score.
--   * All point mutations remain service-role-only, atomic, single-source-priced
--     (the client never supplies amounts, prices, item ids or eligibility).
--
-- Accounting stays integer micro-HC (1 HC = 1,000,000 micro).
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. LEDGER — extend hc_points_adjustments into the full transaction ledger
-- ============================================================================
-- tx_type classifies every non-continuous balance change. Legacy rows (all of
-- which are mission rewards) are backfilled to MISSION_REWARD. amount_micro is
-- the SIGNED delta (credits > 0, Store debits < 0).
alter table public.hc_points_adjustments
  add column if not exists tx_type   text,
  add column if not exists reference text,
  add column if not exists metadata  jsonb not null default '{}'::jsonb;

-- Backfill legacy rows deterministically: every existing adjustment was a
-- mission reward (reason 'mission:<key>'). Do this BEFORE adding the NOT NULL /
-- CHECK so historical data is classified correctly and nothing is lost.
update public.hc_points_adjustments
   set tx_type = case
                   when reason like 'mission:%' then 'MISSION_REWARD'
                   when amount_micro < 0        then 'STORE_PURCHASE'
                   else 'ADMIN_ADJUSTMENT'
                 end,
       reference = coalesce(reference, split_part(reason, ':', 2))
 where tx_type is null;

alter table public.hc_points_adjustments
  alter column tx_type set default 'ADMIN_ADJUSTMENT';
update public.hc_points_adjustments set tx_type = 'ADMIN_ADJUSTMENT' where tx_type is null;
alter table public.hc_points_adjustments
  alter column tx_type set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'hc_points_adjustments_tx_type_chk'
  ) then
    alter table public.hc_points_adjustments
      add constraint hc_points_adjustments_tx_type_chk
      check (tx_type in ('MISSION_REWARD','STORE_PURCHASE','ADMIN_ADJUSTMENT',
                         'ACHIEVEMENT_REWARD','SEASON_REWARD'));
  end if;
end$$;

create index if not exists hc_points_adjustments_wallet_created_idx
  on public.hc_points_adjustments (wallet, created_at desc);
create index if not exists hc_points_adjustments_type_idx
  on public.hc_points_adjustments (tx_type);

-- ============================================================================
-- 2. MISSIONS V2 — add category, keep every existing mission + claim intact
-- ============================================================================
alter table public.hc_missions
  add column if not exists category text not null default 'early';

-- Tag the six V1 missions as the "early" group (idempotent, no reward change).
update public.hc_missions
   set category = 'early'
 where key in ('welcome_to_the_hood','holder','collector','staker','deep_in_the_hood','genesis')
   and category = 'early';

-- Seed NEW, non-overlapping V2 missions (idempotent by key). Rewards are ONE-TIME
-- bonuses kept small vs the 100,000 HC/Citizen/day staking baseline. Keep in sync
-- with lib/missionsCriteria.ts V2_MISSIONS.
insert into public.hc_missions (key, title, description, criteria, reward_micro, category, sort_order) values
  ('discord_connected', 'Discord Connected', 'Link your Discord account in Profile.',
     '{"kind":"discord_linked"}'::jsonb,                     25000000000::numeric, 'starter',  110),
  ('collector_ii',      'Collector II',      'Own at least 5 Hood Citizens.',
     '{"kind":"own_count","min":5}'::jsonb,                 100000000000::numeric, 'collector',210),
  ('collector_iii',     'Collector III',     'Own at least 10 Hood Citizens.',
     '{"kind":"own_count","min":10}'::jsonb,               250000000000::numeric, 'collector',220),
  ('stake_7_days',      'Stake 7 Days',      'Keep at least one Citizen continuously staked for 7 days.',
     '{"kind":"stake_duration_days","days":7}'::jsonb,     150000000000::numeric, 'staking',  310),
  ('stake_30_days',     'Stake 30 Days',     'Keep at least one Citizen continuously staked for 30 days.',
     '{"kind":"stake_duration_days","days":30}'::jsonb,    500000000000::numeric, 'staking',  320),
  ('stake_90_days',     'Stake 90 Days',     'Keep at least one Citizen continuously staked for 90 days.',
     '{"kind":"stake_duration_days","days":90}'::jsonb,   1500000000000::numeric, 'staking',  330)
on conflict (key) do update
  set title        = excluded.title,
      description  = excluded.description,
      criteria     = excluded.criteria,
      reward_micro = excluded.reward_micro,
      category     = excluded.category,
      sort_order   = excluded.sort_order;

-- ============================================================================
-- 3. MISSION CLAIM RPC — now stamps tx_type + reference on the ledger row
-- ============================================================================
create or replace function public.hc_claim_mission(
  p_wallet      text,
  p_mission_key text,
  p_now         timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
  v_mid    uuid;
  v_reward numeric;
  v_active boolean;
begin
  select id, reward_micro, active into v_mid, v_reward, v_active
    from public.hc_missions where key = p_mission_key;

  if v_mid is null or not coalesce(v_active, false) then
    return jsonb_build_object('success', false, 'code', 'mission_unavailable');
  end if;

  insert into public.hc_mission_claims (wallet, mission_id, reward_micro, claimed_at)
  values (v_wallet, v_mid, v_reward, p_now)
  on conflict (wallet, mission_id) do nothing;

  if not found then
    return jsonb_build_object('success', false, 'code', 'already_claimed');
  end if;

  insert into public.hc_points_adjustments
    (wallet, amount_micro, reason, mission_id, tx_type, reference)
  values
    (v_wallet, v_reward, 'mission:' || p_mission_key, v_mid, 'MISSION_REWARD', p_mission_key);

  return jsonb_build_object('success', true, 'mission_key', p_mission_key, 'reward_micro', v_reward::text);
end;
$$;
revoke execute on function public.hc_claim_mission(text, text, timestamptz) from public;
grant  execute on function public.hc_claim_mission(text, text, timestamptz) to service_role;

-- ============================================================================
-- 4. SEASONS
-- ============================================================================
-- Lifetime HC is permanent (never reset). A season scopes an EARNED-in-window
-- score for the leaderboard. Exactly one row is is_current at a time.
create table if not exists public.hc_seasons (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null,
  status      text not null default 'active' check (status in ('draft','active','ended')),
  is_current  boolean not null default false,
  starts_at   timestamptz,
  ends_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists hc_seasons_one_current
  on public.hc_seasons ((true)) where is_current;

-- Seed Season 1. starts_at defaults to the migration run time (a defensible,
-- non-arbitrary boundary = "Season 1 begins at deploy"); ends_at is open. Admin
-- may adjust starts_at/ends_at/status later — see the PR "manual steps" note.
insert into public.hc_seasons (slug, name, status, is_current, starts_at, ends_at)
values ('season-1', 'Season 1', 'active', true, now(), null)
on conflict (slug) do nothing;

-- ============================================================================
-- 5. ACHIEVEMENTS (permanent reputation badges — never consumable, no HC)
-- ============================================================================
create table if not exists public.hc_achievements (
  key         text primary key,
  title       text not null,
  description text not null default '',
  icon        text not null default 'medal',
  sort_order  integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.hc_wallet_achievements (
  id              uuid primary key default gen_random_uuid(),
  wallet          text not null,
  achievement_key text not null references public.hc_achievements(key) on delete cascade,
  earned_at       timestamptz not null default now(),
  unique (wallet, achievement_key)
);
create index if not exists hc_wallet_achievements_wallet_idx
  on public.hc_wallet_achievements (wallet);
create index if not exists hc_wallet_achievements_key_idx
  on public.hc_wallet_achievements (achievement_key);

insert into public.hc_achievements (key, title, description, icon, sort_order) values
  ('og_minter',      'OG Minter',       'Minted an original Hood Citizen from the Genesis cohort.', 'crown',   10),
  ('genesis_citizen','Genesis Citizen', 'Holds active Genesis Citizen status.',                      'star',    20),
  ('first_stake',    'First Stake',     'Staked your first Hood Citizen.',                           'anchor',  30),
  ('staker_7d',      '7 Day Staker',    'Kept a Citizen staked for 7 continuous days.',              'flame',   40),
  ('staker_30d',     '30 Day Staker',   'Kept a Citizen staked for 30 continuous days.',             'flame',   50),
  ('staker_90d',     '90 Day Staker',   'Kept a Citizen staked for 90 continuous days.',             'flame',   60),
  ('collector_3',    'Collector 3+',    'Held at least 3 Hood Citizens at once.',                    'layers',  70),
  ('whale_10',       'Whale 10+',       'Held at least 10 Hood Citizens at once.',                   'gem',     80),
  ('hc_1m',          '1M HC Club',      'Earned 1,000,000 lifetime HC Points.',                      'coins',   90),
  ('hc_10m',         '10M HC Club',     'Earned 10,000,000 lifetime HC Points.',                     'coins',  100),
  ('hc_50m',         '50M HC Club',     'Earned 50,000,000 lifetime HC Points.',                     'coins',  110),
  ('hc_100m',        '100M HC Club',    'Earned 100,000,000 lifetime HC Points.',                    'coins',  120),
  ('early_discord',  'Early Discord',   'Linked Discord during the early window.',                   'bolt',   130)
on conflict (key) do update
  set title = excluded.title, description = excluded.description,
      icon = excluded.icon, sort_order = excluded.sort_order;

-- ============================================================================
-- 6. HC STORE
-- ============================================================================
create table if not exists public.hc_store_items (
  id               uuid primary key default gen_random_uuid(),
  key              text not null unique,
  name             text not null,
  description      text not null default '',
  item_type        text not null check (item_type in ('title','frame','badge')),
  unlock_id        text not null,          -- predefined cosmetic id (see lib/cosmetics.ts)
  price_micro      numeric(78,0) not null check (price_micro >= 0),
  image            text,
  active           boolean not null default true,
  stock            integer check (stock is null or stock >= 0),  -- null = unlimited
  per_wallet_limit integer not null default 1 check (per_wallet_limit >= 1),
  genesis_only     boolean not null default false,
  starts_at        timestamptz,
  ends_at          timestamptz,
  category         text not null default 'cosmetics',
  sort_order       integer not null default 0,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.hc_store_purchases (
  id           uuid primary key default gen_random_uuid(),
  wallet       text not null,
  item_id      uuid not null references public.hc_store_items(id) on delete cascade,
  item_key     text not null,
  price_micro  numeric(78,0) not null check (price_micro >= 0),
  created_at   timestamptz not null default now()
);
create index if not exists hc_store_purchases_wallet_idx  on public.hc_store_purchases (wallet);
create index if not exists hc_store_purchases_item_idx    on public.hc_store_purchases (item_id);
create index if not exists hc_store_purchases_wallet_item_idx
  on public.hc_store_purchases (wallet, item_id);

-- Cosmetics/badges a wallet has unlocked (via Store purchase or future grants).
create table if not exists public.hc_profile_unlocks (
  id           uuid primary key default gen_random_uuid(),
  wallet       text not null,
  unlock_type  text not null check (unlock_type in ('title','frame','badge')),
  unlock_id    text not null,
  source       text not null default 'store',
  created_at   timestamptz not null default now(),
  unique (wallet, unlock_type, unlock_id)
);
create index if not exists hc_profile_unlocks_wallet_idx on public.hc_profile_unlocks (wallet);

-- Active cosmetic selections live on the profile (validated against unlocks).
alter table public.hc_profiles
  add column if not exists active_title text,
  add column if not exists active_frame text;

drop trigger if exists hc_store_items_set_updated_at on public.hc_store_items;
create trigger hc_store_items_set_updated_at
  before update on public.hc_store_items
  for each row execute function public.hc_set_updated_at();

drop trigger if exists hc_seasons_set_updated_at on public.hc_seasons;
create trigger hc_seasons_set_updated_at
  before update on public.hc_seasons
  for each row execute function public.hc_set_updated_at();

-- Seed initial Store products (idempotent). Prices in micro-HC. Titles/frames
-- are cosmetic unlocks with predefined ids; one badge is genesis-only.
insert into public.hc_store_items
  (key, name, description, item_type, unlock_id, price_micro, category, genesis_only, stock, per_wallet_limit, sort_order) values
  ('title_hood_og',          'HOOD OG',           'Unlock the HOOD OG profile title.',            'title', 'hood_og',           1000000000000::numeric, 'cosmetics', false, null, 1, 10),
  ('title_deep_in_the_hood', 'DEEP IN THE HOOD',  'Unlock the DEEP IN THE HOOD profile title.',   'title', 'deep_in_the_hood',  1000000000000::numeric, 'cosmetics', false, null, 1, 20),
  ('title_night_citizen',    'NIGHT CITIZEN',     'Unlock the NIGHT CITIZEN profile title.',      'title', 'night_citizen',     1000000000000::numeric, 'cosmetics', false, null, 1, 30),
  ('title_green_hand',       'GREEN HAND',        'Unlock the GREEN HAND profile title.',         'title', 'green_hand',        1000000000000::numeric, 'cosmetics', false, null, 1, 40),
  ('title_builder',          'BUILDER',           'Unlock the BUILDER profile title.',            'title', 'builder',           1500000000000::numeric, 'cosmetics', false, null, 1, 50),
  ('frame_neon',             'NEON Frame',        'A neon profile frame.',                        'frame', 'neon',              1500000000000::numeric, 'cosmetics', false, null, 1, 110),
  ('frame_glitch',           'GLITCH Frame',      'A glitch profile frame.',                      'frame', 'glitch',            2000000000000::numeric, 'cosmetics', false, null, 1, 120),
  ('frame_void',             'VOID Frame',        'A void profile frame.',                        'frame', 'void',              2500000000000::numeric, 'cosmetics', false, null, 1, 130),
  ('frame_genesis',          'GENESIS Frame',     'Genesis-only profile frame.',                  'frame', 'genesis',           3000000000000::numeric, 'cosmetics', true,  null, 1, 140),
  ('badge_season_1',         'SEASON 1 PARTICIPANT','Limited Season 1 participant badge.',        'badge', 'season_1',           500000000000::numeric, 'badges',    false, 1000, 1, 210),
  ('badge_early_hood',       'EARLY HOOD',        'Limited Early Hood badge.',                    'badge', 'early_hood',         750000000000::numeric, 'badges',    false,  500, 1, 220)
on conflict (key) do update
  set name = excluded.name, description = excluded.description, item_type = excluded.item_type,
      unlock_id = excluded.unlock_id, price_micro = excluded.price_micro, category = excluded.category,
      genesis_only = excluded.genesis_only, per_wallet_limit = excluded.per_wallet_limit,
      sort_order = excluded.sort_order;
-- NOTE: stock is intentionally NOT overwritten on re-run (would reset remaining
-- inventory). New rows get the seeded stock; existing rows keep their live stock.

-- ============================================================================
-- 7. STORE PURCHASE RPC — atomic, per-wallet-serialized, server-priced
-- ============================================================================
-- Prevents double-spend and duplicate limited purchases: it (1) locks the
-- wallet's profile row to serialize the wallet's purchases, (2) settles the
-- wallet's active staking positions so the banked balance reflects live accrual,
-- (3) validates active/window/genesis/limit/stock/balance, (4) decrements stock
-- with a guarded UPDATE, then (5) records the purchase, (6) writes the negative
-- ledger row and (7) grants the unlock — all in ONE transaction. The reward,
-- price, item and eligibility are read from the DB, never the caller.
create or replace function public.hc_store_purchase(
  p_wallet         text,
  p_item_key       text,
  p_contract       text,
  p_now            timestamptz,
  p_micro_per_day  numeric,
  p_genesis_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet    text := lower(p_wallet);
  v_contract  text := lower(p_contract);
  v_item      public.hc_store_items%rowtype;
  v_found     boolean;
  v_count     integer;
  v_staking   numeric;
  v_adjust    numeric;
  v_spendable numeric;
  v_pos       record;
begin
  -- (1) Per-wallet serialization.
  insert into public.hc_profiles (wallet) values (v_wallet) on conflict (wallet) do nothing;
  perform 1 from public.hc_profiles where wallet = v_wallet for update;

  -- Load + lock the item.
  select * into v_item from public.hc_store_items where key = p_item_key for update;
  v_found := found;
  if not v_found then
    return jsonb_build_object('success', false, 'code', 'item_not_found');
  end if;
  if not v_item.active then
    return jsonb_build_object('success', false, 'code', 'item_inactive');
  end if;
  if v_item.starts_at is not null and p_now < v_item.starts_at then
    return jsonb_build_object('success', false, 'code', 'not_started');
  end if;
  if v_item.ends_at is not null and p_now > v_item.ends_at then
    return jsonb_build_object('success', false, 'code', 'ended');
  end if;
  if v_item.genesis_only and not coalesce(p_genesis_active, false) then
    return jsonb_build_object('success', false, 'code', 'genesis_only');
  end if;

  -- Per-wallet purchase limit.
  select count(*) into v_count from public.hc_store_purchases
   where wallet = v_wallet and item_id = v_item.id;
  if v_count >= v_item.per_wallet_limit then
    return jsonb_build_object('success', false, 'code', 'limit_reached');
  end if;

  -- Early stock check (final guarded decrement happens below).
  if v_item.stock is not null and v_item.stock <= 0 then
    return jsonb_build_object('success', false, 'code', 'sold_out');
  end if;

  -- (2) Settle the wallet's active positions so settled_micro reflects accrual.
  for v_pos in
    select id from public.hc_staking_positions
     where wallet = v_wallet and contract = v_contract and status = 'active'
     for update
  loop
    perform public.hc_settle_position(v_pos.id, p_now, p_micro_per_day);
  end loop;

  -- (3) Spendable = banked staking (all positions) + all signed adjustments.
  select coalesce(sum(settled_micro), 0) into v_staking
    from public.hc_staking_positions
   where wallet = v_wallet and contract = v_contract;
  select coalesce(sum(amount_micro), 0) into v_adjust
    from public.hc_points_adjustments where wallet = v_wallet;
  v_spendable := v_staking + v_adjust;

  if v_spendable < v_item.price_micro then
    return jsonb_build_object('success', false, 'code', 'insufficient_balance');
  end if;

  -- (4) Guarded stock decrement (prevents oversell under concurrency).
  if v_item.stock is not null then
    update public.hc_store_items set stock = stock - 1
     where id = v_item.id and stock > 0;
    if not found then
      return jsonb_build_object('success', false, 'code', 'sold_out');
    end if;
  end if;

  -- (5) Purchase record.
  insert into public.hc_store_purchases (wallet, item_id, item_key, price_micro)
  values (v_wallet, v_item.id, v_item.key, v_item.price_micro);

  -- (6) Ledger debit (negative, non-earning type → never lowers earned score).
  insert into public.hc_points_adjustments
    (wallet, amount_micro, reason, tx_type, reference, metadata)
  values
    (v_wallet, -v_item.price_micro, 'store:' || v_item.key, 'STORE_PURCHASE', v_item.key,
     jsonb_build_object('item_type', v_item.item_type, 'unlock_id', v_item.unlock_id));

  -- (7) Grant the unlock (idempotent).
  insert into public.hc_profile_unlocks (wallet, unlock_type, unlock_id, source)
  values (v_wallet, v_item.item_type, v_item.unlock_id, 'store')
  on conflict (wallet, unlock_type, unlock_id) do nothing;

  return jsonb_build_object(
    'success', true,
    'spendable_micro', (v_spendable - v_item.price_micro)::text,
    'price_micro', v_item.price_micro::text,
    'item_type', v_item.item_type,
    'unlock_id', v_item.unlock_id
  );
end;
$$;
revoke execute on function public.hc_store_purchase(text, text, text, timestamptz, numeric, boolean) from public;
grant  execute on function public.hc_store_purchase(text, text, text, timestamptz, numeric, boolean) to service_role;

-- ============================================================================
-- 8. COSMETIC SELECTION RPC — set the active title/frame, validated vs unlocks
-- ============================================================================
create or replace function public.hc_set_cosmetic(
  p_wallet text,
  p_type   text,
  p_id     text,
  p_now    timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
  v_owned  boolean;
begin
  if p_type not in ('title','frame') then
    return jsonb_build_object('success', false, 'code', 'invalid_type');
  end if;

  insert into public.hc_profiles (wallet) values (v_wallet) on conflict (wallet) do nothing;

  -- Clearing the selection (p_id null/empty) is always allowed.
  if coalesce(btrim(p_id), '') <> '' then
    select exists (
      select 1 from public.hc_profile_unlocks
       where wallet = v_wallet and unlock_type = p_type and unlock_id = p_id
    ) into v_owned;
    if not v_owned then
      return jsonb_build_object('success', false, 'code', 'not_unlocked');
    end if;
  end if;

  if p_type = 'title' then
    update public.hc_profiles set active_title = nullif(btrim(coalesce(p_id,'')), '') where wallet = v_wallet;
  else
    update public.hc_profiles set active_frame = nullif(btrim(coalesce(p_id,'')), '') where wallet = v_wallet;
  end if;

  return jsonb_build_object('success', true);
end;
$$;
revoke execute on function public.hc_set_cosmetic(text, text, text, timestamptz) from public;
grant  execute on function public.hc_set_cosmetic(text, text, text, timestamptz) to service_role;

-- ============================================================================
-- 9. LEADERBOARD — add season columns + refresh the writer RPC
-- ============================================================================
alter table public.hc_leaderboard_entries
  add column if not exists season_points_micro numeric(78,0) not null default 0,
  add column if not exists season_rank          integer;
create index if not exists hc_lb_entries_snapshot_season_rank_idx
  on public.hc_leaderboard_entries (snapshot_id, season_rank);

alter table public.hc_leaderboard_snapshots
  add column if not exists season_slug text;

create or replace function public.hc_leaderboard_write_entries(
  p_snapshot_id uuid,
  p_entries     jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_n      integer;
begin
  select status into v_status from public.hc_leaderboard_snapshots where id = p_snapshot_id;
  if v_status is distinct from 'building' then
    return jsonb_build_object('success', false, 'code', 'snapshot_not_building');
  end if;

  insert into public.hc_leaderboard_entries
    (snapshot_id, rank, wallet, points_micro, staked_count, is_genesis, x_username, first_staked_at,
     season_points_micro, season_rank)
  select
    p_snapshot_id,
    (e->>'rank')::integer,
    lower(e->>'wallet'),
    coalesce((e->>'points_micro')::numeric, 0),
    coalesce((e->>'staked_count')::integer, 0),
    coalesce((e->>'is_genesis')::boolean, false),
    nullif(e->>'x_username',''),
    nullif(e->>'first_staked_at','')::timestamptz,
    coalesce((e->>'season_points_micro')::numeric, 0),
    nullif(e->>'season_rank','')::integer
  from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) as e;

  get diagnostics v_n = row_count;
  return jsonb_build_object('success', true, 'written', v_n);
end;
$$;
revoke execute on function public.hc_leaderboard_write_entries(uuid, jsonb) from public;
grant  execute on function public.hc_leaderboard_write_entries(uuid, jsonb) to service_role;

-- ============================================================================
-- 10. RLS — deny all to anon/authenticated (service role bypasses RLS)
-- ============================================================================
alter table public.hc_seasons             enable row level security;
alter table public.hc_achievements         enable row level security;
alter table public.hc_wallet_achievements  enable row level security;
alter table public.hc_store_items          enable row level security;
alter table public.hc_store_purchases      enable row level security;
alter table public.hc_profile_unlocks      enable row level security;

revoke all on public.hc_seasons            from anon, authenticated;
revoke all on public.hc_achievements        from anon, authenticated;
revoke all on public.hc_wallet_achievements from anon, authenticated;
revoke all on public.hc_store_items         from anon, authenticated;
revoke all on public.hc_store_purchases     from anon, authenticated;
revoke all on public.hc_profile_unlocks     from anon, authenticated;

-- ============================================================================
-- Done. The Next.js server layer (service role) reads these tables and calls
-- hc_store_purchase / hc_set_cosmetic / hc_claim_mission / the leaderboard RPCs.
-- ============================================================================
