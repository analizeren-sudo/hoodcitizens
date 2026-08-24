-- ============================================================================
-- Hood Citizens — NEW WL Campaign ("Next Chapter") system
-- ----------------------------------------------------------------------------
-- Run this ENTIRE file once in the Supabase SQL Editor (Dashboard → SQL Editor).
-- It is idempotent and safely rerunnable: re-running it never destroys data and
-- recovers a partially-created table by adding only what is missing.
--
-- This is a COMPLETELY SEPARATE campaign from the original GTD WL system.
--   * The original `public.applications` table (GTD WL) is NOT touched.
--   * The existing applications_open / wallet_checker_enabled flags and every
--     RPC that reads them are NOT touched.
--   * Genesis eligibility / recovery / ownership history is NOT touched.
--   * A brand-new table stores this campaign's applications in isolation.
--
-- What it creates:
--   * public.wl_campaign_applications  — new-campaign WL submissions
--   * site_settings.wl_campaign_open   — a NEW, independent open/closed flag
--                                        (starts CLOSED; never auto-opened)
--   * RPCs: submit_wl_campaign_application, get_wl_campaign_settings,
--           set_wl_campaign_open, review_wl_campaign_application,
--           review_wl_campaign_applications_bulk
--   * Row Level Security + explicit GRANT / REVOKE (mirrors the GTD security
--     model: anon may only call whitelisted SECURITY DEFINER RPCs).
--
-- Reuses (does not modify) the existing public.is_admin() and
-- public.set_updated_at() helpers created by the GTD migration
-- (20260714_hood_citizens_gtd_system.sql). Those must already exist — run the
-- GTD migration first. Both are relied on with their existing signatures:
--   public.is_admin()        returns boolean
--   public.set_updated_at()  returns trigger
-- ============================================================================

create extension if not exists pgcrypto;  -- gen_random_uuid()

-- ============================================================================
-- 1. NEW CAMPAIGN OPEN/CLOSED FLAG (additive column on the shared settings row)
-- ----------------------------------------------------------------------------
-- Added as a NEW column so the existing applications_open / wallet_checker_enabled
-- flags — and every RPC that reads them — keep working unchanged. Defaults to
-- false so the campaign is CLOSED until an admin explicitly opens it.
-- ============================================================================
alter table public.site_settings
  add column if not exists wl_campaign_open boolean not null default false;

-- Ensure the settings singleton (id = 1) exists. The GTD migration already seeds
-- this exact row with this exact pattern, so this is the schema's documented
-- singleton-recovery behavior — NOT a fabricated row. Only the primary key is
-- supplied; every other column keeps its own default and, on conflict, nothing
-- is overwritten. This makes set_wl_campaign_open able to update a real row.
insert into public.site_settings (id) values (1) on conflict (id) do nothing;

-- ============================================================================
-- 2. CAMPAIGN APPLICATIONS TABLE
-- ============================================================================
create table if not exists public.wl_campaign_applications (
  id                          uuid primary key default gen_random_uuid(),
  evm_wallet                  text not null,
  evm_wallet_normalized       text not null,
  x_username                  text not null,
  x_username_normalized       text not null,
  discord_username            text not null,
  discord_username_normalized text not null,
  -- Attribution: where the applicant came from. Sanitized slug from ?ref=…,
  -- or 'organic' when no referral was present. Examples: organic, discord, x,
  -- a community collab slug, a campaign slug. NOTE: Discord/X usernames here are
  -- UNVERIFIED, self-reported application data — the public form is intentionally
  -- unauthenticated. Admins verify before approval.
  source                      text not null default 'organic',
  status                      text not null default 'pending'
                                constraint wl_campaign_status_chk
                                check (status in ('pending', 'approved', 'rejected')),
  admin_note                  text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  reviewed_at                 timestamptz,
  reviewed_by                 uuid references auth.users(id),
  -- Database-level length caps (defense in depth; the RPC also caps inputs).
  constraint wl_campaign_evm_wallet_len_chk    check (char_length(evm_wallet) <= 100),
  constraint wl_campaign_x_username_len_chk    check (char_length(x_username) <= 100),
  constraint wl_campaign_discord_len_chk       check (char_length(discord_username) <= 100),
  constraint wl_campaign_source_len_chk        check (char_length(source) <= 40),
  constraint wl_campaign_admin_note_len_chk    check (admin_note is null or char_length(admin_note) <= 2000)
);

-- --------------------------------------------------------------------------
-- Partial-state recovery: if a previous run created the table without one of
-- these columns/constraints, add only what is missing. Columns are added
-- NULLABLE here (an ALTER can't safely add NOT NULL without a default to a
-- table that may already hold rows); the CREATE TABLE above is the source of
-- truth for a fresh install. All statements are no-ops on a complete table.
-- --------------------------------------------------------------------------
alter table public.wl_campaign_applications
  add column if not exists evm_wallet                  text,
  add column if not exists evm_wallet_normalized       text,
  add column if not exists x_username                  text,
  add column if not exists x_username_normalized       text,
  add column if not exists discord_username            text,
  add column if not exists discord_username_normalized text,
  add column if not exists source                      text default 'organic',
  add column if not exists status                      text default 'pending',
  add column if not exists admin_note                  text,
  add column if not exists created_at                  timestamptz default now(),
  add column if not exists updated_at                  timestamptz default now(),
  add column if not exists reviewed_at                 timestamptz,
  add column if not exists reviewed_by                 uuid;

-- Re-add any constraint that a prior partial run left off. `not valid` avoids a
-- full-table rescan (and won't fail on pre-existing legacy rows); it still
-- enforces the rule on every new insert/update. No-op on a complete table.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('wl_campaign_status_chk',         'status in (''pending'', ''approved'', ''rejected'')'),
      ('wl_campaign_evm_wallet_len_chk', 'char_length(evm_wallet) <= 100'),
      ('wl_campaign_x_username_len_chk', 'char_length(x_username) <= 100'),
      ('wl_campaign_discord_len_chk',    'char_length(discord_username) <= 100'),
      ('wl_campaign_source_len_chk',     'char_length(source) <= 40'),
      ('wl_campaign_admin_note_len_chk', 'admin_note is null or char_length(admin_note) <= 2000')
    ) as c(name, expr)
  loop
    if not exists (
      select 1 from pg_constraint
       where conname = r.name
         and conrelid = 'public.wl_campaign_applications'::regclass
    ) then
      execute format(
        'alter table public.wl_campaign_applications add constraint %I check (%s) not valid',
        r.name, r.expr
      );
    end if;
  end loop;
end$$;

-- Partial-state hardening. The ALTER…ADD COLUMN block above can only add the
-- recovered columns NULLABLE (an ALTER cannot add NOT NULL without a default).
-- A NULLABLE normalized column would silently defeat the unique indexes below,
-- because SQL treats every NULL as distinct — so two rows could carry NULL
-- normalized wallets/handles and both survive. Promote them back to NOT NULL,
-- but ONLY when the table is empty. This is the sole realistic partial-recovery
-- state (this migration has never run in production, so a half-created table
-- cannot hold rows), it is always safe (no rows ⇒ SET NOT NULL cannot fail),
-- and it is a pure no-op on a fresh install (the CREATE TABLE already made these
-- NOT NULL) or on any populated table (skipped). It never rewrites or drops data.
do $$
begin
  if not exists (select 1 from public.wl_campaign_applications limit 1) then
    alter table public.wl_campaign_applications
      alter column evm_wallet                  set not null,
      alter column evm_wallet_normalized       set not null,
      alter column x_username                  set not null,
      alter column x_username_normalized       set not null,
      alter column discord_username            set not null,
      alter column discord_username_normalized set not null,
      alter column source                      set not null,
      alter column status                      set not null;
  end if;
end$$;

-- Uniqueness: one application per wallet, per X account, per Discord account.
-- These are the final, race-safe authority for duplicate rejection.
create unique index if not exists wl_campaign_wallet_norm_uq
  on public.wl_campaign_applications (evm_wallet_normalized);
create unique index if not exists wl_campaign_xuser_norm_uq
  on public.wl_campaign_applications (x_username_normalized);
create unique index if not exists wl_campaign_discord_norm_uq
  on public.wl_campaign_applications (discord_username_normalized);

-- Query indexes for the admin dashboard (filter + group + sort + paginate).
create index if not exists wl_campaign_source_idx
  on public.wl_campaign_applications (source);
create index if not exists wl_campaign_status_created_idx
  on public.wl_campaign_applications (status, created_at desc);
create index if not exists wl_campaign_created_idx
  on public.wl_campaign_applications (created_at desc);

-- keep updated_at fresh (reuses the GTD-created trigger function).
drop trigger if exists wl_campaign_set_updated_at on public.wl_campaign_applications;
create trigger wl_campaign_set_updated_at
  before update on public.wl_campaign_applications
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 3. ROW LEVEL SECURITY + GRANTS (mirrors the GTD model)
-- ----------------------------------------------------------------------------
-- anon: NO direct table access at all (only whitelisted RPCs below).
-- authenticated: SELECT is granted but gated by an is_admin() RLS policy, so an
-- ordinary logged-in user still sees zero rows. All writes flow exclusively
-- through the SECURITY DEFINER RPCs.
-- ============================================================================
alter table public.wl_campaign_applications enable row level security;

drop policy if exists wl_campaign_admin_select on public.wl_campaign_applications;
create policy wl_campaign_admin_select on public.wl_campaign_applications
  for select to authenticated
  using (public.is_admin());

revoke all on public.wl_campaign_applications from anon, authenticated;
grant select on public.wl_campaign_applications to authenticated; -- gated by RLS

-- ============================================================================
-- 4. PUBLIC SUBMISSION RPC
-- ----------------------------------------------------------------------------
-- Intentionally callable by anon (the WL form is public + unauthenticated).
-- Validates and normalizes every input server-side, forces status = 'pending',
-- and never leaks internal error text. Hard length caps run FIRST so nothing
-- unbounded is ever validated, normalized or stored.
-- ============================================================================
create or replace function public.submit_wl_campaign_application(
  p_evm_wallet       text,
  p_x_username       text,
  p_discord_username text,
  p_source           text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open          boolean;
  v_wallet        text;
  v_wallet_norm   text;
  v_handle        text;
  v_handle_norm   text;
  v_discord       text;
  v_discord_norm  text;
  v_source        text;
  v_id            uuid;
  v_constraint    text;
begin
  -- gate: this campaign must be open
  select wl_campaign_open into v_open from public.site_settings where id = 1;
  if not coalesce(v_open, false) then
    return jsonb_build_object('success', false, 'code', 'campaign_closed');
  end if;

  -- HARD LENGTH CAPS (audit): reject oversized inputs before any other work.
  if length(coalesce(p_evm_wallet, '')) > 100 then
    return jsonb_build_object('success', false, 'code', 'invalid_wallet');
  end if;
  if length(coalesce(p_x_username, '')) > 100 then
    return jsonb_build_object('success', false, 'code', 'invalid_x_username');
  end if;
  if length(coalesce(p_discord_username, '')) > 100 then
    return jsonb_build_object('success', false, 'code', 'invalid_discord_username');
  end if;

  -- EVM wallet: trim, validate, store lowercase
  v_wallet := btrim(coalesce(p_evm_wallet, ''));
  if v_wallet !~ '^0x[0-9a-fA-F]{40}$' then
    return jsonb_build_object('success', false, 'code', 'invalid_wallet');
  end if;
  v_wallet_norm := lower(v_wallet);

  -- X username: trim, strip leading @(s), validate handle shape
  v_handle := btrim(coalesce(p_x_username, ''));
  v_handle := regexp_replace(v_handle, '^@+', '');
  if v_handle !~ '^[A-Za-z0-9_]{1,15}$' then
    return jsonb_build_object('success', false, 'code', 'invalid_x_username');
  end if;
  v_handle_norm := lower(v_handle);

  -- Discord username: trim, strip leading @(s). Accept modern usernames
  -- (2–32 of a–z, 0–9, . or _) and legacy name#1234 handles, case-insensitive.
  v_discord := btrim(coalesce(p_discord_username, ''));
  v_discord := regexp_replace(v_discord, '^@+', '');
  if v_discord !~ '^[A-Za-z0-9._]{2,32}(#[0-9]{4})?$' then
    return jsonb_build_object('success', false, 'code', 'invalid_discord_username');
  end if;
  v_discord_norm := lower(v_discord);

  -- Source / referral: sanitize to a safe slug, default to 'organic'. Truncate
  -- an oversized raw value first so a huge ?ref= can never be processed at length.
  v_source := lower(btrim(left(coalesce(p_source, ''), 200)));
  v_source := regexp_replace(v_source, '[^a-z0-9_-]', '', 'g');
  v_source := left(v_source, 40);
  if v_source = '' then
    v_source := 'organic';
  end if;

  -- friendly duplicate pre-checks
  if exists (select 1 from public.wl_campaign_applications
             where evm_wallet_normalized = v_wallet_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_wallet');
  end if;
  if exists (select 1 from public.wl_campaign_applications
             where x_username_normalized = v_handle_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_x_username');
  end if;
  if exists (select 1 from public.wl_campaign_applications
             where discord_username_normalized = v_discord_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_discord_username');
  end if;

  -- Status is ALWAYS forced to 'pending' — callers cannot influence it.
  insert into public.wl_campaign_applications (
    evm_wallet, evm_wallet_normalized,
    x_username, x_username_normalized,
    discord_username, discord_username_normalized,
    source, status
  )
  values (
    v_wallet, v_wallet_norm,
    v_handle, v_handle_norm,
    v_discord, v_discord_norm,
    v_source, 'pending'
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
    -- race-condition fallback: map the violated unique index to a friendly code
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'wl_campaign_wallet_norm_uq' then
      return jsonb_build_object('success', false, 'code', 'duplicate_wallet');
    elsif v_constraint = 'wl_campaign_xuser_norm_uq' then
      return jsonb_build_object('success', false, 'code', 'duplicate_x_username');
    elsif v_constraint = 'wl_campaign_discord_norm_uq' then
      return jsonb_build_object('success', false, 'code', 'duplicate_discord_username');
    else
      return jsonb_build_object('success', false, 'code', 'unknown_error');
    end if;
  when others then
    -- never leak internal error text to the public
    return jsonb_build_object('success', false, 'code', 'unknown_error');
end;
$$;

-- Direct-RPC bypass prevention. The public form no longer calls this RPC from
-- the browser — it posts to the Next.js API route (app/api/wl-campaign/apply),
-- which applies an IP rate limit and then invokes this RPC with the service-role
-- client. Executable ONLY by service_role (the role the server-side Supabase
-- client authenticates as via SUPABASE_SERVICE_ROLE_KEY); anon and ordinary
-- authenticated browser clients cannot call it directly, so the rate limit
-- cannot be bypassed by hitting PostgREST straight. Idempotent / rerunnable.
revoke execute on function public.submit_wl_campaign_application(text, text, text, text) from public, anon, authenticated;
grant  execute on function public.submit_wl_campaign_application(text, text, text, text) to service_role;

-- ============================================================================
-- 5. PUBLIC SETTINGS RPC (campaign open/closed only)
-- ----------------------------------------------------------------------------
-- Always returns a predictable, fully-populated object. If the settings row is
-- unexpectedly missing, it returns the CLOSED default rather than null/empty.
-- ============================================================================
create or replace function public.get_wl_campaign_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('wl_campaign_open', coalesce(wl_campaign_open, false))
       from public.site_settings
      where id = 1),
    jsonb_build_object('wl_campaign_open', false)
  );
$$;

revoke execute on function public.get_wl_campaign_settings() from public;
grant  execute on function public.get_wl_campaign_settings() to anon, authenticated;

-- ============================================================================
-- 6. ADMIN CONTROLS
-- ============================================================================
-- Toggle the campaign flag (admin only). Independent of the GTD flags. Returns
-- success=false when NO settings row was updated (never reports a phantom
-- success against a missing singleton).
create or replace function public.set_wl_campaign_open(p_open boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if not public.is_admin() then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  update public.site_settings
     set wl_campaign_open = coalesce(p_open, false),
         updated_at       = now(),
         updated_by       = auth.uid()
   where id = 1;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('success', false, 'code', 'settings_missing');
  end if;

  return jsonb_build_object('success', true, 'wl_campaign_open', coalesce(p_open, false));
end;
$$;

revoke execute on function public.set_wl_campaign_open(boolean) from public;
grant  execute on function public.set_wl_campaign_open(boolean) to authenticated;

-- Approve / reject / reset a single campaign application (admin only).
create or replace function public.review_wl_campaign_application(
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
  v_row  public.wl_campaign_applications;
  v_note text := left(p_admin_note, 2000);
begin
  if not public.is_admin() then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  if p_status not in ('approved', 'rejected', 'pending') then
    return jsonb_build_object('success', false, 'code', 'invalid_status');
  end if;

  if p_status = 'pending' then
    update public.wl_campaign_applications
       set status      = 'pending',
           reviewed_at = null,
           reviewed_by = null,
           admin_note  = v_note
     where id = p_application_id
     returning * into v_row;
  else
    update public.wl_campaign_applications
       set status      = p_status,
           reviewed_at = now(),
           reviewed_by = auth.uid(),
           admin_note  = v_note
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

revoke execute on function public.review_wl_campaign_application(uuid, text, text) from public;
grant  execute on function public.review_wl_campaign_application(uuid, text, text) to authenticated;

-- Bulk approve / reject / reset many applications in one atomic call (admin
-- only). Caps the batch size, validates status, and reports how many rows moved.
create or replace function public.review_wl_campaign_applications_bulk(
  p_application_ids uuid[],
  p_status          text,
  p_admin_note      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
  v_note text := left(p_admin_note, 2000);
begin
  if not public.is_admin() then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  if p_status not in ('approved', 'rejected', 'pending') then
    return jsonb_build_object('success', false, 'code', 'invalid_status');
  end if;

  if p_application_ids is null or array_length(p_application_ids, 1) is null then
    return jsonb_build_object('success', false, 'code', 'no_ids');
  end if;

  if array_length(p_application_ids, 1) > 1000 then
    return jsonb_build_object('success', false, 'code', 'too_many_ids');
  end if;

  if p_status = 'pending' then
    update public.wl_campaign_applications
       set status      = 'pending',
           reviewed_at = null,
           reviewed_by = null,
           admin_note  = v_note
     where id = any(p_application_ids);
  else
    update public.wl_campaign_applications
       set status      = p_status,
           reviewed_at = now(),
           reviewed_by = auth.uid(),
           admin_note  = v_note
     where id = any(p_application_ids);
  end if;

  get diagnostics v_rows = row_count;
  return jsonb_build_object(
    'success', true,
    'code', 'reviewed',
    'status', p_status,
    'updated', v_rows
  );
end;
$$;

revoke execute on function public.review_wl_campaign_applications_bulk(uuid[], text, text) from public;
grant  execute on function public.review_wl_campaign_applications_bulk(uuid[], text, text) to authenticated;

-- ============================================================================
-- Done. The campaign starts CLOSED (wl_campaign_open = false). Open it from the
-- Admin panel → "WL Campaign · Next Chapter" toggle when you are ready to
-- announce. The Genesis GTD Free Mint allowlist is exported separately from the
-- Genesis panel and never merges with this campaign's data.
-- ============================================================================
