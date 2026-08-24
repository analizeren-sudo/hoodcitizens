import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  WL_WINDOW_SECONDS,
  serverClockOffsetMs,
  serverAlignedNowMs,
  remainingMs,
  formatHMS,
  effectiveOpen,
  nextDeadlineMs,
  campaignPhase,
} from "../lib/wlCountdown.ts";

/**
 * These pin the 72h WL deadline rules. The DATABASE is the enforcement authority
 * (supabase/migrations/20260824_wl_campaign_deadline.sql); the pure helpers here
 * mirror those rules for the countdown UI, and the static guards assert the
 * migration + components are wired correctly.
 */

const H72_MS = WL_WINDOW_SECONDS * 1000;

// ---- window constant ------------------------------------------------------
test("the campaign window is exactly 72 hours", () => {
  assert.equal(WL_WINDOW_SECONDS, 72 * 60 * 60);
  assert.equal(H72_MS, 259_200_000);
});

// ---- admin OPEN / CLOSE deadline math -------------------------------------
test("admin OPEN sets deadline to now + 72h; CLOSE clears it", () => {
  const now = 1_000_000_000_000;
  assert.equal(nextDeadlineMs(true, now), now + H72_MS);
  assert.equal(nextDeadlineMs(false, now), null);
});

test("reopening starts a FRESH 72h deadline from the new opening time", () => {
  const t1 = 1_000_000_000_000;
  const t2 = t1 + 5 * 24 * 3600_000; // 5 days later (after an expiry)
  assert.equal(nextDeadlineMs(true, t1), t1 + H72_MS);
  assert.equal(nextDeadlineMs(true, t2), t2 + H72_MS); // fresh, anchored to t2
});

// ---- effective open (mirror of the SQL gate) ------------------------------
test("submission before the deadline is effectively OPEN", () => {
  const now = 2_000_000_000_000;
  assert.equal(effectiveOpen(true, now + 1000, now), true);
});

test("submission AT or AFTER the deadline is effectively CLOSED (strict <)", () => {
  const now = 2_000_000_000_000;
  assert.equal(effectiveOpen(true, now, now), false); // exactly at deadline
  assert.equal(effectiveOpen(true, now - 1, now), false); // past
});

test("no deadline or flag false ⇒ effectively closed", () => {
  const now = 2_000_000_000_000;
  assert.equal(effectiveOpen(true, null, now), false); // never opened
  assert.equal(effectiveOpen(false, now + 1000, now), false); // flag off
});

// ---- phase ----------------------------------------------------------------
test("campaignPhase: open / expired / closed", () => {
  const now = 3_000_000_000_000;
  assert.equal(campaignPhase(true, now + 1000, now), "open");
  // effective-open false + deadline in the past → expired (auto-closed)
  assert.equal(campaignPhase(false, now - 1, now), "expired");
  assert.equal(campaignPhase(false, now, now), "expired"); // at boundary
  // effective-open false + no/future deadline (manually closed) → closed
  assert.equal(campaignPhase(false, null, now), "closed");
  assert.equal(campaignPhase(false, now + 1000, now), "closed");
});

// ---- clock offset (server authority, not the browser clock) ---------------
test("countdown derives a server clock offset and applies it", () => {
  // Client clock is 10s behind the DB.
  const clientNow = 1_000_000_000_000;
  const serverNow = clientNow + 10_000;
  const offset = serverClockOffsetMs(serverNow, clientNow);
  assert.equal(offset, 10_000);
  // A later local reading, aligned, tracks the server clock.
  assert.equal(serverAlignedNowMs(clientNow + 3_000, offset), serverNow + 3_000);
});

test("remaining time uses the server-aligned now, not the raw client clock", () => {
  const closesAt = 5_000_000_100_000;
  const serverNow = 5_000_000_000_000; // 100s left per the DB
  const clientNow = serverNow - 30_000; // client is 30s behind
  const offset = serverClockOffsetMs(serverNow, clientNow);
  const aligned = serverAlignedNowMs(clientNow, offset);
  assert.equal(remainingMs(closesAt, aligned), 100_000);
});

// ---- countdown formatting + stop at zero ----------------------------------
test("formatHMS renders HH:MM:SS with zero-padding, e.g. 71:59:59 and 72:00:00", () => {
  assert.equal(formatHMS(H72_MS), "72:00:00");
  assert.equal(formatHMS((72 * 3600 - 1) * 1000), "71:59:59");
  assert.equal(formatHMS(9 * 3600_000 + 5 * 60_000 + 3 * 1000), "09:05:03");
});

test("countdown clamps and STOPS at 00:00:00 (never negative)", () => {
  assert.equal(remainingMs(1000, 2000), 0); // already past
  assert.equal(remainingMs(null, 2000), 0); // no deadline
  assert.equal(formatHMS(0), "00:00:00");
  assert.equal(formatHMS(-5000), "00:00:00");
});

/* ------------------------------------------------------------------------- */
/*  Static guards over the migration + components                            */
/* ------------------------------------------------------------------------- */

const migration = readFileSync(
  new URL("../supabase/migrations/20260824_wl_campaign_deadline.sql", import.meta.url),
  "utf8"
);

test("migration is additive: nullable deadline column, no default, no auto-open", () => {
  assert.ok(/add column if not exists wl_campaign_closes_at timestamptz/i.test(migration));
  // The column must have NO default (so running the migration cannot start a timer).
  assert.equal(/wl_campaign_closes_at timestamptz[^;]*default/i.test(migration), false);
  // The migration must never itself open the campaign or call the setter.
  assert.equal(/set_wl_campaign_open\s*\(\s*true/i.test(migration), false);
  assert.equal(/wl_campaign_open\s*=\s*true/i.test(migration), false);
});

test("migration: OPEN stamps now()+72h, submit gate uses now() < deadline", () => {
  assert.ok(/interval\s+'72 hours'/i.test(migration));
  assert.ok(/now\(\)\s*<\s*wl_campaign_closes_at/i.test(migration)); // effective-open in get RPC
  assert.ok(/now\(\)\s*<\s*v_closes/i.test(migration)); // deadline gate in submit RPC
  // get RPC returns the three fields the UI needs.
  assert.ok(/'server_now'/.test(migration));
  assert.ok(/'wl_campaign_closes_at'/.test(migration));
});

test("migration preserves service_role-only submission and touches no WL records", () => {
  assert.ok(
    /grant\s+execute\s+on\s+function\s+public\.submit_wl_campaign_application\([^)]*\)\s+to\s+service_role/i.test(
      migration
    )
  );
  // Non-destructive: it must not delete/drop/truncate WL application data.
  assert.equal(/delete\s+from\s+public\.wl_campaign_applications/i.test(migration), false);
  assert.equal(/drop\s+table/i.test(migration), false);
  assert.equal(/truncate\s+(table\s+)?(only\s+)?(public\.)?wl_campaign_applications/i.test(migration), false);
});

test("header CTA links to /apply and says APPLY FOR GTD WL while open", () => {
  const cta = readFileSync(new URL("../components/WlHeaderCta.tsx", import.meta.url), "utf8");
  assert.ok(cta.includes("LINKS.apply"), "CTA must use the internal /apply link constant");
  assert.equal(/https?:\/\/opensea/i.test(cta), false, "header CTA must not link to OpenSea");
  assert.ok(/apply for gtd wl/i.test(cta));
  assert.ok(/applications closed/i.test(cta)); // disabled/closed state
});

test("hero OpenSea CTA remains unchanged (still links to OpenSea)", () => {
  const hero = readFileSync(new URL("../components/Hero.tsx", import.meta.url), "utf8");
  assert.ok(hero.includes("LINKS.opensea"), "hero must still link to OpenSea");
  assert.ok(/view on opensea/i.test(hero));
});
