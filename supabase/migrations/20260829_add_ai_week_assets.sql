-- ============================================================================
-- HOOD MARKETS — add verified AI WEEK assets + price history for 24h change.
-- ----------------------------------------------------------------------------
-- ADDITIVE follow-up to 20260829_hood_markets.sql (already applied in prod).
-- Run ONCE in the Supabase SQL Editor. FULLY IDEMPOTENT and ADDITIVE — it only:
--   (1) INSERTs three newly-verified eligible assets into the existing AI WEEK
--       competition (duplicate-safe via ON CONFLICT), and
--   (2) CREATEs a new hc_market_price_history table used to compute the 24-hour
--       price change from real server-recorded snapshots.
-- It NEVER mutates the competition, existing assets, portfolios, the official
-- start/final price snapshots, the prize pool, scoring, or any HC balance.
--
-- Newly verified 2026-08-29 on-chain (RPC chainId 4663): each stock TOKEN comes
-- from the official Robinhood asset API (deployments[] @ chainId 4663) with
-- symbol()==ticker and decimals()==18; each Chainlink FEED comes from Chainlink's
-- official Robinhood reference directory with decimals()==8, description
-- "…<TICKER> / USD", and a positive latestRoundData() (answeredInRound>=roundId).
-- Requested AVGO/NFLX/CRM were SKIPPED (no official Chainlink Robinhood feed).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Add the three verified assets to the AI WEEK competition (duplicate-safe).
-- ----------------------------------------------------------------------------
do $$
declare
  v_comp uuid;
begin
  select id into v_comp from public.hc_market_competitions where slug = 'ai-week';
  if v_comp is not null then
    insert into public.hc_market_assets (competition_id, ticker, name, token_address, feed_address, sort_order) values
      (v_comp, 'AMD',  'AMD',      '0x86923f96303D656E4aa86D9d42D1e57ad2023fdC', '0x943A29E7ae51A4798823ca9eEd2ed533B2A22C72', 80),
      (v_comp, 'PLTR', 'Palantir', '0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A', '0x820ABedFF239034956B7A9d2F0a331f9F075eB4c', 90),
      (v_comp, 'ORCL', 'Oracle',   '0xb0992820E760d836549ba69BC7598b4af75dEE03', '0x0e6a64a2B58A6693a531E6c555f3A5d042eEA844', 100)
    on conflict (competition_id, ticker) do nothing;
  end if;
end$$;

-- ----------------------------------------------------------------------------
-- 2. Price history — periodic server-recorded snapshots for 24h change.
-- ----------------------------------------------------------------------------
-- The cron (/api/cron/markets) appends one row per DISTINCT feed update while a
-- competition is in registration/confirmed/live. The unique key on
-- (competition_id, ticker, feed_updated_at) makes appends fully IDEMPOTENT —
-- re-running the cron with the same Chainlink round inserts nothing, so history
-- is one row per feed heartbeat (bounded), never duplicated. This table is
-- ONLY used for the informational 24-hour change; competition SCORING continues
-- to use the immutable official 'start'/'final' rows in hc_market_price_snapshots.
create table if not exists public.hc_market_price_history (
  id              uuid primary key default gen_random_uuid(),
  competition_id  uuid not null references public.hc_market_competitions(id) on delete cascade,
  ticker          text not null,
  price_raw       numeric(78,0) not null,
  decimals        integer not null,
  feed_address    text not null,
  feed_updated_at timestamptz not null,   -- Chainlink updatedAt (the dedupe key)
  captured_at     timestamptz not null default now(),
  unique (competition_id, ticker, feed_updated_at)
);
create index if not exists hc_market_price_history_lookup_idx
  on public.hc_market_price_history (competition_id, ticker, feed_updated_at desc);

alter table public.hc_market_price_history enable row level security;
revoke all on public.hc_market_price_history from anon, authenticated;

-- ============================================================================
-- Done. Verify (optional):
--   select ticker, feed_address, sort_order from public.hc_market_assets
--    where competition_id = (select id from public.hc_market_competitions where slug='ai-week')
--    order by sort_order;
-- ============================================================================
