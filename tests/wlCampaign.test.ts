import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isValidWallet,
  isValidXHandle,
  isValidDiscord,
  normalizeSource,
  cleanHandle,
} from "../lib/wlCampaignValidation.ts";

/**
 * These mirror the server-side rules in
 * supabase/migrations/20260820_wl_campaign.sql →
 * submit_wl_campaign_application. The DB is the final authority; these guard the
 * client mirror so UI validation and stored data can never drift.
 */

// ---- wallet ---------------------------------------------------------------
test("valid EVM wallet: 0x + 40 hex passes", () => {
  assert.equal(isValidWallet("0x" + "a".repeat(40)), true);
  assert.equal(isValidWallet("0xAbC" + "0".repeat(37)), true);
  assert.equal(isValidWallet("  0x" + "1".repeat(40) + "  "), true); // trimmed
});

test("invalid EVM wallet: wrong length / prefix / chars fail", () => {
  assert.equal(isValidWallet(""), false);
  assert.equal(isValidWallet("0x" + "a".repeat(39)), false); // 39 hex
  assert.equal(isValidWallet("0x" + "a".repeat(41)), false); // 41 hex
  assert.equal(isValidWallet("a".repeat(42)), false); // no 0x
  assert.equal(isValidWallet("0x" + "g".repeat(40)), false); // non-hex
});

// ---- X username -----------------------------------------------------------
test("valid X username: 1–15 word chars, @/whitespace stripped", () => {
  assert.equal(isValidXHandle("hood"), true);
  assert.equal(isValidXHandle("@hood_citizen1"), true);
  assert.equal(isValidXHandle("  @A_9  "), true);
  assert.equal(isValidXHandle("a".repeat(15)), true);
});

test("invalid X username: empty, too long, or bad chars fail", () => {
  assert.equal(isValidXHandle(""), false);
  assert.equal(isValidXHandle("@"), false);
  assert.equal(isValidXHandle("a".repeat(16)), false); // > 15
  assert.equal(isValidXHandle("bad-dash"), false); // dash not allowed
  assert.equal(isValidXHandle("dot.dot"), false); // dot not allowed for X
});

test("internal whitespace is preserved, then rejected (mirrors SQL btrim)", () => {
  // The client must normalize IDENTICALLY to the SQL RPC: trim + strip leading @
  // only, NEVER collapse internal whitespace. An internal space therefore
  // survives cleaning and is rejected by the shape check — exactly as the RPC's
  // btrim + regexp('^@+') + '^[A-Za-z0-9_]{1,15}$' would reject it. This
  // guarantees the client never accepts a value the RPC rejects.
  assert.equal(cleanHandle("has space"), "has space");
  assert.equal(isValidXHandle("has space"), false);
  // An internal @ likewise survives (only LEADING @s are stripped) and is
  // rejected, matching the RPC.
  assert.equal(cleanHandle("na@me"), "na@me");
  assert.equal(isValidXHandle("na@me"), false);
  assert.equal(isValidDiscord("na me"), false);
});

// ---- Discord --------------------------------------------------------------
test("valid Discord: modern 2–32 [a-z0-9._] and legacy name#1234", () => {
  assert.equal(isValidDiscord("hoodcitizen"), true);
  assert.equal(isValidDiscord("hood.citizen_1"), true);
  assert.equal(isValidDiscord("@hood.citizen"), true); // @ stripped
  assert.equal(isValidDiscord("ab"), true); // exactly 2
  assert.equal(isValidDiscord("a".repeat(32)), true);
  assert.equal(isValidDiscord("legacyname#1234"), true);
});

test("invalid Discord: too short/long or bad shape fail", () => {
  assert.equal(isValidDiscord(""), false);
  assert.equal(isValidDiscord("a"), false); // < 2
  assert.equal(isValidDiscord("a".repeat(33)), false); // > 32
  assert.equal(isValidDiscord("bad#12"), false); // legacy needs 4 digits
  assert.equal(isValidDiscord("dash-name"), false); // dash not allowed
});

// ---- source / referral ----------------------------------------------------
test("normalizeSource: empty/absent → organic", () => {
  assert.equal(normalizeSource(null), "organic");
  assert.equal(normalizeSource(undefined), "organic");
  assert.equal(normalizeSource(""), "organic");
  assert.equal(normalizeSource("***"), "organic"); // all stripped
});

test("normalizeSource: lowercases and keeps only [a-z0-9_-]", () => {
  assert.equal(normalizeSource("MyCollab"), "mycollab");
  assert.equal(normalizeSource("cool team!"), "coolteam");
  assert.equal(normalizeSource("a_b-c"), "a_b-c");
});

test("normalizeSource: caps the slug at 40 chars", () => {
  assert.equal(normalizeSource("x".repeat(100)).length, 40);
});

// ---- cleanHandle ----------------------------------------------------------
test("cleanHandle strips whitespace and leading @s", () => {
  assert.equal(cleanHandle("  @@hood "), "hood");
  assert.equal(cleanHandle("no_at"), "no_at");
});
