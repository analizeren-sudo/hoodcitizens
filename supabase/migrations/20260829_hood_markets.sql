-- ============================================================================
-- HOOD MARKETS — fantasy RWA competition on HC Points.
-- ----------------------------------------------------------------------------
-- Run ONCE in the Supabase SQL Editor, AFTER 20260820_hc_hub_v2_economy.sql.
-- FULLY IDEMPOTENT and ADDITIVE — it never drops a table, never resets a
-- balance, and never mutates staking, missions, store, Genesis, profiles or
-- Discord state. All HC Points accounting stays integer micro-HC (1 HC =
-- 1,000,000 micro) and every point mutation is service-role-only, atomic and
-- single-source-priced (the client never supplies amounts, prices, scores,
-- winners, participant counts or timestamps).
--
-- MODEL
--   hc_market_competitions   one row per competition (state machine + pool cfg)
--   hc_market_assets         eligible RWA assets per competition (verified token)
--   hc_market_price_snapshots  server-recorded Chainlink snapshots (start/final)
--   hc_market_portfolios     one locked portfolio per wallet per competition
--   hc_market_portfolio_assets   the 3 picks + which is the Conviction Pick
--   hc_market_burns          audit trail of the 20% burn (non-user destination)
--   hc_points_adjustments    THE ledger — entry debit / reward / refund rows
--
-- STATE FLOW
--   DRAFT → REGISTRATION → CONFIRMED/LIVE → FINALIZING → FINALIZED
--   REGISTRATION → CANCELLED → REFUNDING → REFUNDED   (below the 10-entry min)
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. LEDGER — allow the Hood Markets tx types on hc_points_adjustments.
-- ----------------------------------------------------------------------------
-- amount_micro is the SIGNED delta: MARKET_ENTRY < 0 (fee spend), MARKET_REWARD
-- > 0 (prize won), MARKET_REFUND > 0 (cancelled-entry reversal). MARKET_ENTRY /
-- MARKET_REFUND are classified NON-EARNING in the app (lib/earnedScore.ts) so a
-- market entry or its refund never changes the lifetime-earned leaderboard.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'hc_points_adjustments_tx_type_chk') then
    alter table public.hc_points_adjustments drop constraint hc_points_adjustments_tx_type_chk;
  end if;
  alter table public.hc_points_adjustments
    add constraint hc_points_adjustments_tx_type_chk
    check (tx_type in ('MISSION_REWARD','STORE_PURCHASE','ADMIN_ADJUSTMENT',
                       'ACHIEVEMENT_REWARD','SEASON_REWARD',
                       'MARKET_ENTRY','MARKET_REWARD','MARKET_REFUND'));
end$$;

-- ----------------------------------------------------------------------------
-- 1. COMPETITIONS
-- ----------------------------------------------------------------------------
create table if not exists public.hc_market_competitions (
  id                     uuid primary key default gen_random_uuid(),
  slug                   text not null unique,
  name                   text not null,
  status                 text not null default 'draft'
                           check (status in ('draft','registration','confirmed','live',
                                             'finalizing','finalized','cancelled',
                                             'refunding','refunded')),
  registration_opens_at  timestamptz not null,
  starts_at              timestamptz not null,   -- registration close = start = snapshot
  ends_at                timestamptz not null,
  entry_fee_micro        numeric(78,0) not null check (entry_fee_micro >= 0),
  min_participants       integer not null default 10 check (min_participants >= 0),
  asset_count            integer not null default 3 check (asset_count >= 1),
  conviction_count       integer not null default 1 check (conviction_count >= 1),
  prize_pool_bps         integer not null default 8000 check (prize_pool_bps between 0 and 10000),
  burn_bps               integer not null default 2000 check (burn_bps between 0 and 10000),
  rank_bps               jsonb  not null default '[3000,2000,1500,1000,800,600,400,300,250,150]'::jsonb,
  -- finalization / accounting (all set server-side, once)
  snapshot_taken_at      timestamptz,
  confirmed_at           timestamptz,
  cancelled_at           timestamptz,
  finalized_at           timestamptz,
  final_participants     integer,
  final_entry_pool_micro numeric(78,0),
  final_prize_pool_micro numeric(78,0),
  final_burn_micro       numeric(78,0),
  burn_status            text not null default 'none'   check (burn_status   in ('none','burned')),
  reward_status          text not null default 'none'   check (reward_status in ('none','distributed')),
  refund_status          text not null default 'none'   check (refund_status in ('none','refunded')),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint hc_market_bps_sum check (prize_pool_bps + burn_bps = 10000)
);

-- ----------------------------------------------------------------------------
-- 2. ELIGIBLE ASSETS (per competition)
-- ----------------------------------------------------------------------------
create table if not exists public.hc_market_assets (
  id             uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.hc_market_competitions(id) on delete cascade,
  ticker         text not null,
  name           text not null,
  token_address  text not null,
  feed_address   text,               -- verified Chainlink feed, pinned at snapshot
  sort_order     integer not null default 0,
  excluded       boolean not null default false,  -- set if feed unverified at snapshot
  created_at     timestamptz not null default now(),
  unique (competition_id, ticker)
);
create index if not exists hc_market_assets_comp_idx on public.hc_market_assets (competition_id);

-- ----------------------------------------------------------------------------
-- 3. PRICE SNAPSHOTS (server-recorded; the official shared baseline + final)
-- ----------------------------------------------------------------------------
create table if not exists public.hc_market_price_snapshots (
  id              uuid primary key default gen_random_uuid(),
  competition_id  uuid not null references public.hc_market_competitions(id) on delete cascade,
  ticker          text not null,
  kind            text not null check (kind in ('start','final')),
  price_raw       numeric(78,0) not null,   -- Chainlink answer (integer, `decimals` places)
  decimals        integer not null,
  feed_address    text not null,
  round_id        text,
  source          text not null default 'chainlink',
  feed_updated_at timestamptz,
  captured_at     timestamptz not null default now(),
  unique (competition_id, ticker, kind)
);
create index if not exists hc_market_snapshots_comp_idx on public.hc_market_price_snapshots (competition_id, kind);

-- ----------------------------------------------------------------------------
-- 4. PORTFOLIOS (one per wallet per competition)
-- ----------------------------------------------------------------------------
create table if not exists public.hc_market_portfolios (
  id                        uuid primary key default gen_random_uuid(),
  competition_id            uuid not null references public.hc_market_competitions(id) on delete cascade,
  wallet                    text not null,
  conviction_ticker         text not null,
  entry_fee_micro           numeric(78,0) not null default 0,
  status                    text not null default 'locked' check (status in ('locked','refunded')),
  is_admin_test             boolean not null default false,  -- excluded from pool / count / board
  ledger_id                 uuid,          -- the MARKET_ENTRY debit row
  locked_at                 timestamptz not null default now(),
  refunded_at               timestamptz,
  refund_ledger_id          uuid,
  -- final scoring (server-computed at finalize)
  final_rank                integer,
  final_score_scaled        numeric,
  conviction_return_scaled  numeric,
  nonconv_combined_scaled   numeric,
  reward_micro              numeric(78,0) not null default 0,
  reward_ledger_id          uuid,
  created_at                timestamptz not null default now(),
  unique (competition_id, wallet)
);
create index if not exists hc_market_portfolios_comp_idx  on public.hc_market_portfolios (competition_id);
create index if not exists hc_market_portfolios_wallet_idx on public.hc_market_portfolios (wallet);
create index if not exists hc_market_portfolios_valid_idx
  on public.hc_market_portfolios (competition_id) where status = 'locked' and is_admin_test = false;

-- ----------------------------------------------------------------------------
-- 5. PORTFOLIO ASSETS (exactly 3 rows per portfolio; exactly 1 conviction)
-- ----------------------------------------------------------------------------
create table if not exists public.hc_market_portfolio_assets (
  id            uuid primary key default gen_random_uuid(),
  portfolio_id  uuid not null references public.hc_market_portfolios(id) on delete cascade,
  ticker        text not null,
  is_conviction boolean not null default false,
  unique (portfolio_id, ticker)
);
create index if not exists hc_market_portfolio_assets_pid_idx on public.hc_market_portfolio_assets (portfolio_id);

-- ----------------------------------------------------------------------------
-- 6. BURN AUDIT (dedicated non-user destination — auditable, one row per comp)
-- ----------------------------------------------------------------------------
create table if not exists public.hc_market_burns (
  id             uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.hc_market_competitions(id) on delete cascade,
  amount_micro   numeric(78,0) not null check (amount_micro >= 0),
  burned_at      timestamptz not null default now(),
  unique (competition_id)
);

-- updated_at trigger (reuse the shared hc_set_updated_at from earlier migrations).
drop trigger if exists hc_market_competitions_set_updated_at on public.hc_market_competitions;
create trigger hc_market_competitions_set_updated_at
  before update on public.hc_market_competitions
  for each row execute function public.hc_set_updated_at();

-- ============================================================================
-- 7. ENTER RPC — atomic, per-wallet-serialized, server-priced portfolio lock.
-- ----------------------------------------------------------------------------
-- Prevents double-spend / duplicate / replay entries: it (1) locks the wallet's
-- profile row (serializes the wallet), (2) validates the competition is in its
-- registration window, (3) validates exactly 3 unique ELIGIBLE assets with the
-- conviction among them, (4) refuses a second portfolio for the wallet, (5)
-- settles staking + checks balance, then (6) inserts the portfolio + picks, (7)
-- writes the negative ledger debit — all in ONE transaction. Admin TEST entries
-- (p_is_admin_test) never deduct points and are flagged so they never touch the
-- pool, participant count or leaderboard.
create or replace function public.hc_market_enter(
  p_wallet          text,
  p_competition_id  uuid,
  p_assets          jsonb,        -- ["NVDA","MSFT","GOOGL"]
  p_conviction      text,
  p_now             timestamptz,
  p_micro_per_day   numeric,
  p_contract        text,
  p_is_admin_test   boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet    text := lower(p_wallet);
  v_contract  text := lower(p_contract);
  v_conv      text := upper(btrim(p_conviction));
  v_comp      public.hc_market_competitions%rowtype;
  v_tickers   text[];
  v_uniq      text[];
  v_elig      integer;
  v_fee       numeric;
  v_staking   numeric;
  v_adjust    numeric;
  v_spendable numeric;
  v_pid       uuid;
  v_ledger    uuid;
  v_pos       record;
  v_t         text;
begin
  -- (1) Per-wallet serialization.
  insert into public.hc_profiles (wallet) values (v_wallet) on conflict (wallet) do nothing;
  perform 1 from public.hc_profiles where wallet = v_wallet for update;

  -- (2) Competition must exist and be inside its registration window.
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  if v_comp.status <> 'registration' then
    return jsonb_build_object('success', false, 'code', 'registration_closed');
  end if;
  -- Admin TEST entries may be created before registration formally opens (this is
  -- the pre-launch admin preview of the full flow); real entries cannot.
  if p_now < v_comp.registration_opens_at and not coalesce(p_is_admin_test, false) then
    return jsonb_build_object('success', false, 'code', 'registration_not_open');
  end if;
  if p_now >= v_comp.starts_at then
    return jsonb_build_object('success', false, 'code', 'registration_closed');
  end if;

  -- (3) Validate the 3 picks: array of exactly 3 unique eligible tickers.
  select array_agg(upper(btrim(x))) into v_tickers
    from jsonb_array_elements_text(coalesce(p_assets, '[]'::jsonb)) as x;
  if v_tickers is null or array_length(v_tickers, 1) is distinct from v_comp.asset_count then
    return jsonb_build_object('success', false, 'code', 'invalid_asset_count');
  end if;
  select array_agg(distinct t) into v_uniq from unnest(v_tickers) as t;
  if array_length(v_uniq, 1) is distinct from v_comp.asset_count then
    return jsonb_build_object('success', false, 'code', 'duplicate_assets');
  end if;
  -- every pick must be an eligible, non-excluded asset of THIS competition
  select count(*) into v_elig
    from public.hc_market_assets a
   where a.competition_id = p_competition_id
     and a.excluded = false
     and a.ticker = any(v_uniq);
  if v_elig is distinct from v_comp.asset_count then
    return jsonb_build_object('success', false, 'code', 'ineligible_asset');
  end if;
  -- conviction must be one of the picks
  if not (v_conv = any(v_uniq)) then
    return jsonb_build_object('success', false, 'code', 'invalid_conviction');
  end if;

  -- (4) One portfolio per wallet per competition.
  if exists (select 1 from public.hc_market_portfolios
              where competition_id = p_competition_id and wallet = v_wallet) then
    return jsonb_build_object('success', false, 'code', 'already_entered');
  end if;

  -- Fee: admin test entries are free and pool-excluded.
  v_fee := case when coalesce(p_is_admin_test, false) then 0 else v_comp.entry_fee_micro end;

  -- (5) Balance check (skipped for free admin-test entries).
  if v_fee > 0 then
    for v_pos in
      select id from public.hc_staking_positions
       where wallet = v_wallet and contract = v_contract and status = 'active'
       for update
    loop
      perform public.hc_settle_position(v_pos.id, p_now, p_micro_per_day);
    end loop;

    select coalesce(sum(settled_micro), 0) into v_staking
      from public.hc_staking_positions where wallet = v_wallet and contract = v_contract;
    select coalesce(sum(amount_micro), 0) into v_adjust
      from public.hc_points_adjustments where wallet = v_wallet;
    v_spendable := v_staking + v_adjust;
    if v_spendable < v_fee then
      return jsonb_build_object('success', false, 'code', 'insufficient_balance');
    end if;
  else
    v_spendable := null;
  end if;

  -- (6) Insert portfolio + picks.
  insert into public.hc_market_portfolios
    (competition_id, wallet, conviction_ticker, entry_fee_micro, is_admin_test, locked_at)
  values
    (p_competition_id, v_wallet, v_conv, v_fee, coalesce(p_is_admin_test, false), p_now)
  returning id into v_pid;

  foreach v_t in array v_uniq loop
    insert into public.hc_market_portfolio_assets (portfolio_id, ticker, is_conviction)
    values (v_pid, v_t, v_t = v_conv);
  end loop;

  -- (7) Ledger debit (skip for free admin-test entries).
  if v_fee > 0 then
    insert into public.hc_points_adjustments
      (wallet, amount_micro, reason, tx_type, reference, metadata)
    values
      (v_wallet, -v_fee, 'market:' || v_comp.slug, 'MARKET_ENTRY',
       'market_entry:' || v_pid::text,
       jsonb_build_object('competition_id', p_competition_id, 'portfolio_id', v_pid))
    returning id into v_ledger;
    update public.hc_market_portfolios set ledger_id = v_ledger where id = v_pid;
  end if;

  return jsonb_build_object(
    'success', true,
    'portfolio_id', v_pid,
    'is_admin_test', coalesce(p_is_admin_test, false),
    'spendable_micro', case when v_fee > 0 then (v_spendable - v_fee)::text else null end
  );
end;
$$;
revoke execute on function public.hc_market_enter(text, uuid, jsonb, text, timestamptz, numeric, text, boolean) from public;
grant  execute on function public.hc_market_enter(text, uuid, jsonb, text, timestamptz, numeric, text, boolean) to service_role;

-- ============================================================================
-- 8. CONFIRM / CANCEL RPC — run once at registration close (starts_at).
-- ----------------------------------------------------------------------------
-- Counts VALID participants (locked, non-test). ≥ min → CONFIRMED+LIVE, finalize
-- the pool split and BURN the 20% (only now that the minimum is met). < min →
-- CANCELLED (refunds handled by hc_market_refund). Idempotent: a second call on a
-- non-'registration' competition is a no-op that reports the current status.
create or replace function public.hc_market_confirm(
  p_competition_id uuid,
  p_now            timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp    public.hc_market_competitions%rowtype;
  v_count   integer;
  v_total   numeric;
  v_prize   numeric;
  v_burn    numeric;
begin
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  if v_comp.status <> 'registration' then
    -- already advanced — idempotent no-op
    return jsonb_build_object('success', true, 'status', v_comp.status, 'noop', true);
  end if;

  select count(*) into v_count
    from public.hc_market_portfolios
   where competition_id = p_competition_id and status = 'locked' and is_admin_test = false;

  if v_count >= v_comp.min_participants then
    v_total := v_comp.entry_fee_micro * v_count;
    v_prize := trunc(v_total * v_comp.prize_pool_bps / 10000);
    v_burn  := v_total - v_prize;  -- remainder → burn, so prize+burn = total exactly

    update public.hc_market_competitions
       set status                 = 'live',
           confirmed_at           = p_now,
           snapshot_taken_at      = coalesce(snapshot_taken_at, p_now),
           final_participants     = v_count,
           final_entry_pool_micro = v_total,
           final_prize_pool_micro = v_prize,
           final_burn_micro       = v_burn,
           burn_status            = 'burned'
     where id = p_competition_id;

    -- Burn is a permanent removal: the entry debits already left users' balances,
    -- and only 80% is ever re-credited as rewards, so the 20% is burned by never
    -- being redistributed. Record it for audit (idempotent).
    insert into public.hc_market_burns (competition_id, amount_micro, burned_at)
    values (p_competition_id, v_burn, p_now)
    on conflict (competition_id) do nothing;

    return jsonb_build_object('success', true, 'status', 'live', 'participants', v_count,
                              'prize_pool_micro', v_prize::text, 'burn_micro', v_burn::text);
  else
    update public.hc_market_competitions
       set status = 'cancelled', cancelled_at = p_now, final_participants = v_count,
           final_entry_pool_micro = 0, final_prize_pool_micro = 0, final_burn_micro = 0
     where id = p_competition_id;
    return jsonb_build_object('success', true, 'status', 'cancelled', 'participants', v_count);
  end if;
end;
$$;
revoke execute on function public.hc_market_confirm(uuid, timestamptz) from public;
grant  execute on function public.hc_market_confirm(uuid, timestamptz) to service_role;

-- ============================================================================
-- 9. REFUND RPC — full 250k refund to every paid participant of a cancelled comp.
-- ----------------------------------------------------------------------------
-- Atomic, idempotent, auditable: guarded by refund_ledger_id (per portfolio) and
-- refund_status (per competition). Re-running never double-refunds. Burns zero,
-- distributes zero. Admin-test portfolios never paid, so nothing to refund.
create or replace function public.hc_market_refund(
  p_competition_id uuid,
  p_now            timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp   public.hc_market_competitions%rowtype;
  v_p      record;
  v_ledger uuid;
  v_n      integer := 0;
begin
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  if v_comp.status not in ('cancelled','refunding') then
    if v_comp.refund_status = 'refunded' then
      return jsonb_build_object('success', true, 'status', v_comp.status, 'noop', true);
    end if;
    return jsonb_build_object('success', false, 'code', 'not_cancelled');
  end if;

  update public.hc_market_competitions set status = 'refunding' where id = p_competition_id
    and status = 'cancelled';

  for v_p in
    select id, wallet, entry_fee_micro
      from public.hc_market_portfolios
     where competition_id = p_competition_id
       and status = 'locked' and is_admin_test = false
       and entry_fee_micro > 0 and refund_ledger_id is null
     for update
  loop
    insert into public.hc_points_adjustments
      (wallet, amount_micro, reason, tx_type, reference, metadata)
    values
      (v_p.wallet, v_p.entry_fee_micro, 'market_refund:' || v_comp.slug, 'MARKET_REFUND',
       'market_refund:' || v_p.id::text,
       jsonb_build_object('competition_id', p_competition_id, 'portfolio_id', v_p.id))
    returning id into v_ledger;
    update public.hc_market_portfolios
       set status = 'refunded', refunded_at = p_now, refund_ledger_id = v_ledger
     where id = v_p.id;
    v_n := v_n + 1;
  end loop;

  update public.hc_market_competitions
     set status = 'refunded', refund_status = 'refunded'
   where id = p_competition_id;

  return jsonb_build_object('success', true, 'status', 'refunded', 'refunded_count', v_n);
end;
$$;
revoke execute on function public.hc_market_refund(uuid, timestamptz) from public;
grant  execute on function public.hc_market_refund(uuid, timestamptz) to service_role;

-- ============================================================================
-- 10. FINALIZE RPC — record final ranks, distribute the prize pool, once.
-- ----------------------------------------------------------------------------
-- The server (lib/markets.ts) computes the deterministic ranking from the
-- start+final price snapshots and passes it ordered by rank. This RPC re-derives
-- the REWARD amounts itself from final_prize_pool_micro + rank_bps (integer-safe;
-- remainder → rank 1) so the money math has one source of truth, and it is
-- idempotent (guarded by reward_status + per-portfolio reward_ledger_id).
create or replace function public.hc_market_finalize(
  p_competition_id uuid,
  p_now            timestamptz,
  p_ranking        jsonb       -- [{portfolio_id, score_scaled, conviction_return_scaled, nonconv_combined_scaled}] in rank order
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp    public.hc_market_competitions%rowtype;
  v_prize   numeric;
  v_len     integer;
  v_i       integer;
  v_elem    jsonb;
  v_pid     uuid;
  v_bps     integer;
  v_share   numeric;
  v_dist    numeric := 0;
  v_shares  numeric[] := '{}';
  v_pids    uuid[]    := '{}';
  v_rank    integer;
  v_ledger  uuid;
  v_paid    integer := 0;
begin
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  if v_comp.status not in ('live','finalizing') then
    if v_comp.status = 'finalized' then
      return jsonb_build_object('success', true, 'status', 'finalized', 'noop', true);
    end if;
    return jsonb_build_object('success', false, 'code', 'not_live');
  end if;
  if p_now < v_comp.ends_at then
    return jsonb_build_object('success', false, 'code', 'not_ended');
  end if;

  update public.hc_market_competitions set status = 'finalizing' where id = p_competition_id
    and status = 'live';

  -- Record every portfolio's final rank + score components (rank = position+1).
  v_len := jsonb_array_length(coalesce(p_ranking, '[]'::jsonb));
  v_i := 0;
  while v_i < v_len loop
    v_elem := p_ranking -> v_i;
    v_pid  := (v_elem ->> 'portfolio_id')::uuid;
    v_rank := v_i + 1;
    update public.hc_market_portfolios
       set final_rank               = v_rank,
           final_score_scaled       = (v_elem ->> 'score_scaled')::numeric,
           conviction_return_scaled = (v_elem ->> 'conviction_return_scaled')::numeric,
           nonconv_combined_scaled  = (v_elem ->> 'nonconv_combined_scaled')::numeric
     where id = v_pid and competition_id = p_competition_id;
    if v_rank <= 10 then
      v_pids   := array_append(v_pids, v_pid);
    end if;
    v_i := v_i + 1;
  end loop;

  -- Compute integer-safe Top-10 shares from rank_bps; remainder → rank 1.
  if v_comp.reward_status <> 'distributed' then
    v_prize := coalesce(v_comp.final_prize_pool_micro, 0);
    for v_i in 1 .. coalesce(array_length(v_pids, 1), 0) loop
      v_bps   := (v_comp.rank_bps ->> (v_i - 1))::integer;
      v_share := trunc(v_prize * v_bps / 10000);
      v_shares := array_append(v_shares, v_share);
      v_dist := v_dist + v_share;
    end loop;
    if array_length(v_shares, 1) >= 1 and v_prize > 0 then
      v_shares[1] := v_shares[1] + (v_prize - v_dist);  -- remainder → rank 1
    end if;

    -- Credit each winner (idempotent per portfolio via reward_ledger_id null guard).
    for v_i in 1 .. coalesce(array_length(v_pids, 1), 0) loop
      v_pid := v_pids[v_i];
      v_share := v_shares[v_i];
      if v_share > 0 then
        perform 1 from public.hc_market_portfolios
          where id = v_pid and reward_ledger_id is null for update;
        if found then
          insert into public.hc_points_adjustments
            (wallet, amount_micro, reason, tx_type, reference, metadata)
          select p.wallet, v_share, 'market_reward:' || v_comp.slug, 'MARKET_REWARD',
                 'market_reward:' || p.id::text,
                 jsonb_build_object('competition_id', p_competition_id, 'portfolio_id', p.id, 'rank', v_i)
            from public.hc_market_portfolios p where p.id = v_pid
          returning id into v_ledger;
          update public.hc_market_portfolios
             set reward_micro = v_share, reward_ledger_id = v_ledger where id = v_pid;
          v_paid := v_paid + 1;
        end if;
      end if;
    end loop;
  end if;

  update public.hc_market_competitions
     set status = 'finalized', finalized_at = p_now, reward_status = 'distributed'
   where id = p_competition_id;

  return jsonb_build_object('success', true, 'status', 'finalized', 'winners_paid', v_paid);
end;
$$;
revoke execute on function public.hc_market_finalize(uuid, timestamptz, jsonb) from public;
grant  execute on function public.hc_market_finalize(uuid, timestamptz, jsonb) to service_role;

-- ============================================================================
-- 11. RLS — deny anon/authenticated (the service role bypasses RLS).
-- ============================================================================
alter table public.hc_market_competitions     enable row level security;
alter table public.hc_market_assets            enable row level security;
alter table public.hc_market_price_snapshots   enable row level security;
alter table public.hc_market_portfolios        enable row level security;
alter table public.hc_market_portfolio_assets  enable row level security;
alter table public.hc_market_burns             enable row level security;

revoke all on public.hc_market_competitions    from anon, authenticated;
revoke all on public.hc_market_assets           from anon, authenticated;
revoke all on public.hc_market_price_snapshots  from anon, authenticated;
revoke all on public.hc_market_portfolios       from anon, authenticated;
revoke all on public.hc_market_portfolio_assets from anon, authenticated;
revoke all on public.hc_market_burns            from anon, authenticated;

-- ============================================================================
-- 12. SEED — AI WEEK (idempotent). Times are UTC. Registration opens at public
-- launch (15:00Z), closes/starts at 17:00Z, ends 7 days later. Eligible assets
-- are verified Robinhood Chain stock tokens (feed_address resolved server-side at
-- snapshot; excluded=false until verified). Keep in sync with lib/marketsAssets.ts.
-- ============================================================================
insert into public.hc_market_competitions
  (slug, name, status, registration_opens_at, starts_at, ends_at, entry_fee_micro, min_participants)
values
  ('ai-week', 'AI WEEK', 'registration',
   '2026-09-02T15:00:00Z', '2026-09-02T17:00:00Z', '2026-09-09T17:00:00Z',
   250000000000::numeric, 10)
on conflict (slug) do nothing;

do $$
declare
  v_comp uuid;
begin
  select id into v_comp from public.hc_market_competitions where slug = 'ai-week';
  if v_comp is not null then
    -- token_address + feed_address were verified live on-chain (chainId 4663) on
    -- 2026-08-29: token symbol()/decimals() and feed decimals()/description()/
    -- latestRoundData() all read successfully. See lib/marketsAssets.ts.
    insert into public.hc_market_assets (competition_id, ticker, name, token_address, feed_address, sort_order) values
      (v_comp, 'NVDA',  'NVIDIA',         '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', '0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15', 10),
      (v_comp, 'MSFT',  'Microsoft',      '0xe93237C50D904957Cf27E7B1133b510C669c2e74', '0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E', 20),
      (v_comp, 'GOOGL', 'Alphabet',       '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3', '0xF6f373a037c30F0e5010d854385cA89185AE638b', 30),
      (v_comp, 'META',  'Meta Platforms', '0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35', '0x7C38C00C30BEe9378381E7B6135d7283356D71b1', 40),
      (v_comp, 'AMZN',  'Amazon',         '0x12f190a9F9d7D37a250758b26824B97CE941bF54', '0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C', 50),
      (v_comp, 'AAPL',  'Apple',          '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9', '0x6B22A786bAa607d76728168703a39Ea9C99f2cD0', 60),
      (v_comp, 'TSLA',  'Tesla',          '0x322F0929c4625eD5bAd873c95208D54E1c003b2d', '0x4A1166a659A55625345e9515b32adECea5547C38', 70)
    on conflict (competition_id, ticker) do nothing;
  end if;
end$$;

-- ============================================================================
-- Done. The Next.js server layer (service role) reads these tables, records
-- Chainlink price snapshots, and calls hc_market_enter / hc_market_confirm /
-- hc_market_finalize / hc_market_refund. No secrets or point math ever reach the
-- browser.
-- ============================================================================
