-- ============================================================================
-- Hood Citizens — Discord linking (Path B: wallet verification → Discord roles)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent + ADDITIVE only.
--
-- Extends the existing wallet-centric profile (hc_profiles) with a Discord
-- identity, mirroring the X (Twitter) linking security model exactly:
--   - one Discord account belongs to AT MOST one wallet (discord_user_id UNIQUE
--     where non-null);
--   - a Discord account already owned by a DIFFERENT wallet is NEVER silently
--     moved — the link RPC rejects it (code 'linked_to_other_wallet');
--   - re-linking to the SAME wallet is idempotent.
--
-- Reuses the existing hc_oauth_state table (PKCE code_verifier + CSRF state) for
-- the Discord OAuth flow — no new OAuth-state table is needed.
--
-- Trust model: service-role only; anon/authenticated denied (hc_profiles RLS was
-- already enabled + revoked by 20260818_hc_profiles.sql — unchanged here).
-- ============================================================================

-- ============================================================================
-- 1. COLUMNS — additive on the existing profile table.
-- ============================================================================
alter table public.hc_profiles add column if not exists discord_user_id   text;
alter table public.hc_profiles add column if not exists discord_username   text;
alter table public.hc_profiles add column if not exists discord_linked_at  timestamptz;

-- One Discord identity → at most one wallet. Partial unique (most rows have no
-- Discord). Mirrors hc_profiles_x_user_id_uq.
create unique index if not exists hc_profiles_discord_user_id_uq
  on public.hc_profiles (discord_user_id) where discord_user_id is not null;

-- ============================================================================
-- 2. RPCs — mirror hc_link_x / hc_unlink_x.
-- ============================================================================

-- Link a Discord identity to a wallet. Enforces one-Discord-per-wallet: a
-- discord_user_id owned by a DIFFERENT wallet is rejected (never silently
-- moved). Re-linking to the same wallet is idempotent.
create or replace function public.hc_link_discord(
  p_wallet           text,
  p_discord_user_id  text,
  p_discord_username text,
  p_now              timestamptz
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
  if coalesce(btrim(p_discord_user_id), '') = '' then
    return jsonb_build_object('success', false, 'code', 'invalid_discord_user_id');
  end if;

  select wallet into v_owner
    from public.hc_profiles
   where discord_user_id = p_discord_user_id
   for update;

  if v_owner is not null and v_owner <> v_wallet then
    return jsonb_build_object('success', false, 'code', 'linked_to_other_wallet');
  end if;

  insert into public.hc_profiles (wallet, discord_user_id, discord_username, discord_linked_at)
  values (v_wallet, p_discord_user_id, p_discord_username, p_now)
  on conflict (wallet) do update
    set discord_user_id   = excluded.discord_user_id,
        discord_username  = excluded.discord_username,
        discord_linked_at = excluded.discord_linked_at;

  return jsonb_build_object('success', true, 'discord_username', p_discord_username);
exception
  when unique_violation then
    -- Race: another wallet grabbed this discord_user_id between check and upsert.
    return jsonb_build_object('success', false, 'code', 'linked_to_other_wallet');
end;
$$;

-- Disconnect Discord from a wallet (frees the discord_user_id for future linking).
create or replace function public.hc_unlink_discord(p_wallet text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet text := lower(p_wallet);
begin
  update public.hc_profiles
     set discord_user_id = null, discord_username = null, discord_linked_at = null
   where wallet = v_wallet;
  return jsonb_build_object('success', true);
end;
$$;

-- ============================================================================
-- 3. GRANTS — service role only (mirrors the X RPCs).
-- ============================================================================
revoke execute on function public.hc_link_discord(text, text, text, timestamptz) from public;
revoke execute on function public.hc_unlink_discord(text, timestamptz) from public;

grant execute on function public.hc_link_discord(text, text, text, timestamptz) to service_role;
grant execute on function public.hc_unlink_discord(text, timestamptz) to service_role;

-- Done.
