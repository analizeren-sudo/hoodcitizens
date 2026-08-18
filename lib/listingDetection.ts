/**
 * Marketplace listing detection — pure logic (no chain / no I/O), so it is fully
 * unit-testable. The on-chain reads that feed it live in lib/chainServer.ts
 * (getListedTokenIds); this module only decides, from already-fetched approval
 * facts, which staked Citizens count as "listed for sale / delegated to a
 * marketplace".
 *
 * WHY THIS IS A PROXY, NOT A CONFIRMED LISTING
 * --------------------------------------------
 * Hood Citizens live on Robinhood Chain (chainId 4663). OpenSea / Seaport
 * listings are OFF-CHAIN signed orders — creating a listing does NOT emit an
 * on-chain event and does NOT move the NFT. The only reliable on-chain footprint
 * of "this Citizen can be sold on a marketplace right now" is an APPROVAL granted
 * to that marketplace's transfer conduit/operator (setApprovalForAll, or a
 * per-token approve). We treat that approval as the listing signal.
 *
 * This is the strongest signal available from the data sources this codebase
 * has (a Robinhood Chain RPC). It is deliberately a superset of "has an active
 * listing": an owner can approve a marketplace and not list, or delist while the
 * approval persists. It NEVER fabricates a listing — it reads real chain state.
 * True active-listing precision would require an OpenSea/Seaport order API, which
 * does not exist for this chain today (see the report / README notes).
 *
 * SAFETY: detection is OFF unless HC_MARKETPLACE_OPERATORS is configured with a
 * real conduit/operator address. With no operators configured, no token is ever
 * flagged as listed and the guaranteed transfer/sale auto-unstake path is the
 * only reconciler that runs.
 */

/** Lowercase, de-duplicate and validate a comma/space separated operator list. */
export function parseMarketplaceOperators(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\s]+/)) {
    const addr = part.trim().toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(addr) && !seen.has(addr)) {
      seen.add(addr);
      out.push(addr);
    }
  }
  return out;
}

/** True when at least one valid marketplace operator is configured. */
export function isListingDetectionEnabled(operators: string[]): boolean {
  return operators.length > 0;
}

export type ApprovalFacts = {
  /** tokenIds we are evaluating (the wallet's currently-active staked tokens). */
  tokenIds: number[];
  /** Configured marketplace operators for which isApprovedForAll(owner,op) is true. */
  approvedForAllOperators: string[];
  /** tokenId → the single operator address it is approve()'d to (lowercased), if any. */
  perTokenApprovedOperator?: Map<number, string | null>;
  /** The configured marketplace operators (lowercased). */
  operators: string[];
};

/**
 * Decide which of `tokenIds` are listed/delegated for sale.
 *   • If the wallet approved ANY configured operator for-all → every staked
 *     token is sellable by that operator → all are treated as listed.
 *   • Otherwise, a token counts as listed only if it is individually approve()'d
 *     to a configured operator.
 * Returns an ascending, de-duplicated array. Empty when detection is disabled.
 */
export function computeListedTokenIds(facts: ApprovalFacts): number[] {
  const ops = new Set(facts.operators.map((o) => o.toLowerCase()));
  if (ops.size === 0 || facts.tokenIds.length === 0) return [];

  const approvedForAll = facts.approvedForAllOperators.some((o) => ops.has(o.toLowerCase()));
  if (approvedForAll) {
    return Array.from(new Set(facts.tokenIds)).sort((a, b) => a - b);
  }

  const perToken = facts.perTokenApprovedOperator;
  if (!perToken) return [];
  const listed = new Set<number>();
  for (const id of facts.tokenIds) {
    const op = perToken.get(id);
    if (op && ops.has(op.toLowerCase())) listed.add(id);
  }
  return Array.from(listed).sort((a, b) => a - b);
}
