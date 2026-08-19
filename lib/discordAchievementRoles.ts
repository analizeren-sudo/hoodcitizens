/**
 * Achievement → Discord role mapping — PURE, framework-free, zero I/O.
 *
 * These are DISPLAY-ONLY reputation roles that mirror PERSISTED achievement
 * unlocks. The browser never tells the server "give me role X": the server reads
 * a wallet's earned achievements from the DB, maps them to role NAMES it controls
 * here, resolves those names against the live guild roles, and only ever ADDS
 * roles the wallet genuinely earned. Anything not in this map (including the
 * dynamic `genesis_citizen`, which is handled by the dedicated Genesis role) is
 * never turned into an achievement role — so a duplicate Genesis role is never
 * created and an unknown/forged achievement key can never assign a role.
 *
 * `roleName` MUST exactly match the names created by the Discord setup script
 * (.discord-setup/setup_hood_citizens_discord.py). `color` documents the intended
 * role color (the setup script owns creation); it is not used at sync time.
 */

export type AchievementRoleDef = {
  /** Achievement key from lib/achievementsRules.ts. */
  achievementKey: string;
  /** Exact Discord role name (stable identity used for detection). */
  roleName: string;
  /** 24-bit RGB int for the role color (mirrored in the setup script). */
  color: number;
};

/**
 * The 12 display-only achievement roles. `genesis_citizen` is intentionally
 * ABSENT — Genesis is synced via its own dedicated role, never duplicated here.
 */
export const ACHIEVEMENT_DISCORD_ROLES: AchievementRoleDef[] = [
  { achievementKey: "og_minter", roleName: "OG Minter", color: 0xe6c200 },
  { achievementKey: "first_stake", roleName: "First Stake", color: 0x9ae600 },
  { achievementKey: "staker_7d", roleName: "7 Day Staker", color: 0x7bd100 },
  { achievementKey: "staker_30d", roleName: "30 Day Staker", color: 0x5cb800 },
  { achievementKey: "staker_90d", roleName: "90 Day Staker", color: 0x3d9e00 },
  { achievementKey: "collector_3", roleName: "Collector 3+", color: 0x00c2a8 },
  { achievementKey: "whale_10", roleName: "Whale 10+", color: 0x00a3ff },
  { achievementKey: "hc_1m", roleName: "1M HC Club", color: 0xc8ff3c },
  { achievementKey: "hc_10m", roleName: "10M HC Club", color: 0xb6ff00 },
  { achievementKey: "hc_50m", roleName: "50M HC Club", color: 0x9be000 },
  { achievementKey: "hc_100m", roleName: "100M HC Club", color: 0xffd700 },
  { achievementKey: "early_discord", roleName: "Early Discord", color: 0x5865f2 },
];

/** Stable name comparison (matches the setup script's casefold+strip). */
export function normalizeRoleName(name: string): string {
  return name.trim().toLowerCase();
}

/** achievementKey → role name (or undefined for keys with no achievement role). */
export function achievementRoleName(achievementKey: string): string | undefined {
  return ACHIEVEMENT_DISCORD_ROLES.find((r) => r.achievementKey === achievementKey)?.roleName;
}

export type GuildRole = { id: string; name: string };

/**
 * Resolve the guild's achievement roles by NAME → { achievementKey: roleId }.
 * Only roles that actually exist in the guild are included; if the setup script
 * hasn't created a role yet, that achievement simply has no role to grant (safe).
 */
export function resolveAchievementRoleIds(guildRoles: GuildRole[]): Map<string, string> {
  const byName = new Map<string, string>();
  for (const r of guildRoles) byName.set(normalizeRoleName(r.name), r.id);
  const out = new Map<string, string>();
  for (const def of ACHIEVEMENT_DISCORD_ROLES) {
    const id = byName.get(normalizeRoleName(def.roleName));
    if (id) out.set(def.achievementKey, id);
  }
  return out;
}

/** The full set of role IDs this feature is allowed to manage (defense-in-depth). */
export function achievementRoleIdSet(guildRoles: GuildRole[]): Set<string> {
  return new Set(resolveAchievementRoleIds(guildRoles).values());
}

export type AchievementRoleAdds = { roleIds: string[]; names: string[] };

/**
 * Compute the achievement roles to ADD for a member: for each EARNED achievement
 * that (a) maps to an achievement role and (b) exists in the guild and (c) the
 * member doesn't already hold, add it. Achievement roles are permanent — this
 * function NEVER returns removals. Unknown/forged keys and `genesis_citizen`
 * yield nothing, so arbitrary roles can never be assigned.
 */
export function achievementRoleAdds(
  earnedAchievementKeys: string[],
  guildRoles: GuildRole[],
  currentRoleIds: Iterable<string>
): AchievementRoleAdds {
  const resolved = resolveAchievementRoleIds(guildRoles);
  const has = new Set(currentRoleIds);
  const seen = new Set<string>();
  const roleIds: string[] = [];
  const names: string[] = [];
  for (const key of earnedAchievementKeys) {
    const roleId = resolved.get(key);
    if (!roleId || has.has(roleId) || seen.has(roleId)) continue;
    seen.add(roleId);
    roleIds.push(roleId);
    names.push(achievementRoleName(key)!);
  }
  return { roleIds, names };
}
