/**
 * DB-backed orchestration for the self-hosted Discord Verify CAPTCHA. No paid
 * service, no external CAPTCHA provider, and the user never leaves Discord.
 *
 * Flow: user presses "Verify" → startChallenge generates a short random code,
 * stores only its HASH (never the plaintext), and returns the code once so it can
 * be shown in an ephemeral modal → the user types it back → verifySubmission
 * hashes their input and compares. On success the caller grants the `Verified`
 * role. The code is human-trivial but stops the automated join-and-spam raid bots
 * that never solve an interactive modal at all.
 *
 * This grants ONLY the Verified role. It has nothing to do with NFT ownership —
 * Citizen / Genesis Citizen come exclusively from the existing Citizens Hub
 * role-sync (lib/discordRoles.ts), which this file never touches.
 *
 * Pure helpers live in ./discordVerifyCore (unit-tested); this file adds the
 * service-role persistence + rate-limit enforcement.
 */
import "server-only";
import { supabaseAdmin, isAdminConfigured } from "./supabaseAdmin";
import {
  generateCode,
  hashCode,
  rateLimitDecision,
  CHALLENGE_TTL_MS,
  type RateRow,
} from "./discordVerifyCore";

// Re-export the pure pieces the route/UI need so callers have a single import.
export {
  generateCode,
  normalizeCode,
  hashCode,
  formatCodeForDisplay,
  rateLimitDecision,
  CODE_LENGTH,
  CHALLENGE_TTL_MS,
  RATE_WINDOW_MS,
  RATE_MAX_PRESSES,
} from "./discordVerifyCore";

export type StartChallengeResult =
  | { ok: true; code: string }
  | { ok: false; reason: "unconfigured" | "rate_limited"; retryAfterSec?: number };

/**
 * Begin (or restart) a CAPTCHA challenge for a Discord user. Applies the Verify
 * rate limit, then stores the new code's HASH + expiry. Returns the plaintext
 * code to the caller ONCE so it can be shown in the ephemeral modal; the
 * plaintext is never persisted or logged.
 */
export async function startChallenge(discordUserId: string): Promise<StartChallengeResult> {
  if (!isAdminConfigured) return { ok: false, reason: "unconfigured" };
  const sb = supabaseAdmin();
  const now = Date.now();

  const { data: existing } = await sb
    .from("discord_verifications")
    .select("attempts, window_started_at")
    .eq("discord_user_id", discordUserId)
    .maybeSingle();

  const row: RateRow = existing
    ? {
        attempts: (existing as { attempts: number }).attempts,
        windowStartedAt: new Date(
          (existing as { window_started_at: string }).window_started_at
        ).getTime(),
      }
    : null;

  const decision = rateLimitDecision(row, now);
  if (!decision.allowed) {
    return { ok: false, reason: "rate_limited", retryAfterSec: decision.retryAfterSec };
  }

  const code = generateCode();
  await sb.from("discord_verifications").upsert(
    {
      discord_user_id: discordUserId,
      code_hash: hashCode(code),
      expires_at: new Date(now + CHALLENGE_TTL_MS).toISOString(),
      attempts: decision.attempts,
      window_started_at: new Date(decision.windowStartedAt).toISOString(),
      created_at: new Date(now).toISOString(),
    },
    { onConflict: "discord_user_id" }
  );

  return { ok: true, code };
}

export type VerifyResult = "success" | "incorrect" | "expired" | "unconfigured";

/**
 * Check a user's submitted code against their stored challenge. On success the
 * challenge row is consumed (deleted) so a code can never be replayed. Never
 * logs the code or the answer.
 */
export async function verifySubmission(discordUserId: string, input: string): Promise<VerifyResult> {
  if (!isAdminConfigured) return "unconfigured";
  const sb = supabaseAdmin();

  const { data } = await sb
    .from("discord_verifications")
    .select("code_hash, expires_at")
    .eq("discord_user_id", discordUserId)
    .maybeSingle();

  if (!data) return "expired";
  const row = data as { code_hash: string; expires_at: string };
  if (new Date(row.expires_at).getTime() < Date.now()) return "expired";

  if (hashCode(input) !== row.code_hash) return "incorrect";

  // Correct → consume the challenge so it cannot be reused.
  await sb.from("discord_verifications").delete().eq("discord_user_id", discordUserId);
  return "success";
}
