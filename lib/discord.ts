/**
 * Server-only Discord REST client — the ONLY thing that talks to Discord's guild
 * API. Uses a bot token (`Authorization: Bot <token>`) with MANAGE_ROLES only;
 * NEVER Administrator. The token is read from the environment, never logged, and
 * (being server-only) can never reach the browser bundle.
 *
 * Scope is intentionally tiny — exactly what the role-sync service needs:
 *   - read a guild member (to know their current roles / whether they joined),
 *   - add a role, remove a role.
 *
 * "User is not a guild member" is a NORMAL, actionable state (the user simply
 * hasn't joined the Hood Citizens server yet) — it is surfaced as
 * `{ inGuild: false }`, never thrown.
 *
 * Only the two configured role IDs (Citizen, Genesis Citizen) are ever touched;
 * this client has no path that could modify Founder / Team / Moderator or any
 * other role.
 */
import "server-only";

const API_BASE = "https://discord.com/api/v10";

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const ROLE_CITIZEN_ID = process.env.DISCORD_ROLE_CITIZEN_ID;
const ROLE_GENESIS_ID = process.env.DISCORD_ROLE_GENESIS_ID;

/** True only when the bot token, guild and BOTH role IDs are configured. */
export const isDiscordBotConfigured = Boolean(
  BOT_TOKEN && GUILD_ID && ROLE_CITIZEN_ID && ROLE_GENESIS_ID
);

export const DISCORD_ROLE_IDS = {
  get citizen(): string {
    return ROLE_CITIZEN_ID!;
  },
  get genesis(): string {
    return ROLE_GENESIS_ID!;
  },
};

/** The exact set of role IDs this feature is allowed to manage. */
export function managedRoleIds(): Set<string> {
  return new Set([ROLE_CITIZEN_ID!, ROLE_GENESIS_ID!]);
}

function authHeaders(): Record<string, string> {
  return { authorization: `Bot ${BOT_TOKEN}`, "content-type": "application/json" };
}

/**
 * One Discord REST call with a single, bounded retry on HTTP 429 (rate limit).
 * Never logs the token. Returns the raw Response so callers can branch on status
 * (e.g. 404 = not a member) without an exception.
 */
async function discordFetch(path: string, init: RequestInit): Promise<Response> {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, { ...init, headers: { ...authHeaders(), ...(init.headers ?? {}) } });
  if (res.status !== 429) return res;

  // Respect Discord's advised backoff once; give up gracefully after that so a
  // single throttled member can never hang a reconcile.
  let retryMs = 1000;
  try {
    const body = (await res.clone().json()) as { retry_after?: number };
    if (typeof body.retry_after === "number") retryMs = Math.min(5000, Math.ceil(body.retry_after * 1000));
  } catch {
    /* no JSON body — use default */
  }
  await new Promise((r) => setTimeout(r, retryMs));
  return fetch(url, { ...init, headers: { ...authHeaders(), ...(init.headers ?? {}) } });
}

export type GuildMember =
  | { inGuild: true; roleIds: string[] }
  | { inGuild: false };

export type DiscordCallResult = { ok: boolean; status: number };

/**
 * Fetch a guild member. 404 → the user hasn't joined the server (normal state).
 * Any other non-2xx returns inGuild:false as a safe default (never throws), and
 * callers that need to distinguish transient errors can inspect the return.
 */
export async function getGuildMember(userId: string): Promise<GuildMember> {
  if (!isDiscordBotConfigured) return { inGuild: false };
  try {
    const res = await discordFetch(`/guilds/${GUILD_ID}/members/${userId}`, { method: "GET" });
    if (res.status === 404) return { inGuild: false };
    if (!res.ok) return { inGuild: false };
    const body = (await res.json()) as { roles?: string[] };
    return { inGuild: true, roleIds: Array.isArray(body.roles) ? body.roles : [] };
  } catch {
    return { inGuild: false };
  }
}

/** Add a role to a member. Guarded to the two managed role IDs only. */
export async function addRole(userId: string, roleId: string): Promise<DiscordCallResult> {
  if (!isDiscordBotConfigured || !managedRoleIds().has(roleId)) return { ok: false, status: 0 };
  try {
    const res = await discordFetch(`/guilds/${GUILD_ID}/members/${userId}/roles/${roleId}`, {
      method: "PUT",
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Remove a role from a member. Guarded to the two managed role IDs only. */
export async function removeRole(userId: string, roleId: string): Promise<DiscordCallResult> {
  if (!isDiscordBotConfigured || !managedRoleIds().has(roleId)) return { ok: false, status: 0 };
  try {
    const res = await discordFetch(`/guilds/${GUILD_ID}/members/${userId}/roles/${roleId}`, {
      method: "DELETE",
    });
    // 404 here means the role/member is already gone — treat as success (idempotent).
    return { ok: res.ok || res.status === 404, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
