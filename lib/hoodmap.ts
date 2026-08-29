/**
 * HOODMAP — the single source of truth for the Hood Citizens milestone path
 * ("HOODMAP") and the HC Points economics that phase 02 introduces.
 *
 * This module is presentation/config only: it holds the phase copy rendered by
 * the landing section (components/Hoodmap.tsx) and the /hoodmap/vision article,
 * plus the ONE authoritative earning-rate constant. Nothing here touches mint,
 * wallet, GTD or contract configuration.
 *
 * NOTE: the staking/earning system itself is not implemented yet — it is a
 * future Hoodmap milestone (phase 02). These constants exist now so the rate is
 * defined in exactly one place and the copy can render it, and so the future
 * staking work has a single value to import. See the audit notes in the PR.
 */

/* -------------------------------------------------------------------------- */
/*  HC POINTS ECONOMICS — define the rate in ONE place only.                  */
/* -------------------------------------------------------------------------- */

/** HC Points earned by ONE staked Hood Citizen over a full 24h day. */
export const HC_POINTS_PER_NFT_PER_DAY = 100_000;

/** Seconds in the accrual day (24h). */
export const SECONDS_PER_DAY = 86_400;

/**
 * Continuous accrual rate: HC Points per second, per staked Citizen.
 * ≈ 1.157407407. Derived — never hard-code the per-second figure elsewhere.
 */
export const HC_POINTS_PER_NFT_PER_SECOND =
  HC_POINTS_PER_NFT_PER_DAY / SECONDS_PER_DAY;

/** Human-readable daily rate, e.g. "100,000". */
export const HC_POINTS_PER_DAY_LABEL =
  HC_POINTS_PER_NFT_PER_DAY.toLocaleString("en-US");

/* -------------------------------------------------------------------------- */
/*  Collection facts (kept consistent with the rest of the site).             */
/* -------------------------------------------------------------------------- */

export const CITIZEN_SUPPLY = 3333;
export const CITIZEN_SUPPLY_LABEL = CITIZEN_SUPPLY.toLocaleString("en-US");

/* -------------------------------------------------------------------------- */
/*  Phases                                                                     */
/* -------------------------------------------------------------------------- */

export type HoodmapPhase = {
  /** Two-digit index, e.g. "01". */
  id: string;
  /** Short kebab id used for anchors on the vision page. */
  slug: string;
  title: string;
  /** One-line role of this phase in the journey. */
  tagline: string;
  /** Short lead paragraph shown under the title. */
  lead: string;
  /** Bulleted highlights. */
  points: string[];
  /** Optional pull-quote rendered as a highlighted line. */
  quote?: string;
  /** True once this phase is live; false = a future milestone. */
  live: boolean;
  /** Status label shown in the pill, e.g. "LIVE", "SEP 2", "SOON", "FUTURE". */
  status: string;
};

export const HOODMAP_PHASES: HoodmapPhase[] = [
  {
    id: "01",
    slug: "enter-the-hood",
    title: "Enter the Hood",
    tagline: `${CITIZEN_SUPPLY_LABEL} Citizens enter the Hood.`,
    lead: `${CITIZEN_SUPPLY_LABEL} Hood Citizens form the founding population. Your Citizen becomes your entry into everything that follows — the start of a holder ecosystem, not a finish line.`,
    points: [
      `${CITIZEN_SUPPLY_LABEL} Hood Citizens`,
      "GTD WL free · Public $1",
      "Holder ecosystem",
      "Your entry into everything that follows",
    ],
    quote: "Minting a Citizen isn't the finish line. It's your entry into the Hood.",
    live: true,
    status: "LIVE",
  },
  {
    id: "02",
    slug: "earn-hc-points",
    title: "Earn HC Points",
    tagline: "Stake your Citizens. Earn HC Points. Build your status.",
    lead: `Connect your wallet, see the Hood Citizens held by that wallet on Robinhood Chain, and stake one or more of them. Every staked Citizen earns ${HC_POINTS_PER_DAY_LABEL} HC Points every 24 hours — accruing continuously, second by second, for as long as it stays staked.`,
    points: [
      "Connect wallet on Robinhood Chain",
      "Stake one or multiple Citizens",
      `${HC_POINTS_PER_DAY_LABEL} HC Points / Citizen / 24h`,
      "Live, continuous HC Points balance",
    ],
    quote: "Stake. Participate. Build status.",
    live: true,
    status: "LIVE",
  },
  {
    id: "03",
    slug: "hood-markets",
    title: "Hood Markets",
    tagline: "Spend HC Points in weekly RWA competitions.",
    lead: "Use HC Points to enter weekly RWA competitions. Pick three assets, choose one Conviction Pick and compete on the live leaderboard.",
    points: [
      "Pick 3 Robinhood Chain RWAs",
      "Choose 1 Conviction Pick — counts 2X",
      "Live leaderboard & prize pool",
      "Free to play with HC Points",
    ],
    quote: "Pick 3. Choose 1. Beat the market.",
    live: false,
    status: "SEP 2",
  },
  {
    id: "04",
    slug: "expand-the-market",
    title: "Expand the Market",
    tagline: "More competitions, more ways to use HC Points.",
    lead: "Hood Markets grows: new competition formats, more eligible assets, seasonal events and deeper ways for holder activity to matter across the Hood.",
    points: [
      "New competition formats & seasons",
      "More eligible RWA assets",
      "Community quests & partner opportunities",
      "Deeper holder utility",
    ],
    quote: "Your activity inside the Hood determines what you can access.",
    live: false,
    status: "SOON",
  },
  {
    id: "05",
    slug: "the-hc-economy",
    title: "The $HC Economy",
    tagline: "$HC is planned as a future economic layer of the ecosystem.",
    lead: "$HC is envisioned as a future economic layer spanning ecosystem rewards, holder incentives, access, community participation, future products and partner integrations. HC Points and participation may play a role in the future $HC ecosystem.",
    points: [
      "Ecosystem rewards & holder incentives",
      "Access & community participation",
      "Future products",
      "Partner ecosystem integrations",
    ],
    quote:
      "HC Points are not $HC and have no monetary value. $HC design, utility and distribution mechanics remain subject to development and may evolve.",
    live: false,
    status: "FUTURE",
  },
];
