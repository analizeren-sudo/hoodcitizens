/**
 * Server-only wallet authentication (SIWE-style) + sessions for the Citizens
 * Hub. Flow:
 *   1. POST /api/auth/nonce  → server mints a one-time nonce + message.
 *   2. User signs the message in their wallet (no gas, no tx).
 *   3. POST /api/auth/verify → server checks the nonce, verifies the signature
 *      on-chain-aware (EOA + ERC-1271), consumes the nonce, opens a session.
 *
 * The session cookie holds a random opaque token; only its sha256 hash is
 * stored. A connected address is NEVER treated as authenticated on its own.
 */
import "server-only";
import { randomBytes, createHash } from "crypto";
import type { NextRequest } from "next/server";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { serverClient } from "./chainServer";

export const SESSION_COOKIE = "hc_session";
const NONCE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** Human-readable challenge the wallet signs. Nonce makes it single-use. */
export function buildAuthMessage(address: string, nonce: string, issuedISO: string): string {
  return [
    "Hood Citizens — Citizens Hub",
    "",
    "Sign in to access your HC Points. This request will not trigger a",
    "blockchain transaction and does not cost any gas.",
    "",
    `Wallet: ${address}`,
    `Nonce: ${nonce}`,
    `Issued: ${issuedISO}`,
  ].join("\n");
}

/** Create + persist a nonce for `address`; return the message to sign. */
export async function createNonceChallenge(address: string): Promise<{ nonce: string; message: string }> {
  const who = getAddress(address);
  const nonce = randomBytes(24).toString("hex");
  const issued = new Date().toISOString();
  const message = buildAuthMessage(who, nonce, issued);
  const { error } = await supabaseAdmin().from("hc_wallet_nonces").insert({
    nonce,
    wallet: who.toLowerCase(),
    expires_at: new Date(Date.now() + NONCE_TTL_MS).toISOString(),
  });
  if (error) throw new Error("nonce_persist_failed");
  return { nonce, message };
}

/** Atomically consume a nonce for `address` (single-use, unexpired). */
async function consumeNonce(address: string, nonce: string): Promise<boolean> {
  const wallet = getAddress(address).toLowerCase();
  const { data, error } = await supabaseAdmin()
    .from("hc_wallet_nonces")
    .update({ used_at: new Date().toISOString() })
    .eq("nonce", nonce)
    .eq("wallet", wallet)
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("nonce");
  if (error) return false;
  return Array.isArray(data) && data.length === 1;
}

/**
 * Verify a signed challenge and open a session. Returns the raw session token +
 * expiry (the caller sets the cookie) or null on any failure.
 */
export async function verifyAndCreateSession(
  address: string,
  message: string,
  signature: `0x${string}`
): Promise<{ token: string; wallet: string; expiresAt: Date } | null> {
  let who: string;
  try {
    who = getAddress(address);
  } catch {
    return null;
  }

  // The message must carry a nonce we issued to THIS wallet.
  const m = message.match(/Nonce:\s*([0-9a-f]+)/i);
  const nonce = m?.[1];
  if (!nonce) return null;
  // The wallet named inside the message must match the claimed address.
  if (!message.includes(`Wallet: ${who}`)) return null;

  // Verify the signature (EOA or ERC-1271 smart-account) against the message.
  let valid = false;
  try {
    valid = await serverClient().verifyMessage({
      address: who as `0x${string}`,
      message,
      signature,
    });
  } catch {
    valid = false;
  }
  if (!valid) return null;

  // Consume the nonce LAST (after signature check) — single use, prevents replay.
  if (!(await consumeNonce(who, nonce))) return null;

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const { error } = await supabaseAdmin().from("hc_sessions").insert({
    token_hash: sha256(token),
    wallet: who.toLowerCase(),
    expires_at: expiresAt.toISOString(),
  });
  if (error) return null;

  return { token, wallet: who.toLowerCase(), expiresAt };
}

/** Resolve the authenticated wallet (lowercase) from the request cookie, or null. */
export async function getSessionWallet(req: NextRequest): Promise<string | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const { data, error } = await supabaseAdmin()
    .from("hc_sessions")
    .select("wallet, expires_at")
    .eq("token_hash", sha256(token))
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error || !data) return null;
  // best-effort activity touch (non-blocking correctness)
  void supabaseAdmin()
    .from("hc_sessions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("token_hash", sha256(token));
  return data.wallet as string;
}

/** Invalidate the session behind a cookie token. */
export async function destroySession(req: NextRequest): Promise<void> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return;
  await supabaseAdmin().from("hc_sessions").delete().eq("token_hash", sha256(token));
}
