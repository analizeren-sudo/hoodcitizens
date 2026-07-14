-- ============================================================================
-- Hood Citizens — GTD WL system (production migration)
-- ----------------------------------------------------------------------------
-- Run this ENTIRE file once in the Supabase SQL Editor (Dashboard → SQL Editor).
-- It is idempotent: re-running it is safe.
--
-- What it creates:
--   * public.applications      — GTD WL submissions
--   * public.admin_users       — who may access the admin panel
--   * public.site_settings     — singleton feature flags (open / checker live)
--   * public.is_admin()        — secure admin check
--   * RPCs: submit_gtd_application, check_gtd_wallet_status,
--           review_gtd_application, get_public_site_settings, update_site_settings
--   * Row Level Security + explicit GRANT / REVOKE
--
-- Security model:
--   - The public (anon) role can ONLY call the whitelisted RPC functions.
--   - Direct INSERT/UPDATE/DELETE on applications is revoked from anon &
--     authenticated. All writes flow through SECURITY DEFINER functions.
--   - Only admin_users members pass is_admin(); admins read applications
--     through RLS and mutate them only via review_gtd_application().
-- ============================================================================

create extension if not exists pgcrypto;  -- provides gen_random_uuid()

-- ============================================================================
-- 1. TABLES
-- ============================================================================

create table if not exists public.applications (
  id                     uuid primary key default gen_random_uuid(),
  x_username             text not null,
  x_username_normalized  text not null,
  evm_wallet             text not null,
  evm_wallet_normalized  text not null,
  tweet_url              text,
  comment_url            text,
  status                 text not null default 'pending'
                           check (status in ('pending', 'approved', 'rejected')),
  admin_note             text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  reviewed_at            timestamptz,
  reviewed_by            uuid references auth.users(id)
);

-- Uniqueness: one application per wallet, per X account, per social link.
create unique index if not exists applications_username_norm_uq
  on public.applications (x_username_normalized);
create unique index if not exists applications_wallet_norm_uq
  on public.applications (evm_wallet_normalized);
create unique index if not exists applications_tweet_url_uq
  on public.applications (tweet_url) where tweet_url is not null;
create unique index if not exists applications_comment_url_uq
  on public.applications (comment_url) where comment_url is not null;

-- Query indexes for the admin dashboard (filter + sort + pagination).
create index if not exists applications_status_created_idx
  on public.applications (status, created_at desc);
create index if not exists applications_created_idx
  on public.applications (created_at desc);
create index if not exists applications_reviewed_idx
  on public.applications (reviewed_at desc);

create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);

create table if not exists public.site_settings (
  id                     integer primary key default 1 check (id = 1),
  applications_open      boolean not null default false,
  wallet_checker_enabled boolean not null default false,
  updated_at             timestamptz not null default now(),
  updated_by             uuid references auth.users(id)
);

-- Singleton seed row. Both flags start CLOSED.
insert into public.site_settings (id, applications_open, wallet_checker_enabled)
values (1, false, false)
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- keep updated_at fresh on any application update
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists applications_set_updated_at on public.applications;
create trigger applications_set_updated_at
  before update on public.applications
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2. ADMIN CHECK
-- ============================================================================
-- SECURITY DEFINER so it can read admin_users regardless of the caller's RLS.
-- Empty search_path + fully-qualified names prevent search_path hijacking.
-- Returns false for anon (auth.uid() is null) rather than erroring.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_users a where a.user_id = auth.uid()
  );
$$;

revoke execute on function public.is_admin() from public;
grant  execute on function public.is_admin() to anon, authenticated;

-- ============================================================================
-- 3. ROW LEVEL SECURITY
-- ============================================================================
alter table public.applications  enable row level security;
alter table public.admin_users   enable row level security;
alter table public.site_settings enable row level security;

-- applications: admins may SELECT; nobody gets direct write policies
-- (writes only happen inside SECURITY DEFINER RPCs, which bypass RLS).
drop policy if exists applications_admin_select on public.applications;
create policy applications_admin_select on public.applications
  for select to authenticated
  using (public.is_admin());

-- admin_users & site_settings: RLS enabled with NO policies = deny all direct
-- access. They are only reachable through the SECURITY DEFINER functions below.

-- ============================================================================
-- 4. TABLE GRANTS (defense in depth)
-- ============================================================================
-- Strip default table privileges, then hand back only what RLS should gate.
revoke all on public.applications  from anon, authenticated;
revoke all on public.admin_users   from anon, authenticated;
revoke all on public.site_settings from anon, authenticated;

-- Admin read of applications is still governed by the RLS policy above.
grant select on public.applications to authenticated;

-- ============================================================================
-- 5. PUBLIC SUBMISSION RPC
-- ============================================================================
create or replace function public.submit_gtd_application(
  p_x_username  text,
  p_evm_wallet  text,
  p_tweet_url   text default null,
  p_comment_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open        boolean;
  v_handle      text;
  v_handle_norm text;
  v_wallet      text;
  v_wallet_norm text;
  v_tweet       text;
  v_comment     text;
  v_id          uuid;
  v_constraint  text;
begin
  -- gate: applications must be open
  select applications_open into v_open from public.site_settings where id = 1;
  if not coalesce(v_open, false) then
    return jsonb_build_object('success', false, 'code', 'applications_closed');
  end if;

  -- X username: trim, strip leading @(s), validate handle shape
  v_handle := btrim(coalesce(p_x_username, ''));
  v_handle := regexp_replace(v_handle, '^@+', '');
  if v_handle !~ '^[A-Za-z0-9_]{1,15}$' then
    return jsonb_build_object('success', false, 'code', 'invalid_username');
  end if;
  v_handle_norm := lower(v_handle);

  -- EVM wallet: trim, validate, store lowercase
  v_wallet := btrim(coalesce(p_evm_wallet, ''));
  if v_wallet !~ '^0x[0-9a-fA-F]{40}$' then
    return jsonb_build_object('success', false, 'code', 'invalid_wallet');
  end if;
  v_wallet_norm := lower(v_wallet);

  -- Tweet URL (optional): if present must be an x.com / twitter.com status URL
  v_tweet := nullif(btrim(coalesce(p_tweet_url, '')), '');
  if v_tweet is not null
     and v_tweet !~* '^https://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]+/status/[0-9]+' then
    return jsonb_build_object('success', false, 'code', 'invalid_tweet_url');
  end if;

  -- Comment URL (optional): same rule
  v_comment := nullif(btrim(coalesce(p_comment_url, '')), '');
  if v_comment is not null
     and v_comment !~* '^https://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]+/status/[0-9]+' then
    return jsonb_build_object('success', false, 'code', 'invalid_comment_url');
  end if;

  -- friendly duplicate pre-checks
  if exists (select 1 from public.applications where evm_wallet_normalized = v_wallet_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_wallet');
  end if;
  if exists (select 1 from public.applications where x_username_normalized = v_handle_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_username');
  end if;
  if v_tweet is not null
     and exists (select 1 from public.applications where tweet_url = v_tweet) then
    return jsonb_build_object('success', false, 'code', 'duplicate_social_link');
  end if;
  if v_comment is not null
     and exists (select 1 from public.applications where comment_url = v_comment) then
    return jsonb_build_object('success', false, 'code', 'duplicate_social_link');
  end if;

  -- Status is ALWAYS forced to 'pending' — callers cannot influence it.
  insert into public.applications (
    x_username, x_username_normalized,
    evm_wallet, evm_wallet_normalized,
    tweet_url, comment_url, status
  )
  values (
    v_handle, v_handle_norm,
    v_wallet, v_wallet_norm,
    v_tweet, v_comment, 'pending'
  )
  returning id into v_id;

  return jsonb_build_object(
    'success', true,
    'code', 'submitted',
    'application_id', v_id,
    'status', 'pending'
  );

exception
  when unique_violation then
    -- race-condition fallback: map the violated constraint to a friendly code
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'applications_wallet_norm_uq' then
      return jsonb_build_object('success', false, 'code', 'duplicate_wallet');
    elsif v_constraint = 'applications_username_norm_uq' then
      return jsonb_build_object('success', false, 'code', 'duplicate_username');
    elsif v_constraint in ('applications_tweet_url_uq', 'applications_comment_url_uq') then
      return jsonb_build_object('success', false, 'code', 'duplicate_social_link');
    else
      return jsonb_build_object('success', false, 'code', 'unknown_error');
    end if;
  when others then
    -- never leak internal error text to the public
    return jsonb_build_object('success', false, 'code', 'unknown_error');
end;
$$;

revoke execute on function public.submit_gtd_application(text, text, text, text) from public;
grant  execute on function public.submit_gtd_application(text, text, text, text) to anon, authenticated;

-- ============================================================================
-- 6. PUBLIC WALLET CHECKER RPC
-- ============================================================================
-- Returns ONLY status information. Never exposes username, links, note, etc.
create or replace function public.check_gtd_wallet_status(
  p_evm_wallet text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled     boolean;
  v_wallet_norm text;
  v_status      text;
  v_reviewed_at timestamptz;
begin
  select wallet_checker_enabled into v_enabled from public.site_settings where id = 1;
  if not coalesce(v_enabled, false) then
    return jsonb_build_object('success', false, 'code', 'checker_not_live');
  end if;

  if coalesce(btrim(p_evm_wallet), '') !~ '^0x[0-9a-fA-F]{40}$' then
    return jsonb_build_object('success', false, 'code', 'invalid_wallet');
  end if;
  v_wallet_norm := lower(btrim(p_evm_wallet));

  select status, reviewed_at
    into v_status, v_reviewed_at
    from public.applications
   where evm_wallet_normalized = v_wallet_norm;

  if v_status is null then
    return jsonb_build_object('success', true, 'found', false, 'status', null);
  end if;

  return jsonb_build_object(
    'success', true,
    'found', true,
    'status', v_status,
    'reviewed_at', v_reviewed_at
  );
end;
$$;

revoke execute on function public.check_gtd_wallet_status(text) from public;
grant  execute on function public.check_gtd_wallet_status(text) to anon, authenticated;

-- ============================================================================
-- 7. ADMIN REVIEW RPC
-- ============================================================================
create or replace function public.review_gtd_application(
  p_application_id uuid,
  p_status         text,
  p_admin_note     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.applications;
begin
  if not public.is_admin() then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  if p_status not in ('approved', 'rejected', 'pending') then
    return jsonb_build_object('success', false, 'code', 'invalid_status');
  end if;

  if p_status = 'pending' then
    -- reset to pending clears review metadata
    update public.applications
       set status      = 'pending',
           reviewed_at = null,
           reviewed_by = null,
           admin_note  = p_admin_note
     where id = p_application_id
     returning * into v_row;
  else
    update public.applications
       set status      = p_status,
           reviewed_at = now(),
           reviewed_by = auth.uid(),
           admin_note  = p_admin_note
     where id = p_application_id
     returning * into v_row;
  end if;

  if v_row.id is null then
    return jsonb_build_object('success', false, 'code', 'record_not_found');
  end if;

  return jsonb_build_object(
    'success', true,
    'code', 'reviewed',
    'application_id', v_row.id,
    'status', v_row.status,
    'reviewed_at', v_row.reviewed_at
  );
end;
$$;

revoke execute on function public.review_gtd_application(uuid, text, text) from public;
grant  execute on function public.review_gtd_application(uuid, text, text) to authenticated;

-- ============================================================================
-- 8. SITE SETTINGS RPCs
-- ============================================================================
-- Public read: exposes only the two booleans, nothing else.
create or replace function public.get_public_site_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'applications_open',      coalesce(applications_open, false),
    'wallet_checker_enabled', coalesce(wallet_checker_enabled, false)
  )
  from public.site_settings
  where id = 1;
$$;

revoke execute on function public.get_public_site_settings() from public;
grant  execute on function public.get_public_site_settings() to anon, authenticated;

-- Admin write: toggle the flags.
create or replace function public.update_site_settings(
  p_applications_open      boolean,
  p_wallet_checker_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  update public.site_settings
     set applications_open      = p_applications_open,
         wallet_checker_enabled = p_wallet_checker_enabled,
         updated_at             = now(),
         updated_by             = auth.uid()
   where id = 1;

  return jsonb_build_object(
    'success', true,
    'applications_open', p_applications_open,
    'wallet_checker_enabled', p_wallet_checker_enabled
  );
end;
$$;

revoke execute on function public.update_site_settings(boolean, boolean) from public;
grant  execute on function public.update_site_settings(boolean, boolean) to authenticated;

-- ============================================================================
-- Done. Next: create the admin auth user in the Dashboard, then run
-- supabase/admin-bootstrap.sql to grant it admin rights.
-- ============================================================================
