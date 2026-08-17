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
  balanceMicro: string;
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
