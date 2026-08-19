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
 * The two configured role IDs (Citizen, Genesis Citizen) are added/removed via
 * addRole/removeRole. Display-only ACHIEVEMENT roles are only ever ADDED, and only
 * when their roleId is in the server-resolved allow-set (resolved from the guild
 * BY NAME). There is no path that could modify Founder / Team / Moderator.
 */
import "server-only";
import {
  classifyGuildMemberStatus,
  buildGuildMemberPath,
  type GuildMemberResult,
} from "./discordMembership";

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

export type { GuildMemberResult } from "./discordMembership";

export type DiscordCallResult = { ok: boolean; status: number };

/**
 * Fetch a guild member. THREE distinct outcomes (see GuildMemberResult):
 *
 *   200  → in_guild     (the user IS a server member — regardless of whether they
 *                        joined before or after linking their wallet)
 *   404  → not_member   (Unknown Member — the user simply hasn't joined; normal)
 *   else → check_failed (401 bad bot token, 403 missing access/intent, 429 rate
 *                        limit, 5xx outage, or a network throw)
 *
 * The critical fix: any NON-404 failure is `check_failed`, NOT "not in guild". A
 * transient Discord error (or a rate limit hit when many members sync at once)
 * must never be reported to the user as "you're not in the server". Never throws.
 */
export async function getGuildMember(userId: string): Promise<GuildMemberResult> {
  // Snowflake id stays a string, only trimmed — never Number-coerced (precision).
  const id = String(userId ?? "").trim();
  if (!isDiscordBotConfigured || !id) return { status: "check_failed", httpStatus: 0 };
  const path = buildGuildMemberPath(GUILD_ID!, id);

  let httpStatus = 0;
  try {
    const res = await discordFetch(path, { method: "GET" });
    httpStatus = res.status;
    const outcome = classifyGuildMemberStatus(httpStatus);
    logGuildLookup(id, httpStatus, outcome);
    if (outcome === "not_member") return { status: "not_member" };
    if (outcome === "check_failed") return { status: "check_failed", httpStatus };
    const body = (await res.json()) as { roles?: string[] };
    return { status: "in_guild", roleIds: Array.isArray(body.roles) ? body.roles : [] };
  } catch {
    logGuildLookup(id, 0, "check_failed");
    return { status: "check_failed", httpStatus: 0 };
  }
}

/**
 * Safe server log for a membership lookup — NEVER the bot token or any secret.
 * Guild id / Discord user id / HTTP status / outcome only, so a real user's
 * "join the server" complaint can be traced to the exact Discord response.
 */
function logGuildLookup(userId: string, httpStatus: number, outcome: string): void {
  console.info(
    `[discord] guild-member lookup guild=${GUILD_ID} user=${userId} http=${httpStatus} outcome=${outcome}`
  );
}

/** Low-level PUT of one role onto a member (no guard — callers gate the roleId). */
async function putRole(userId: string, roleId: string): Promise<DiscordCallResult> {
  try {
    const res = await discordFetch(`/guilds/${GUILD_ID}/members/${userId}/roles/${roleId}`, {
      method: "PUT",
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Add a role to a member. Guarded to the two managed role IDs only. */
export async function addRole(userId: string, roleId: string): Promise<DiscordCallResult> {
  if (!isDiscordBotConfigured || !managedRoleIds().has(roleId)) return { ok: false, status: 0 };
  return putRole(userId, roleId);
}

/**
 * Add an ACHIEVEMENT role to a member. `allowed` is the server-resolved set of
 * achievement role IDs (resolved from the guild's roles BY NAME — never from the
 * browser), so a caller can never PUT an arbitrary/privileged role: a roleId not
 * in `allowed` is refused here as defense-in-depth.
 */
export async function addAchievementRole(
  userId: string,
  roleId: string,
  allowed: Set<string>
): Promise<DiscordCallResult> {
  if (!isDiscordBotConfigured || !allowed.has(roleId)) return { ok: false, status: 0 };
  return putRole(userId, roleId);
}

/**
 * List the guild's roles ({ id, name }). Used to resolve achievement roles by
 * their stable NAME. Returns [] when unconfigured or on any error (safe: nothing
 * gets granted rather than guessing).
 */
export async function listGuildRoles(): Promise<{ id: string; name: string }[]> {
  if (!isDiscordBotConfigured) return [];
  try {
    const res = await discordFetch(`/guilds/${GUILD_ID}/roles`, { method: "GET" });
    if (!res.ok) return [];
    const body = (await res.json()) as { id: string; name: string }[];
    return Array.isArray(body) ? body.map((r) => ({ id: r.id, name: r.name })) : [];
  } catch {
    return [];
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
