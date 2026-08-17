/**
 * X (Twitter) OAuth 2.0 — PURE state/binding helpers. Zero imports, no I/O.
 * Reused by the OAuth routes (lib/xOauth.ts) and tests (tests/xoauth.test.ts).
 *
 * The heavy lifting (PKCE code_verifier/code_challenge generation, token
 * exchange) uses crypto/network and lives in lib/xOauth.ts. This module holds
 * only the decision logic that MUST be correct and is worth testing directly:
 *   - CSRF state validation (match + expiry + single-use + wallet binding)
 *   - the one-X-account-per-wallet linking guard
 */

export type StoredOauthState = {
  state: string;
  /** Wallet that initiated the flow (session-bound), lowercased. */
  wallet: string;
  expiresAtMs: number;
  usedAtMs: number | null;
};

export type OauthStateCheck =
  | { ok: true }
  | { ok: false; reason: "unknown" | "expired" | "already_used" | "wallet_mismatch" | "state_mismatch" };

/**
 * Validate an OAuth callback `state` against the stored record for the current
 * session wallet. Rejects replay (already used), expiry, and cross-wallet use.
 */
export function verifyOauthState(
  stored: StoredOauthState | null,
  providedState: string,
  sessionWallet: string,
  nowMs: number
): OauthStateCheck {
  if (!stored) return { ok: false, reason: "unknown" };
  if (stored.state !== providedState) return { ok: false, reason: "state_mismatch" };
  if (stored.usedAtMs != null) return { ok: false, reason: "already_used" };
  if (nowMs >= stored.expiresAtMs) return { ok: false, reason: "expired" };
  if (stored.wallet.toLowerCase() !== sessionWallet.toLowerCase()) {
    return { ok: false, reason: "wallet_mismatch" };
  }
  return { ok: true };
}

export type XLinkGuard =
  | { ok: true }
  | { ok: false; reason: "linked_to_other_wallet" };

/**
 * Decide whether `requestingWallet` may bind X account `xUserId`.
 *
 * `existingOwnerWallet` = the wallet that currently owns this x_user_id in
 * hc_profiles (null if unlinked). One X identity may belong to at most one
 * wallet: re-linking to the SAME wallet is fine (idempotent); linking an X
 * account already owned by a DIFFERENT wallet is rejected — never silently moved.
 */
export function canLinkX(existingOwnerWallet: string | null, requestingWallet: string): XLinkGuard {
  if (!existingOwnerWallet) return { ok: true };
  if (existingOwnerWallet.toLowerCase() === requestingWallet.toLowerCase()) return { ok: true };
  return { ok: false, reason: "linked_to_other_wallet" };
}
