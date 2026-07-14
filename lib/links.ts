/**
 * Central link registry — the single source of truth for every URL used
 * across the site. Update a value here and every component follows.
 *
 * `pinnedTweet` is intentionally empty until the launch tweet is live. When it
 * is filled in, the Like / Repost / Comment community tasks automatically
 * switch from "Coming soon" to active (see CommunityRegistration).
 *
 * `contract` mirrors the verified address in config.ts so there is one place
 * to set it; while empty the UI shows "To be announced" instead of a fake link.
 */
import { CONTRACT_ADDRESS } from "./config";

export const LINKS = {
  home: "/",
  xProfile: "https://x.com/hoodcitizens",
  robinhoodChain: "https://robinhood.com/us/en/chain/",
  pinnedTweet: "",
  contract: CONTRACT_ADDRESS,
  terms: "/terms",
  privacy: "/privacy",
  mintDisclaimer: "/mint-disclaimer",

  // Real path-based routes for the landing sections (see lib/nav.ts). Each one
  // renders the landing page and scrolls to its section. `mint` stays a hash
  // anchor since there is no dedicated /mint route.
  about: "/about",
  citizens: "/citizens",
  registration: "/gtd-wl",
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
