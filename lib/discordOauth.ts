/**
 * Server-only Discord OAuth 2.0 (Authorization Code + PKCE) with CSRF state.
 *
 * Mirrors lib/xOauth.ts exactly. Confidential client (client secret held
 * server-side). We request the MINIMUM scope needed to read identity —
 * `identify` only, never `guilds.join` and never any write scope. We fetch the
 * user's id/username once and DISCARD the access token: no access/refresh token
 * is ever stored, and no token ever reaches the browser.
 *
 * The one-Discord-per-wallet rule is enforced in hc_link_discord (DB) — a
 * Discord account already bound to a different wallet is rejected, never moved.
 *
 * OAuth state (PKCE code_verifier + CSRF state) reuses the existing generic
 * hc_oauth_state table shared with the X flow. State tokens are random and
 * single-use, so the two providers never collide.
 */
import "server-only";
import { randomBytes, createHash } from "crypto";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { verifyOauthState, type StoredOauthState } from "./xoauthState";
import { linkDiscord } from "./profile";

const AUTH_URL = "https://discord.com/oauth2/authorize";
const TOKEN_URL = "https://discord.com/api/oauth2/token";
const ME_URL = "https://discord.com/api/users/@me";
const SCOPES = "identify";
const STATE_TTL_MS = 10 * 60 * 1000;

const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const CALLBACK_URL = process.env.DISCORD_CALLBACK_URL;

export const isDiscordOauthConfigured = Boolean(CLIENT_ID && CLIENT_SECRET && CALLBACK_URL);

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Create + persist PKCE state, return the Discord authorize URL to redirect to. */
export async function beginDiscordAuth(walletInput: string): Promise<string> {
  if (!isDiscordOauthConfigured) throw new Error("discord_not_configured");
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
    prompt: "consent",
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

export type DiscordCompleteResult =
  | { ok: true; discordUserId: string; username: string | null }
  | { ok: false; code: string };

/**
 * Complete the callback: validate state (CSRF + wallet binding + single-use),
 * exchange the code, fetch identity, and link it to the session wallet. The
 * access token is used once for the identity read and then discarded.
 */
export async function completeDiscordAuth(
  sessionWallet: string,
  state: string,
  code: string
): Promise<DiscordCompleteResult> {
  if (!isDiscordOauthConfigured) return { ok: false, code: "discord_not_configured" };
  const wallet = getAddress(sessionWallet).toLowerCase();

  const stored = await loadState(state);
  const check = verifyOauthState(stored, state, wallet, Date.now());
  if (!check.ok) return { ok: false, code: check.reason };

  const verifier = await consumeState(state); // atomic single-use
  if (!verifier) return { ok: false, code: "already_used" };

  // Exchange the authorization code for an access token (confidential client).
  let accessToken: string;
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: CLIENT_ID!,
        client_secret: CLIENT_SECRET!,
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
  let id: string, username: string | null;
  try {
    const res = await fetch(ME_URL, { headers: { authorization: `Bearer ${accessToken}` } });
    if (!res.ok) return { ok: false, code: "identity_fetch_failed" };
    const body = (await res.json()) as {
      id?: string;
      username?: string;
      global_name?: string | null;
    };
    if (!body.id) return { ok: false, code: "identity_fetch_failed" };
    id = body.id;
    // Prefer the modern display name, fall back to the legacy username.
    username = body.global_name ?? body.username ?? null;
  } catch {
    return { ok: false, code: "identity_fetch_failed" };
  }

  const linked = await linkDiscord(wallet, { id, username });
  if (!linked.ok) return { ok: false, code: linked.code };
  return { ok: true, discordUserId: id, username };
}
