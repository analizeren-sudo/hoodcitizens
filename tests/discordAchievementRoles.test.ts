import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACHIEVEMENT_DISCORD_ROLES,
  achievementRoleName,
  resolveAchievementRoleIds,
  achievementRoleIdSet,
  achievementRoleAdds,
  type GuildRole,
} from "../lib/discordAchievementRoles.ts";
import { ACHIEVEMENTS } from "../lib/achievementsRules.ts";

/** A realistic guild: privileged roles + Citizen/Genesis + every achievement role. */
const GUILD: GuildRole[] = [
  { id: "r_everyone", name: "@everyone" },
  { id: "r_founder", name: "Founder" },
  { id: "r_team", name: "Team" },
  { id: "r_mod", name: "Moderator" },
  { id: "r_genesis", name: "Genesis Citizen" },
  { id: "r_citizen", name: "Citizen" },
  { id: "r_bot", name: "Hood Bot" },
  // Achievement roles (note mixed casing to prove name-normalized matching).
  { id: "r_og", name: "og minter" },
  { id: "r_first", name: "First Stake" },
  { id: "r_7d", name: "7 Day Staker" },
  { id: "r_30d", name: "30 Day Staker" },
  { id: "r_90d", name: "90 Day Staker" },
  { id: "r_col3", name: "Collector 3+" },
  { id: "r_whale", name: "Whale 10+" },
  { id: "r_1m", name: "1M HC Club" },
  { id: "r_10m", name: "10M HC Club" },
  { id: "r_50m", name: "50M HC Club" },
  { id: "r_100m", name: "100M HC Club" },
  { id: "r_early", name: "Early Discord" },
];

const PRIVILEGED_IDS = ["r_founder", "r_team", "r_mod", "r_genesis", "r_citizen", "r_everyone", "r_bot"];

test("mapping excludes genesis_citizen (no duplicate Genesis role) and covers the 12 display roles", () => {
  const keys = ACHIEVEMENT_DISCORD_ROLES.map((r) => r.achievementKey);
  assert.equal(keys.length, 12);
  assert.ok(!keys.includes("genesis_citizen"));
  // Every achievement role key is a real achievement (no orphan roles).
  const achievementKeys = new Set(ACHIEVEMENTS.map((a) => a.key));
  for (const k of keys) assert.ok(achievementKeys.has(k), `unknown achievement key ${k}`);
  // Role names are unique.
  const names = ACHIEVEMENT_DISCORD_ROLES.map((r) => r.roleName);
  assert.equal(new Set(names).size, names.length);
});

test("resolveAchievementRoleIds matches by normalized name only (never privileged roles)", () => {
  const resolved = resolveAchievementRoleIds(GUILD);
  assert.equal(resolved.get("og_minter"), "r_og");
  assert.equal(resolved.get("hc_100m"), "r_100m");
  // No achievement key ever resolves to a privileged/base role.
  for (const id of resolved.values()) assert.ok(!PRIVILEGED_IDS.includes(id));
  // genesis has no achievement role.
  assert.equal(resolved.get("genesis_citizen"), undefined);
});

test("achievementRoleAdds grants exactly the earned, mapped, not-yet-held roles", () => {
  const earned = ["og_minter", "first_stake", "hc_1m"];
  const { roleIds, names } = achievementRoleAdds(earned, GUILD, []);
  assert.deepEqual(roleIds.sort(), ["r_1m", "r_first", "r_og"].sort());
  assert.deepEqual(names.sort(), ["1M HC Club", "First Stake", "OG Minter"].sort());
});

test("cannot assign arbitrary or privileged roles — unknown/forged keys yield nothing", () => {
  const forged = ["not_a_real_achievement", "administrator", "founder", "r_founder", "Founder"];
  assert.deepEqual(achievementRoleAdds(forged, GUILD, []), { roleIds: [], names: [] });
  // Even asking for genesis_citizen (a real key, but NOT an achievement role) grants nothing.
  assert.deepEqual(achievementRoleAdds(["genesis_citizen"], GUILD, []), { roleIds: [], names: [] });
});

test("the add-set never contains a privileged role id (defense-in-depth allow-set)", () => {
  const allowed = achievementRoleIdSet(GUILD);
  for (const id of PRIVILEGED_IDS) assert.ok(!allowed.has(id), `allow-set leaked ${id}`);
  // Every achievement role id is allowed.
  assert.ok(allowed.has("r_og"));
  assert.equal(allowed.size, 12);
});

test("duplicate Sync Roles is safe: already-held achievement roles are never re-added", () => {
  const earned = ["og_minter", "first_stake"];
  // Member already holds both achievement roles (plus unrelated Citizen role).
  const current = ["r_citizen", "r_og", "r_first"];
  assert.deepEqual(achievementRoleAdds(earned, GUILD, current), { roleIds: [], names: [] });
  // Holding one → only the missing one is added.
  const one = achievementRoleAdds(earned, GUILD, ["r_og"]);
  assert.deepEqual(one.roleIds, ["r_first"]);
});

test("achievement roles that don't exist in the guild yet are simply skipped (no error)", () => {
  const sparseGuild: GuildRole[] = [{ id: "r_og", name: "OG Minter" }];
  const { roleIds } = achievementRoleAdds(["og_minter", "hc_1m"], sparseGuild, []);
  assert.deepEqual(roleIds, ["r_og"]); // hc_1m role not created → skipped
});

test("achievementRoleName resolves known keys and rejects others", () => {
  assert.equal(achievementRoleName("whale_10"), "Whale 10+");
  assert.equal(achievementRoleName("genesis_citizen"), undefined);
  assert.equal(achievementRoleName("nonsense"), undefined);
});
