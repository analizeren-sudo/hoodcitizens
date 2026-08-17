-- ============================================================================
-- Hood Citizens — Missions + one-time point adjustments (audit ledger)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent.
--
-- ADDITIVE only. Mission rewards are credited via hc_points_adjustments and
-- NEVER mutate hc_staking_positions — staking accrual math is untouched. A
-- wallet's total HC = (live staking micro) + (sum of adjustments micro).
--
-- Reward accounting is integer micro-HC (1 HC = 1,000,000 micro), matching the
-- staking ledger. Rewards are read from hc_missions inside the claim RPC — the
-- client can never influence the amount.
--
-- Trust model: service-role only; anon/authenticated denied. Eligibility
-- (owns/stakes/genesis) is verified by the trusted server layer BEFORE the claim
-- RPC is called; the RPC guarantees atomicity + single-claim + correct reward.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. TABLES
-- ============================================================================
create table if not exists public.hc_missions (
  id           uuid primary key default gen_random_uuid(),
  key          text not null unique,
  title        text not null,
  description  text not null default '',
  criteria     jsonb not null,
  reward_micro numeric(78,0) not null check (reward_micro >= 0),
  active       boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.hc_mission_claims (
  id           uuid primary key default gen_random_uuid(),
  wallet       text not null,
  mission_id   uuid not null references public.hc_missions(id) on delete cascade,
  reward_micro numeric(78,0) not null check (reward_micro >= 0),
  claimed_at   timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  unique (wallet, mission_id)
);
create index if not exists hc_mission_claims_wallet_idx on public.hc_mission_claims (wallet);

-- Auditable, append-only point adjustments (mission rewards, future manual credits).
create table if not exists public.hc_points_adjustments (
  id           uuid primary key default gen_random_uuid(),
  wallet       text not null,
  amount_micro numeric(78,0) not null,
  reason       text not null,
  mission_id   uuid references public.hc_missions(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists hc_points_adjustments_wallet_idx on public.hc_points_adjustments (wallet);

drop trigger if exists hc_missions_set_updated_at on public.hc_missions;
create or replace function public.hc_missions_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger hc_missions_set_updated_at
  before update on public.hc_missions
  for each row execute function public.hc_missions_set_updated_at();

-- ============================================================================
-- 2. RLS — deny all
-- ============================================================================
alter table public.hc_missions           enable row level security;
alter table public.hc_mission_claims      enable row level security;
alter table public.hc_points_adjustments  enable row level security;
revoke all on public.hc_missions          from anon, authenticated;
revoke all on public.hc_mission_claims    from anon, authenticated;
revoke all on public.hc_points_adjustments from anon, authenticated;

-- ============================================================================
-- 3. SEED — V1 missions (idempotent by key). Rewards in micro-HC.
-- Keep in sync with lib/missionsCriteria.ts INITIAL_MISSIONS.
-- ============================================================================
insert into public.hc_missions (key, title, description, criteria, reward_micro, sort_order) values
  ('welcome_to_the_hood', 'Welcome to the Hood', 'Connect your wallet and enter the Hood.',
     '{"kind":"profile_exists"}'::jsonb,           25000000000::numeric,  10),
  ('holder',             'Holder',              'Own at least 1 Hood Citizen.',
     '{"kind":"own_count","min":1}'::jsonb,        50000000000::numeric,  20),
  ('collector',          'Collector',           'Own at least 3 Hood Citizens.',
     '{"kind":"own_count","min":3}'::jsonb,       150000000000::numeric,  30),
  ('staker',             'Staker',              'Have at least 1 Citizen actively staked.',
     '{"kind":"stake_count","min":1}'::jsonb,     100000000000::numeric,  40),
  ('deep_in_the_hood',   'Deep in the Hood',    'Have at least 3 Citizens actively staked.',
     '{"kind":"stake_count","min":3}'::jsonb,     300000000000::numeric,  50),
  ('genesis',            'Genesis',             'Be a currently-active Genesis Citizen.',
     '{"kind":"genesis_active"}'::jsonb,          100000000000::numeric,  60)
on conflict (key) do update
  set title       = excluded.title,
      description = excluded.description,
      criteria    = excluded.criteria,
      reward_micro = excluded.reward_micro,
      sort_order  = excluded.sort_order;

-- ============================================================================
-- 4. CLAIM RPC — transactional, single-claim, server-priced
-- ============================================================================
-- The reward amount is read FROM the mission row (never from the caller). The
-- unique(wallet, mission_id) constraint + this transaction guarantee a claim and
-- its adjustment are created together, exactly once. Eligibility must be verified
-- by the server BEFORE calling.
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
  v_wallet  text := lower(p_wallet);
  v_mid     uuid;
  v_reward  numeric;
  v_active  boolean;
begin
  select id, reward_micro, active into v_mid, v_reward, v_active
    from public.hc_missions where key = p_mission_key;

  if v_mid is null or not coalesce(v_active, false) then
    return jsonb_build_object('success', false, 'code', 'mission_unavailable');
  end if;

  -- Atomic single-claim: on conflict do nothing → row count tells us if new.
  insert into public.hc_mission_claims (wallet, mission_id, reward_micro, claimed_at)
  values (v_wallet, v_mid, v_reward, p_now)
  on conflict (wallet, mission_id) do nothing;

  if not found then
    return jsonb_build_object('success', false, 'code', 'already_claimed');
  end if;

  -- Credit the reward in the SAME transaction.
  insert into public.hc_points_adjustments (wallet, amount_micro, reason, mission_id)
  values (v_wallet, v_reward, 'mission:' || p_mission_key, v_mid);

  return jsonb_build_object('success', true, 'mission_key', p_mission_key, 'reward_micro', v_reward::text);
end;
$$;

-- ============================================================================
-- 5. GRANTS — service role only
-- ============================================================================
revoke execute on function public.hc_claim_mission(text, text, timestamptz) from public;
grant  execute on function public.hc_claim_mission(text, text, timestamptz) to service_role;

-- Done.
