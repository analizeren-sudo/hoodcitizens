-- ============================================================================
-- Hood Citizens — 24h Leaderboard snapshots + entries
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent.
--
-- ADDITIVE only. The cron builder (lib/leaderboard.ts) computes ranks off the
-- existing staking ledger (READ ONLY — it never settles/mutates positions) plus
-- mission adjustments, then writes a snapshot. The frontend reads the latest
-- COMPLETE snapshot; a failed/building run never replaces the live board.
--
-- Concurrency: a single-row lock table (pooler-safe, unlike session advisory
-- locks under pgbouncer) prevents overlapping builds.
--
-- Trust model: service-role only; anon/authenticated denied.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. TABLES
-- ============================================================================
create table if not exists public.hc_leaderboard_snapshots (
  id           uuid primary key default gen_random_uuid(),
  status       text not null default 'building' check (status in ('building','complete','failed')),
  computed_at  timestamptz,
  total_ranked integer not null default 0,
  created_at   timestamptz not null default now()
);
create index if not exists hc_lb_snapshots_status_idx
  on public.hc_leaderboard_snapshots (status, computed_at desc);

create table if not exists public.hc_leaderboard_entries (
  id              uuid primary key default gen_random_uuid(),
  snapshot_id     uuid not null references public.hc_leaderboard_snapshots(id) on delete cascade,
  rank            integer not null,
  wallet          text not null,
  points_micro    numeric(78,0) not null default 0,
  staked_count    integer not null default 0,
  is_genesis      boolean not null default false,
  x_username      text,
  first_staked_at timestamptz
);
create index if not exists hc_lb_entries_snapshot_rank_idx
  on public.hc_leaderboard_entries (snapshot_id, rank);
create index if not exists hc_lb_entries_snapshot_wallet_idx
  on public.hc_leaderboard_entries (snapshot_id, wallet);

-- Single-row build lock (pooler-safe).
create table if not exists public.hc_leaderboard_lock (
  id           integer primary key default 1 check (id = 1),
  locked_until timestamptz,
  holder       uuid
);
insert into public.hc_leaderboard_lock (id) values (1) on conflict (id) do nothing;

-- ============================================================================
-- 2. RLS — deny all
-- ============================================================================
alter table public.hc_leaderboard_snapshots enable row level security;
alter table public.hc_leaderboard_entries   enable row level security;
alter table public.hc_leaderboard_lock       enable row level security;
revoke all on public.hc_leaderboard_snapshots from anon, authenticated;
revoke all on public.hc_leaderboard_entries   from anon, authenticated;
revoke all on public.hc_leaderboard_lock       from anon, authenticated;

-- ============================================================================
-- 3. RPCs
-- ============================================================================

-- Try to start a build. Atomically acquires the lock (respecting a stale-lock
-- timeout) and opens a 'building' snapshot. Returns null id if another build
-- currently holds the lock.
create or replace function public.hc_leaderboard_begin(
  p_now          timestamptz,
  p_lock_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_holder uuid := gen_random_uuid();
  v_got    integer;
  v_id     uuid;
begin
  update public.hc_leaderboard_lock
     set locked_until = p_now + make_interval(secs => greatest(p_lock_seconds, 60)),
         holder       = v_holder
   where id = 1
     and (locked_until is null or locked_until < p_now);
  get diagnostics v_got = row_count;
  if v_got = 0 then
    return jsonb_build_object('acquired', false);
  end if;

  insert into public.hc_leaderboard_snapshots (status) values ('building') returning id into v_id;
  return jsonb_build_object('acquired', true, 'snapshot_id', v_id, 'holder', v_holder);
end;
$$;

-- Bulk-write entries for a building snapshot from a JSON array of
--  [{ "rank":1, "wallet":"0x..", "points_micro":"123", "staked_count":2,
--     "is_genesis":true, "x_username":"foo", "first_staked_at":"..Z" }, ...]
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
    (snapshot_id, rank, wallet, points_micro, staked_count, is_genesis, x_username, first_staked_at)
  select
    p_snapshot_id,
    (e->>'rank')::integer,
    lower(e->>'wallet'),
    coalesce((e->>'points_micro')::numeric, 0),
    coalesce((e->>'staked_count')::integer, 0),
    coalesce((e->>'is_genesis')::boolean, false),
    nullif(e->>'x_username',''),
    nullif(e->>'first_staked_at','')::timestamptz
  from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) as e;

  get diagnostics v_n = row_count;
  return jsonb_build_object('success', true, 'written', v_n);
end;
$$;

-- Mark a snapshot complete and release the lock (only if this holder still owns it).
create or replace function public.hc_leaderboard_complete(
  p_snapshot_id uuid,
  p_holder      uuid,
  p_total       integer,
  p_now         timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.hc_leaderboard_snapshots
     set status = 'complete', computed_at = p_now, total_ranked = p_total
   where id = p_snapshot_id and status = 'building';

  update public.hc_leaderboard_lock
     set locked_until = null, holder = null
   where id = 1 and holder = p_holder;

  return jsonb_build_object('success', true);
end;
$$;

-- Mark a snapshot failed and release the lock.
create or replace function public.hc_leaderboard_fail(
  p_snapshot_id uuid,
  p_holder      uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.hc_leaderboard_snapshots
     set status = 'failed'
   where id = p_snapshot_id and status = 'building';
  update public.hc_leaderboard_lock
     set locked_until = null, holder = null
   where id = 1 and holder = p_holder;
  return jsonb_build_object('success', true);
end;
$$;

-- ============================================================================
-- 4. GRANTS — service role only
-- ============================================================================
revoke execute on function public.hc_leaderboard_begin(timestamptz, integer) from public;
revoke execute on function public.hc_leaderboard_write_entries(uuid, jsonb) from public;
revoke execute on function public.hc_leaderboard_complete(uuid, uuid, integer, timestamptz) from public;
revoke execute on function public.hc_leaderboard_fail(uuid, uuid) from public;

grant execute on function public.hc_leaderboard_begin(timestamptz, integer) to service_role;
grant execute on function public.hc_leaderboard_write_entries(uuid, jsonb) to service_role;
grant execute on function public.hc_leaderboard_complete(uuid, uuid, integer, timestamptz) to service_role;
grant execute on function public.hc_leaderboard_fail(uuid, uuid) to service_role;

-- Done.
