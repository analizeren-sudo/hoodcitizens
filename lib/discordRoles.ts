/**
 * Server-only Discord role synchronization. Makes a linked member's Discord
 * roles MIRROR the authoritative website/backend state:
 *
 *   owns >= 1 Hood Citizen  → Citizen        ON   (else OFF)
 *   evaluateWalletGenesis().badgeActive === true → Genesis Citizen ON (else OFF)
 *
 * Both facts come from the EXISTING sources of truth — ownership from
 * getWalletState (lib/hcLedger, the same reconciled ownership used by staking)
 * and Genesis strictly from evaluateWalletGenesis (lib/genesis). This module
 * contains NO ownership logic and NO Genesis rules of its own; it only diffs the
 * desired vs. current Discord role set and applies the minimal changes. Founder /
 * Team / Moderator and every other role are never read for decisions and never
 * touched.
 */
import "server-only";
import { getAddress } from "viem";
import { getProfile, listDiscordLinks } from "./profile";
import { getWalletState } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import {
  getGuildMember,
  addRole,
  removeRole,
  DISCORD_ROLE_IDS,
  isDiscordBotConfigured,
} from "./discord";

export type DiscordSyncStatus =
  | "synced" // roles now mirror backend state
  | "not_linked" // wallet has no linked Discord account
  | "not_in_guild" // linked, but the user hasn't joined the Hood Citizens server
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

  // Current Discord roles (also tells us whether they joined the server).
  const member = await getGuildMember(discordUserId);
  if (!member.inGuild) {
    return { status: "not_in_guild", citizen: wantCitizen, genesis: wantGenesis, added: [], removed: [] };
  }

  const has = new Set(member.roleIds);
  const added: string[] = [];
  const removed: string[] = [];
  let anyFailure = false;

  // Apply exactly the two managed roles; skip when already correct (no dup calls).
  const ops: { name: string; roleId: string; want: boolean }[] = [
    { name: "Citizen", roleId: DISCORD_ROLE_IDS.citizen, want: wantCitizen },
    { name: "Genesis Citizen", roleId: DISCORD_ROLE_IDS.genesis, want: wantGenesis },
  ];
  for (const op of ops) {
    const hasRole = has.has(op.roleId);
    if (op.want && !hasRole) {
      const r = await addRole(discordUserId, op.roleId);
      if (r.ok) added.push(op.name);
      else anyFailure = true;
    } else if (!op.want && hasRole) {
      const r = await removeRole(discordUserId, op.roleId);
      if (r.ok) removed.push(op.name);
      else anyFailure = true;
    }
  }

  return {
    status: anyFailure ? "error" : "synced",
    citizen: wantCitizen,
    genesis: wantGenesis,
    added,
    removed,
  };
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
