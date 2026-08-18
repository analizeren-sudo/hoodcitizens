/**
 * Server-only Robinhood Chain reads. NEVER imported into client code (guarded
 * by `server-only`). Uses a configurable RPC — the public endpoint is rate
 * limited, so production should set ROBINHOOD_RPC_URL (e.g. a private/Alchemy
 * endpoint) without exposing any key to the browser.
 *
 * Ownership enumeration: the contract is ERC721A with NO ERC721Enumerable, so
 * we sweep ownerOf(1..totalSupply) through Multicall3 (supply is capped at
 * 3,333, ~a handful of batched calls) and keep the tokens the wallet owns. This
 * is the trusted source of truth for every stake/unstake/reconcile decision.
 */
import "server-only";
import { createPublicClient, http, getAddress, parseAbiItem, type Address } from "viem";
import { robinhoodChain, HC_CONTRACT, HC_NFT_ABI } from "./chain";
import {
  parseMarketplaceOperators,
  computeListedTokenIds,
} from "./listingDetection";

/** Public, rate-limited fallback. Production should set ROBINHOOD_RPC_URL. */
const PUBLIC_FALLBACK_RPC = "https://rpc.mainnet.chain.robinhood.com";

/**
 * Server RPC endpoint. Explicitly production-configurable via ROBINHOOD_RPC_URL
 * (a private/dedicated endpoint), falling back to NEXT_PUBLIC_ROBINHOOD_RPC_URL
 * and finally the shared public RPC. We warn ONCE at cold start if production is
 * still on the public fallback so this is visible in logs rather than silent.
 */
const RPC_URL =
  process.env.ROBINHOOD_RPC_URL ??
  process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL ??
  PUBLIC_FALLBACK_RPC;

if (
  process.env.NODE_ENV === "production" &&
  RPC_URL === PUBLIC_FALLBACK_RPC
) {
  console.warn(
    "[chainServer] ROBINHOOD_RPC_URL is not set — using the shared public RPC, " +
      "which is rate-limited and unsuitable for launch-day load. Set a private endpoint."
  );
}

/** Optional lower bound for Transfer-log scans (contract deploy block). */
const DEPLOY_BLOCK = BigInt(process.env.HC_NFT_DEPLOY_BLOCK ?? "0");

/**
 * Ordered IPFS gateways tried server-side with fallback. Public gateways are
 * unevenly reachable by region (e.g. ipfs.io is throttled/blocked on some
 * networks), so we never depend on a single one. Images are additionally
 * proxied through our own origin (see fetchTokenImageResponse) so the browser
 * loads them from this domain and never has to reach IPFS itself.
 * Configurable via NFT_IPFS_GATEWAYS (comma-separated) or legacy NFT_IPFS_GATEWAY.
 */
const IPFS_GATEWAYS: string[] = (
  process.env.NFT_IPFS_GATEWAYS ??
  process.env.NFT_IPFS_GATEWAY ??
  "https://gateway.pinata.cloud/ipfs/,https://ipfs.io/ipfs/,https://dweb.link/ipfs/,https://cloudflare-ipfs.com/ipfs/,https://w3s.link/ipfs/"
)
  .split(",")
  .map((g) => g.trim())
  .filter(Boolean)
  .map((g) => (g.endsWith("/") ? g : g + "/"));

const IPFS_GATEWAY = IPFS_GATEWAYS[0];

let _client: ReturnType<typeof createPublicClient> | null = null;
export function serverClient() {
  if (!_client) {
    _client = createPublicClient({
      chain: robinhoodChain,
      transport: http(RPC_URL, { batch: true }),
    });
  }
  return _client;
}

const CONTRACT = { address: HC_CONTRACT as Address, abi: HC_NFT_ABI } as const;
const SWEEP_PAGE = 400;

const TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"
);

function sameAddr(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** Total minted supply (ERC721A). */
export async function totalSupply(): Promise<number> {
  const n = (await serverClient().readContract({
    ...CONTRACT,
    functionName: "totalSupply",
  })) as bigint;
  return Number(n);
}

/**
 * Token IDs currently owned by `owner`, via an ownerOf sweep over 1..supply.
 * Failures (nonexistent/burned ids) are ignored. Returns ascending numbers.
 */
export async function getOwnedTokenIds(owner: string): Promise<number[]> {
  const who = getAddress(owner);
  const supply = await totalSupply();
  if (supply <= 0) return [];

  const owned: number[] = [];
  for (let start = 1; start <= supply; start += SWEEP_PAGE) {
    const end = Math.min(start + SWEEP_PAGE - 1, supply);
    const contracts = [];
    for (let id = start; id <= end; id++) {
      contracts.push({ ...CONTRACT, functionName: "ownerOf", args: [BigInt(id)] });
    }
    const results = await serverClient().multicall({ contracts, allowFailure: true });
    results.forEach((r, i) => {
      if (r.status === "success" && sameAddr(r.result as string, who)) {
        owned.push(start + i);
      }
    });
  }
  return owned;
}

/* --------------------------------------------------------------------------
 * Short-lived ownership cache.
 *
 * The Hub polls wallet state on connect / focus / visibility / every 60s. Each
 * fetch would otherwise re-sweep ownerOf(1..totalSupply) (~a handful of
 * multicalls) — multiplied by every connected wallet this is the launch-day RPC
 * hot spot. We cache the owned-token list per wallet for a few seconds.
 *
 * Economically safe: this cache is only used for DISPLAY + reconcile detection.
 * Staking still calls verifyOwnership() (uncached, targeted) right before it
 * writes, and when a lost token is finally closed it is settled to the real
 * on-chain transfer timestamp (or conservatively) — never to "now" — so a few
 * seconds of stale ownership can never over-credit points.
 * -------------------------------------------------------------------------- */
const OWNERSHIP_TTL_MS = 45_000;
type OwnedEntry = { ids: number[]; expiresAt: number };
const ownershipCache = new Map<string, OwnedEntry>();

/** Cached variant of getOwnedTokenIds (per-wallet, ~45s TTL). */
export async function getOwnedTokenIdsCached(owner: string): Promise<number[]> {
  const key = getAddress(owner).toLowerCase();
  const now = Date.now();
  const hit = ownershipCache.get(key);
  if (hit && hit.expiresAt > now) return hit.ids;
  const ids = await getOwnedTokenIds(key);
  ownershipCache.set(key, { ids, expiresAt: now + OWNERSHIP_TTL_MS });
  return ids;
}

/** Drop a wallet's cached ownership (e.g. so a fresh sweep runs on next read). */
export function invalidateOwnership(owner: string): void {
  try {
    ownershipCache.delete(getAddress(owner).toLowerCase());
  } catch {
    /* ignore malformed address */
  }
}

/**
 * Of `tokenIds`, which does `owner` currently own on-chain? Trusted check used
 * before every stake and during reconciliation.
 */
export async function verifyOwnership(
  owner: string,
  tokenIds: number[]
): Promise<Set<number>> {
  const who = getAddress(owner);
  const owned = new Set<number>();
  if (tokenIds.length === 0) return owned;

  for (let i = 0; i < tokenIds.length; i += SWEEP_PAGE) {
    const page = tokenIds.slice(i, i + SWEEP_PAGE);
    const contracts = page.map((id) => ({
      ...CONTRACT,
      functionName: "ownerOf" as const,
      args: [BigInt(id)],
    }));
    const results = await serverClient().multicall({ contracts, allowFailure: true });
    results.forEach((r, j) => {
      if (r.status === "success" && sameAddr(r.result as string, who)) {
        owned.add(page[j]);
      }
    });
  }
  return owned;
}

/**
 * Current owner of each token id via a single batched ownerOf multicall.
 * Returns tokenId → lowercased owner address (or null for nonexistent/burned).
 * Used by the global Genesis reconcile: one call resolves all 489 owners.
 */
export async function ownersOf(tokenIds: number[]): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  if (tokenIds.length === 0) return out;
  for (let i = 0; i < tokenIds.length; i += SWEEP_PAGE) {
    const page = tokenIds.slice(i, i + SWEEP_PAGE);
    const contracts = page.map((id) => ({
      ...CONTRACT,
      functionName: "ownerOf" as const,
      args: [BigInt(id)],
    }));
    const results = await serverClient().multicall({ contracts, allowFailure: true });
    results.forEach((r, j) => {
      out.set(page[j], r.status === "success" ? (r.result as string).toLowerCase() : null);
    });
  }
  return out;
}

/** tokenURI for each id (null on failure). */
export async function getTokenURIs(
  tokenIds: number[]
): Promise<Map<number, string | null>> {
  const out = new Map<number, string | null>();
  if (tokenIds.length === 0) return out;
  for (let i = 0; i < tokenIds.length; i += SWEEP_PAGE) {
    const page = tokenIds.slice(i, i + SWEEP_PAGE);
    const contracts = page.map((id) => ({
      ...CONTRACT,
      functionName: "tokenURI" as const,
      args: [BigInt(id)],
    }));
    const results = await serverClient().multicall({ contracts, allowFailure: true });
    results.forEach((r, j) => {
      out.set(page[j], r.status === "success" ? (r.result as string) : null);
    });
  }
  return out;
}

/** For an ipfs:// URI, the path (CID + optional subpath) after normalization. */
function ipfsPath(uri: string): string {
  return uri.slice("ipfs://".length).replace(/^ipfs\//, "");
}

/** ipfs:// (and ar://) → an https gateway URL (primary gateway). */
export function resolveUri(uri: string): string {
  if (uri.startsWith("ipfs://")) {
    return IPFS_GATEWAY + ipfsPath(uri);
  }
  if (uri.startsWith("ar://")) {
    return "https://arweave.net/" + uri.slice("ar://".length);
  }
  return uri;
}

/**
 * Fetch a resource URI, trying every IPFS gateway in turn for ipfs:// URIs so a
 * single slow/unreachable gateway never blanks content. Returns the first `ok`
 * Response, or null. Non-IPFS URIs are fetched directly. `timeoutMs` bounds each
 * attempt individually.
 */
async function fetchResourceWithFallback(
  uri: string,
  timeoutMs: number
): Promise<Response | null> {
  const candidates = uri.startsWith("ipfs://")
    ? IPFS_GATEWAYS.map((g) => g + ipfsPath(uri))
    : [resolveUri(uri)];
  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.ok) return res;
    } catch {
      /* try next gateway */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Resolve a token's raw metadata JSON (via gateway fallback). Returns null on
 * any failure so callers can degrade gracefully.
 */
async function fetchTokenMetadataJson(
  tokenId: number
): Promise<Record<string, unknown> | null> {
  const uris = await getTokenURIs([tokenId]);
  const uri = uris.get(tokenId);
  if (!uri) return null;
  const res = await fetchResourceWithFallback(uri, 6000);
  if (!res) return null;
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function rawImageUri(json: Record<string, unknown>): string | null {
  return (
    (json.image as string) ??
    (json.image_url as string) ??
    (json.imageUrl as string) ??
    null
  );
}

/**
 * Stream a token's image through our own origin: resolves tokenURI → metadata →
 * image URI, then fetches the image with gateway fallback. Returned so the
 * /api/nft/image route can pipe the bytes from THIS domain — the browser never
 * has to reach a public IPFS gateway (which are region-blocked for some users).
 * Null on any failure.
 */
export async function fetchTokenImageResponse(
  tokenId: number
): Promise<Response | null> {
  try {
    const json = await fetchTokenMetadataJson(tokenId);
    if (!json) return null;
    const img = rawImageUri(json);
    if (!img) return null;
    return await fetchResourceWithFallback(img, 8000);
  } catch {
    return null;
  }
}

export type NftMetadata = {
  tokenId: number;
  name: string | null;
  image: string | null;
};

/**
 * Fetch + normalize one token's metadata. Best-effort: any failure (no
 * tokenURI, bad JSON, gateway down) yields nulls so a single bad token never
 * breaks the Hub. `signal`/timeout keeps a slow gateway from hanging a request.
 */
export async function fetchTokenMetadata(tokenId: number): Promise<NftMetadata> {
  const fallback: NftMetadata = { tokenId, name: null, image: null };
  try {
    const json = await fetchTokenMetadataJson(tokenId);
    if (!json) return fallback;

    const hasImage = !!rawImageUri(json);
    return {
      tokenId,
      name: (json.name as string) ?? null,
      // Serve the image through our own origin so the browser never depends on
      // reaching a public IPFS gateway directly (region-blocked for some users).
      image: hasImage ? `/api/nft/image?tokenId=${tokenId}` : null,
    };
  } catch {
    return fallback;
  }
}

/* --------------------------------------------------------------------------
 * Marketplace listing detection (OpenSea / Seaport et al).
 *
 * A listing on a Seaport-style marketplace is an OFF-CHAIN signed order — it
 * neither emits an event nor moves the NFT. The only reliable on-chain signal
 * that a staked Citizen can be SOLD right now is an APPROVAL to that
 * marketplace's transfer conduit/operator. We read that approval and treat it as
 * the listing signal (see lib/listingDetection.ts for why this is the strongest
 * proxy available from an RPC, and why it is intentionally a superset).
 *
 * DISABLED by default: with no HC_MARKETPLACE_OPERATORS configured this makes
 * ZERO extra RPC calls and flags nothing — the guaranteed transfer/sale
 * auto-unstake path is then the only reconciler that runs. Configure the real
 * marketplace conduit address(es) here once known to turn listing auto-unstake
 * on without any code change.
 * -------------------------------------------------------------------------- */

/** Configured marketplace operator/conduit addresses (lowercased, validated). */
export function marketplaceOperators(): string[] {
  return parseMarketplaceOperators(process.env.HC_MARKETPLACE_OPERATORS);
}

/**
 * Of `tokenIds` (the wallet's currently-active staked tokens), which are listed
 * for sale — i.e. delegated to a configured marketplace operator? Returns an
 * empty set instantly (no RPC) when listing detection is not configured.
 */
export async function getListedTokenIds(
  owner: string,
  tokenIds: number[]
): Promise<Set<number>> {
  const operators = marketplaceOperators();
  if (operators.length === 0 || tokenIds.length === 0) return new Set();

  const who = getAddress(owner);
  const client = serverClient();

  // 1) isApprovedForAll(owner, operator) for each configured operator (few).
  const approvedForAllOperators: string[] = [];
  try {
    const results = await client.multicall({
      contracts: operators.map((op) => ({
        ...CONTRACT,
        functionName: "isApprovedForAll" as const,
        args: [who, getAddress(op)],
      })),
      allowFailure: true,
    });
    results.forEach((r, i) => {
      if (r.status === "success" && r.result === true) {
        approvedForAllOperators.push(operators[i]);
      }
    });
  } catch {
    /* approval reads unavailable — fall through with what we have */
  }

  // 2) Only if not approved-for-all do we need per-token getApproved.
  let perTokenApprovedOperator: Map<number, string | null> | undefined;
  if (approvedForAllOperators.length === 0) {
    perTokenApprovedOperator = new Map();
    for (let i = 0; i < tokenIds.length; i += SWEEP_PAGE) {
      const page = tokenIds.slice(i, i + SWEEP_PAGE);
      try {
        const results = await client.multicall({
          contracts: page.map((id) => ({
            ...CONTRACT,
            functionName: "getApproved" as const,
            args: [BigInt(id)],
          })),
          allowFailure: true,
        });
        results.forEach((r, j) => {
          perTokenApprovedOperator!.set(
            page[j],
            r.status === "success" ? (r.result as string).toLowerCase() : null
          );
        });
      } catch {
        /* leave this page unresolved (treated as not-approved) */
      }
    }
  }

  const listed = computeListedTokenIds({
    tokenIds,
    approvedForAllOperators,
    perTokenApprovedOperator,
    operators,
  });
  return new Set(listed);
}

/**
 * Best-effort timestamp (unix seconds) at which `tokenId` left `owner`, from
 * Transfer(from=owner) logs. Returns null if not found / logs unavailable — the
 * caller then settles conservatively (no extra credit). Scans DEPLOY_BLOCK..head
 * in chunks; only invoked when reconciliation already found the token is gone.
 */
export async function getTransferOutTimestamp(
  owner: string,
  tokenId: number
): Promise<number | null> {
  const who = getAddress(owner);
  const client = serverClient();
  try {
    const head = await client.getBlockNumber();
    const CHUNK = 9000n;
    let earliest: bigint | null = null;
    for (let from = DEPLOY_BLOCK; from <= head; from += CHUNK + 1n) {
      const to = from + CHUNK > head ? head : from + CHUNK;
      const logs = await client.getLogs({
        address: HC_CONTRACT as Address,
        event: TRANSFER_EVENT,
        args: { from: who, tokenId: BigInt(tokenId) },
        fromBlock: from,
        toBlock: to,
      });
      for (const l of logs) {
        const bn = l.blockNumber ?? 0n;
        if (earliest === null || bn < earliest) earliest = bn;
      }
      if (earliest !== null) break; // first chunk containing an out-transfer wins
    }
    if (earliest === null) return null;
    const block = await client.getBlock({ blockNumber: earliest });
    return Number(block.timestamp);
  } catch {
    return null;
  }
}
