/**
 * Pure CAPTCHA helpers for the Discord Verify flow — code generation, input
 * normalization, hashing, display formatting, and the rate-limit decision. No
 * I/O and no secrets, so it is unit-tested directly (mirrors lib/discordMembership.ts).
 * The DB-backed orchestration lives in lib/discordVerify.ts.
 */
import { createHash, randomInt } from "node:crypto";

/** Challenge lifetime and Verify-press rate limit. */
export const CHALLENGE_TTL_MS = 5 * 60_000; // a code is valid for 5 minutes
export const RATE_WINDOW_MS = 10 * 60_000; // rate-limit window
export const RATE_MAX_PRESSES = 6; // max Verify presses per window

/**
 * Unambiguous CAPTCHA alphabet — no 0/O, 1/I/L to avoid honest mistakes. Uses
 * randomInt (CSPRNG) so codes are not predictable.
 */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 5;

/** Generate a random CAPTCHA code from the unambiguous alphabet. */
export function generateCode(length = CODE_LENGTH): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** Normalize user input for comparison: strip whitespace, uppercase. */
export function normalizeCode(input: string): string {
  return String(input ?? "").replace(/\s+/g, "").toUpperCase();
}

/** SHA-256 hex of the normalized code. The plaintext is never persisted. */
export function hashCode(code: string): string {
  return createHash("sha256").update(normalizeCode(code)).digest("hex");
}

/** Space out the code so it is easy for a human to read in the modal label. */
export function formatCodeForDisplay(code: string): string {
  return code.split("").join(" ");
}

export type RateRow = { attempts: number; windowStartedAt: number } | null;
export type RateDecision = {
  allowed: boolean;
  attempts: number;
  windowStartedAt: number;
  retryAfterSec: number;
};

/**
 * Pure fixed-window rate-limit decision for a Verify press. Given the stored
 * window state (or null for a first press) and the current time, returns whether
 * this press is allowed and the window state to persist.
 */
export function rateLimitDecision(
  row: RateRow,
  now: number,
  windowMs = RATE_WINDOW_MS,
  max = RATE_MAX_PRESSES
): RateDecision {
  if (row && now - row.windowStartedAt < windowMs) {
    if (row.attempts >= max) {
      return {
        allowed: false,
        attempts: row.attempts,
        windowStartedAt: row.windowStartedAt,
        retryAfterSec: Math.max(1, Math.ceil((row.windowStartedAt + windowMs - now) / 1000)),
      };
    }
    return {
      allowed: true,
      attempts: row.attempts + 1,
      windowStartedAt: row.windowStartedAt,
      retryAfterSec: 0,
    };
  }
  // No window, or the previous window elapsed → start a fresh one.
  return { allowed: true, attempts: 1, windowStartedAt: now, retryAfterSec: 0 };
}
