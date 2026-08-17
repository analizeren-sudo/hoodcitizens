-- ============================================================================
-- Hood Citizens — Genesis Citizen cohort + recovery window + membership
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent (safe to re-run).
--
-- Scope: ADDITIVE only. Touches nothing in the GTD/mint/admin system or the
-- existing HC staking ledger. The Genesis cohort is the frozen set of exactly
-- 489 NFTs minted in the first mint phase. Future mints can NEVER become Genesis
-- (they are simply never inserted into hc_genesis_tokens after finalization).
--
-- Trust model (identical to 20260817_hc_points_staking):
--   * All access via the SERVICE ROLE from the Next.js trusted server layer.
--   * anon / authenticated get NO access and CANNOT execute these functions.
--   * On-chain ownership is verified by the server BEFORE state-changing calls;
--     the RPCs add DB-level atomicity and ENFORCE the one-way lifecycle so a bug
--     or a stale cache can never reactivate a revoked/ineligible member.
--
-- Lifecycle (irreversible):
--   pre_activation → recovery → locked_active → permanently_revoked
--                            └→ ineligible (window closed without qualifying)
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

-- The frozen 489. token_id is the PK; original_minter is the mint recipient
-- (Transfer.to from the zero address), stored lowercase.
create table if not exists public.hc_genesis_tokens (
  token_id        bigint primary key,
  original_minter text not null,
  mint_block      bigint,
  mint_tx         text,
  minted_at       timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists hc_genesis_tokens_minter_idx
  on public.hc_genesis_tokens (original_minter);

-- Singleton config / cohort + recovery-window metadata.
create table if not exists public.hc_genesis_config (
  id                         integer primary key default 1 check (id = 1),
  genesis_count              integer not null default 0,
  genesis_finalized          boolean not null default false,
  finalized_at               timestamptz,
  recovery_activated         boolean not null default false,
  recovery_window_started_at timestamptz,
  recovery_window_ends_at    timestamptz,
  updated_at                 timestamptz not null default now()
);
insert into public.hc_genesis_config (id) values (1) on conflict (id) do nothing;

-- Persistent per-original-minter membership. This is the authoritative record
-- future airdrop systems query for historical eligibility.
create table if not exists public.hc_genesis_members (
  wallet                    text primary key,
  qualified_during_recovery boolean not null default false,
  locked_eligible           boolean not null default false,
  currently_active          boolean not null default false,
  locked_at                 timestamptz,
  revoked_at                timestamptz,
  revocation_reason         text check (revocation_reason in ('ownership_lost')),
  last_ownership_check_at   timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index if not exists hc_genesis_members_active_idx
  on public.hc_genesis_members (currently_active);
create index if not exists hc_genesis_members_locked_idx
  on public.hc_genesis_members (locked_eligible);

drop trigger if exists hc_genesis_members_set_updated_at on public.hc_genesis_members;
create or replace function public.hc_genesis_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger hc_genesis_members_set_updated_at
  before update on public.hc_genesis_members
  for each row execute function public.hc_genesis_set_updated_at();

-- ============================================================================
-- 2. RLS — deny all to anon/authenticated (service role bypasses RLS)
-- ============================================================================
alter table public.hc_genesis_tokens  enable row level security;
alter table public.hc_genesis_config  enable row level security;
alter table public.hc_genesis_members enable row level security;

revoke all on public.hc_genesis_tokens  from anon, authenticated;
revoke all on public.hc_genesis_config  from anon, authenticated;
revoke all on public.hc_genesis_members from anon, authenticated;

-- ============================================================================
-- 3. SEED (pre-finalization only)
-- ============================================================================
-- Insert/replace Genesis tokens from a JSON array of
--   [{ "token_id": 1, "original_minter": "0x..", "mint_block": 123,
--      "mint_tx": "0x..", "minted_at": "2026-..Z" }, ...]
-- REFUSES to run once the cohort is finalized, so the 489 can never expand.
create or replace function public.hc_genesis_seed(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_final boolean;
  v_count integer;
begin
  select genesis_finalized into v_final from public.hc_genesis_config where id = 1;
  if coalesce(v_final, false) then
    return jsonb_build_object('success', false, 'code', 'already_finalized');
  end if;

  insert into public.hc_genesis_tokens (token_id, original_minter, mint_block, mint_tx, minted_at)
  select
    (r->>'token_id')::bigint,
    lower(r->>'original_minter'),
    nullif(r->>'mint_block','')::bigint,
    nullif(r->>'mint_tx',''),
    nullif(r->>'minted_at','')::timestamptz
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
  on conflict (token_id) do update
    set original_minter = excluded.original_minter,
        mint_block      = excluded.mint_block,
        mint_tx         = excluded.mint_tx,
        minted_at       = excluded.minted_at;

  select count(*) into v_count from public.hc_genesis_tokens;
  update public.hc_genesis_config set genesis_count = v_count, updated_at = now() where id = 1;
  return jsonb_build_object('success', true, 'count', v_count);
end;
$$;

-- ============================================================================
-- 4. FINALIZE (requires EXACTLY 489)
-- ============================================================================
create or replace function public.hc_genesis_finalize()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_final boolean;
begin
  select genesis_finalized into v_final from public.hc_genesis_config where id = 1;
  if coalesce(v_final, false) then
    return jsonb_build_object('success', false, 'code', 'already_finalized');
  end if;

  select count(*) into v_count from public.hc_genesis_tokens;
  if v_count <> 489 then
    return jsonb_build_object('success', false, 'code', 'count_not_489', 'count', v_count);
  end if;

  update public.hc_genesis_config
     set genesis_finalized = true, genesis_count = 489, finalized_at = now(), updated_at = now()
   where id = 1;
  return jsonb_build_object('success', true, 'count', 489);
end;
$$;

-- ============================================================================
-- 5. ACTIVATE RECOVERY WINDOW (explicit, one-way, launch-controlled)
-- ============================================================================
-- Starts the single 24h window. REFUSES unless the cohort is finalized and the
-- window has not already been activated (cannot restart / reset).
create or replace function public.hc_genesis_activate_recovery(
  p_now              timestamptz,
  p_duration_seconds integer default 86400
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_final boolean;
  v_act   boolean;
begin
  select genesis_finalized, recovery_activated into v_final, v_act
    from public.hc_genesis_config where id = 1;
  if not coalesce(v_final, false) then
    return jsonb_build_object('success', false, 'code', 'not_finalized');
  end if;
  if coalesce(v_act, false) then
    return jsonb_build_object('success', false, 'code', 'already_activated');
  end if;
  if coalesce(p_duration_seconds, 0) <= 0 then
    return jsonb_build_object('success', false, 'code', 'invalid_duration');
  end if;

  update public.hc_genesis_config
     set recovery_activated         = true,
         recovery_window_started_at = p_now,
         recovery_window_ends_at    = p_now + make_interval(secs => p_duration_seconds),
         updated_at                 = now()
   where id = 1;

  return jsonb_build_object(
    'success', true,
    'started_at', p_now,
    'ends_at', p_now + make_interval(secs => p_duration_seconds)
  );
end;
$$;

-- ============================================================================
-- 6. PERSIST MEMBER (enforces the one-way lifecycle at the DB layer)
-- ============================================================================
-- The server computes the desired next state (lib/genesisState.evaluateGenesis)
-- and passes it here. This function is defense-in-depth: it will NEVER move a
-- member out of a terminal state (revoked / locked-ineligible) and never clears
-- a revocation. Illegal transitions are ignored (returns the unchanged row's
-- state) rather than applied.
create or replace function public.hc_genesis_persist_member(
  p_wallet            text,
  p_qualified         boolean,
  p_locked_eligible   boolean,
  p_currently_active  boolean,
  p_locked_at         timestamptz,
  p_revoked_at        timestamptz,
  p_revocation_reason text,
  p_now               timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
  v_row    public.hc_genesis_members;
begin
  select * into v_row from public.hc_genesis_members where wallet = v_wallet for update;

  if found then
    -- Terminal states are immutable. Never reactivate.
    if v_row.revoked_at is not null then
      return jsonb_build_object('success', true, 'code', 'terminal_revoked', 'changed', false);
    end if;
    if v_row.locked_at is not null and v_row.locked_eligible = false then
      return jsonb_build_object('success', true, 'code', 'terminal_ineligible', 'changed', false);
    end if;

    -- A revocation must set currently_active=false; guard against inconsistency.
    if p_revoked_at is not null and p_currently_active = true then
      return jsonb_build_object('success', false, 'code', 'invalid_revoke');
    end if;

    update public.hc_genesis_members
       set qualified_during_recovery = p_qualified,
           locked_eligible           = p_locked_eligible,
           currently_active          = p_currently_active,
           locked_at                 = coalesce(v_row.locked_at, p_locked_at),
           revoked_at                = coalesce(v_row.revoked_at, p_revoked_at),
           revocation_reason         = coalesce(v_row.revocation_reason, p_revocation_reason),
           last_ownership_check_at   = p_now
     where wallet = v_wallet;
    return jsonb_build_object('success', true, 'changed', true);
  else
    -- New record. A brand-new member can never be born already revoked.
    if p_revoked_at is not null then
      return jsonb_build_object('success', false, 'code', 'invalid_new_revoked');
    end if;
    insert into public.hc_genesis_members
      (wallet, qualified_during_recovery, locked_eligible, currently_active,
       locked_at, revoked_at, revocation_reason, last_ownership_check_at)
    values
      (v_wallet, p_qualified, p_locked_eligible, p_currently_active,
       p_locked_at, null, null, p_now);
    return jsonb_build_object('success', true, 'changed', true, 'created', true);
  end if;
end;
$$;

-- ============================================================================
-- 7. GRANTS — service role only
-- ============================================================================
revoke execute on function public.hc_genesis_seed(jsonb) from public;
revoke execute on function public.hc_genesis_finalize() from public;
revoke execute on function public.hc_genesis_activate_recovery(timestamptz, integer) from public;
revoke execute on function public.hc_genesis_persist_member(text, boolean, boolean, boolean, timestamptz, timestamptz, text, timestamptz) from public;

grant execute on function public.hc_genesis_seed(jsonb) to service_role;
grant execute on function public.hc_genesis_finalize() to service_role;
grant execute on function public.hc_genesis_activate_recovery(timestamptz, integer) to service_role;
grant execute on function public.hc_genesis_persist_member(text, boolean, boolean, boolean, timestamptz, timestamptz, text, timestamptz) to service_role;

-- Done.
