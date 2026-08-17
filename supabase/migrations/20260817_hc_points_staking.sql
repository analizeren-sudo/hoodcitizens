-- ============================================================================
-- Hood Citizens — HC Points soft-staking ledger (production migration)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent (safe to re-run).
--
-- Isolation: this migration is ENTIRELY separate from the GTD WL / mint / admin
-- system. It touches none of those tables.
--
-- Trust model:
--   * All access is via the SERVICE ROLE from the Next.js trusted server layer
--     (route handlers). The service role bypasses RLS.
--   * anon / authenticated get NO access to these tables and CANNOT execute
--     these functions — the browser never touches the ledger directly.
--   * The staking wallet's on-chain ownership is verified by the server BEFORE
--     these functions are called; the functions add DB-level atomicity so
--     concurrent/duplicate requests cannot create overlapping active stakes.
--
-- Accounting: integer micro-HC (1 HC = 1,000,000 micro-HC). The per-day rate is
-- PASSED IN (p_micro_per_day) from the app's single source of truth
-- (lib/hoodmap.ts → lib/points.ts) so it is never hard-coded in two places.
-- Accrual is timestamp-based and floored (never over-credits).
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

-- One-time SIWE challenge nonces.
create table if not exists public.hc_wallet_nonces (
  nonce       text primary key,
  wallet      text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index if not exists hc_nonces_wallet_idx on public.hc_wallet_nonces (wallet);
create index if not exists hc_nonces_expires_idx on public.hc_wallet_nonces (expires_at);

-- Authenticated wallet sessions. The cookie holds a raw random token; only its
-- sha256 hash is stored here.
create table if not exists public.hc_sessions (
  id           uuid primary key default gen_random_uuid(),
  token_hash   text not null unique,
  wallet       text not null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null
);
create index if not exists hc_sessions_wallet_idx on public.hc_sessions (wallet);
create index if not exists hc_sessions_expires_idx on public.hc_sessions (expires_at);

-- Soft-staking positions. The NFT stays in the holder's wallet.
create table if not exists public.hc_staking_positions (
  id              uuid primary key default gen_random_uuid(),
  wallet          text not null,
  contract        text not null,
  token_id        bigint not null,
  status          text not null default 'active' check (status in ('active','closed')),
  staked_at       timestamptz not null default now(),
  last_settled_at timestamptz not null default now(),
  settled_micro   numeric(78,0) not null default 0 check (settled_micro >= 0),
  closed_at       timestamptz,
  close_reason    text check (close_reason in ('user_unstake','ownership_lost')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- CRITICAL: at most ONE active position per (contract, token_id) globally — a
-- Citizen can never simultaneously earn for two wallets / two positions.
create unique index if not exists hc_positions_one_active_per_token
  on public.hc_staking_positions (contract, token_id)
  where status = 'active';

create index if not exists hc_positions_wallet_status_idx
  on public.hc_staking_positions (wallet, status);
create index if not exists hc_positions_wallet_idx
  on public.hc_staking_positions (wallet);

drop trigger if exists hc_positions_set_updated_at on public.hc_staking_positions;
create or replace function public.hc_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger hc_positions_set_updated_at
  before update on public.hc_staking_positions
  for each row execute function public.hc_set_updated_at();

-- ============================================================================
-- 2. RLS — deny all to anon/authenticated (service role bypasses RLS)
-- ============================================================================
alter table public.hc_wallet_nonces     enable row level security;
alter table public.hc_sessions          enable row level security;
alter table public.hc_staking_positions enable row level security;

revoke all on public.hc_wallet_nonces     from anon, authenticated;
revoke all on public.hc_sessions          from anon, authenticated;
revoke all on public.hc_staking_positions from anon, authenticated;

-- ============================================================================
-- 3. SETTLEMENT HELPER (internal)
-- ============================================================================
-- Bank accrual for one position up to p_effective_ts (never beyond), advancing
-- last_settled_at by WHOLE seconds so sub-second remainder carries (no drift).
-- Floored micro-HC. p_effective_ts must be >= last_settled_at; if earlier we
-- credit nothing (conservative). Does not change status.
create or replace function public.hc_settle_position(
  p_id            uuid,
  p_effective_ts  timestamptz,
  p_micro_per_day numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last    timestamptz;
  v_elapsed bigint;
  v_accrued numeric;
begin
  select last_settled_at into v_last
    from public.hc_staking_positions where id = p_id for update;
  if v_last is null then return; end if;

  v_elapsed := floor(extract(epoch from (p_effective_ts - v_last)))::bigint;
  if v_elapsed <= 0 then return; end if;

  -- floored micro-HC for the elapsed whole seconds
  v_accrued := trunc((v_elapsed::numeric * p_micro_per_day) / 86400);

  update public.hc_staking_positions
     set settled_micro   = settled_micro + v_accrued,
         last_settled_at  = v_last + make_interval(secs => v_elapsed)
   where id = p_id;
end;
$$;

-- ============================================================================
-- 4. STAKE
-- ============================================================================
-- Server has ALREADY verified p_wallet owns every token in p_token_ids on-chain
-- at p_now. For each token: close any stale active position (previous owner who
-- transferred out — settled conservatively to its own last_settled_at, i.e. no
-- extra credit), then open a fresh active position starting at p_now.
create or replace function public.hc_stake(
  p_wallet        text,
  p_contract      text,
  p_token_ids     bigint[],
  p_now           timestamptz,
  p_micro_per_day numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet   text := lower(p_wallet);
  v_contract text := lower(p_contract);
  v_tid      bigint;
  v_stale    uuid;
  v_stale_last timestamptz;
  v_staked   bigint[] := '{}';
begin
  foreach v_tid in array coalesce(p_token_ids, '{}')
  loop
    -- close a stale active position for this token, if any (any wallet)
    select id, last_settled_at into v_stale, v_stale_last
      from public.hc_staking_positions
     where contract = v_contract and token_id = v_tid and status = 'active'
     for update;

    if v_stale is not null then
      -- conservative: no extra accrual for the unknown-ownership gap
      perform public.hc_settle_position(v_stale, v_stale_last, p_micro_per_day);
      update public.hc_staking_positions
         set status = 'closed', closed_at = p_now, close_reason = 'ownership_lost'
       where id = v_stale;
      v_stale := null;
    end if;

    insert into public.hc_staking_positions
      (wallet, contract, token_id, status, staked_at, last_settled_at, settled_micro)
    values
      (v_wallet, v_contract, v_tid, 'active', p_now, p_now, 0);

    v_staked := array_append(v_staked, v_tid);
  end loop;

  return jsonb_build_object('success', true, 'staked', to_jsonb(v_staked));
exception
  when others then
    return jsonb_build_object('success', false, 'code', 'stake_failed');
end;
$$;

-- ============================================================================
-- 5. UNSTAKE
-- ============================================================================
-- Settle each of the wallet's active positions to p_now, bank the points, and
-- close. Only the wallet's OWN active positions are affected. Earned points
-- remain in settled_micro permanently.
create or replace function public.hc_unstake(
  p_wallet        text,
  p_contract      text,
  p_token_ids     bigint[],
  p_now           timestamptz,
  p_micro_per_day numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet   text := lower(p_wallet);
  v_contract text := lower(p_contract);
  v_tid      bigint;
  v_id       uuid;
  v_closed   bigint[] := '{}';
begin
  foreach v_tid in array coalesce(p_token_ids, '{}')
  loop
    select id into v_id
      from public.hc_staking_positions
     where wallet = v_wallet and contract = v_contract
       and token_id = v_tid and status = 'active'
     for update;

    if v_id is not null then
      perform public.hc_settle_position(v_id, p_now, p_micro_per_day);
      update public.hc_staking_positions
         set status = 'closed', closed_at = p_now, close_reason = 'user_unstake'
       where id = v_id;
      v_closed := array_append(v_closed, v_tid);
    end if;
  end loop;

  return jsonb_build_object('success', true, 'unstaked', to_jsonb(v_closed));
end;
$$;

-- ============================================================================
-- 6. RECONCILE-CLOSE (ownership lost)
-- ============================================================================
-- Close a single active position whose NFT the server confirmed the wallet no
-- longer owns, settling up to p_effective_ts (the best-effort transfer time, or
-- the position's last_settled_at when unknown — never beyond).
create or replace function public.hc_close_lost(
  p_id            uuid,
  p_effective_ts  timestamptz,
  p_now           timestamptz,
  p_micro_per_day numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.hc_settle_position(p_id, p_effective_ts, p_micro_per_day);
  update public.hc_staking_positions
     set status = 'closed', closed_at = p_now, close_reason = 'ownership_lost'
   where id = p_id and status = 'active';
end;
$$;

-- ============================================================================
-- 7. GRANTS — service role only
-- ============================================================================
revoke execute on function public.hc_settle_position(uuid, timestamptz, numeric) from public;
revoke execute on function public.hc_stake(text, text, bigint[], timestamptz, numeric) from public;
revoke execute on function public.hc_unstake(text, text, bigint[], timestamptz, numeric) from public;
revoke execute on function public.hc_close_lost(uuid, timestamptz, timestamptz, numeric) from public;

grant execute on function public.hc_stake(text, text, bigint[], timestamptz, numeric) to service_role;
grant execute on function public.hc_unstake(text, text, bigint[], timestamptz, numeric) to service_role;
grant execute on function public.hc_close_lost(uuid, timestamptz, timestamptz, numeric) to service_role;

-- ============================================================================
-- Done. The Next.js server layer (service role) calls hc_stake / hc_unstake /
-- hc_close_lost and reads hc_staking_positions directly.
-- ============================================================================
