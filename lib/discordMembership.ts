/**
 * Pure, environment-free Discord membership + role-diff helpers, extracted from
 * the server-only REST client (lib/discord.ts) so the classification logic — the
 * exact part that was misclassifying transient Discord errors as "not in guild" —
 * is directly unit-testable without a bot token, network, or `server-only`.
 *
 * The one rule that matters: a member lookup has THREE outcomes that must never
 * be collapsed into two. Only Discord 404 means "not a member". Every other
 * failure (401/403/429/5xx/network) leaves membership UNKNOWN and must surface as
 * a temporary error — never as "not in server".
 */

export type GuildMemberResult =
  | { status: "in_guild"; roleIds: string[] }
  // Discord 404 Unknown Member — the user is definitively NOT in the server.
  | { status: "not_member" }
  // 401/403/429/5xx or a network error — membership is UNKNOWN. Callers MUST treat
  // this as "try again later", NEVER as "not in guild".
  | { status: "check_failed"; httpStatus: number };

/**
 * Map a guild-member GET HTTP status to a membership outcome.
 *
 *   404            → not_member   (the only status that means "hasn't joined")
 *   2xx            → in_guild
 *   everything else → check_failed (401 bad token, 403 missing access/intent,
 *                     429 rate-limited, 5xx outage, 0 network error)
 */
export function classifyGuildMemberStatus(
  httpStatus: number
): "in_guild" | "not_member" | "check_failed" {
  if (httpStatus === 404) return "not_member";
  if (httpStatus >= 200 && httpStatus < 300) return "in_guild";
  return "check_failed";
}

/**
 * Build the guild-member REST path from the guild id + Discord user id. The user
 * id is a Discord snowflake and MUST remain a string — it is coerced verbatim
 * (only trimmed) so large ids never lose precision via Number, and it is the ONLY
 * identifier used to resolve membership. Usernames / display names never enter
 * this path.
 */
export function buildGuildMemberPath(guildId: string, userId: string | number): string {
  const id = String(userId).trim();
  return `/guilds/${guildId}/members/${id}`;
}

export type ManagedRoleDiff = { toAdd: string[]; toRemove: string[] };

/**
 * Diff the dynamically-managed roles (Citizen, Genesis) against what the member
 * currently holds. Idempotent by construction: a role already in its desired
 * state produces no operation, so pressing Sync Roles repeatedly is a no-op.
 */
export function diffManagedRoles(
  held: Set<string>,
  desired: { roleId: string; want: boolean }[]
): ManagedRoleDiff {
  const toAdd: string[] = [];
  const toRemove: string[] = [];
  for (const d of desired) {
    const has = held.has(d.roleId);
    if (d.want && !has) toAdd.push(d.roleId);
    else if (!d.want && has) toRemove.push(d.roleId);
  }
  return { toAdd, toRemove };
}
