-- ============================================================================
-- Hood Citizens — Social/Community Missions (Latest X Post: Like / Repost / Comment)
-- ----------------------------------------------------------------------------
-- Run once in the Supabase SQL Editor. Idempotent and safely rerunnable.
--
-- ADDITIVE only. Seeds three NEW one-time missions into the EXISTING public.hc_missions
-- table and reuses the EXISTING public.hc_claim_mission RPC (single-claim, server-priced,
-- atomic). It does NOT touch existing missions, claims, points, staking, achievements,
-- Genesis, mint, the Discord system or the WL campaign.
--
-- These are self-attested COMMUNITY actions: there is no X API verification, so the
-- server marks them always-eligible ({"kind":"social_action"}) and the ONE-TIME
-- guarantee comes solely from the RPC's unique(wallet, mission_id) claim. The Hub
-- links users to the official X PROFILE HOMEPAGE (lib/links.ts → LINKS.xProfile) so
-- they engage with whatever post is currently latest.
--
-- Rewards (micro-HC, 1 HC = 1,000,000 micro) are the smallest tier, graded by effort
-- and tiny vs the 100,000 HC/Citizen/day staking baseline:
--   like    15,000 HC = 15000000000
--   repost  25,000 HC = 25000000000
--   comment 35,000 HC = 35000000000
--
-- Keep in sync with lib/missionsCriteria.ts → SOCIAL_MISSIONS (same keys/criteria/rewards).
-- Requires the missions system (20260818_hc_missions.sql) and the category column
-- (20260819_hc_hub_v2.sql) — both already in production.
-- ============================================================================

-- Defensive: ensure the category column exists (added by 20260819_hc_hub_v2.sql).
alter table public.hc_missions
  add column if not exists category text not null default 'early';

insert into public.hc_missions (key, title, description, criteria, reward_micro, category, sort_order) values
  ('like_latest_x_post',    'Like Our Latest X Post',       'Open the Hood Citizens X profile and like our latest post. Community action — no X verification.',
     '{"kind":"social_action"}'::jsonb, 15000000000::numeric, 'social', 410),
  ('repost_latest_x_post',  'Repost Our Latest X Post',     'Open the Hood Citizens X profile and repost our latest post. Community action — no X verification.',
     '{"kind":"social_action"}'::jsonb, 25000000000::numeric, 'social', 420),
  ('comment_latest_x_post', 'Comment on Our Latest X Post', 'Open the Hood Citizens X profile and reply to our latest post. Community action — no X verification.',
     '{"kind":"social_action"}'::jsonb, 35000000000::numeric, 'social', 430)
on conflict (key) do update
  set title        = excluded.title,
      description  = excluded.description,
      criteria     = excluded.criteria,
      reward_micro = excluded.reward_micro,
      category     = excluded.category,
      sort_order   = excluded.sort_order;

-- Done. No RPC/grant changes needed — reuses public.hc_claim_mission (service_role only).
