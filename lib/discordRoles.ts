/**
 * Server-only Discord role synchronization. Makes a linked member's Discord
 * roles MIRROR the authoritative website/backend state:
 *
 *   owns >= 1 Hood Citizen  → Citizen        ON   (else OFF)
 *   evaluateWalletGenesis().badgeActive === true → Genesis Citizen ON (else OFF)
 *   each PERSISTED achievement unlock → its display-only achievement role  ON
 *
 * All facts come from the EXISTING sources of truth — ownership from
 * getWalletState (lib/hcLedger, the same reconciled ownership used by staking),
 * Genesis strictly from evaluateWalletGenesis (lib/genesis), and achievements
 * from syncAndListAchievements (lib/achievements — the same server-authoritative
 * eval+persist the Profile uses). This module contains NO ownership/Genesis/
 * achievement rules of its own; it only diffs desired vs. current Discord roles
 * and applies the minimal changes.
 *
 * Citizen / Genesis Citizen are dynamic (added AND removed). Achievement roles are
 * PERMANENT: once earned they are only ever ADDED, never removed, and only when
 * the roleId is in the server-resolved achievement allow-set (resolved from the
 * guild BY NAME — never from the browser). Founder / Team / Moderator and every
 * other role are never read for decisions and never touched.
 */
import "server-only";
import { getAddress } from "viem";
import { getProfile, listDiscordLinks } from "./profile";
import { getWalletState } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import { syncAndListAchievements } from "./achievements";
import {
  getGuildMember,
  addRole,
  removeRole,
  addAchievementRole,
  listGuildRoles,
  DISCORD_ROLE_IDS,
  isDiscordBotConfigured,
} from "./discord";
import { diffManagedRoles } from "./discordMembership";
import { achievementRoleAdds, achievementRoleIdSet } from "./discordAchievementRoles";

export type DiscordSyncStatus =
  | "synced" // roles now mirror backend state
  | "not_linked" // wallet has no linked Discord account
  | "not_in_guild" // linked, and Discord CONFIRMED (404) the user hasn't joined the server
  | "check_failed" // linked, but Discord membership could NOT be verified (401/403/429/5xx) — transient
  | "not_configured" // bot/roles env not set
  | "error"; // chain/Discord failure — nothing changed, retry later

export type DiscordSyncResult = {
  status: DiscordSyncStatus;
  /** Desired final state (present once we know ownership/Genesis). */
  citizen?: boolean;
  genesis?: boolean;
  /** Human-readable role names added / removed this run (empty when already correct). */
  added: string[];
  removed: string[];
};

/**
 * Sync one wallet's linked Discord member to the desired Citizen / Genesis role
 * state. Idempotent: when Discord already matches the backend, no role API call
 * is made. Never throws — every outcome is a structured result.
 */
export async function syncDiscordRolesForWallet(walletInput: string): Promise<DiscordSyncResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  if (!isDiscordBotConfigured) return { status: "not_configured", added: [], removed: [] };

  const profile = await getProfile(wallet);
  const discordUserId = profile?.discord_user_id ?? null;
  if (!discordUserId) return { status: "not_linked", added: [], removed: [] };

  return syncMember(wallet, discordUserId);
}

/**
 * Core diff+apply for an already-resolved (wallet, discordUserId) pair. Shared by
 * the per-wallet entry point and the reconcile-all loop so both behave
 * identically.
 */
async function syncMember(wallet: string, discordUserId: string): Promise<DiscordSyncResult> {
  // Desired state from the existing sources of truth.
  let wantCitizen: boolean;
  let wantGenesis: boolean;
  try {
    const [state, genesis] = await Promise.all([
      getWalletState(wallet),
      evaluateWalletGenesis(wallet),
    ]);
    wantCitizen = state.ownedTokenIds.length > 0;
    wantGenesis = genesis.badgeActive === true;
  } catch {
    return { status: "error", added: [], removed: [] };
  }

  // Look the member up by their STORED Discord user id (never by username). This
  // both tells us their current roles AND whether they're in the server.
  const member = await getGuildMember(discordUserId);

  // Membership could NOT be verified (401/403/429/5xx/network). Do NOT tell the
  // user to join — the linked id may well be a real member; retry shortly.
  if (member.status === "check_failed") {
    logSync(wallet, discordUserId, "check_failed");
    return { status: "check_failed", citizen: wantCitizen, genesis: wantGenesis, added: [], removed: [] };
  }
  // Discord CONFIRMED (404) the user is not in the guild — the one case where we
  // ask them to join. Existing members hit `in_guild` below exactly like new ones.
  if (member.status === "not_member") {
    logSync(wallet, discordUserId, "not_in_guild");
    return { status: "not_in_guild", citizen: wantCitizen, genesis: wantGenesis, added: [], removed: [] };
  }

  const has = new Set(member.roleIds);
  const added: string[] = [];
  const removed: string[] = [];
  let anyFailure = false;

  // Apply exactly the two managed roles; skip when already correct (no dup calls,
  // so repeated Sync Roles is idempotent). Diff is a pure, tested helper.
  const managed: { name: string; roleId: string; want: boolean }[] = [
    { name: "Citizen", roleId: DISCORD_ROLE_IDS.citizen, want: wantCitizen },
    { name: "Genesis Citizen", roleId: DISCORD_ROLE_IDS.genesis, want: wantGenesis },
  ];
  const nameOf = new Map(managed.map((m) => [m.roleId, m.name]));
  const { toAdd, toRemove } = diffManagedRoles(
    has,
    managed.map((m) => ({ roleId: m.roleId, want: m.want }))
  );
  for (const roleId of toAdd) {
    const r = await addRole(discordUserId, roleId);
    if (r.ok) added.push(nameOf.get(roleId)!);
    else anyFailure = true;
  }
  for (const roleId of toRemove) {
    const r = await removeRole(discordUserId, roleId);
    if (r.ok) removed.push(nameOf.get(roleId)!);
    else anyFailure = true;
  }

  // Achievement roles — permanent, ADD-only. Evaluate + persist the wallet's
  // earned achievements server-side (never trusting the caller), map them to the
  // guild's achievement roles BY NAME, and grant any earned role the member is
  // missing. Missing setup / unknown keys simply grant nothing (safe, no-op).
  try {
    const [earned, guildRoles] = await Promise.all([
      syncAndListAchievements(wallet),
      listGuildRoles(),
    ]);
    const earnedKeys = earned.filter((a) => a.earned).map((a) => a.key);
    const allowed = achievementRoleIdSet(guildRoles);
    const { roleIds, names } = achievementRoleAdds(earnedKeys, guildRoles, has);
    for (let i = 0; i < roleIds.length; i++) {
      const r = await addAchievementRole(discordUserId, roleIds[i], allowed);
      if (r.ok) added.push(names[i]);
      else anyFailure = true;
    }
  } catch {
    anyFailure = true; // achievement sync failed — safe to retry (idempotent)
  }

  const status: DiscordSyncStatus = anyFailure ? "error" : "synced";
  logSync(wallet, discordUserId, status);
  return { status, citizen: wantCitizen, genesis: wantGenesis, added, removed };
}

/**
 * Safe server log for a role sync — wallet is shortened, and no token/secret is
 * ever logged. Lets a "website says join the server" report be traced end to end.
 */
function logSync(wallet: string, discordUserId: string, status: DiscordSyncStatus): void {
  const short = wallet.length > 10 ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : wallet;
  console.info(`[discord] role-sync wallet=${short} user=${discordUserId} status=${status}`);
}

export type ReconcileSummary = {
  processed: number;
  synced: number;
  notInGuild: number;
  errors: number;
  roleAdds: number;
  roleRemoves: number;
};

/**
 * Reconcile every wallet with a linked Discord account. Serial + isolated: one
 * failing/throttled member can NEVER abort the rest — each is caught and counted.
 * This is what eventually removes the Citizen role after a sale/transfer and
 * mirrors any Genesis state change.
 */
export async function reconcileAllDiscordRoles(): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = {
    processed: 0,
    synced: 0,
    notInGuild: 0,
    errors: 0,
    roleAdds: 0,
    roleRemoves: 0,
  };
  if (!isDiscordBotConfigured) return summary;

  const links = await listDiscordLinks();
  for (const link of links) {
    summary.processed += 1;
    try {
      const res = await syncMember(link.wallet, link.discordUserId);
      summary.roleAdds += res.added.length;
      summary.roleRemoves += res.removed.length;
      if (res.status === "synced") summary.synced += 1;
      else if (res.status === "not_in_guild") summary.notInGuild += 1;
      else summary.errors += 1;
    } catch {
      summary.errors += 1; // isolate: never abort the whole reconcile
    }
  }
  return summary;
}
