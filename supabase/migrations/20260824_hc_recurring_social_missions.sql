-- ============================================================================
-- Hood Citizens — RECURRING Social Missions (Latest X Post: Like / Repost / Comment)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. ADDITIVE, idempotent and safely rerunnable.
--
-- This is the production fix for making the three EXISTING social missions
-- recurring every 24h and lowering their rewards. It does NOT rewrite history:
-- the first seed (20260824_hc_social_missions.sql) is left untouched. Here we
-- only:
--   1. add hc_missions.recurring_seconds (nullable; NULL = classic one-time),
--   2. update ONLY the three exact social mission IDs (new rewards + 24h cooldown),
--   3. replace hc_claim_mission with a recurring-aware, still-atomic version.
--
-- Nothing else is touched: existing missions, mission claims, points ledger,
-- staking, Genesis, Discord, WL applicant data, achievements, store and
-- leaderboard are all preserved. No claims or points are reset.
--
-- Rewards (micro-HC, 1 HC = 1,000,000 micro), graded by effort, tiny vs the
-- 100,000 HC/Citizen/day staking baseline:
--   like    5,000 HC =  5000000000
--   repost 10,000 HC = 10000000000
--   comment 15,000 HC = 15000000000
--
-- Keep in sync with lib/missionsCriteria.ts → SOCIAL_MISSIONS.
-- Requires 20260818_hc_missions.sql (missions + claims + adjustments + RPC) and
-- 20260819_hc_hub_v2.sql (category column) — both already in production.
-- ============================================================================

-- 1. Recurring cooldown column. NULL ⇒ one-time (every existing mission stays
--    one-time). Nullable, no default → existing rows are untouched (NULL).
alter table public.hc_missions
  add column if not exists recurring_seconds integer;

-- Defensive: ensure the category column exists (added by 20260819_hc_hub_v2.sql).
alter table public.hc_missions
  add column if not exists category text not null default 'early';

-- 2. Update ONLY the three social missions: new (lower) rewards + 24h cooldown.
--    Upsert so this is correct whether or not the first social seed ran in a
--    given environment; it touches no other mission keys.
insert into public.hc_missions (key, title, description, criteria, reward_micro, category, sort_order, recurring_seconds) values
  ('like_latest_x_post',    'Like Our Latest X Post',       'Open the Hood Citizens X profile and like our latest post. Self-confirmed community action — claim every 24h.',
     '{"kind":"social_action"}'::jsonb,  5000000000::numeric, 'social', 410, 86400),
  ('repost_latest_x_post',  'Repost Our Latest X Post',     'Open the Hood Citizens X profile and repost our latest post. Self-confirmed community action — claim every 24h.',
     '{"kind":"social_action"}'::jsonb, 10000000000::numeric, 'social', 420, 86400),
  ('comment_latest_x_post', 'Comment on Our Latest X Post', 'Open the Hood Citizens X profile and reply to our latest post. Self-confirmed community action — claim every 24h.',
     '{"kind":"social_action"}'::jsonb, 15000000000::numeric, 'social', 430, 86400)
on conflict (key) do update
  set title             = excluded.title,
      description       = excluded.description,
      criteria          = excluded.criteria,
      reward_micro      = excluded.reward_micro,
      category          = excluded.category,
      sort_order        = excluded.sort_order,
      recurring_seconds = excluded.recurring_seconds;

-- 3. Recurring-aware claim RPC (replaces the one-time-only version).
-- ----------------------------------------------------------------------------
-- Same signature, so lib/missions.ts is unchanged. DATABASE now() is the sole
-- time authority (p_now is ignored for logic — never trust a client/app clock).
--
--   * recurring_seconds NULL/<=0  → ONE-TIME: unchanged single-claim semantics.
--   * recurring_seconds > 0        → RECURRING: claimable iff never claimed OR a
--     full cooldown window has elapsed since the last successful claim.
--
-- Atomicity / no double-credit: the recurring path uses INSERT … ON CONFLICT
-- (wallet, mission_id) DO UPDATE … WHERE (claimed_at <= now - cooldown). The DO
-- UPDATE takes a row lock on the existing claim, so two concurrent claimers
-- serialise: exactly one satisfies the WHERE and updates claimed_at; the other
-- re-reads the just-updated timestamp, its WHERE is false, 0 rows change, and it
-- gets 'on_cooldown'. The single point-adjustment insert runs in the SAME
-- transaction only when a row actually changed, so the reward is credited exactly
-- once per valid 24h window. The amount is always read from the mission row.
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
  v_wallet    text := lower(p_wallet);
  v_mid       uuid;
  v_reward    numeric;
  v_active    boolean;
  v_recurring integer;
  v_now       timestamptz := now();  -- DB time is the authority
  v_claimed   timestamptz;
  v_next      timestamptz;
begin
  select id, reward_micro, active, recurring_seconds
    into v_mid, v_reward, v_active, v_recurring
    from public.hc_missions where key = p_mission_key;

  if v_mid is null or not coalesce(v_active, false) then
    return jsonb_build_object('success', false, 'code', 'mission_unavailable');
  end if;

  if v_recurring is null or v_recurring <= 0 then
    -- ONE-TIME: unchanged. Atomic single-claim.
    insert into public.hc_mission_claims (wallet, mission_id, reward_micro, claimed_at)
    values (v_wallet, v_mid, v_reward, v_now)
    on conflict (wallet, mission_id) do nothing;
    if not found then
      return jsonb_build_object('success', false, 'code', 'already_claimed');
    end if;
  else
    -- RECURRING: claim iff no prior claim OR cooldown fully elapsed.
    insert into public.hc_mission_claims (wallet, mission_id, reward_micro, claimed_at)
    values (v_wallet, v_mid, v_reward, v_now)
    on conflict (wallet, mission_id) do update
      set reward_micro = excluded.reward_micro,
          claimed_at   = excluded.claimed_at
      where public.hc_mission_claims.claimed_at
            <= v_now - make_interval(secs => v_recurring);

    if not found then
      -- Cooldown not elapsed → report the authoritative next_claim_at.
      select claimed_at into v_claimed
        from public.hc_mission_claims
        where wallet = v_wallet and mission_id = v_mid;
      v_next := v_claimed + make_interval(secs => v_recurring);
      return jsonb_build_object(
        'success', false,
        'code', 'on_cooldown',
        'next_claim_at', to_char(v_next at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      );
    end if;

    v_next := v_now + make_interval(secs => v_recurring);
  end if;

  -- Credit the reward in the SAME transaction (append-only ledger).
  insert into public.hc_points_adjustments (wallet, amount_micro, reason, mission_id)
  values (v_wallet, v_reward, 'mission:' || p_mission_key, v_mid);

  return jsonb_build_object(
    'success', true,
    'mission_key', p_mission_key,
    'reward_micro', v_reward::text,
    'next_claim_at',
      case when v_next is null then null
           else to_char(v_next at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') end
  );
end;
$$;

-- 4. Grants unchanged — service role only (idempotent).
revoke execute on function public.hc_claim_mission(text, text, timestamptz) from public;
grant  execute on function public.hc_claim_mission(text, text, timestamptz) to service_role;

-- Done. No changes to other missions, claims, points, staking, Genesis, Discord,
-- WL data, achievements, store or leaderboard.
