-- ============================================================================
-- Hood Citizens — wallet-centric profiles + X (Twitter) OAuth state
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent.
--
-- ADDITIVE only. Profile identity is the authenticated SIWE wallet (see
-- lib/hcAuth). Email is OPTIONAL + UNVERIFIED and is never an auth mechanism.
-- One X account may belong to at most one wallet (x_user_id UNIQUE).
--
-- Trust model: service-role only; anon/authenticated denied; the OAuth
-- code_verifier + state live server-side and are never exposed to the browser.
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- 1. TABLES
-- ============================================================================
create table if not exists public.hc_profiles (
  wallet         text primary key,
  x_user_id      text,
  x_username     text,
  x_avatar_url   text,
  x_linked_at    timestamptz,
  email          text,
  email_verified boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- One X identity → at most one wallet. Partial unique (many rows have no X).
create unique index if not exists hc_profiles_x_user_id_uq
  on public.hc_profiles (x_user_id) where x_user_id is not null;

drop trigger if exists hc_profiles_set_updated_at on public.hc_profiles;
create or replace function public.hc_profiles_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger hc_profiles_set_updated_at
  before update on public.hc_profiles
  for each row execute function public.hc_profiles_set_updated_at();

-- Short-lived OAuth 2.0 (PKCE + CSRF state) records. The code_verifier is
-- server-only; state is single-use and wallet-bound.
create table if not exists public.hc_oauth_state (
  state         text primary key,
  wallet        text not null,
  code_verifier text not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  used_at       timestamptz
);
create index if not exists hc_oauth_state_expires_idx on public.hc_oauth_state (expires_at);

-- ============================================================================
-- 2. RLS — deny all
-- ============================================================================
alter table public.hc_profiles    enable row level security;
alter table public.hc_oauth_state enable row level security;
revoke all on public.hc_profiles    from anon, authenticated;
revoke all on public.hc_oauth_state from anon, authenticated;

-- ============================================================================
-- 3. RPCs
-- ============================================================================

-- Ensure a profile row exists for a wallet (used by "Welcome to the Hood").
create or replace function public.hc_ensure_profile(p_wallet text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
begin
  insert into public.hc_profiles (wallet) values (v_wallet)
    on conflict (wallet) do nothing;
  return jsonb_build_object('success', true);
end;
$$;

-- Link an X identity to a wallet. Enforces one-X-per-wallet: an x_user_id owned
-- by a DIFFERENT wallet is rejected (never silently moved). Re-linking to the
-- same wallet is idempotent.
create or replace function public.hc_link_x(
  p_wallet       text,
  p_x_user_id    text,
  p_x_username   text,
  p_x_avatar_url text,
  p_now          timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
  v_owner  text;
begin
  if coalesce(btrim(p_x_user_id), '') = '' then
    return jsonb_build_object('success', false, 'code', 'invalid_x_user_id');
  end if;

  select wallet into v_owner
    from public.hc_profiles
   where x_user_id = p_x_user_id
   for update;

  if v_owner is not null and v_owner <> v_wallet then
    return jsonb_build_object('success', false, 'code', 'linked_to_other_wallet');
  end if;

  insert into public.hc_profiles (wallet, x_user_id, x_username, x_avatar_url, x_linked_at)
  values (v_wallet, p_x_user_id, p_x_username, p_x_avatar_url, p_now)
  on conflict (wallet) do update
    set x_user_id    = excluded.x_user_id,
        x_username   = excluded.x_username,
        x_avatar_url = excluded.x_avatar_url,
        x_linked_at  = excluded.x_linked_at;

  return jsonb_build_object('success', true, 'x_username', p_x_username);
exception
  when unique_violation then
    -- Race: another wallet grabbed this x_user_id between the check and upsert.
    return jsonb_build_object('success', false, 'code', 'linked_to_other_wallet');
end;
$$;

-- Disconnect X from a wallet (frees the x_user_id for future linking).
create or replace function public.hc_unlink_x(p_wallet text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
begin
  update public.hc_profiles
     set x_user_id = null, x_username = null, x_avatar_url = null, x_linked_at = null
   where wallet = v_wallet;
  return jsonb_build_object('success', true);
end;
$$;

-- Set/clear an optional, unverified email. Basic shape check; app also validates.
create or replace function public.hc_set_email(p_wallet text, p_email text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    return jsonb_build_object('success', false, 'code', 'invalid_email');
  end if;
  insert into public.hc_profiles (wallet, email, email_verified)
  values (v_wallet, v_email, false)
  on conflict (wallet) do update
    set email = excluded.email, email_verified = false;
  return jsonb_build_object('success', true);
end;
$$;

-- ============================================================================
-- 4. GRANTS — service role only
-- ============================================================================
revoke execute on function public.hc_ensure_profile(text, timestamptz) from public;
revoke execute on function public.hc_link_x(text, text, text, text, timestamptz) from public;
revoke execute on function public.hc_unlink_x(text, timestamptz) from public;
revoke execute on function public.hc_set_email(text, text, timestamptz) from public;

grant execute on function public.hc_ensure_profile(text, timestamptz) to service_role;
grant execute on function public.hc_link_x(text, text, text, text, timestamptz) to service_role;
grant execute on function public.hc_unlink_x(text, timestamptz) to service_role;
grant execute on function public.hc_set_email(text, text, timestamptz) to service_role;

-- Done.
