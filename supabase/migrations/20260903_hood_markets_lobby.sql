-- ============================================================================
-- HOOD MARKETS — LOBBY MODEL (participant-triggered start; no low-turnout cancel)
-- ----------------------------------------------------------------------------
-- Run ONCE in the Supabase SQL Editor, AFTER 20260829_hood_markets.sql.
-- FULLY IDEMPOTENT and ADDITIVE. It never drops a data table, never resets a
-- balance, never refunds, never burns. It changes ONLY the state machine so a
-- competition:
--   * stays in a WAITING lobby ('registration') indefinitely until the minimum
--     number of valid participants join — it is NEVER auto-cancelled for low
--     turnout,
--   * closes registration and starts AUTOMATICALLY the instant the minimum-th
--     valid participant locks in (a single, race-safe transition), and
--   * supports a configurable maximum capacity (max_participants).
--
-- Refunds remain ONLY for genuine administrative/system cancellation, via the
-- new hc_market_cancel RPC (never triggered by participation count).
--
-- WHY the start is participant-triggered (fairness): scoring uses ONE shared
-- start price snapshot; everyone is measured from the same baseline. Allowing
-- new entries AFTER that snapshot (after prices start moving) would let late
-- joiners pick with hindsight — decisively unfair. So registration HARD-CLOSES
-- at min_participants: the lobby target and the effective entry cap coincide for
-- this shared-snapshot model. max_participants is stored/enforced as a ceiling
-- for future competitions whose timing model tolerates rolling entry.
--
-- STATE FLOW (new)
--   DRAFT → REGISTRATION (waiting lobby) → STARTING → LIVE → FINALIZING → FINALIZED
--   REGISTRATION/… → CANCELLED → REFUNDING → REFUNDED   (admin/system ONLY)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. STATUS ENUM — add the transient 'starting' state (registration closed, min
--    reached, awaiting the server-side start price snapshot). The original
--    migration declared the check inline (auto-named
--    hc_market_competitions_status_check); drop whatever status check exists and
--    re-add a named one that includes 'starting'.
-- ----------------------------------------------------------------------------
do $$
declare
  v_con text;
begin
  for v_con in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = 'public'
       and rel.relname = 'hc_market_competitions'
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%status%in%'
  loop
    execute format('alter table public.hc_market_competitions drop constraint %I', v_con);
  end loop;

  alter table public.hc_market_competitions
    add constraint hc_market_competitions_status_chk
    check (status in ('draft','registration','starting','confirmed','live',
                      'finalizing','finalized','cancelled','refunding','refunded'));
end$$;

-- ----------------------------------------------------------------------------
-- 2. CONFIGURABLE MAXIMUM CAPACITY. Default 25. Must be >= min_participants.
-- ----------------------------------------------------------------------------
alter table public.hc_market_competitions
  add column if not exists max_participants integer not null default 25;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'hc_market_max_ge_min_chk'
  ) then
    alter table public.hc_market_competitions
      add constraint hc_market_max_ge_min_chk check (max_participants >= min_participants);
  end if;
end$$;

-- AI WEEK: min 10, max 25 (idempotent; only sets the intended values).
update public.hc_market_competitions
   set min_participants = 10, max_participants = 25
 where slug = 'ai-week';

-- ============================================================================
-- 3. ENTER RPC — race-safe, participant-triggered lobby close.
-- ----------------------------------------------------------------------------
-- Changes vs 20260829:
--   * NO time-based registration close. The lobby stays open (status
--     'registration') until it FILLS — never closed by starts_at.
--   * Enforces the configurable max_participants ceiling (defensive; for the
--     shared-snapshot model the lobby closes at the minimum, below this cap).
--   * When the just-locked valid entry brings the count to min_participants, it
--     atomically flips status 'registration' → 'starting' (closing the lobby)
--     and returns reached_min=true. Because this whole function holds a FOR
--     UPDATE lock on the competition row, all entries for a competition are
--     serialized: EXACTLY ONE entry performs the 9→10 transition, and every
--     later entry is rejected with 'registration_closed'. The server then takes
--     the start snapshot + confirms (idempotently).
-- Admin TEST entries never count toward min/max and never trigger the start.
create or replace function public.hc_market_enter(
  p_wallet          text,
  p_competition_id  uuid,
  p_assets          jsonb,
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
  v_valid     integer;
  v_reached   boolean := false;
  v_status    text;
begin
  -- (1) Per-wallet serialization.
  insert into public.hc_profiles (wallet) values (v_wallet) on conflict (wallet) do nothing;
  perform 1 from public.hc_profiles where wallet = v_wallet for update;

  -- (2) Competition must exist and be an OPEN lobby. FOR UPDATE serializes all
  -- entries for this competition (the basis for the race-safe start).
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  if v_comp.status <> 'registration' then
    -- 'starting'/'live'/… → the lobby is closed (filled or already started).
    return jsonb_build_object('success', false, 'code', 'registration_closed');
  end if;
  -- Admin TEST entries may precede the public registration open (pre-launch admin
  -- preview of the full flow); real entries cannot. There is NO upper time bound
  -- anymore — the lobby closes on fill, not on a clock.
  if p_now < v_comp.registration_opens_at and not coalesce(p_is_admin_test, false) then
    return jsonb_build_object('success', false, 'code', 'registration_not_open');
  end if;

  -- (3) Validate the picks: exactly asset_count unique eligible tickers, with the
  -- conviction among them.
  select array_agg(upper(btrim(x))) into v_tickers
    from jsonb_array_elements_text(coalesce(p_assets, '[]'::jsonb)) as x;
  if v_tickers is null or array_length(v_tickers, 1) is distinct from v_comp.asset_count then
    return jsonb_build_object('success', false, 'code', 'invalid_asset_count');
  end if;
  select array_agg(distinct t) into v_uniq from unnest(v_tickers) as t;
  if array_length(v_uniq, 1) is distinct from v_comp.asset_count then
    return jsonb_build_object('success', false, 'code', 'duplicate_assets');
  end if;
  select count(*) into v_elig
    from public.hc_market_assets a
   where a.competition_id = p_competition_id
     and a.excluded = false
     and a.ticker = any(v_uniq);
  if v_elig is distinct from v_comp.asset_count then
    return jsonb_build_object('success', false, 'code', 'ineligible_asset');
  end if;
  if not (v_conv = any(v_uniq)) then
    return jsonb_build_object('success', false, 'code', 'invalid_conviction');
  end if;

  -- (4) One portfolio per wallet per competition.
  if exists (select 1 from public.hc_market_portfolios
              where competition_id = p_competition_id and wallet = v_wallet) then
    return jsonb_build_object('success', false, 'code', 'already_entered');
  end if;

  -- (4b) Configurable maximum capacity (real entries only). Defensive: with the
  -- shared-snapshot model the lobby already closes at the minimum.
  if not coalesce(p_is_admin_test, false) then
    select count(*) into v_valid
      from public.hc_market_portfolios
     where competition_id = p_competition_id and status = 'locked' and is_admin_test = false;
    if v_valid >= v_comp.max_participants then
      return jsonb_build_object('success', false, 'code', 'registration_full');
    end if;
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

  -- (8) Lobby fill → race-safe automatic close. Recount valid (locked, non-test)
  -- participants INCLUDING the row just inserted; if the minimum is now met, flip
  -- 'registration' → 'starting' so no later entry can join this snapshot. Under
  -- the row lock, only ONE entry ever observes the min being reached.
  v_status := v_comp.status;
  select count(*) into v_valid
    from public.hc_market_portfolios
   where competition_id = p_competition_id and status = 'locked' and is_admin_test = false;
  if v_valid >= v_comp.min_participants and v_comp.status = 'registration' then
    update public.hc_market_competitions
       set status = 'starting'
     where id = p_competition_id and status = 'registration';
    v_reached := true;
    v_status  := 'starting';
  end if;

  return jsonb_build_object(
    'success', true,
    'portfolio_id', v_pid,
    'is_admin_test', coalesce(p_is_admin_test, false),
    'spendable_micro', case when v_fee > 0 then (v_spendable - v_fee)::text else null end,
    'valid_participants', v_valid,
    'reached_min', v_reached,
    'status', v_status
  );
end;
$$;
revoke execute on function public.hc_market_enter(text, uuid, jsonb, text, timestamptz, numeric, text, boolean) from public;
grant  execute on function public.hc_market_enter(text, uuid, jsonb, text, timestamptz, numeric, text, boolean) to service_role;

-- ============================================================================
-- 4. CONFIRM RPC — start the competition once the lobby is full. NEVER cancels.
-- ----------------------------------------------------------------------------
-- Called by the server AFTER it records the shared start price snapshot (the
-- server passes p_now = the snapshot instant). Changes vs 20260829:
--   * Accepts status in ('registration','starting').
--   * REMOVES the low-participation cancellation entirely. If (defensively) the
--     count is somehow below the minimum, it does NOTHING harmful: it releases
--     the lobby back to 'registration' and reports below_min — it never cancels
--     and never refunds for low turnout.
--   * RE-ANCHORS the schedule to the actual start: starts_at = p_now,
--     ends_at = p_now + original duration — so a competition that fills later
--     still runs its full length.
-- Idempotent: a second call on a live/finalized competition is a no-op.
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
  v_comp     public.hc_market_competitions%rowtype;
  v_count    integer;
  v_total    numeric;
  v_prize    numeric;
  v_burn     numeric;
  v_duration interval;
  v_ends     timestamptz;
begin
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  if v_comp.status not in ('registration','starting') then
    -- already advanced (live/finalizing/finalized/cancelled/…) — idempotent no-op
    return jsonb_build_object('success', true, 'status', v_comp.status, 'noop', true);
  end if;

  select count(*) into v_count
    from public.hc_market_portfolios
   where competition_id = p_competition_id and status = 'locked' and is_admin_test = false;

  if v_count < v_comp.min_participants then
    -- Below minimum → keep WAITING. Never cancel for low turnout. Release any
    -- premature 'starting' back to the open lobby.
    update public.hc_market_competitions set status = 'registration'
     where id = p_competition_id and status = 'starting';
    return jsonb_build_object('success', true, 'status', 'registration',
                              'participants', v_count, 'noop', true, 'code', 'below_min');
  end if;

  -- Re-anchor: preserve the originally-configured duration from the actual start.
  v_duration := v_comp.ends_at - v_comp.starts_at;
  v_ends := p_now + v_duration;

  v_total := v_comp.entry_fee_micro * v_count;
  v_prize := trunc(v_total * v_comp.prize_pool_bps / 10000);
  v_burn  := v_total - v_prize;  -- remainder → burn, so prize+burn = total exactly

  update public.hc_market_competitions
     set status                 = 'live',
         starts_at              = p_now,
         ends_at                = v_ends,
         confirmed_at           = p_now,
         snapshot_taken_at      = coalesce(snapshot_taken_at, p_now),
         final_participants     = v_count,
         final_entry_pool_micro = v_total,
         final_prize_pool_micro = v_prize,
         final_burn_micro       = v_burn,
         burn_status            = 'burned'
   where id = p_competition_id;

  insert into public.hc_market_burns (competition_id, amount_micro, burned_at)
  values (p_competition_id, v_burn, p_now)
  on conflict (competition_id) do nothing;

  return jsonb_build_object('success', true, 'status', 'live', 'participants', v_count,
                            'prize_pool_micro', v_prize::text, 'burn_micro', v_burn::text,
                            'starts_at', p_now, 'ends_at', v_ends);
end;
$$;
revoke execute on function public.hc_market_confirm(uuid, timestamptz) from public;
grant  execute on function public.hc_market_confirm(uuid, timestamptz) to service_role;

-- ============================================================================
-- 5. ADMIN/SYSTEM CANCEL RPC — the ONLY path to a cancellation now.
-- ----------------------------------------------------------------------------
-- Marks a competition cancelled (for a genuine administrative or system reason —
-- e.g. an operator decision, or feeds that can never be priced), so the existing
-- hc_market_refund RPC can then fully refund every paid entry. This is NEVER
-- called for low participation. Idempotent.
create or replace function public.hc_market_cancel(
  p_competition_id uuid,
  p_now            timestamptz,
  p_reason         text default 'admin_cancel'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp  public.hc_market_competitions%rowtype;
  v_count integer;
begin
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;
  -- Cannot cancel a competition that already paid out.
  if v_comp.status in ('finalizing','finalized') then
    return jsonb_build_object('success', false, 'code', 'already_finalized');
  end if;
  if v_comp.status in ('cancelled','refunding','refunded') then
    return jsonb_build_object('success', true, 'status', v_comp.status, 'noop', true);
  end if;

  select count(*) into v_count
    from public.hc_market_portfolios
   where competition_id = p_competition_id and status = 'locked' and is_admin_test = false;

  update public.hc_market_competitions
     set status = 'cancelled', cancelled_at = p_now, final_participants = v_count,
         final_entry_pool_micro = 0, final_prize_pool_micro = 0, final_burn_micro = 0
   where id = p_competition_id;

  return jsonb_build_object('success', true, 'status', 'cancelled',
                            'participants', v_count, 'reason', coalesce(p_reason, 'admin_cancel'));
end;
$$;
revoke execute on function public.hc_market_cancel(uuid, timestamptz, text) from public;
grant  execute on function public.hc_market_cancel(uuid, timestamptz, text) to service_role;

-- ============================================================================
-- Done. hc_market_refund / hc_market_finalize are UNCHANGED and remain valid.
-- The server (lib/markets.ts) now:
--   * takes the start snapshot + calls hc_market_confirm when the lobby fills
--     (participant-triggered), and again from cron as an idempotent fallback,
--   * only ever cancels via hc_market_cancel (admin/system), then refunds.
-- ============================================================================
