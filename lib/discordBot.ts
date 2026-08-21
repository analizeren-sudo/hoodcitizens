/**
 * Server-only Discord REST client for the INTERACTION bot (CAPTCHA verification
 * + support tickets). It is deliberately separate from lib/discord.ts (the
 * Citizens Hub Citizen/Genesis role-sync), which is left completely untouched.
 *
 * Authority is intentionally narrow:
 *   - it may ADD exactly ONE role, the `Verified` role (DISCORD_ROLE_VERIFIED_ID),
 *     and never any other role (Citizen/Genesis/Founder/Team/Moderator are out of
 *     reach here — those live only in lib/discord.ts);
 *   - it may create/manage PRIVATE THREADS in the configured support channel for
 *     tickets, and post/edit messages.
 *
 * The bot needs NO guild-wide Administrator and NO Manage Channels: thread + post
 * permissions are granted to the bot's managed role via a per-channel overwrite
 * on #support by the hardening script. Role assignment uses the bot's existing
 * Manage Roles. The token is read from the environment and NEVER logged.
 */
import "server-only";

const API_BASE = "https://discord.com/api/v10";

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const ROLE_VERIFIED_ID = process.env.DISCORD_ROLE_VERIFIED_ID;
const SUPPORT_CHANNEL_ID = process.env.DISCORD_SUPPORT_CHANNEL_ID;

/** The interaction bot is usable once its token, guild and Verified role exist. */
export const isInteractionBotConfigured = Boolean(BOT_TOKEN && GUILD_ID && ROLE_VERIFIED_ID);

/** Tickets additionally require a configured support channel. */
export const isTicketBotConfigured = Boolean(isInteractionBotConfigured && SUPPORT_CHANNEL_ID);

export function verifiedRoleId(): string {
  return ROLE_VERIFIED_ID!;
}
export function supportChannelId(): string {
  return SUPPORT_CHANNEL_ID!;
}

function authHeaders(): Record<string, string> {
  return { authorization: `Bot ${BOT_TOKEN}`, "content-type": "application/json" };
}

/**
 * Log a FAILED ticket REST call so Vercel logs show the real HTTP status and
 * Discord's own error code/message (e.g. 403 code=50013 "Missing Permissions"
 * when the bot role lacks Create Private Threads / Send Messages in Threads).
 * Never logs the bot token, auth headers, or request payloads — only the method,
 * a stable operation label, the status, and Discord's public error code/message.
 */
async function logDiscordFailure(op: string, res: Response): Promise<void> {
  let detail = "";
  try {
    const body = (await res.clone().json()) as { code?: number; message?: string };
    if (body && (body.code !== undefined || body.message)) {
      detail = ` code=${body.code ?? "?"} message=${JSON.stringify(body.message ?? "")}`;
    }
  } catch {
    /* non-JSON error body — status alone is still useful */
  }
  console.error(`[discord-ticket] ${op} failed: HTTP ${res.status}${detail}`);
}

/** One REST call with a single bounded retry on HTTP 429. Never logs the token. */
async function botFetch(path: string, init: RequestInit): Promise<Response> {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, { ...init, headers: { ...authHeaders(), ...(init.headers ?? {}) } });
  if (res.status !== 429) return res;
  let retryMs = 1000;
  try {
    const body = (await res.clone().json()) as { retry_after?: number };
    if (typeof body.retry_after === "number") retryMs = Math.min(5000, Math.ceil(body.retry_after * 1000));
  } catch {
    /* no JSON body */
  }
  await new Promise((r) => setTimeout(r, retryMs));
  return fetch(url, { ...init, headers: { ...authHeaders(), ...(init.headers ?? {}) } });
}

/** Read a guild member's current role ids. Returns null if not a member / error. */
export async function getMemberRoleIds(userId: string): Promise<string[] | null> {
  if (!isInteractionBotConfigured) return null;
  const id = String(userId ?? "").trim();
  if (!id) return null;
  try {
    const res = await botFetch(`/guilds/${GUILD_ID}/members/${id}`, { method: "GET" });
    if (!res.ok) return null;
    const body = (await res.json()) as { roles?: string[] };
    return Array.isArray(body.roles) ? body.roles : [];
  } catch {
    return null;
  }
}

/**
 * Add the Verified role to a member. Hard-guarded to the single configured
 * Verified role id — this function can NEVER grant any other role. Idempotent:
 * Discord returns 204 whether or not the member already had it.
 */
export async function addVerifiedRole(userId: string): Promise<boolean> {
  if (!isInteractionBotConfigured) return false;
  const id = String(userId ?? "").trim();
  if (!id) return false;
  try {
    const res = await botFetch(`/guilds/${GUILD_ID}/members/${id}/roles/${ROLE_VERIFIED_ID}`, {
      method: "PUT",
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Post a message (content / embeds / components) to a channel. Returns id or null. */
export async function sendChannelMessage(
  channelId: string,
  payload: Record<string, unknown>
): Promise<{ id: string } | null> {
  if (!BOT_TOKEN) return null;
  try {
    const res = await botFetch(`/channels/${channelId}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      await logDiscordFailure("send_channel_message", res);
      return null;
    }
    const body = (await res.json()) as { id: string };
    return { id: body.id };
  } catch (err) {
    console.error("[discord-ticket] send_channel_message threw:", (err as Error)?.message);
    return null;
  }
}

/**
 * Create a PRIVATE thread in the given channel (type 12). `invitable:false` stops
 * non-moderators from adding others, so the ticket stays private. Returns the new
 * thread id, or null on failure.
 */
export async function createPrivateThread(
  channelId: string,
  name: string,
  autoArchiveMinutes = 1440
): Promise<{ id: string } | null> {
  if (!BOT_TOKEN) return null;
  try {
    const res = await botFetch(`/channels/${channelId}/threads`, {
      method: "POST",
      body: JSON.stringify({
        name,
        type: 12, // GUILD_PRIVATE_THREAD
        auto_archive_duration: autoArchiveMinutes,
        invitable: false,
      }),
    });
    if (!res.ok) {
      // The common failure: 403 code=50013 when the bot role lacks
      // Create Private Threads. Surfaced here so it's visible in Vercel logs.
      await logDiscordFailure("create_private_thread", res);
      return null;
    }
    const body = (await res.json()) as { id: string };
    return { id: body.id };
  } catch (err) {
    console.error("[discord-ticket] create_private_thread threw:", (err as Error)?.message);
    return null;
  }
}

/** Add a member to a (private) thread so they can see their ticket. */
export async function addThreadMember(threadId: string, userId: string): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const res = await botFetch(`/channels/${threadId}/thread-members/${userId}`, { method: "PUT" });
    if (!res.ok) await logDiscordFailure("add_thread_member", res);
    return res.ok;
  } catch (err) {
    console.error("[discord-ticket] add_thread_member threw:", (err as Error)?.message);
    return false;
  }
}

/**
 * Permanently delete a thread/channel. For a thread this requires only Manage
 * Threads (the same permission already used to lock+archive) — NOT Manage
 * Channels or Administrator. Used to remove closed ticket threads entirely.
 */
export async function deleteChannel(channelId: string): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const res = await botFetch(`/channels/${channelId}`, { method: "DELETE" });
    if (!res.ok) await logDiscordFailure("delete_thread", res);
    return res.ok;
  } catch (err) {
    console.error("[discord-ticket] delete_thread threw:", (err as Error)?.message);
    return false;
  }
}

/** Lock and archive a thread (non-destructive close — content is preserved). */
export async function archiveAndLockThread(threadId: string): Promise<boolean> {
  if (!BOT_TOKEN) return false;
  try {
    const res = await botFetch(`/channels/${threadId}`, {
      method: "PATCH",
      body: JSON.stringify({ archived: true, locked: true }),
    });
    if (!res.ok) await logDiscordFailure("archive_lock_thread", res);
    return res.ok;
  } catch (err) {
    console.error("[discord-ticket] archive_lock_thread threw:", (err as Error)?.message);
    return false;
  }
}
