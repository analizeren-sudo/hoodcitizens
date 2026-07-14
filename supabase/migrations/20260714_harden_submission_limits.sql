-- ============================================================================
-- Hood Citizens — harden submission input limits (security audit fix)
-- ----------------------------------------------------------------------------
-- Run this ENTIRE file once in the Supabase SQL Editor AFTER
-- 20260714_add_task_claims.sql. It is idempotent and production-safe.
--
-- Why: the tweet/comment URL checks are anchored only at the START of the
-- string, so a syntactically valid prefix followed by megabytes of junk was
-- accepted and stored. p_task_version and p_task_claims were also unbounded.
-- This replaces submit_gtd_application with the SAME logic plus hard length
-- caps on every free-length input. No client change is required — the caps
-- are far above anything a legitimate submission produces.
--
--   * p_x_username  ≤ 100 chars raw (regex still enforces ≤ 15 after trim)
--   * p_evm_wallet  ≤ 100 chars raw (regex still enforces exactly 42)
--   * p_tweet_url   ≤ 400 chars (real X status URLs are < 100)
--   * p_comment_url ≤ 400 chars
--   * p_task_version ≤ 32 chars
--   * p_task_claims  ≤ 2 KB serialized
-- ============================================================================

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
  v_id            uuid;
  v_constraint    text;
  -- task claim flags
  v_follow        boolean;
  v_post          boolean;
  v_swallet       boolean;
  v_like          boolean;
  v_repost        boolean;
  v_comment_c     boolean;
  v_pinned_active boolean;
  v_active_count  integer;
  v_done_count    integer;
  v_claims        jsonb;
  v_version       text;
begin
  -- gate: applications must be open
  select applications_open into v_open from public.site_settings where id = 1;
  if not coalesce(v_open, false) then
    return jsonb_build_object('success', false, 'code', 'applications_closed');
  end if;

  -- ==========================================================================
  -- HARD LENGTH CAPS (audit fix): reject oversized inputs before any other
  -- processing so nothing unbounded is ever validated, normalized or stored.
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

  -- Tweet URL: format-validate if present
  v_tweet := nullif(btrim(coalesce(p_tweet_url, '')), '');
  if v_tweet is not null
     and v_tweet !~* '^https://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]+/status/[0-9]+' then
    return jsonb_build_object('success', false, 'code', 'invalid_tweet_url');
  end if;

  -- Comment URL: format-validate if present
  v_comment := nullif(btrim(coalesce(p_comment_url, '')), '');
  if v_comment is not null
     and v_comment !~* '^https://(www\.)?(x|twitter)\.com/[A-Za-z0-9_]+/status/[0-9]+' then
    return jsonb_build_object('success', false, 'code', 'invalid_comment_url');
  end if;

  -- --------------------------------------------------------------------------
  -- Community-task claims (server-side re-validation; never trust client count)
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

  -- Always-active required tasks must all be claimed complete.
  if not (v_follow and v_post and v_swallet) then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
  end if;

  -- post_about requires a valid tweet URL as proof.
  if v_post and v_tweet is null then
    return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
  end if;

  -- Pinned-post tasks count as active if a comment URL is supplied OR any
  -- pinned claim is set. When active, all three must be complete + a comment.
  v_pinned_active := (v_comment is not null) or v_like or v_repost or v_comment_c;
  if v_pinned_active then
    if not (v_like and v_repost and v_comment_c and v_comment is not null) then
      return jsonb_build_object('success', false, 'code', 'tasks_incomplete');
    end if;
  end if;

  -- Counts are computed on the server from the validated flags.
  v_active_count := 3 + (case when v_pinned_active then 3 else 0 end);
  v_done_count   := (case when v_follow  then 1 else 0 end)
                  + (case when v_post    then 1 else 0 end)
                  + (case when v_swallet then 1 else 0 end)
                  + (case when v_pinned_active and v_like      then 1 else 0 end)
                  + (case when v_pinned_active and v_repost    then 1 else 0 end)
                  + (case when v_pinned_active and v_comment_c then 1 else 0 end);

  -- Store a normalized claims object (inactive pinned tasks stored as false).
  v_claims := jsonb_build_object(
    'follow_x',       v_follow,
    'like_pinned',    case when v_pinned_active then v_like      else false end,
    'repost_pinned',  case when v_pinned_active then v_repost    else false end,
    'comment_pinned', case when v_pinned_active then v_comment_c else false end,
    'post_about',     v_post,
    'submit_wallet',  v_swallet
  );

  v_version := coalesce(nullif(btrim(p_task_version), ''), 'v1');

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
    tweet_url, comment_url, status,
    task_claims, task_version, active_task_count, completed_task_count
  )
  values (
    v_handle, v_handle_norm,
    v_wallet, v_wallet_norm,
    v_tweet, v_comment, 'pending',
    v_claims, v_version, v_active_count, v_done_count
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
-- Done. Existing grants, RLS and the other RPCs are unchanged.
-- ============================================================================
