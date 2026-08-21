import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateCode,
  normalizeCode,
  hashCode,
  formatCodeForDisplay,
  rateLimitDecision,
  CODE_LENGTH,
  RATE_WINDOW_MS,
  RATE_MAX_PRESSES,
} from "../lib/discordVerifyCore.ts";
import { ticketThreadName } from "../lib/discordTicketsCore.ts";

/* -------------------------------------------------------------------------- */
/*  CAPTCHA code generation + comparison                                       */
/* -------------------------------------------------------------------------- */

test("generateCode has the configured length and only unambiguous chars", () => {
  for (let i = 0; i < 200; i++) {
    const code = generateCode();
    assert.equal(code.length, CODE_LENGTH);
    // No 0/O/1/I/L — the ambiguous characters are excluded from the alphabet.
    assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]+$/);
  }
});

test("normalizeCode strips whitespace and uppercases (forgiving input)", () => {
  assert.equal(normalizeCode(" a b c "), "ABC");
  assert.equal(normalizeCode("Ab7Q"), "AB7Q");
});

test("hashCode matches across equivalent (spacing/case) inputs and differs otherwise", () => {
  assert.equal(hashCode("AB7Q9"), hashCode(" ab 7 q 9 "));
  assert.notEqual(hashCode("AB7Q9"), hashCode("AB7Q8"));
});

test("hashCode is a sha256 hex digest, never the plaintext", () => {
  const h = hashCode("HELLO");
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.ok(!h.includes("HELLO"));
});

test("formatCodeForDisplay spaces the characters for readability", () => {
  assert.equal(formatCodeForDisplay("AB7Q9"), "A B 7 Q 9");
});

/* -------------------------------------------------------------------------- */
/*  Rate-limit decision (pure)                                                  */
/* -------------------------------------------------------------------------- */

test("first press (no window) is allowed and starts a fresh window", () => {
  const now = 1_000_000;
  const d = rateLimitDecision(null, now);
  assert.equal(d.allowed, true);
  assert.equal(d.attempts, 1);
  assert.equal(d.windowStartedAt, now);
});

test("presses within the window increment attempts until the max", () => {
  const start = 1_000_000;
  const d = rateLimitDecision({ attempts: 3, windowStartedAt: start }, start + 1000);
  assert.equal(d.allowed, true);
  assert.equal(d.attempts, 4);
  assert.equal(d.windowStartedAt, start); // window preserved
});

test("exceeding the max within the window is blocked with a retry hint", () => {
  const start = 1_000_000;
  const d = rateLimitDecision({ attempts: RATE_MAX_PRESSES, windowStartedAt: start }, start + 1000);
  assert.equal(d.allowed, false);
  assert.ok(d.retryAfterSec > 0);
});

test("a press after the window elapsed resets the window", () => {
  const start = 1_000_000;
  const d = rateLimitDecision(
    { attempts: RATE_MAX_PRESSES, windowStartedAt: start },
    start + RATE_WINDOW_MS + 1
  );
  assert.equal(d.allowed, true);
  assert.equal(d.attempts, 1);
});

/* -------------------------------------------------------------------------- */
/*  Ticket thread naming (pure, safety-critical)                               */
/* -------------------------------------------------------------------------- */

test("ticketThreadName uses a sanitized username", () => {
  assert.equal(ticketThreadName("CoolUser", 7), "ticket-cooluser");
  assert.equal(ticketThreadName("a.b_c", 7), "ticket-a-b-c");
});

test("ticketThreadName falls back to the numeric id for unsafe usernames", () => {
  assert.equal(ticketThreadName("!!!", 42), "ticket-42");
  assert.equal(ticketThreadName("", 42), "ticket-42");
  assert.equal(ticketThreadName(null, 42), "ticket-42");
});
