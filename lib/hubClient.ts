/**
 * Typed client wrappers for the Citizens Hub API. Presentation layer only —
 * every value returned here is recomputed/authorized by the trusted server.
 */

export type ActivePosition = {
  tokenId: number;
  stakedAtMs: number;
  earnedMicro: string;
};

export type WalletState = {
  wallet: string;
  serverTimeMs: number;
  balanceMicro: string; // staking-only
  adjustmentsMicro: string; // mission rewards etc.
  totalMicro: string; // headline total = staking + adjustments
  activeCount: number;
  ratePerDay: number;
  ownedTokenIds: number[];
  positions: ActivePosition[];
};

export type NftMetadata = {
  tokenId: number;
  name: string | null;
  image: string | null;
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  return res.json() as Promise<T>;
}

export class HubError extends Error {
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = "HubError";
    this.status = status;
  }
}

export async function requestNonce(address: string): Promise<string> {
  const { message } = await postJson<{ message: string }>("/api/auth/nonce", { address });
  return message;
}

export async function verifySignature(
  address: string,
  message: string,
  signature: string
): Promise<{ wallet: string }> {
  return postJson<{ wallet: string }>("/api/auth/verify", { address, message, signature });
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}

/** GET current authoritative state. Throws HubError (401 = not signed in). */
export async function fetchState(): Promise<WalletState> {
  const res = await fetch("/api/hub/state", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  return res.json() as Promise<WalletState>;
}

export async function stake(tokenIds: number[]): Promise<WalletState> {
  return postJson<WalletState>("/api/hub/stake", { tokenIds });
}

export async function unstake(tokenIds: number[]): Promise<WalletState> {
  return postJson<WalletState>("/api/hub/unstake", { tokenIds });
}

/* -------------------------------------------------------------------------- */
/*  Genesis / Profile / Missions / Leaderboard client wrappers                */
/* -------------------------------------------------------------------------- */

export type GenesisState =
  | "none"
  | "recovery_eligible"
  | "recovery_pending"
  | "locked_active"
  | "ineligible"
  | "permanently_revoked";

export type GenesisStatus = {
  phase: "pre_activation" | "recovery" | "locked";
  badgeActive: boolean;
  state: GenesisState;
  isOriginalMinter: boolean;
  windowStartedAt: string | null;
  windowEndsAt: string | null;
  serverTimeMs: number;
};

export async function fetchGenesis(): Promise<GenesisStatus> {
  const res = await fetch("/api/hub/genesis", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  return res.json() as Promise<GenesisStatus>;
}

export type ProfileView = {
  wallet: string;
  totalMicro: string;
  stakingMicro: string;
  adjustmentsMicro: string;
  stakedCount: number;
  ownedCount: number;
  genesis: { badgeActive: boolean; state: string };
  rank: number | null;
  profile: {
    xUserId: string | null;
    xUsername: string | null;
    xAvatarUrl: string | null;
    discordUserId: string | null;
    discordUsername: string | null;
    discordLinkedAt: string | null;
    email: string | null;
    emailVerified: boolean;
  };
};

export type DiscordSyncStatus =
  | "synced"
  | "not_linked"
  | "not_in_guild"
  | "not_configured"
  | "error";

export type DiscordSyncResult = {
  status: DiscordSyncStatus;
  citizen?: boolean;
  genesis?: boolean;
  added: string[];
  removed: string[];
};

export async function fetchProfile(): Promise<ProfileView> {
  const res = await fetch("/api/hub/profile", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  return res.json() as Promise<ProfileView>;
}

export async function updateEmail(email: string): Promise<{ email: string | null }> {
  const res = await fetch("/api/hub/profile", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  return res.json() as Promise<{ email: string | null }>;
}

export async function disconnectX(): Promise<void> {
  await fetch("/api/auth/x/disconnect", { method: "POST" });
}

/** Full-page redirect into the X OAuth consent flow. */
export function connectXHref(): string {
  return "/api/auth/x/start";
}

/** Full-page redirect into the Discord OAuth consent flow. */
export function connectDiscordHref(): string {
  return "/api/auth/discord/start";
}

export async function disconnectDiscord(): Promise<void> {
  await fetch("/api/auth/discord/disconnect", { method: "POST" });
}

/** Re-sync the wallet's Discord roles now. Returns what changed / actionable state. */
export async function syncDiscordRoles(): Promise<DiscordSyncResult> {
  return postJson<DiscordSyncResult>("/api/hub/discord/sync", {});
}

export type MissionView = {
  key: string;
  title: string;
  description: string;
  rewardMicro: string;
  rewardHc: number;
  state: "locked" | "ready" | "claimed";
  eligible: boolean;
  claimed: boolean;
  sortOrder: number;
};

export async function fetchMissions(): Promise<MissionView[]> {
  const res = await fetch("/api/hub/missions", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  const body = (await res.json()) as { missions: MissionView[] };
  return body.missions;
}

export async function claimMission(key: string): Promise<{ rewardMicro: string; missions: MissionView[] }> {
  return postJson<{ rewardMicro: string; missions: MissionView[] }>("/api/hub/missions/claim", { key });
}

export type LeaderboardEntry = {
  rank: number;
  wallet: string;
  pointsMicro: string;
  stakedCount: number;
  isGenesis: boolean;
  xUsername: string | null;
};

export type LeaderboardPage = {
  snapshotId: string | null;
  computedAt: string | null;
  totalRanked: number;
  entries: LeaderboardEntry[];
  you: LeaderboardEntry | null;
};

export async function fetchLeaderboard(limit = 100, offset = 0): Promise<LeaderboardPage> {
  const res = await fetch(`/api/hub/leaderboard?limit=${limit}&offset=${offset}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new HubError((err as { error?: string }).error ?? "request_failed", res.status);
  }
  return res.json() as Promise<LeaderboardPage>;
}

const metaCache = new Map<number, NftMetadata>();

export async function fetchMetadata(tokenId: number): Promise<NftMetadata> {
  const cached = metaCache.get(tokenId);
  if (cached) return cached;
  try {
    const res = await fetch(`/api/nft/metadata?tokenId=${tokenId}`);
    const meta = (res.ok
      ? await res.json()
      : { tokenId, name: null, image: null }) as NftMetadata;
    metaCache.set(tokenId, meta);
    return meta;
  } catch {
    return { tokenId, name: null, image: null };
  }
}
