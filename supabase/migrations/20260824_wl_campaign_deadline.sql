-- ============================================================================
-- Hood Citizens — WL Campaign 72-hour deadline (server-authoritative)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. ADDITIVE, non-destructive, safely rerunnable.
--
-- Adds a server-authoritative 72h auto-close to the NEW WL campaign. The original
-- WL migration (20260820_wl_campaign.sql) has already run in production and is NOT
-- edited here — this migration only:
--   1. adds public.site_settings.wl_campaign_closes_at (nullable timestamptz),
--   2. replaces get_wl_campaign_settings() to return effective-open + deadline + server_now,
--   3. replaces set_wl_campaign_open(boolean) to set/clear the deadline (now()+72h / null),
--   4. replaces submit_wl_campaign_application(...) to gate on flag AND deadline.
--
-- CRITICAL: running this migration must NOT start the timer. The column is added
-- NULLABLE with NO default, and effective-open requires a non-null deadline in the
-- future — so with the campaign currently CLOSED the timer stays unset until an
-- admin clicks OPEN in /admin. Database now() is the sole time authority.
--
-- Preserves all existing validation, normalization, RLS, grants (submit is still
-- service_role-only), rate limiting (in the API route) and duplicate protection.
-- Does NOT modify or delete any WL applications, and does NOT touch the original
-- GTD system or its flags.
-- ============================================================================

-- 1. Additive deadline column. NULL ⇒ no active window (campaign effectively closed).
alter table public.site_settings
  add column if not exists wl_campaign_closes_at timestamptz;

-- 2. Public settings RPC → EFFECTIVE open + authoritative deadline + server clock.
-- Effective open is true ONLY when the admin flag is true AND a deadline is set AND
-- database now() is before it. When the deadline passes, this flips to false with no
-- admin action (the enforcement authority), and the countdown source is server_now.
create or replace function public.get_wl_campaign_settings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
        'wl_campaign_open',
          (coalesce(wl_campaign_open, false)
           and wl_campaign_closes_at is not null
           and now() < wl_campaign_closes_at),
        'wl_campaign_closes_at',
          case when wl_campaign_closes_at is null then null
               else to_char(wl_campaign_closes_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end,
        'server_now', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )
       from public.site_settings where id = 1),
    jsonb_build_object(
      'wl_campaign_open', false,
      'wl_campaign_closes_at', null,
      'server_now', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    )
  );
$$;

revoke execute on function public.get_wl_campaign_settings() from public;
grant  execute on function public.get_wl_campaign_settings() to anon, authenticated;

-- 3. Admin toggle → OPEN sets a FRESH now()+72h deadline; CLOSE clears it.
-- Reopening a previously closed/expired campaign always starts a new 72h window.
create or replace function public.set_wl_campaign_open(p_open boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows   integer;
  v_closes timestamptz;
begin
  if not public.is_admin() then
    return jsonb_build_object('success', false, 'code', 'unauthorized');
  end if;

  -- DB now() is the authority: opening always stamps a fresh 72h window.
  if coalesce(p_open, false) then
    v_closes := now() + interval '72 hours';
  else
    v_closes := null;  -- manual close clears/invalidates the active deadline
  end if;

  update public.site_settings
     set wl_campaign_open      = coalesce(p_open, false),
         wl_campaign_closes_at = v_closes,
         updated_at            = now(),
         updated_by            = auth.uid()
   where id = 1;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('success', false, 'code', 'settings_missing');
  end if;

  return jsonb_build_object(
    'success', true,
    'wl_campaign_open', coalesce(p_open, false),
    'wl_campaign_closes_at',
      case when v_closes is null then null
           else to_char(v_closes at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end,
    'server_now', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
end;
$$;

revoke execute on function public.set_wl_campaign_open(boolean) from public;
grant  execute on function public.set_wl_campaign_open(boolean) to authenticated;

-- 4. Public submission RPC → gate on BOTH the open flag AND the deadline, using
-- database now(). This is the server-side enforcement: once now() >= the deadline,
-- every submission is rejected with campaign_closed even if the frontend is bypassed
-- and even though no admin closed it. All other logic is byte-for-byte the original.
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
  v_closes        timestamptz;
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
  -- gate: campaign must be OPEN and STRICTLY BEFORE its 72h deadline (DB now()).
  select wl_campaign_open, wl_campaign_closes_at
    into v_open, v_closes
    from public.site_settings where id = 1;
  if not (coalesce(v_open, false)
          and v_closes is not null
          and now() < v_closes) then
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
    return jsonb_build_object('success', false, 'code', 'unknown_error');
end;
$$;

-- Direct-RPC bypass prevention preserved: submit is service_role-only.
revoke execute on function public.submit_wl_campaign_application(text, text, text, text) from public, anon, authenticated;
grant  execute on function public.submit_wl_campaign_application(text, text, text, text) to service_role;

-- Done. The campaign stays CLOSED until an admin clicks OPEN (which stamps a fresh
-- now()+72h deadline). No WL applications, GTD flags, or other systems are touched.
