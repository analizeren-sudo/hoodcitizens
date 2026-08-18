-- ============================================================================
-- Hood Citizens — listing-triggered auto-unstake (additive migration)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor, AFTER 20260817_hc_points_staking.sql.
-- Idempotent (safe to re-run).
--
-- Adds a third close reason 'listed' and an RPC hc_close_listed used by the
-- server's reconcile step (lib/hcLedger.getWalletState) to auto-unstake a
-- Citizen that has been listed for sale on a marketplace (delegated to a
-- configured marketplace operator — see lib/listingDetection.ts).
--
-- IMPORTANT — points are never lost. This ONLY stops FUTURE accrual: the
-- position is settled up to p_now (the holder still owns the NFT while listed,
-- so it keeps every point earned up to detection), then closed. settled_micro is
-- additive and is never reduced. Genesis and every other table are untouched.
-- ============================================================================

-- 1) Allow 'listed' as a close reason (rebuild the CHECK, whatever its name).
do $$
declare
  v_conname text;
begin
  for v_conname in
    select conname
      from pg_constraint
     where conrelid = 'public.hc_staking_positions'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%close_reason%'
  loop
    execute format(
      'alter table public.hc_staking_positions drop constraint %I', v_conname
    );
  end loop;
end $$;

alter table public.hc_staking_positions
  add constraint hc_staking_positions_close_reason_check
  check (close_reason in ('user_unstake', 'ownership_lost', 'listed'));

-- 2) RPC: settle a still-owned position up to p_now and close it as 'listed'.
create or replace function public.hc_close_listed(
  p_id            uuid,
  p_now           timestamptz,
  p_micro_per_day numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.hc_settle_position(p_id, p_now, p_micro_per_day);
  update public.hc_staking_positions
     set status = 'closed', closed_at = p_now, close_reason = 'listed'
   where id = p_id and status = 'active';
end;
$$;

-- 3) Grants — service role only.
revoke execute on function public.hc_close_listed(uuid, timestamptz, numeric) from public;
grant  execute on function public.hc_close_listed(uuid, timestamptz, numeric) to service_role;

-- ============================================================================
-- Done. lib/hcLedger calls hc_close_listed when getListedTokenIds (chainServer)
-- reports a staked Citizen has been delegated to a configured marketplace
-- operator. With HC_MARKETPLACE_OPERATORS unset, this RPC is simply never called.
-- ============================================================================
