-- ============================================================================
-- Hood Citizens — Discord CAPTCHA verification + support ticket state
-- ----------------------------------------------------------------------------
-- Run this ENTIRE file once in the Supabase SQL Editor (Dashboard → SQL Editor).
-- It is idempotent: re-running it is safe.
--
-- This adds persistence for the NEW Discord interaction bot (the HTTP
-- interactions endpoint at /api/discord/interactions):
--   * public.discord_verifications — a per-user CAPTCHA challenge + rate-limit
--     window. Stores only the HASH of the expected code (never the plaintext
--     answer) so the answer is never exposed, even in the database.
--   * public.discord_tickets — one row per opened support ticket, with a partial
--     unique index guaranteeing AT MOST ONE open ticket per Discord user.
--
-- Both tables are touched ONLY by the trusted server layer (supabaseAdmin, the
-- service role, which bypasses RLS). RLS is enabled and NO grants are given to
-- anon/authenticated, so the browser can never read or write them. Nothing here
-- touches the existing Citizens Hub / Discord role-sync tables (hc_profiles,
-- achievements, etc.) — this migration is purely additive.
-- ============================================================================

create extension if not exists pgcrypto;  -- gen_random_uuid() (parity w/ others)

-- ============================================================================
-- 1. CAPTCHA CHALLENGE + RATE-LIMIT WINDOW
-- ----------------------------------------------------------------------------
-- One row per Discord user. Replaced on each new "Verify" press. `code_hash` is
-- a SHA-256 of the normalized expected code — the plaintext answer is NEVER
-- stored. `attempts` + `window_started_at` implement a fixed-window rate limit
-- so a single user cannot spam the Verify button.
-- ============================================================================
create table if not exists public.discord_verifications (
  discord_user_id    text primary key,
  code_hash          text not null,
  expires_at         timestamptz not null,
  attempts           integer not null default 0,
  window_started_at  timestamptz not null default now(),
  created_at         timestamptz not null default now()
);

create index if not exists discord_verifications_expires_idx
  on public.discord_verifications (expires_at);

alter table public.discord_verifications enable row level security;
-- No policies + explicit revoke → only the service role (which bypasses RLS)
-- can read/write. The browser has zero access to challenge codes/hashes.
revoke all on public.discord_verifications from anon, authenticated;

-- ============================================================================
-- 2. SUPPORT TICKETS
-- ----------------------------------------------------------------------------
-- One row per opened ticket. `thread_id` is the private Discord thread created
-- for the ticket. The partial unique index enforces the "one active ticket per
-- user" rule at the database level (belt-and-suspenders with the app check).
-- ============================================================================
create table if not exists public.discord_tickets (
  id           bigint generated always as identity primary key,
  discord_user_id  text not null,
  discord_username text,
  thread_id    text,
  status       text not null default 'open'
                 check (status in ('open', 'closed')),
  created_at   timestamptz not null default now(),
  closed_at    timestamptz,
  closed_by    text
);

-- AT MOST ONE open ticket per user.
create unique index if not exists discord_tickets_one_open_per_user
  on public.discord_tickets (discord_user_id)
  where status = 'open';

create index if not exists discord_tickets_thread_idx
  on public.discord_tickets (thread_id);

alter table public.discord_tickets enable row level security;
revoke all on public.discord_tickets from anon, authenticated;

-- ============================================================================
-- Done. Both tables are service-role only. No existing objects were modified.
-- ============================================================================
