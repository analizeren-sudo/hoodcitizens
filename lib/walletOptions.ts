/**
 * Pure, framework-free wallet-selection logic for the EIP-6963 picker.
 *
 * Kept separate from `lib/wagmi.ts` (which instantiates the wagmi client and
 * pulls in the wagmi/viem runtime) so this logic can be unit-tested in
 * isolation and reused without side effects.
 */

/**
 * Wallets we highlight and order first in the picker, keyed by EIP-6963 rdns.
 * This list ONLY affects ordering/labelling of already-discovered wallets — it
 * never fabricates a wallet that isn't installed, and any other EIP-6963 wallet
 * still appears (just after these). Order here = order shown.
 */
export const FEATURED_WALLETS = [
  { rdns: "io.metamask", label: "MetaMask" },
  { rdns: "io.rabby", label: "Rabby" },
  { rdns: "com.coinbase.wallet", label: "Coinbase Wallet" },
  { rdns: "com.trustwallet.app", label: "Trust Wallet" },
] as const;

/** Wallets we surface as install suggestions when nothing is detected. */
export const INSTALL_SUGGESTIONS = [
  { label: "MetaMask", url: "https://metamask.io/download/" },
  { label: "Rabby", url: "https://rabby.io/" },
  { label: "Coinbase Wallet", url: "https://www.coinbase.com/wallet/downloads" },
  { label: "Trust Wallet", url: "https://trustwallet.com/download" },
] as const;

/** Minimal shape of a discovered connector needed to build a picker option. */
export type DiscoveredConnector = {
  id?: string;
  name?: string;
  icon?: string;
};

/** A single entry rendered in the wallet picker. */
export type WalletOption = {
  /** Connector id === EIP-6963 rdns; used to look up the real connector. */
  id: string;
  /** Display name announced by the wallet. */
  name: string;
  /** data: URI icon announced by the wallet, if any. */
  icon?: string;
  /** True when this wallet is in FEATURED_WALLETS. */
  featured: boolean;
};

/** Index of a rdns in FEATURED_WALLETS, or Infinity when not featured. */
function featuredRank(id: string): number {
  const i = FEATURED_WALLETS.findIndex((f) => f.rdns === id);
  return i === -1 ? Number.POSITIVE_INFINITY : i;
}

/**
 * Turn wagmi's discovered connectors into a clean, de-duplicated, ordered list
 * for the wallet picker. Every discovered EIP-6963 wallet is genuinely
 * installed, so each becomes a selectable option. Featured wallets come first
 * (in FEATURED_WALLETS order); the rest follow alphabetically. Entries sharing
 * the same id (rdns) are collapsed to one — the first wins.
 */
export function buildWalletOptions(
  connectors: readonly DiscoveredConnector[]
): WalletOption[] {
  const byId = new Map<string, WalletOption>();
  for (const c of connectors) {
    const id = c.id?.trim();
    if (!id) continue; // ignore connectors without a stable id
    if (byId.has(id)) continue; // de-dupe: same provider announced twice
    byId.set(id, {
      id,
      name: c.name?.trim() || id,
      icon: c.icon,
      featured: featuredRank(id) !== Number.POSITIVE_INFINITY,
    });
  }
  return [...byId.values()].sort((a, b) => {
    const ra = featuredRank(a.id);
    const rb = featuredRank(b.id);
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });
}
