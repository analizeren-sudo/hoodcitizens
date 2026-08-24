/**
 * NEW WL Campaign ("Next Chapter") — PURE validation + normalization helpers.
 *
 * Zero imports, zero I/O: this module is the single client-side mirror of the
 * server-side rules enforced in `submit_wl_campaign_application`
 * (supabase/migrations/20260820_wl_campaign.sql). Keeping it dependency-free
 * lets it be unit-tested in isolation (tests/wlCampaign.test.ts), exactly like
 * lib/genesisState.ts. The database uniqueness constraints and RPC validation
 * remain the FINAL authority — these functions only drive friendly UI state.
 */

/** EVM address: 0x + exactly 40 hex characters. */
export const EVM_RE = /^0x[a-fA-F0-9]{40}$/;

/**
 * Trim leading/trailing whitespace and strip leading @(s) — nothing else.
 * Internal characters (including internal whitespace) are left intact so the
 * shape check below rejects them instead of silently mutating the input. This
 * mirrors the SQL RPC exactly: `btrim(...)` then `regexp_replace(v, '^@+', '')`
 * with NO internal-whitespace removal, so a value the client accepts is always
 * a value the RPC accepts.
 */
export function cleanHandle(raw: string): string {
  return raw.trim().replace(/^@+/, "");
}

export function isValidWallet(raw: string): boolean {
  return EVM_RE.test(raw.trim());
}

export function isValidXHandle(raw: string): boolean {
  return /^[A-Za-z0-9_]{1,15}$/.test(cleanHandle(raw));
}

/** Modern Discord usernames (2–32 of a-z 0-9 . _) or legacy name#1234. */
export function isValidDiscord(raw: string): boolean {
  return /^[A-Za-z0-9._]{2,32}(#[0-9]{4})?$/.test(cleanHandle(raw));
}

/**
 * Sanitize a raw ?ref= value into a safe attribution slug. Lowercases, keeps
 * only [a-z0-9_-], caps length, and falls back to "organic" when empty. Mirrors
 * the server-side rule (including the 200-char pre-truncation) so the value
 * shown to the applicant matches exactly what is stored.
 */
export function normalizeSource(raw: string | null | undefined): string {
  const slug = (raw ?? "")
    .slice(0, 200)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 40);
  return slug || "organic";
}
