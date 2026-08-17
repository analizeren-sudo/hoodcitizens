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
};

export const HOODMAP_PHASES: HoodmapPhase[] = [
  {
    id: "01",
    slug: "enter-the-hood",
    title: "Enter the Hood",
    tagline: `${CITIZEN_SUPPLY_LABEL} Citizens enter the Hood.`,
    lead: `${CITIZEN_SUPPLY_LABEL} Hood Citizens. Free mint. Your Citizen becomes your entry into everything that follows — the start of a holder ecosystem, not a finish line.`,
    points: [
      `${CITIZEN_SUPPLY_LABEL} Hood Citizens`,
      "Free mint",
      "Holder ecosystem",
      "Your entry into everything that follows",
    ],
    quote: "Minting a Citizen isn't the finish line. It's your entry into the Hood.",
    live: true,
  },
  {
    id: "02",
    slug: "earn-your-status",
    title: "Earn Your Status",
    tagline: "Stake your Citizens. Earn HC Points. Build your status.",
    lead: `Connect your wallet at hoodcitizens.xyz, see the Hood Citizens held by that wallet on Robinhood Chain, and stake one or more of them. Every staked Citizen earns ${HC_POINTS_PER_DAY_LABEL} HC Points every 24 hours — accruing continuously, second by second, for as long as it stays staked.`,
    points: [
      "Connect wallet on Robinhood Chain",
      "Stake one or multiple Citizens",
      `${HC_POINTS_PER_DAY_LABEL} HC Points / Citizen / 24h`,
      "Live, continuous HC Points balance",
    ],
    quote: "Stake. Participate. Build status.",
    live: false,
  },
  {
    id: "03",
    slug: "the-underground",
    title: "The Underground",
    tagline: "Your activity unlocks more of the Hood.",
    lead: "HC Points and holder activity may eventually unlock deeper layers of the Hood — access that reflects real participation rather than a single mint.",
    points: [
      "Community quests",
      "Partner opportunities",
      "Exclusive raffles & WL opportunities",
      "Special rewards & limited experiences",
      "Future ecosystem utilities",
    ],
    quote: "Your activity inside the Hood determines what you can access.",
    live: false,
  },
  {
    id: "04",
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
      "HC Points are not $HC. $HC design, utility and distribution mechanics remain subject to development and may evolve.",
    live: false,
  },
  {
    id: "05",
    slug: "expand-the-hood",
    title: "Expand the Hood",
    tagline: "The Hood doesn't stop at the collection.",
    lead: "The vision goes beyond ownership: partnerships, community experiences, holder campaigns, ecosystem integrations and new ways to participate.",
    points: [
      "Partnerships",
      "Community experiences & holder campaigns",
      "Ecosystem integrations",
      "New utilities & new ways to participate",
    ],
    quote: "This is only the beginning.",
    live: false,
  },
];
