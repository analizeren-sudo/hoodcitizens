-- ============================================================================
-- HOOD MARKETS — CLEAN REOPEN of a competition that had ZERO real entrants.
-- ----------------------------------------------------------------------------
-- Run in the Supabase SQL editor AFTER 20260903_hood_markets_lobby.sql. Creates
-- ONE RPC. Applying this migration mutates NO data by itself.
--
-- WHY a separate RPC (not hc_market_reactivate): reactivate is the audited path
-- that RE-LOCKS refunded PAID entrants (it re-charges wallets that still hold the
-- refund). That is the WRONG tool when there are NO real entrants at all — there
-- is nothing to re-lock, and reactivate leaves confirmed_at/finalized_at/
-- snapshot_taken_at and the stale start/final price snapshots in place.
--
-- This RPC handles the "cancelled/refunded run that never had a single REAL
-- player" case (e.g. AI WEEK after the old low-turnout auto-cancel): it reopens a
-- pristine waiting lobby and PURGES the stale start baseline so the real start
-- snapshot is taken fresh when the lobby fills.
--
-- HARD SAFETY GUARD: refuses if ANY non-admin_test portfolio exists. It NEVER
-- touches balances, the ledger, staking, portfolios or picks. The admin_test
-- portfolio (free, pool/count-excluded) and its picks are PRESERVED.
--
-- IDEMPOTENT: reopening an already-'registration' competition with the snapshots
-- already purged is a harmless no-op. DRY-RUN by default (p_dry_run=true):
-- reports what WOULD change and mutates nothing.
-- ============================================================================

create or replace function public.hc_market_reopen_clean(
  p_competition_id uuid,
  p_dry_run        boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp        public.hc_market_competitions%rowtype;
  v_real        integer;
  v_admin       integer;
  v_snap_start  integer;
  v_snap_final  integer;
  v_burns       integer;
begin
  select * into v_comp
    from public.hc_market_competitions
   where id = p_competition_id
   for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'competition_not_found');
  end if;

  -- Only reopenable pre-payout states. Never touch a live/finalizing/finalized run.
  if v_comp.status not in ('cancelled','refunding','refunded','registration','starting') then
    return jsonb_build_object('success', false, 'code', 'not_applicable', 'status', v_comp.status);
  end if;

  -- HARD GUARD: this clean reopen is ONLY for competitions with zero REAL entrants.
  -- If any real portfolio exists, refuse and defer to the re-lock recovery path.
  select count(*) into v_real
    from public.hc_market_portfolios
   where competition_id = p_competition_id and is_admin_test = false;
  if v_real > 0 then
    return jsonb_build_object('success', false, 'code', 'has_real_entrants',
                              'real_portfolios', v_real,
                              'hint', 'use hc_market_reactivate (re-lock path) instead');
  end if;

  select count(*) into v_admin
    from public.hc_market_portfolios
   where competition_id = p_competition_id and is_admin_test = true;
  select count(*) into v_snap_start
    from public.hc_market_price_snapshots
   where competition_id = p_competition_id and kind = 'start';
  select count(*) into v_snap_final
    from public.hc_market_price_snapshots
   where competition_id = p_competition_id and kind = 'final';
  select count(*) into v_burns
    from public.hc_market_burns
   where competition_id = p_competition_id;

  if not p_dry_run then
    -- Purge the stale shared baseline so snapshotStart() records a fresh 'start'
    -- snapshot (and confirm() stamps a fresh snapshot_taken_at) when the lobby
    -- fills. Deleting is safe: the competition is pre-start and nothing scores yet.
    delete from public.hc_market_price_snapshots
     where competition_id = p_competition_id and kind in ('start','final');

    -- Defensive: drop any burn audit row (none expected — it was cancelled, not confirmed).
    delete from public.hc_market_burns
     where competition_id = p_competition_id;

    -- Reopen a pristine waiting lobby and clear EVERY stale lifecycle field.
    update public.hc_market_competitions
       set status                 = 'registration',
           cancelled_at           = null,
           confirmed_at           = null,
           finalized_at           = null,
           snapshot_taken_at      = null,
           final_participants     = null,
           final_entry_pool_micro = null,
           final_prize_pool_micro = null,
           final_burn_micro       = null,
           burn_status            = 'none',
           reward_status          = 'none',
           refund_status          = 'none'
     where id = p_competition_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'dry_run', p_dry_run,
    'status_before', v_comp.status,
    'status_after', case when p_dry_run then v_comp.status else 'registration' end,
    'real_portfolios', v_real,
    'admin_test_portfolios_preserved', v_admin,
    'start_snapshots_deleted', v_snap_start,
    'final_snapshots_deleted', v_snap_final,
    'burn_rows_deleted', v_burns,
    'fields_reset', jsonb_build_array(
      'status','cancelled_at','confirmed_at','finalized_at','snapshot_taken_at',
      'final_participants','final_entry_pool_micro','final_prize_pool_micro',
      'final_burn_micro','burn_status','reward_status','refund_status')
  );
end;
$$;
revoke execute on function public.hc_market_reopen_clean(uuid, boolean) from public;
grant  execute on function public.hc_market_reopen_clean(uuid, boolean) to service_role;

-- ============================================================================
-- Done. Drive it via scripts/reopen-ai-week.mjs (dry-run by default). The lobby
-- then waits indefinitely below min_participants and starts AUTOMATICALLY with a
-- FRESH start snapshot the instant the 10th real (non-admin_test) player locks in
-- (hc_market_enter → snapshotStart → hc_market_confirm).
-- ============================================================================
