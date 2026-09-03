/**
 * HOOD MARKETS — shared view-model types (browser-safe). Every value here is
 * produced/authorized by the trusted server (lib/markets.ts); the client only
 * renders it. No secrets, no admin identifiers, no raw wallet auth data.
 */
import type { PoolView } from "./marketsScoring";

export type { PoolView };

/** Lifecycle phase derived server-side from status + the shared UTC clock. */
export type MarketPhase =
  | "pre_registration" // before registration opens (admin preview only)
  | "registration" // WAITING LOBBY: open for entries until it fills; portfolios hidden
  | "starting" // lobby full: registration closed, taking the start snapshot
  | "live" // running; leaderboard visible
  | "finalized" // ended + rewards distributed
  | "cancelled" // administrative/system cancellation (NOT low turnout)
  | "refunded"; // cancelled + refunds applied

/** Feed availability status for one asset. */
export type QuoteStatus = "LIVE" | "STALE" | "UNAVAILABLE";

/**
 * A verified live quote for one asset (server-computed). All prices come from the
 * on-chain Chainlink feed; 24h change from server-recorded history; start price +
 * performance from the immutable official start snapshot. Any value that cannot be
 * verified is null → the UI shows "—" (never a manufactured value).
 */
export type AssetQuote = {
  ticker: string;
  /** Current verified price formatted for display (e.g. "182.34"), or null. */
  priceDisplay: string | null;
  /** 24h % change vs the closest server snapshot ~24h ago; null → "—". */
  change24hPct: number | null;
  /** Official start-snapshot price (after the competition begins), else null. */
  startPriceDisplay: string | null;
  /** Performance since the official start snapshot (after start), else null. */
  sinceStartPct: number | null;
  /** True when a verified feed produced this price. */
  available: boolean;
  /** True when the price is present but older than the soft threshold. */
  stale: boolean;
  status: QuoteStatus;
  /** Feed updatedAt (ms) for the UTC "last updated" display, or null. */
  updatedAtMs: number | null;
};

/** One asset card in the selection grid. */
export type MarketAssetCard = AssetQuote & { name: string };

export type CompetitionView = {
  slug: string;
  name: string;
  status: string;
  phase: MarketPhase;
  serverNowMs: number;
  registrationOpensAtMs: number;
  startsAtMs: number;
  endsAtMs: number;
  entryFeeMicro: string;
  assetsPerPortfolio: number;
  pool: PoolView;
  /** Projected (registration/live) or final (finalized) Top-10 rewards, micro-HC strings. */
  projectedRewardsMicro: string[];
  /** True once distribution is fixed (registration closed + confirmed). */
  rewardsFinal: boolean;
  assets: MarketAssetCard[];
  /** True only after registration closes — selections stay hidden before then. */
  showPortfolios: boolean;
  /** Most recent feed update across eligible assets (ms) for the status line. */
  pricesUpdatedAtMs: number | null;
};

/** One asset inside a portfolio, with its live quote. */
export type PortfolioAssetQuote = AssetQuote & { isConviction: boolean };

export type LeaderboardRow = {
  rank: number;
  /** Public identity: linked X username ("@name") or a shortened wallet. */
  citizen: string;
  /** Normalized portfolio score as a percentage. */
  scorePct: number;
  /** Whole-portfolio return as a percentage (unweighted average of the 3). */
  portfolioReturnPct: number;
  convictionTicker: string;
  /** Projected (live) or final (finalized) reward in micro-HC; "0" outside Top-10. */
  rewardMicro: string;
  isYou: boolean;
  /** Per-asset breakdown (revealed only after registration closes). */
  breakdown: PortfolioAssetQuote[];
};

export type LeaderboardView = {
  /** True when the board is available (registration closed). */
  available: boolean;
  rewardsFinal: boolean;
  rows: LeaderboardRow[];
  /** The connected wallet's row, even if outside the visible top slice. */
  you: LeaderboardRow | null;
  participants: number;
  /** Players required to start (the waiting-lobby target). Configurable. */
  minParticipants: number;
};

export type MyPortfolioAsset = PortfolioAssetQuote;

export type MyPortfolio = {
  competitionSlug: string;
  status: "locked" | "refunded";
  isAdminTest: boolean;
  lockedAtMs: number;
  assets: MyPortfolioAsset[];
  convictionTicker: string;
  entryFeeMicro: string;
  /** Filled once the competition is live/finalized. */
  rank: number | null;
  scorePct: number | null;
  rewardMicro: string;
  /** Most recent feed update across the portfolio's assets (ms), or null. */
  pricesUpdatedAtMs: number | null;
};

/** Server-authoritative access/launch state for the Markets product. */
export type AccessView = {
  launchAtMs: number;
  serverNowMs: number;
  /** now >= launch — the product is public. */
  isLaunched: boolean;
  /** The current session is the authorized Hood Citizens admin (preview). */
  isAdminPreview: boolean;
};
