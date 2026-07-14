-- ============================================================================
-- Hood Citizens — wire the live announcement post into GTD WL submissions
-- ----------------------------------------------------------------------------
-- Run this ENTIRE file once in the Supabase SQL Editor AFTER
-- 20260714_harden_submission_limits.sql. It is idempotent and production-safe.
--
-- The announcement post is now LIVE, so all six community tasks are mandatory:
--   follow_x, like_pinned, repost_pinned, comment_pinned, post_about,
--   submit_wallet. This migration:
--     * ADDs per-task completion booleans (nullable-with-default; existing
--       rows keep their data — nothing is dropped or renamed).
--     * Replaces submit_gtd_application with the SAME validation plus:
--         - normalize tweet/comment links (strip query string + trailing slash)
--         - require ALL six task claims + a tweet link + a comment link
--         - reject a comment link that points at the original announcement post
--         - reject a comment link equal to the post link
--         - record the per-task booleans alongside the existing task_claims jsonb
--
-- IMPORTANT: task claims are STILL not real X verification. The RPC records the
-- self-reported claim and forces status = 'pending'; an admin verifies manually.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Per-task completion booleans (idempotent; task_claims jsonb is kept too)
-- ----------------------------------------------------------------------------
alter table public.applications
  add column if not exists follow_completed  boolean not null default false;
alter table public.applications
  add column if not exists like_completed    boolean not null default false;
alter table public.applications
  add column if not exists repost_completed  boolean not null default false;
alter table public.applications
  add column if not exists comment_completed boolean not null default false;
alter table public.applications
  add column if not exists post_completed    boolean not null default false;

-- ----------------------------------------------------------------------------
-- 2. Replace the public submission RPC (same 6-arg signature)
-- ----------------------------------------------------------------------------
create or replace function public.submit_gtd_application(
  p_x_username   text,
  p_evm_wallet   text,
  p_tweet_url    text  default null,
  p_comment_url  text  default null,
  p_task_claims  jsonb default null,
  p_task_version text  default 'v1'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open          boolean;
  v_handle        text;
  v_handle_norm   text;
  v_wallet        text;
  v_wallet_norm   text;
  v_tweet         text;
  v_comment       text;
  v_comment_id    text;
  v_id            uuid;
  v_constraint    text;
  -- task claim flags
  v_follow        boolean;
  v_post          boolean;
  v_swallet       boolean;
  v_like          boolean;
  v_repost        boolean;
  v_comment_c     boolean;
  v_claims        jsonb;
  v_version       text;
  -- the live announcement post id (see lib/links.ts TARGET_POST_ID)
  c_target_id constant text := '2077089668173078621';
begin
  -- gate: applications must be open
  select applications_open into v_open from public.site_settings where id = 1;
  if not coalesce(v_open, false) then
    return jsonb_build_object('success', false, 'code', 'applications_closed');
  end if;

  -- ==========================================================================
  -- HARD LENGTH CAPS: reject oversized inputs before any other processing.
  -- ==========================================================================
  if length(coalesce(p_x_username, '')) > 100 then
    return jsonb_build_object('success', false, 'code', 'invalid_username');
  end if;
  if length(coalesce(p_evm_wallet, '')) > 100 then
    return jsonb_build_object('success', false, 'code', 'invalid_wallet');
  end if;
  if length(coalesce(p_tweet_url, '')) > 400 then
    return jsonb_build_object('success', false, 'code', 'invalid_tweet_url');
  end if;
  if length(coalesce(p_comment_url, '')) > 400 then
    return jsonb_build_object('success', false, 'code', 'invalid_comment_url');
  end if;
  if length(coalesce(p_task_version, '')) > 32 then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
  end if;
  if p_task_claims is not null and pg_column_size(p_task_claims) > 2048 then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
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

  -- Post (tweet) link: normalize (drop query string + trailing slash), then
  -- validate the whole string is a single …/status/<id> link.
  v_tweet := nullif(btrim(coalesce(p_tweet_url, '')), '');
  if v_tweet is not null then
    v_tweet := regexp_replace(v_tweet, '[?#].*$', '');
    v_tweet := regexp_replace(v_tweet, '/+$', '');
    if v_tweet !~* '^https?://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]+/status/[0-9]+$' then
      return jsonb_build_object('success', false, 'code', 'invalid_tweet_url');
    end if;
  end if;

  -- Comment link: normalize + validate the same way.
  v_comment := nullif(btrim(coalesce(p_comment_url, '')), '');
  if v_comment is not null then
    v_comment := regexp_replace(v_comment, '[?#].*$', '');
    v_comment := regexp_replace(v_comment, '/+$', '');
    if v_comment !~* '^https?://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]+/status/[0-9]+$' then
      return jsonb_build_object('success', false, 'code', 'invalid_comment_url');
    end if;
    -- The comment link must be the user's OWN reply, not the original post.
    v_comment_id := substring(v_comment from '/status/([0-9]+)$');
    if v_comment_id = c_target_id then
      return jsonb_build_object('success', false, 'code', 'comment_is_original_post');
    end if;
  end if;

  -- Post link and comment link must reference different posts.
  if v_tweet is not null and v_comment is not null
     and lower(v_tweet) = lower(v_comment) then
    return jsonb_build_object('success', false, 'code', 'post_equals_comment');
  end if;

  -- --------------------------------------------------------------------------
  -- Community-task claims — all six are mandatory now the post is live.
  -- Server re-validates every flag; the client-supplied counts are ignored.
  -- --------------------------------------------------------------------------
  if p_task_claims is null or jsonb_typeof(p_task_claims) <> 'object' then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
  end if;

  v_follow    := coalesce((p_task_claims->>'follow_x')::boolean, false);
  v_post      := coalesce((p_task_claims->>'post_about')::boolean, false);
  v_swallet   := coalesce((p_task_claims->>'submit_wallet')::boolean, false);
  v_like      := coalesce((p_task_claims->>'like_pinned')::boolean, false);
  v_repost    := coalesce((p_task_claims->>'repost_pinned')::boolean, false);
  v_comment_c := coalesce((p_task_claims->>'comment_pinned')::boolean, false);

  -- Every task must be claimed complete.
  if not (v_follow and v_post and v_swallet
          and v_like and v_repost and v_comment_c) then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
  end if;

  -- Proof links are required: post_about needs a tweet, comment_pinned a comment.
  if v_tweet is null or v_comment is null then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
  end if;

  -- Normalized claims snapshot (all six active + complete).
  v_claims := jsonb_build_object(
    'follow_x',       true,
    'like_pinned',    true,
    'repost_pinned',  true,
    'comment_pinned', true,
    'post_about',     true,
    'submit_wallet',  true
  );

  v_version := coalesce(nullif(btrim(p_task_version), ''), 'v1');

  -- friendly duplicate pre-checks
  if exists (select 1 from public.applications where evm_wallet_normalized = v_wallet_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_wallet');
  end if;
  if exists (select 1 from public.applications where x_username_normalized = v_handle_norm) then
    return jsonb_build_object('success', false, 'code', 'duplicate_username');
  end if;
  if exists (select 1 from public.applications where tweet_url = v_tweet) then
    return jsonb_build_object('success', false, 'code', 'duplicate_social_link');
  end if;
  if exists (select 1 from public.applications where comment_url = v_comment) then
    return jsonb_build_object('success', false, 'code', 'duplicate_social_link');
  end if;

  -- Status is ALWAYS forced to 'pending' — callers cannot influence it.
  insert into public.applications (
    x_username, x_username_normalized,
    evm_wallet, evm_wallet_normalized,
    tweet_url, comment_url, status,
    task_claims, task_version, active_task_count, completed_task_count,
    follow_completed, like_completed, repost_completed,
    comment_completed, post_completed
  )
  values (
    v_handle, v_handle_norm,
    v_wallet, v_wallet_norm,
    v_tweet, v_comment, 'pending',
    v_claims, v_version, 6, 6,
    true, true, true, true, true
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
    return jsonb_build_object('success', false, 'code', 'unknown_error');
end;
$$;

revoke execute on function
  public.submit_gtd_application(text, text, text, text, jsonb, text) from public;
grant execute on function
  public.submit_gtd_application(text, text, text, text, jsonb, text)
  to anon, authenticated;

-- ============================================================================
-- Done. Existing grants, RLS, indexes and the other RPCs are unchanged.
-- ============================================================================
