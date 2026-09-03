/**
 * HOOD MARKETS — server-only engine. The ONLY module that combines the DB
 * (service role), the on-chain price reader (lib/marketsPrices) and the pure
 * scoring/prize math (lib/marketsScoring). Nothing here trusts a client-supplied
 * price, score, winner, participant count or timestamp — every number is derived
 * from server state. Point mutations go exclusively through the atomic RPCs in
 * migration 20260829 (hc_market_enter / _confirm / _finalize / _refund).
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { HC_CONTRACT, shortAddress } from "./chain";
import { MICRO_PER_DAY_PER_NFT } from "./points";
import { readPrice, resolveFeedAddress } from "./marketsPrices";
import {
  assetReturnScaled,
  portfolioScoreScaled,
  scaledToPercent,
  rankMarketEntries,
  distributePrizeMicro,
  poolView,
  pickClosestSnapshot,
  type RankableEntry,
  type PriceHistoryPoint,
} from "./marketsScoring";
import { MARKETS_LAUNCH_AT_MS, AI_WEEK } from "./marketsConfig";
import type {
  CompetitionView,
  MarketAssetCard,
  MarketPhase,
  LeaderboardView,
  LeaderboardRow,
  MyPortfolio,
  AssetQuote,
  PortfolioAssetQuote,
} from "./marketsTypes";

/** How close a history point must be to the 24h target to count (±6h). */
const CHANGE_24H_TOLERANCE_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const CONTRACT = HC_CONTRACT.toLowerCase();
const RATE = MICRO_PER_DAY_PER_NFT.toString();

/** Server-authoritative public launch instant (env override, else the default). */
export function marketsLaunchAtMs(): number {
  const raw = process.env.HOOD_MARKETS_LAUNCH_AT;
  if (raw) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return MARKETS_LAUNCH_AT_MS;
}

/* -------------------------------------------------------------------------- */
/*  Row shapes                                                                 */
/* -------------------------------------------------------------------------- */
export type CompetitionRow = {
  id: string;
  slug: string;
  name: string;
  status: string;
  registration_opens_at: string;
  starts_at: string;
  ends_at: string;
  entry_fee_micro: string;
  min_participants: number;
  max_participants: number;
  asset_count: number;
  conviction_count: number;
  prize_pool_bps: number;
  burn_bps: number;
  rank_bps: number[];
  final_participants: number | null;
  final_entry_pool_micro: string | null;
  final_prize_pool_micro: string | null;
  final_burn_micro: string | null;
  burn_status: string;
  reward_status: string;
  refund_status: string;
};

type AssetRow = {
  ticker: string;
  name: string;
  token_address: string;
  feed_address: string | null;
  sort_order: number;
  excluded: boolean;
};

type SnapshotRow = {
  ticker: string;
  kind: "start" | "final";
  price_raw: string;
  decimals: number;
  feed_address: string;
};

type PortfolioRow = {
  id: string;
  wallet: string;
  conviction_ticker: string;
  status: "locked" | "refunded";
  is_admin_test: boolean;
  entry_fee_micro: string;
  reward_micro: string;
  final_rank: number | null;
  final_score_scaled: string | null;
  locked_at: string;
};

const COMP_COLS =
  "id, slug, name, status, registration_opens_at, starts_at, ends_at, entry_fee_micro, min_participants, max_participants, asset_count, conviction_count, prize_pool_bps, burn_bps, rank_bps, final_participants, final_entry_pool_micro, final_prize_pool_micro, final_burn_micro, burn_status, reward_status, refund_status";

function toMs(iso: string): number {
  return new Date(iso).getTime();
}

/* -------------------------------------------------------------------------- */
/*  Fetch                                                                      */
/* -------------------------------------------------------------------------- */
export async function getCompetition(slug: string): Promise<CompetitionRow | null> {
  const { data } = await supabaseAdmin()
    .from("hc_market_competitions")
    .select(COMP_COLS)
    .eq("slug", slug)
    .maybeSingle();
  return (data as CompetitionRow | null) ?? null;
}

/** The current headline competition (AI WEEK for v1). */
export async function getActiveCompetition(): Promise<CompetitionRow | null> {
  return getCompetition(AI_WEEK.slug);
}

async function getAssets(competitionId: string): Promise<AssetRow[]> {
  const { data } = await supabaseAdmin()
    .from("hc_market_assets")
    .select("ticker, name, token_address, feed_address, sort_order, excluded")
    .eq("competition_id", competitionId)
    .order("sort_order", { ascending: true });
  return (data ?? []) as AssetRow[];
}

async function getSnapshots(competitionId: string, kind: "start" | "final"): Promise<Map<string, SnapshotRow>> {
  const { data } = await supabaseAdmin()
    .from("hc_market_price_snapshots")
    .select("ticker, kind, price_raw, decimals, feed_address")
    .eq("competition_id", competitionId)
    .eq("kind", kind);
  const map = new Map<string, SnapshotRow>();
  for (const r of (data ?? []) as SnapshotRow[]) map.set(r.ticker, r);
  return map;
}

/** Valid (paid, non-test, locked) participant count — the ONLY pool basis. */
export async function countValidParticipants(competitionId: string): Promise<number> {
  const { count } = await supabaseAdmin()
    .from("hc_market_portfolios")
    .select("id", { count: "exact", head: true })
    .eq("competition_id", competitionId)
    .eq("status", "locked")
    .eq("is_admin_test", false);
  return count ?? 0;
}

async function getValidPortfolios(competitionId: string): Promise<PortfolioRow[]> {
  const { data } = await supabaseAdmin()
    .from("hc_market_portfolios")
    .select(
      "id, wallet, conviction_ticker, status, is_admin_test, entry_fee_micro, reward_micro, final_rank, final_score_scaled, locked_at"
    )
    .eq("competition_id", competitionId)
    .eq("status", "locked")
    .eq("is_admin_test", false);
  return (data ?? []) as PortfolioRow[];
}

async function getPortfolioAssets(portfolioIds: string[]): Promise<Map<string, { ticker: string; isConviction: boolean }[]>> {
  const out = new Map<string, { ticker: string; isConviction: boolean }[]>();
  if (portfolioIds.length === 0) return out;
  const { data } = await supabaseAdmin()
    .from("hc_market_portfolio_assets")
    .select("portfolio_id, ticker, is_conviction")
    .in("portfolio_id", portfolioIds);
  for (const r of (data ?? []) as { portfolio_id: string; ticker: string; is_conviction: boolean }[]) {
    const arr = out.get(r.portfolio_id) ?? [];
    arr.push({ ticker: r.ticker, isConviction: r.is_conviction });
    out.set(r.portfolio_id, arr);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Phase + price formatting                                                   */
/* -------------------------------------------------------------------------- */
export function phaseOf(comp: CompetitionRow, nowMs: number): MarketPhase {
  switch (comp.status) {
    case "cancelled":
      return "cancelled";
    case "refunding":
    case "refunded":
      return "refunded";
    case "finalizing":
    case "finalized":
      return "finalized";
    case "confirmed":
    case "live":
      return "live";
    case "starting":
      // Lobby full — registration closed, start snapshot being taken.
      return "starting";
    case "draft":
    case "registration":
    default:
      // WAITING LOBBY: open for entries until it fills (no time-based close).
      return nowMs < toMs(comp.registration_opens_at) ? "pre_registration" : "registration";
  }
}

function formatPrice(priceRaw: string, decimals: number): string {
  const raw = BigInt(priceRaw);
  const denom = 10n ** BigInt(decimals);
  const whole = raw / denom;
  const frac = ((raw % denom) * 100n) / denom; // 2 dp
  return `${whole.toString()}.${frac.toString().padStart(2, "0")}`;
}

/* -------------------------------------------------------------------------- */
/*  Pool + projected rewards                                                    */
/* -------------------------------------------------------------------------- */
async function poolFor(comp: CompetitionRow): Promise<import("./marketsScoring").PoolView> {
  const fee = BigInt(comp.entry_fee_micro);
  const min = comp.min_participants;
  const max = comp.max_participants;
  // Once confirmed/finalized the pool is fixed; before that it's the live count.
  if (comp.final_participants != null && ["confirmed", "live", "finalizing", "finalized"].includes(comp.status)) {
    return poolView(comp.final_participants, fee, min, max);
  }
  const count = await countValidParticipants(comp.id);
  return poolView(count, fee, min, max);
}

function projectedRewards(pool: import("./marketsScoring").PoolView, comp: CompetitionRow): string[] {
  const prize =
    comp.final_prize_pool_micro != null && ["confirmed", "live", "finalizing", "finalized"].includes(comp.status)
      ? BigInt(comp.final_prize_pool_micro)
      : BigInt(pool.prizePoolMicro);
  return distributePrizeMicro(prize, Math.min(pool.participants, 10)).map((n) => n.toString());
}

/* -------------------------------------------------------------------------- */
/*  Live quotes: current price, 24h change, official start + since-start.       */
/* -------------------------------------------------------------------------- */

/** Server-recorded price history for one asset (newest first), as pure points. */
async function get24hHistory(competitionId: string, ticker: string): Promise<PriceHistoryPoint[]> {
  const { data } = await supabaseAdmin()
    .from("hc_market_price_history")
    .select("price_raw, feed_updated_at")
    .eq("competition_id", competitionId)
    .eq("ticker", ticker)
    .order("feed_updated_at", { ascending: false })
    .limit(600);
  return ((data ?? []) as { price_raw: string; feed_updated_at: string }[]).map((r) => ({
    atMs: new Date(r.feed_updated_at).getTime(),
    priceRaw: r.price_raw,
  }));
}

/** % change of the current price vs the closest recorded price ~24h ago, or null. */
async function change24hPct(
  competitionId: string,
  ticker: string,
  currentRaw: string,
  nowMs: number
): Promise<number | null> {
  const history = await get24hHistory(competitionId, ticker);
  const past = pickClosestSnapshot(history, nowMs - DAY_MS, CHANGE_24H_TOLERANCE_MS);
  if (!past) return null; // insufficient history → "—" (never manufactured)
  return scaledToPercent(assetReturnScaled(BigInt(past.priceRaw), BigInt(currentRaw)));
}

type AssetMarket = { quotes: Map<string, AssetQuote>; pricesUpdatedAtMs: number | null };

/**
 * Build a verified live quote for every eligible asset of a competition:
 * current price + LIVE/STALE status + last-updated, the 24h change (from
 * server-recorded history), and — once the competition has an official start
 * snapshot — the start price and performance since start (final snapshot for a
 * finalized competition, else the live price). All server-derived; unverifiable
 * values are null so the UI renders "—".
 */
async function buildAssetMarket(comp: CompetitionRow, nowMs: number): Promise<AssetMarket> {
  const assets = await getAssets(comp.id);
  const [starts, finals] = await Promise.all([getSnapshots(comp.id, "start"), getSnapshots(comp.id, "final")]);
  const useFinal = comp.status === "finalized";
  let maxUpdated: number | null = null;

  const entries = await Promise.all(
    assets.map(async (a): Promise<[string, AssetQuote]> => {
      const read = await readPrice(a.ticker, a.feed_address ?? undefined);
      const start = starts.get(a.ticker);
      const startPriceDisplay = start ? formatPrice(start.price_raw, start.decimals) : null;

      if (!read.ok) {
        return [
          a.ticker,
          {
            ticker: a.ticker,
            priceDisplay: null,
            change24hPct: null,
            startPriceDisplay,
            sinceStartPct: null,
            available: false,
            stale: read.code === "stale",
            status: "UNAVAILABLE",
            updatedAtMs: null,
          },
        ];
      }

      if (maxUpdated == null || read.updatedAtMs > maxUpdated) maxUpdated = read.updatedAtMs;

      // Performance since the official start: final snapshot for a finalized
      // competition (the frozen result), else the current live price.
      let sinceStartPct: number | null = null;
      if (start) {
        const endRaw = useFinal ? finals.get(a.ticker)?.price_raw ?? read.priceRaw : read.priceRaw;
        sinceStartPct = scaledToPercent(assetReturnScaled(BigInt(start.price_raw), BigInt(endRaw)));
      }

      const change = await change24hPct(comp.id, a.ticker, read.priceRaw, nowMs);

      return [
        a.ticker,
        {
          ticker: a.ticker,
          priceDisplay: formatPrice(read.priceRaw, read.decimals),
          change24hPct: change,
          startPriceDisplay,
          sinceStartPct,
          available: true,
          stale: read.stale,
          status: read.stale ? "STALE" : "LIVE",
          updatedAtMs: read.updatedAtMs,
        },
      ];
    })
  );

  return { quotes: new Map(entries), pricesUpdatedAtMs: maxUpdated };
}

async function buildAssetCards(market: AssetMarket, comp: CompetitionRow): Promise<MarketAssetCard[]> {
  const assets = await getAssets(comp.id);
  return assets.map((a) => {
    const q = market.quotes.get(a.ticker);
    const base: AssetQuote =
      q ?? {
        ticker: a.ticker,
        priceDisplay: null,
        change24hPct: null,
        startPriceDisplay: null,
        sinceStartPct: null,
        available: false,
        stale: false,
        status: "UNAVAILABLE",
        updatedAtMs: null,
      };
    return { ...base, name: a.name };
  });
}

/* -------------------------------------------------------------------------- */
/*  Public competition view                                                    */
/* -------------------------------------------------------------------------- */
export async function buildCompetitionView(comp: CompetitionRow, nowMs: number): Promise<CompetitionView> {
  const phase = phaseOf(comp, nowMs);
  const pool = await poolFor(comp);
  const market = await buildAssetMarket(comp, nowMs);
  const rewardsFinal = ["confirmed", "live", "finalizing", "finalized"].includes(comp.status);
  const showPortfolios = ["live", "finalizing", "finalized"].includes(comp.status);
  return {
    slug: comp.slug,
    name: comp.name,
    status: comp.status,
    phase,
    serverNowMs: nowMs,
    registrationOpensAtMs: toMs(comp.registration_opens_at),
    startsAtMs: toMs(comp.starts_at),
    endsAtMs: toMs(comp.ends_at),
    entryFeeMicro: comp.entry_fee_micro,
    assetsPerPortfolio: comp.asset_count,
    pool,
    projectedRewardsMicro: projectedRewards(pool, comp),
    rewardsFinal,
    assets: await buildAssetCards(market, comp),
    showPortfolios,
    pricesUpdatedAtMs: market.pricesUpdatedAtMs,
  };
}

/** A neutral placeholder quote when an asset has no verified live price. */
function emptyQuote(ticker: string, isConviction: boolean): PortfolioAssetQuote {
  return {
    ticker,
    isConviction,
    priceDisplay: null,
    change24hPct: null,
    startPriceDisplay: null,
    sinceStartPct: null,
    available: false,
    stale: false,
    status: "UNAVAILABLE",
    updatedAtMs: null,
  };
}

/* -------------------------------------------------------------------------- */
/*  Rankings (server-authoritative)                                            */
/* -------------------------------------------------------------------------- */
type RankedPortfolio = RankableEntry & {
  wallet: string;
  convictionTicker: string;
  portfolioReturnScaled: bigint;
  rank: number;
};

/**
 * Compute the deterministic ranking of all valid portfolios from the start
 * snapshot vs the end price (final snapshot when `useFinal`, else live). Missing
 * or unavailable prices degrade to a 0% return for that asset (safe, neutral).
 */
async function computeRankings(comp: CompetitionRow, useFinal: boolean): Promise<RankedPortfolio[]> {
  const portfolios = await getValidPortfolios(comp.id);
  if (portfolios.length === 0) return [];
  const assetsByPortfolio = await getPortfolioAssets(portfolios.map((p) => p.id));
  const starts = await getSnapshots(comp.id, "start");

  // End prices: final snapshot, else a live read pinned to the start feed.
  const endPrice = new Map<string, bigint>();
  if (useFinal) {
    const finals = await getSnapshots(comp.id, "final");
    for (const [t, s] of finals) endPrice.set(t, BigInt(s.price_raw));
  }
  // Fill any missing end prices with a live read (pinned to the start feed).
  const tickers = new Set<string>();
  for (const arr of assetsByPortfolio.values()) for (const a of arr) tickers.add(a.ticker);
  await Promise.all(
    Array.from(tickers).map(async (t) => {
      if (endPrice.has(t)) return;
      const start = starts.get(t);
      const read = await readPrice(t, start?.feed_address);
      if (read.ok) endPrice.set(t, BigInt(read.priceRaw));
    })
  );

  const returnFor = (ticker: string): bigint => {
    const start = starts.get(ticker);
    const end = endPrice.get(ticker);
    if (!start || end == null) return 0n; // neutral fallback
    return assetReturnScaled(BigInt(start.price_raw), end);
  };

  const entries: (RankableEntry & { wallet: string; convictionTicker: string; portfolioReturnScaled: bigint })[] =
    portfolios.map((p) => {
      const picks = assetsByPortfolio.get(p.id) ?? [];
      const conv = picks.find((x) => x.isConviction)?.ticker ?? p.conviction_ticker;
      const nonConv = picks.filter((x) => !x.isConviction).map((x) => x.ticker);
      const rConv = returnFor(conv);
      const rA = returnFor(nonConv[0] ?? conv);
      const rB = returnFor(nonConv[1] ?? conv);
      const score = portfolioScoreScaled([rA, rB], rConv);
      const nonConvCombined = rA + rB;
      const portfolioReturn = (rA + rB + rConv) / 3n; // unweighted avg, display
      return {
        entryId: p.id,
        scoreScaled: score,
        convictionReturnScaled: rConv,
        nonConvictionCombinedScaled: nonConvCombined,
        lockedAtMs: toMs(p.locked_at),
        wallet: p.wallet,
        convictionTicker: conv,
        portfolioReturnScaled: portfolioReturn,
      };
    });

  return rankMarketEntries(entries) as RankedPortfolio[];
}

/* -------------------------------------------------------------------------- */
/*  Leaderboard view                                                           */
/* -------------------------------------------------------------------------- */
async function xUsernames(wallets: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (wallets.length === 0) return out;
  const { data } = await supabaseAdmin()
    .from("hc_profiles")
    .select("wallet, x_username")
    .in("wallet", wallets);
  for (const r of (data ?? []) as { wallet: string; x_username: string | null }[]) out.set(r.wallet, r.x_username);
  return out;
}

function citizenLabel(wallet: string, xUsername: string | null): string {
  return xUsername ? `@${xUsername}` : shortAddress(wallet);
}

export async function getLeaderboardView(
  comp: CompetitionRow,
  viewerWallet: string | null,
  limit = 100
): Promise<LeaderboardView> {
  // Portfolios (and thus the board) stay hidden until registration closes.
  if (!["live", "finalizing", "finalized"].includes(comp.status)) {
    return {
      available: false,
      rewardsFinal: false,
      rows: [],
      you: null,
      participants: await countValidParticipants(comp.id),
      minParticipants: comp.min_participants,
    };
  }

  const useFinal = comp.status === "finalized";
  const ranked = await computeRankings(comp, useFinal);
  const pool = await poolFor(comp);
  const rewards = projectedRewards(pool, comp); // fixed after confirm
  const names = await xUsernames(ranked.map((r) => r.wallet));
  const viewer = viewerWallet ? viewerWallet.toLowerCase() : null;

  // Per-asset quotes (shared across rows) + each portfolio's picks for breakdown.
  const [market, picksByPortfolio] = await Promise.all([
    buildAssetMarket(comp, Date.now()),
    getPortfolioAssets(ranked.map((r) => r.entryId)),
  ]);

  const toRow = (r: RankedPortfolio): LeaderboardRow => {
    const picks = picksByPortfolio.get(r.entryId) ?? [];
    const breakdown: PortfolioAssetQuote[] = picks.map((x) => {
      const q = market.quotes.get(x.ticker);
      return q ? { ...q, isConviction: x.isConviction } : emptyQuote(x.ticker, x.isConviction);
    });
    return {
      rank: r.rank,
      citizen: citizenLabel(r.wallet, names.get(r.wallet) ?? null),
      scorePct: scaledToPercent(r.scoreScaled),
      portfolioReturnPct: scaledToPercent(r.portfolioReturnScaled),
      convictionTicker: r.convictionTicker,
      rewardMicro: r.rank <= 10 ? rewards[r.rank - 1] ?? "0" : "0",
      isYou: viewer != null && r.wallet === viewer,
      breakdown,
    };
  };

  const rows = ranked.slice(0, limit).map(toRow);
  const youRanked = viewer ? ranked.find((r) => r.wallet === viewer) ?? null : null;
  const you = youRanked ? toRow(youRanked) : null;

  return {
    available: true,
    rewardsFinal: comp.status === "finalized",
    rows,
    you,
    participants: ranked.length,
    minParticipants: comp.min_participants,
  };
}

/* -------------------------------------------------------------------------- */
/*  My portfolio                                                               */
/* -------------------------------------------------------------------------- */
export async function getMyPortfolio(comp: CompetitionRow, walletInput: string): Promise<MyPortfolio | null> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data } = await supabaseAdmin()
    .from("hc_market_portfolios")
    .select("id, status, is_admin_test, entry_fee_micro, conviction_ticker, reward_micro, final_rank, final_score_scaled, locked_at")
    .eq("competition_id", comp.id)
    .eq("wallet", wallet)
    .maybeSingle();
  if (!data) return null;
  const p = data as {
    id: string;
    status: "locked" | "refunded";
    is_admin_test: boolean;
    entry_fee_micro: string;
    conviction_ticker: string;
    reward_micro: string;
    final_rank: number | null;
    final_score_scaled: string | null;
    locked_at: string;
  };
  const picks = (await getPortfolioAssets([p.id])).get(p.id) ?? [];

  let rank: number | null = p.final_rank;
  let scorePct: number | null = p.final_score_scaled != null ? scaledToPercent(BigInt(p.final_score_scaled)) : null;

  // While live (not yet finalized), compute the wallet's live rank/score.
  if (comp.status === "live" || comp.status === "finalizing") {
    const ranked = await computeRankings(comp, false);
    const mine = ranked.find((r) => r.wallet === wallet);
    if (mine) {
      rank = mine.rank;
      scorePct = scaledToPercent(mine.scoreScaled);
    }
  }

  // Attach the verified live quote to each pick (price, 24h change, start, perf).
  const market = await buildAssetMarket(comp, Date.now());
  const assets: PortfolioAssetQuote[] = picks.map((x) => {
    const q = market.quotes.get(x.ticker);
    return q ? { ...q, isConviction: x.isConviction } : emptyQuote(x.ticker, x.isConviction);
  });

  return {
    competitionSlug: comp.slug,
    status: p.status,
    isAdminTest: p.is_admin_test,
    lockedAtMs: toMs(p.locked_at),
    assets,
    convictionTicker: p.conviction_ticker,
    entryFeeMicro: p.entry_fee_micro,
    rank,
    scorePct,
    rewardMicro: p.reward_micro ?? "0",
    pricesUpdatedAtMs: market.pricesUpdatedAtMs,
  };
}

/* -------------------------------------------------------------------------- */
/*  Enter                                                                       */
/* -------------------------------------------------------------------------- */
export type EnterResult =
  | {
      ok: true;
      portfolioId: string;
      isAdminTest: boolean;
      spendableMicro: string | null;
      /** True when THIS entry filled the lobby (min reached) → server must start. */
      reachedMin: boolean;
      validParticipants: number;
    }
  | { ok: false; code: string };

/**
 * Lock a portfolio via the atomic RPC. `isAdminTest` entries never deduct points
 * and never affect the pool/participant count. All validation (window, exactly 3
 * eligible unique assets, conviction membership, single entry, balance) happens
 * inside the RPC under a per-wallet lock.
 */
export async function enterMarket(
  walletInput: string,
  comp: CompetitionRow,
  assets: string[],
  conviction: string,
  isAdminTest: boolean
): Promise<EnterResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data, error } = await supabaseAdmin().rpc("hc_market_enter", {
    p_wallet: wallet,
    p_competition_id: comp.id,
    p_assets: assets,
    p_conviction: conviction,
    p_now: new Date().toISOString(),
    p_micro_per_day: RATE,
    p_contract: CONTRACT,
    p_is_admin_test: isAdminTest,
  });
  if (error) return { ok: false, code: "enter_failed" };
  const res = data as {
    success: boolean;
    code?: string;
    portfolio_id?: string;
    is_admin_test?: boolean;
    spendable_micro?: string | null;
    reached_min?: boolean;
    valid_participants?: number;
  };
  if (!res?.success) return { ok: false, code: res?.code ?? "enter_failed" };
  return {
    ok: true,
    portfolioId: res.portfolio_id ?? "",
    isAdminTest: Boolean(res.is_admin_test),
    spendableMicro: res.spendable_micro ?? null,
    reachedMin: Boolean(res.reached_min),
    validParticipants: Number(res.valid_participants ?? 0),
  };
}

/* -------------------------------------------------------------------------- */
/*  Start (participant-triggered): snapshot → confirm. Idempotent + safe.       */
/* -------------------------------------------------------------------------- */

/**
 * Start a competition whose lobby has filled. Records the shared start price
 * snapshot (Chainlink, server-only) and then calls hc_market_confirm to go live
 * and re-anchor the schedule. Fully IDEMPOTENT: it re-reads the row, no-ops once
 * the competition has left the waiting/starting states, and confirm itself is
 * guarded — so it is safe to call from the enter path AND repeatedly from cron.
 *
 * It NEVER cancels or refunds. If not enough assets can be verifiably priced
 * right now (e.g. a transient feed outage), it simply leaves the competition in
 * its waiting state so the next entry or cron tick can retry — the ten locked-in
 * players keep waiting, they are not refunded. Only an explicit admin/system
 * cancellation (hc_market_cancel) ever ends a competition without running it.
 */
export async function startCompetition(comp: CompetitionRow): Promise<{ started: boolean; reason?: string }> {
  const fresh = await getCompetition(comp.slug);
  if (!fresh) return { started: false, reason: "not_found" };
  if (!["registration", "starting"].includes(fresh.status)) {
    return { started: false, reason: `already_${fresh.status}` }; // idempotent no-op
  }
  const count = await countValidParticipants(fresh.id);
  if (count < fresh.min_participants) {
    return { started: false, reason: "below_min" }; // stay waiting
  }
  const nowIso = new Date().toISOString();
  const priced = await snapshotStart(fresh, nowIso);
  if (priced < fresh.asset_count) {
    // Cannot price fairly right now — keep waiting (do NOT cancel/refund).
    console.warn(`[markets] ${fresh.slug} start deferred: only ${priced}/${fresh.asset_count} assets priced`);
    return { started: false, reason: "prices_unavailable" };
  }
  await callConfirm(fresh.id, nowIso);
  return { started: true };
}

/* -------------------------------------------------------------------------- */
/*  Cron orchestration: snapshot → confirm/cancel → finalize → refund           */
/* -------------------------------------------------------------------------- */

/** Read + persist the START price snapshot for every eligible asset. Returns
 *  the number of assets that produced a verified, fresh price. */
async function snapshotStart(comp: CompetitionRow, nowIso: string): Promise<number> {
  const assets = await getAssets(comp.id);
  let priced = 0;
  for (const a of assets) {
    const feed = a.feed_address ?? (await resolveFeedAddress(a.ticker)) ?? undefined;
    const read = await readPrice(a.ticker, feed);
    if (read.ok) {
      await supabaseAdmin()
        .from("hc_market_price_snapshots")
        .upsert(
          {
            competition_id: comp.id,
            ticker: a.ticker,
            kind: "start",
            price_raw: read.priceRaw,
            decimals: read.decimals,
            feed_address: read.feedAddress,
            round_id: read.roundId,
            source: read.source,
            feed_updated_at: new Date(read.updatedAtMs).toISOString(),
            captured_at: nowIso,
          },
          { onConflict: "competition_id,ticker,kind" }
        );
      await supabaseAdmin()
        .from("hc_market_assets")
        .update({ feed_address: read.feedAddress, excluded: false })
        .eq("competition_id", comp.id)
        .eq("ticker", a.ticker);
      priced += 1;
    } else {
      // Feed unverified/stale — exclude so it can never be scored or picked.
      await supabaseAdmin()
        .from("hc_market_assets")
        .update({ excluded: true })
        .eq("competition_id", comp.id)
        .eq("ticker", a.ticker);
    }
  }
  return priced;
}

/** Read + persist the FINAL price snapshot (pinned to the start feed). */
async function snapshotFinal(comp: CompetitionRow, nowIso: string): Promise<void> {
  const starts = await getSnapshots(comp.id, "start");
  for (const [ticker, s] of starts) {
    const read = await readPrice(ticker, s.feed_address);
    if (read.ok) {
      await supabaseAdmin()
        .from("hc_market_price_snapshots")
        .upsert(
          {
            competition_id: comp.id,
            ticker,
            kind: "final",
            price_raw: read.priceRaw,
            decimals: read.decimals,
            feed_address: read.feedAddress,
            round_id: read.roundId,
            source: read.source,
            feed_updated_at: new Date(read.updatedAtMs).toISOString(),
            captured_at: nowIso,
          },
          { onConflict: "competition_id,ticker,kind" }
        );
    }
    // If a final read fails, computeRankings falls back to a live read then to
    // the start price (0% return) — safe and non-throwing.
  }
}

/**
 * Append current verified prices to the price-history table (for the 24h change).
 * IDEMPOTENT: the unique (competition_id, ticker, feed_updated_at) key means a
 * re-run with the same Chainlink round inserts nothing. Stale/unavailable feeds
 * are logged and skipped — one bad feed never aborts the whole update. Returns a
 * summary of what was recorded/rejected.
 */
async function snapshotPeriodic(comp: CompetitionRow, nowIso: string): Promise<{ recorded: number; rejected: string[] }> {
  const assets = await getAssets(comp.id);
  const rows: {
    competition_id: string;
    ticker: string;
    price_raw: string;
    decimals: number;
    feed_address: string;
    feed_updated_at: string;
    captured_at: string;
  }[] = [];
  const rejected: string[] = [];

  for (const a of assets) {
    if (a.excluded) continue;
    const read = await readPrice(a.ticker, a.feed_address ?? undefined);
    if (!read.ok) {
      rejected.push(`${a.ticker}:${read.code}`);
      continue;
    }
    rows.push({
      competition_id: comp.id,
      ticker: a.ticker,
      price_raw: read.priceRaw,
      decimals: read.decimals,
      feed_address: read.feedAddress,
      feed_updated_at: new Date(read.updatedAtMs).toISOString(),
      captured_at: nowIso,
    });
  }

  if (rows.length > 0) {
    // ignoreDuplicates → idempotent append (same feed round is a no-op).
    const { error } = await supabaseAdmin()
      .from("hc_market_price_history")
      .upsert(rows, { onConflict: "competition_id,ticker,feed_updated_at", ignoreDuplicates: true });
    if (error) rejected.push(`insert:${error.message}`);
  }
  if (rejected.length > 0) {
    console.warn(`[markets] ${comp.slug} periodic snapshot skipped: ${rejected.join(", ")}`);
  }
  return { recorded: rows.length, rejected };
}

async function callConfirm(id: string, nowIso: string) {
  await supabaseAdmin().rpc("hc_market_confirm", { p_competition_id: id, p_now: nowIso });
}
async function callRefund(id: string, nowIso: string) {
  await supabaseAdmin().rpc("hc_market_refund", { p_competition_id: id, p_now: nowIso });
}
async function callFinalize(comp: CompetitionRow, nowIso: string) {
  const ranked = await computeRankings(comp, true);
  const ranking = ranked.map((r) => ({
    portfolio_id: r.entryId,
    score_scaled: r.scoreScaled.toString(),
    conviction_return_scaled: r.convictionReturnScaled.toString(),
    nonconv_combined_scaled: r.nonConvictionCombinedScaled.toString(),
  }));
  await supabaseAdmin().rpc("hc_market_finalize", {
    p_competition_id: comp.id,
    p_now: nowIso,
    p_ranking: ranking,
  });
}

/**
 * Advance every competition that has crossed a boundary. Idempotent: safe to run
 * on any schedule; each transition is guarded server-side. Returns a summary.
 */
export async function tickCompetitions(): Promise<{ processed: string[] }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { data } = await supabaseAdmin().from("hc_market_competitions").select(COMP_COLS);
  const comps = (data ?? []) as CompetitionRow[];
  const processed: string[] = [];

  for (const comp of comps) {
    try {
      // Record periodic price history (for 24h change) while a competition is
      // open/live. Independent of state transitions; failures are logged, not
      // fatal, and never block the handling below.
      if (["registration", "starting", "confirmed", "live"].includes(comp.status)) {
        try {
          const snap = await snapshotPeriodic(comp, nowIso);
          processed.push(`${comp.slug}:history(${snap.recorded})`);
        } catch {
          processed.push(`${comp.slug}:history_error`);
        }
      }

      // PARTICIPANT-TRIGGERED START (idempotent fallback). A competition starts
      // the moment its lobby fills — normally driven synchronously by the enter
      // path; this is the safety net that also recovers a 'starting' row whose
      // synchronous start was interrupted (e.g. a transient feed outage). There
      // is NO time-based start and NO low-turnout cancellation: a competition
      // below its minimum simply keeps WAITING indefinitely.
      if (["registration", "starting"].includes(comp.status)) {
        const r = await startCompetition(comp);
        processed.push(`${comp.slug}:start(${r.started ? "live" : r.reason})`);
      } else if (comp.status === "live" && nowMs >= toMs(comp.ends_at)) {
        await snapshotFinal(comp, nowIso);
        await callFinalize(comp, nowIso);
        processed.push(`${comp.slug}:finalize`);
      } else if (["cancelled", "refunding"].includes(comp.status) && comp.refund_status !== "refunded") {
        // Genuine administrative/system cancellation (hc_market_cancel) → refund.
        await callRefund(comp.id, nowIso);
        processed.push(`${comp.slug}:refund`);
      }
    } catch {
      // Never let one competition's transition break the others.
      processed.push(`${comp.slug}:error`);
    }
  }
  return { processed };
}
