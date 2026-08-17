/**
 * Server-only X (Twitter) OAuth 2.0 (Authorization Code + PKCE) with CSRF state.
 *
 * Confidential client (client secret held server-side). We request the MINIMUM
 * scopes needed to read identity (users.read tweet.read) — never tweet.write. We
 * fetch the user's id/username/avatar once and DISCARD the access token; no
 * long-lived tokens are stored, and no token ever reaches the browser.
 *
 * The one-X-per-wallet rule is enforced in hc_link_x (DB) + canLinkX (pure).
 */
import "server-only";
import { randomBytes, createHash } from "crypto";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { verifyOauthState, type StoredOauthState } from "./xoauthState";
import { linkX } from "./profile";

const AUTH_URL = "https://twitter.com/i/oauth2/authorize";
const TOKEN_URL = "https://api.twitter.com/2/oauth2/token";
const ME_URL = "https://api.twitter.com/2/users/me?user.fields=profile_image_url,username,name";
const SCOPES = "users.read tweet.read";
const STATE_TTL_MS = 10 * 60 * 1000;

const CLIENT_ID = process.env.X_CLIENT_ID;
const CLIENT_SECRET = process.env.X_CLIENT_SECRET;
const CALLBACK_URL = process.env.X_CALLBACK_URL;

export const isXConfigured = Boolean(CLIENT_ID && CLIENT_SECRET && CALLBACK_URL);

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Create + persist PKCE state, return the X authorize URL to redirect the user to. */
export async function beginXAuth(walletInput: string): Promise<string> {
  if (!isXConfigured) throw new Error("x_not_configured");
  const wallet = getAddress(walletInput).toLowerCase();
  const state = b64url(randomBytes(24));
  const codeVerifier = b64url(randomBytes(48));
  const codeChallenge = b64url(createHash("sha256").update(codeVerifier).digest());

  const { error } = await supabaseAdmin().from("hc_oauth_state").insert({
    state,
    wallet,
    code_verifier: codeVerifier,
    expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
  });
  if (error) throw new Error("state_persist_failed");

  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID!,
    redirect_uri: CALLBACK_URL!,
    scope: SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${params.toString()}`;
}

async function loadState(state: string): Promise<StoredOauthState | null> {
  const { data } = await supabaseAdmin()
    .from("hc_oauth_state")
    .select("state, wallet, expires_at, used_at")
    .eq("state", state)
    .maybeSingle();
  if (!data) return null;
  return {
    state: data.state,
    wallet: data.wallet,
    expiresAtMs: new Date(data.expires_at).getTime(),
    usedAtMs: data.used_at ? new Date(data.used_at).getTime() : null,
  };
}

async function consumeState(state: string): Promise<string | null> {
  // Single-use: only returns the code_verifier if this call flips used_at.
  const { data } = await supabaseAdmin()
    .from("hc_oauth_state")
    .update({ used_at: new Date().toISOString() })
    .eq("state", state)
    .is("used_at", null)
    .select("code_verifier")
    .maybeSingle();
  return (data as { code_verifier: string } | null)?.code_verifier ?? null;
}

export type XCompleteResult = { ok: true; username: string | null } | { ok: false; code: string };

/**
 * Complete the callback: validate state (CSRF + wallet binding + single-use),
 * exchange the code, fetch identity, and link it to the session wallet.
 */
export async function completeXAuth(
  sessionWallet: string,
  state: string,
  code: string
): Promise<XCompleteResult> {
  if (!isXConfigured) return { ok: false, code: "x_not_configured" };
  const wallet = getAddress(sessionWallet).toLowerCase();

  const stored = await loadState(state);
  const check = verifyOauthState(stored, state, wallet, Date.now());
  if (!check.ok) return { ok: false, code: check.reason };

  const verifier = await consumeState(state); // atomic single-use
  if (!verifier) return { ok: false, code: "already_used" };

  // Exchange the authorization code for an access token (confidential client).
  let accessToken: string;
  try {
    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: CALLBACK_URL!,
        code_verifier: verifier,
      }).toString(),
    });
    if (!res.ok) return { ok: false, code: "token_exchange_failed" };
    const tok = (await res.json()) as { access_token?: string };
    if (!tok.access_token) return { ok: false, code: "token_exchange_failed" };
    accessToken = tok.access_token;
  } catch {
    return { ok: false, code: "token_exchange_failed" };
  }

  // Fetch identity, then discard the token (not stored).
  let id: string, username: string | null, avatar: string | null;
  try {
    const res = await fetch(ME_URL, { headers: { authorization: `Bearer ${accessToken}` } });
    if (!res.ok) return { ok: false, code: "identity_fetch_failed" };
    const body = (await res.json()) as {
      data?: { id: string; username?: string; profile_image_url?: string };
    };
    if (!body.data?.id) return { ok: false, code: "identity_fetch_failed" };
    id = body.data.id;
    username = body.data.username ?? null;
    avatar = body.data.profile_image_url ?? null;
  } catch {
    return { ok: false, code: "identity_fetch_failed" };
  }

  const linked = await linkX(wallet, { id, username, avatarUrl: avatar });
  if (!linked.ok) return { ok: false, code: linked.code };
  return { ok: true, username };
}
