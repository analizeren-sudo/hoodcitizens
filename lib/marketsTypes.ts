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
  | "registration" // open for entries; portfolios hidden
  | "live" // running; leaderboard visible
  | "finalized" // ended + rewards distributed
  | "cancelled" // below min participants
  | "refunded"; // cancelled + refunds applied

/** One asset card in the grid. */
export type MarketAssetCard = {
  ticker: string;
  name: string;
  /** Live price formatted for display (e.g. "182.34"), or null when unavailable. */
  priceDisplay: string | null;
  /** Change since the official start snapshot, in %, or null when not yet started/unavailable. */
  changePct: number | null;
  /** True when a verified, fresh feed produced this price. */
  available: boolean;
  /** True when the price is present but flagged stale. */
  stale: boolean;
};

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
};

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
};

export type LeaderboardView = {
  /** True when the board is available (registration closed). */
  available: boolean;
  rewardsFinal: boolean;
  rows: LeaderboardRow[];
  /** The connected wallet's row, even if outside the visible top slice. */
  you: LeaderboardRow | null;
  participants: number;
};

export type MyPortfolioAsset = { ticker: string; isConviction: boolean };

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
