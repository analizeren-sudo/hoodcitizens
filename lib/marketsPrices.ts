/**
 * HOOD MARKETS — server-only RWA price reads (Chainlink AggregatorV3).
 *
 * Every Robinhood tokenized stock has a Chainlink feed implementing the standard
 * AggregatorV3Interface (`latestRoundData()` / `decimals()`) on Robinhood Chain.
 * This module is the ONLY place a live price enters the system. It NEVER returns
 * a mock: a feed that cannot be resolved, read, or that is stale is reported as
 * unavailable so the caller (lib/markets.ts) EXCLUDES that asset — the prompt's
 * "never silently fake it" rule.
 *
 * FEED RESOLUTION (no invented addresses):
 *   1. env override  MARKETS_FEED_<TICKER>  (an operator-supplied, verified proxy)
 *   2. env registry  MARKETS_PRICE_REGISTRY + on-chain feedFor(token) [optional]
 *   If neither yields a verified address, the feed is UNRESOLVED and the asset is
 *   excluded.
 *
 * FRESHNESS: a read is rejected (stale) when answer ≤ 0, or updatedAt is older
 * than MARKETS_MAX_FEED_STALENESS_SEC (default 3600s), or updatedAt is 0.
 */
import "server-only";
import { getAddress, type Address } from "viem";
import { serverClient } from "./chainServer";
import { assetByTicker } from "./marketsAssets";

/*
 * FRESHNESS POLICY for `us_equities_24/5` tokenized-equity feeds.
 * These feeds legitimately STOP updating outside market hours (overnight and all
 * weekend), so the last answer is the correct "current" reference during those
 * gaps — it must NOT exclude the asset. We therefore distinguish:
 *   • SOFT stale (MARKETS_SOFT_STALE_SEC, default 15min) → still usable, we only
 *     mark it `stale` for display.
 *   • HARD stale (MARKETS_MAX_FEED_STALENESS_SEC, default 7 days) → a feed this
 *     old is treated as dead/decommissioned and the asset is EXCLUDED.
 * The official START/FINAL snapshots for AI WEEK fall on weekdays during market
 * hours, so they are fresh; the live leaderboard tolerates closed-market gaps.
 */
function hardStaleSec(): number {
  const n = Number(process.env.MARKETS_MAX_FEED_STALENESS_SEC ?? "604800"); // 7 days
  return Number.isFinite(n) && n > 0 ? n : 604800;
}
function softStaleSec(): number {
  const n = Number(process.env.MARKETS_SOFT_STALE_SEC ?? "900"); // 15 minutes
  return Number.isFinite(n) && n > 0 ? n : 900;
}

/** Standard Chainlink AggregatorV3Interface (read-only subset). */
const AGGREGATOR_V3_ABI = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
] as const;

/** Optional registry that maps a stock-token address → its Chainlink feed. */
const REGISTRY_ABI = [
  {
    type: "function",
    name: "feedFor",
    stateMutability: "view",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ type: "address" }],
  },
] as const;

const ZERO = "0x0000000000000000000000000000000000000000";

/** Env override feed address for a ticker (validated), or null. */
function envFeed(ticker: string): Address | null {
  const raw = process.env[`MARKETS_FEED_${ticker.toUpperCase()}`];
  if (!raw) return null;
  try {
    return getAddress(raw.trim());
  } catch {
    return null;
  }
}

const registryAddress: Address | null = (() => {
  const raw = process.env.MARKETS_PRICE_REGISTRY;
  if (!raw) return null;
  try {
    return getAddress(raw.trim());
  } catch {
    return null;
  }
})();

/** Short-lived cache of resolved feed addresses (ticker → address|null). */
const feedCache = new Map<string, { addr: Address | null; expiresAt: number }>();
const FEED_TTL_MS = 5 * 60 * 1000;

/**
 * Short-lived cache of successful price reads, keyed by feed address. The public
 * leaderboard is polled by many viewers; without this, each poll would re-read
 * every feed. 15s is far tighter than any scoring boundary, so it never affects
 * fairness (the START snapshot is stored separately and is authoritative).
 */
const priceCache = new Map<string, { read: PriceRead; expiresAt: number }>();
const PRICE_TTL_MS = 15_000;

/**
 * Resolve a ticker's verified Chainlink feed proxy address. Tries the env
 * override first, then the optional on-chain registry. Returns null when no
 * verified address is available (the asset is then excluded upstream).
 */
export async function resolveFeedAddress(ticker: string): Promise<Address | null> {
  const key = ticker.toUpperCase();
  const now = Date.now();
  const hit = feedCache.get(key);
  if (hit && hit.expiresAt > now) return hit.addr;

  // 1) operator env override
  let addr: Address | null = envFeed(key);

  // 2) optional on-chain registry (if MARKETS_PRICE_REGISTRY is configured)
  if (!addr && registryAddress) {
    const asset = assetByTicker(key);
    if (asset) {
      try {
        const res = (await serverClient().readContract({
          address: registryAddress,
          abi: REGISTRY_ABI,
          functionName: "feedFor",
          args: [asset.tokenAddress as Address],
        })) as string;
        if (res && res.toLowerCase() !== ZERO) addr = getAddress(res);
      } catch {
        addr = null; // registry unavailable — fall through to the verified default
      }
    }
  }

  // 3) verified default from the catalog (on-chain-verified Chainlink proxy)
  if (!addr) {
    const asset = assetByTicker(key);
    if (asset?.feedAddress) {
      try {
        addr = getAddress(asset.feedAddress);
      } catch {
        addr = null;
      }
    }
  }

  feedCache.set(key, { addr, expiresAt: now + FEED_TTL_MS });
  return addr;
}

export type PriceRead =
  | {
      ok: true;
      ticker: string;
      feedAddress: string;
      /** Raw Chainlink answer as a base-10 string (integer, `decimals` places). */
      priceRaw: string;
      decimals: number;
      roundId: string;
      updatedAtMs: number;
      /** True when older than the SOFT threshold (market closed) — still usable. */
      stale: boolean;
      /** Age of the reading in whole seconds at read time. */
      ageSec: number;
      source: "chainlink";
    }
  | { ok: false; ticker: string; code: "unresolved_feed" | "read_failed" | "stale" | "invalid" };

/**
 * Read one asset's live price + validate freshness. Never throws; returns an
 * `ok:false` result the caller can surface/exclude. `feedAddress` may be passed
 * to pin a previously-resolved/verified proxy (e.g. the snapshot's feed) so the
 * live read and the start snapshot always use the SAME feed.
 */
export async function readPrice(ticker: string, feedAddress?: string): Promise<PriceRead> {
  const t = ticker.toUpperCase();
  let feed: Address | null = null;
  if (feedAddress) {
    try {
      feed = getAddress(feedAddress);
    } catch {
      feed = null;
    }
  }
  if (!feed) feed = await resolveFeedAddress(t);
  if (!feed) return { ok: false, ticker: t, code: "unresolved_feed" };

  const cacheKey = `${t}:${feed.toLowerCase()}`;
  const cached = priceCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.read;

  try {
    const client = serverClient();
    const [decimals, round] = await Promise.all([
      client.readContract({ address: feed, abi: AGGREGATOR_V3_ABI, functionName: "decimals" }) as Promise<number>,
      client.readContract({ address: feed, abi: AGGREGATOR_V3_ABI, functionName: "latestRoundData" }) as Promise<
        readonly [bigint, bigint, bigint, bigint, bigint]
      >,
    ]);
    const [roundId, answer, , updatedAt] = round;
    if (answer <= 0n) return { ok: false, ticker: t, code: "invalid" };
    if (updatedAt <= 0n) return { ok: false, ticker: t, code: "stale" }; // never posted → unavailable
    const updatedAtMs = Number(updatedAt) * 1000;
    const ageSec = Math.max(0, Math.floor((Date.now() - updatedAtMs) / 1000));
    // Only a feed older than the HARD threshold is treated as dead → excluded.
    if (ageSec > hardStaleSec()) return { ok: false, ticker: t, code: "stale" };

    const ok: PriceRead = {
      ok: true,
      ticker: t,
      feedAddress: feed,
      priceRaw: answer.toString(),
      decimals: Number(decimals),
      roundId: roundId.toString(),
      updatedAtMs,
      stale: ageSec > softStaleSec(), // market closed / between heartbeats
      ageSec,
      source: "chainlink",
    };
    priceCache.set(cacheKey, { read: ok, expiresAt: Date.now() + PRICE_TTL_MS });
    return ok;
  } catch {
    return { ok: false, ticker: t, code: "read_failed" };
  }
}

/** Read many tickers concurrently. Returns a map ticker → PriceRead. */
export async function readPrices(
  tickers: { ticker: string; feedAddress?: string }[]
): Promise<Map<string, PriceRead>> {
  const out = new Map<string, PriceRead>();
  const results = await Promise.all(tickers.map((x) => readPrice(x.ticker, x.feedAddress)));
  results.forEach((r) => out.set(r.ticker, r));
  return out;
}
