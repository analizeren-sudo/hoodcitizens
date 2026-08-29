/**
 * HOOD MARKETS — verified Robinhood Chain RWA asset catalog (browser-safe).
 *
 * Each Robinhood tokenized stock is a standard ERC-20 (18 decimals) on Robinhood
 * Chain (chainId 4663) with its own Chainlink AggregatorV3 price feed reporting
 * the token's Total Return Value (docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood).
 *
 * VERIFICATION NOTE (verified on-chain 2026-08-29 against RPC chainId 4663):
 *   • ERC-20 stock TOKEN addresses: sourced from the official Robinhood asset
 *     API (https://api.robinhood.com/rhj/assets → deployments[] where
 *     chainId === 4663), then verified on-chain — each `symbol()` matches the
 *     ticker and `decimals()` returned 18. The original 7 also cross-check
 *     exactly against that official API; USDG cross-checks the official docs
 *     stablecoin address (0x5fc5…d168, decimals 6).
 *   • CHAINLINK FEED proxies: resolved from Chainlink's official reference data
 *     directory for Robinhood (feeds-robinhood-mainnet.json) and verified live —
 *     each proxy's `decimals()` returned 8, `description()` returned
 *     "…<TICKER> / USD", `latestRoundData()` returned a positive answer with
 *     answeredInRound ≥ roundId. (Feeds are `us_equities_24/5`, so prices
 *     legitimately freeze outside market hours; see lib/marketsPrices.ts.)
 *   • AMD/PLTR/ORCL added 2026-08-29 (same verification). AVGO/NFLX/CRM were
 *     requested but SKIPPED — no official Chainlink Robinhood equity feed exists
 *     for them (CRM has a token but no feed), so they cannot be scored.
 *
 * Runtime resolution order (lib/marketsPrices.ts): env override MARKETS_FEED_<T>
 * → optional on-chain MARKETS_PRICE_REGISTRY → the verified `feedAddress` here.
 * An asset whose feed cannot be read/priced is EXCLUDED (never faked).
 */

export type MarketAsset = {
  /** Ticker symbol, e.g. "NVDA". Upper-case, [A-Z]. */
  ticker: string;
  /** Human company/asset name. */
  name: string;
  /** Verified ERC-20 token contract on Robinhood Chain (18 decimals). */
  tokenAddress: `0x${string}`;
  /** ERC-20 decimals (Robinhood stock tokens are 18). */
  decimals: number;
  /** Verified Chainlink AggregatorV3 feed proxy (USD, 8 decimals). */
  feedAddress: `0x${string}`;
};

/**
 * Verified Robinhood Chain stock tokens + their verified Chainlink feed proxies.
 * Token addresses from the Robinhood Chain contract set; feed proxies from
 * Chainlink's official Robinhood reference directory. All verified live on-chain
 * (see the verification note above).
 */
export const MARKET_ASSETS: Record<string, MarketAsset> = {
  NVDA:  { ticker: "NVDA",  name: "NVIDIA",         tokenAddress: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", decimals: 18, feedAddress: "0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15" },
  MSFT:  { ticker: "MSFT",  name: "Microsoft",      tokenAddress: "0xe93237C50D904957Cf27E7B1133b510C669c2e74", decimals: 18, feedAddress: "0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E" },
  GOOGL: { ticker: "GOOGL", name: "Alphabet",       tokenAddress: "0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3", decimals: 18, feedAddress: "0xF6f373a037c30F0e5010d854385cA89185AE638b" },
  META:  { ticker: "META",  name: "Meta Platforms", tokenAddress: "0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35", decimals: 18, feedAddress: "0x7C38C00C30BEe9378381E7B6135d7283356D71b1" },
  AMZN:  { ticker: "AMZN",  name: "Amazon",         tokenAddress: "0x12f190a9F9d7D37a250758b26824B97CE941bF54", decimals: 18, feedAddress: "0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C" },
  AAPL:  { ticker: "AAPL",  name: "Apple",          tokenAddress: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9", decimals: 18, feedAddress: "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0" },
  TSLA:  { ticker: "TSLA",  name: "Tesla",          tokenAddress: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d", decimals: 18, feedAddress: "0x4A1166a659A55625345e9515b32adECea5547C38" },
  AMD:   { ticker: "AMD",   name: "AMD",            tokenAddress: "0x86923f96303D656E4aa86D9d42D1e57ad2023fdC", decimals: 18, feedAddress: "0x943A29E7ae51A4798823ca9eEd2ed533B2A22C72" },
  PLTR:  { ticker: "PLTR",  name: "Palantir",       tokenAddress: "0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A", decimals: 18, feedAddress: "0x820ABedFF239034956B7A9d2F0a331f9F075eB4c" },
  ORCL:  { ticker: "ORCL",  name: "Oracle",         tokenAddress: "0xb0992820E760d836549ba69BC7598b4af75dEE03", decimals: 18, feedAddress: "0x0e6a64a2B58A6693a531E6c555f3A5d042eEA844" },
};

/**
 * AI WEEK eligible tickers — major AI-adjacent equities, all with verified token
 * contracts AND verified Chainlink feeds above. AVGO/NFLX/CRM were requested but
 * excluded (no official Chainlink Robinhood feed).
 */
export const AI_WEEK_TICKERS: readonly string[] = [
  "NVDA",
  "MSFT",
  "GOOGL",
  "META",
  "AMZN",
  "AAPL",
  "TSLA",
  "AMD",
  "PLTR",
  "ORCL",
] as const;

/** Look up a verified asset by ticker (case-insensitive), or null. */
export function assetByTicker(ticker: string): MarketAsset | null {
  return MARKET_ASSETS[ticker.trim().toUpperCase()] ?? null;
}

/** The AI WEEK asset metadata list, in display order. */
export function aiWeekAssets(): MarketAsset[] {
  return AI_WEEK_TICKERS.map((t) => MARKET_ASSETS[t]!).filter(Boolean);
}
