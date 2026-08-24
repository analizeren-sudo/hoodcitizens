/**
 * Central link registry — the single source of truth for every URL used
 * across the site. Update a value here and every component follows.
 *
 * `pinnedTweet` points at the live announcement post (TARGET_POST_URL). While
 * it is set, the Like / Repost / Comment community tasks are active (see
 * CommunityRegistration); clearing it back to "" reverts them to "Coming soon".
 *
 * `contract` mirrors the verified address in config.ts so there is one place
 * to set it; while empty the UI shows "To be announced" instead of a fake link.
 */
import { CONTRACT_ADDRESS } from "./config";

/* -------------------------------------------------------------------------- */
/*  Target announcement post — the single source of truth for the pinned X    */
/*  post that drives the Like / Repost / Comment community tasks.             */
/* -------------------------------------------------------------------------- */

/** Numeric id of the Hood Citizens announcement post on X. */
export const TARGET_POST_ID = "2081453806714343759";

/** Canonical link to the announcement post. */
export const TARGET_POST_URL = `https://x.com/HoodCitizens/status/${TARGET_POST_ID}`;

/** X intent URLs — one action each, all pointed at the announcement post. */
export const LIKE_URL = `https://twitter.com/intent/like?tweet_id=${TARGET_POST_ID}`;
export const REPOST_URL = `https://twitter.com/intent/retweet?tweet_id=${TARGET_POST_ID}`;
export const COMMENT_URL = `https://twitter.com/intent/tweet?in_reply_to=${TARGET_POST_ID}`;
export const FOLLOW_URL = `https://twitter.com/intent/follow?screen_name=HoodCitizens`;

export const LINKS = {
  home: "/",
  xProfile: "https://x.com/hoodcitizens",
  opensea: "https://opensea.io/collection/hood-citizens-nfts",
  robinhoodChain: "https://robinhood.com/us/en/chain/",
  pinnedTweet: TARGET_POST_URL,
  contract: CONTRACT_ADDRESS,
  terms: "/terms",
  privacy: "/privacy",
  mintDisclaimer: "/mint-disclaimer",

  // Real path-based routes for the landing sections (see lib/nav.ts). Each one
  // renders the landing page and scrolls to its section. `mint` stays a hash
  // anchor since there is no dedicated /mint route.
  about: "/about",
  citizens: "/citizens",
  hoodmap: "/hoodmap",
  hoodmapVision: "/hoodmap/vision",
  registration: "/gtd-wl",
  // NEW WL campaign application (kept out of the public header nav until launch).
  apply: "/apply",
  walletChecker: "/wallet-checker",
  faq: "/faq",
  mint: "#mint",
} as const;

/** True once a real pinned tweet URL has been configured. */
export const hasPinnedTweet = Boolean(LINKS.pinnedTweet);

/** Shared attributes for opening an external link safely in a new tab. */
export const EXTERNAL_LINK_PROPS = {
  target: "_blank" as const,
  rel: "noopener noreferrer" as const,
};

/** Pre-filled X share (intent) URL for the "Post about Hood Citizens" task. */
export function xShareUrl(): string {
  const text = `I'm joining the founding citizens of @hoodcitizens.

Built on Robinhood Chain.
Free mint. 3,333 supply.

${LINKS.xProfile}`;
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}
