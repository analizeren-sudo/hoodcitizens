-- ============================================================================
-- HOOD MARKETS — SAFE REACTIVATION of a cancelled/refunded competition.
-- ----------------------------------------------------------------------------
-- Run in the Supabase SQL editor AFTER 20260903_hood_markets_lobby.sql. Creates
-- ONE recovery RPC. Applying this migration mutates NO data by itself.
--
-- Purpose: after the OLD auto-cancel-for-low-turnout refunded AI WEEK entrants,
-- restore them under the new lobby model — WITHOUT fabricating entries and
-- WITHOUT ever overdrawing a wallet.
--
-- For every real (non-test) portfolio that was 'refunded', it re-locks the entry
-- ONLY IF the wallet still holds at least the entry fee (the refunded points were
-- not spent). The re-lock re-charges the entry fee via a MARKET_ENTRY row
-- referenced 'market_reentry:<portfolio_id>' — so the ledger reads:
--     entry −250k  →  refund +250k  →  re-entry −250k   (net −250k = one paid entry)
-- keeping full, immutable audit history. Wallets that spent the refund are
-- SKIPPED and reported (never overdrawn, never silently dropped). Picks are
-- untouched (a refund never deleted them).
--
-- Then, for a cancelled/refunded competition, it reopens the WAITING lobby
-- (status → 'registration', clears the cancellation/finalization fields).
--
-- IDEMPOTENT: re-locked portfolios become 'locked', so a re-run skips them; the
-- 'market_reentry:' reference guard prevents any double re-charge.
-- DRY-RUN by default (p_dry_run=true): reports what WOULD happen and mutates
-- nothing. In dry-run the spendable figure is a conservative estimate (staking
-- accrual is only settled during a real --execute run), so dry-run can only ever
-- under-count eligibility, never over-count it.
-- ============================================================================

create or replace function public.hc_market_reactivate(
  p_competition_id uuid,
  p_now            timestamptz,
  p_micro_per_day  numeric,
  p_contract       text,
  p_dry_run        boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp     public.hc_market_competitions%rowtype;
  v_contract text := lower(p_contract);
  v_reopen   boolean;
  v_p        record;
  v_pos      record;
  v_staking  numeric;
  v_adjust   numeric;
  v_spend    numeric;
  v_ledger   uuid;
  v_relock   integer := 0;
  v_skip_bal integer := 0;
  v_details  jsonb := '[]'::jsonb;
begin
  select * into v_comp from public.hc_market_competitions where id = p_competition_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;

  -- Only meaningful for a competition that has NOT started paying out / running.
  if v_comp.status not in ('cancelled','refunding','refunded','registration','starting') then
    return jsonb_build_object('success', false, 'code', 'not_applicable',
                              'status', v_comp.status);
  end if;
  v_reopen := v_comp.status in ('cancelled','refunding','refunded');

  -- Re-lock every refunded real entry whose wallet can safely afford the re-charge.
  for v_p in
    select id, wallet, entry_fee_micro
      from public.hc_market_portfolios
     where competition_id = p_competition_id
       and is_admin_test = false
       and status = 'refunded'
       and entry_fee_micro > 0
     order by locked_at asc
     for update
  loop
    -- Settle staking accrual so the balance check is exact (execute only).
    if not p_dry_run then
      for v_pos in
        select id from public.hc_staking_positions
         where wallet = v_p.wallet and contract = v_contract and status = 'active'
         for update
      loop
        perform public.hc_settle_position(v_pos.id, p_now, p_micro_per_day);
      end loop;
    end if;

    select coalesce(sum(settled_micro), 0) into v_staking
      from public.hc_staking_positions where wallet = v_p.wallet and contract = v_contract;
    select coalesce(sum(amount_micro), 0) into v_adjust
      from public.hc_points_adjustments where wallet = v_p.wallet;
    v_spend := v_staking + v_adjust;

    if v_spend >= v_p.entry_fee_micro then
      if not p_dry_run then
        -- Guard against a double re-charge (idempotent).
        if not exists (
          select 1 from public.hc_points_adjustments
           where reference = 'market_reentry:' || v_p.id::text
        ) then
          insert into public.hc_points_adjustments
            (wallet, amount_micro, reason, tx_type, reference, metadata)
          values
            (v_p.wallet, -v_p.entry_fee_micro, 'market_reactivate:' || v_comp.slug,
             'MARKET_ENTRY', 'market_reentry:' || v_p.id::text,
             jsonb_build_object('competition_id', p_competition_id, 'portfolio_id', v_p.id,
                                'reactivated', true))
          returning id into v_ledger;
        else
          select id into v_ledger from public.hc_points_adjustments
           where reference = 'market_reentry:' || v_p.id::text limit 1;
        end if;

        update public.hc_market_portfolios
           set status = 'locked', refunded_at = null, refund_ledger_id = null, ledger_id = v_ledger
         where id = v_p.id;
      end if;
      v_relock := v_relock + 1;
      v_details := v_details || jsonb_build_object(
        'wallet', v_p.wallet, 'outcome', 'relocked',
        'entry_fee_micro', v_p.entry_fee_micro::text, 'spendable_micro', v_spend::text);
    else
      v_skip_bal := v_skip_bal + 1;
      v_details := v_details || jsonb_build_object(
        'wallet', v_p.wallet, 'outcome', 'skipped_insufficient',
        'entry_fee_micro', v_p.entry_fee_micro::text, 'spendable_micro', v_spend::text);
    end if;
  end loop;

  -- Reopen the waiting lobby for a cancelled/refunded competition.
  if v_reopen and not p_dry_run then
    update public.hc_market_competitions
       set status = 'registration', cancelled_at = null,
           final_participants = null, final_entry_pool_micro = null,
           final_prize_pool_micro = null, final_burn_micro = null,
           burn_status = 'none', reward_status = 'none', refund_status = 'none'
     where id = p_competition_id;
  end if;

  return jsonb_build_object(
    'success', true, 'dry_run', p_dry_run,
    'status_before', v_comp.status,
    'status_after', case when v_reopen and not p_dry_run then 'registration' else v_comp.status end,
    'relocked', v_relock, 'skipped_insufficient', v_skip_bal,
    'details', v_details);
end;
$$;
revoke execute on function public.hc_market_reactivate(uuid, timestamptz, numeric, text, boolean) from public;
grant  execute on function public.hc_market_reactivate(uuid, timestamptz, numeric, text, boolean) to service_role;

-- ============================================================================
-- Done. Drive it via scripts/reactivate-ai-week.mjs (dry-run by default).
-- ============================================================================
