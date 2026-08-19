/**
 * wagmi client config — multi-wallet via EIP-6963.
 *
 * We do NOT register a generic `injected()` connector. A generic injected
 * connector grabs whatever wallet happens to own `window.ethereum` — which is
 * ambiguous when several extensions are installed and can silently connect to
 * the wrong provider. Instead we rely on standards-based EIP-6963 discovery:
 * every installed wallet announces itself, and wagmi turns each announcement
 * into its own connector whose `id` is the wallet's rdns
 * (MetaMask → "io.metamask", Rabby → "io.rabby", Coinbase → "com.coinbase.wallet",
 * Trust → "com.trustwallet.app", …). The UI lets the user pick which of the
 * discovered wallets to connect to, and `connect()` targets that exact
 * announced provider — never `window.ethereum`. No WalletConnect/Reown.
 *
 * Because each provider announces exactly once under a unique rdns, duplicate
 * entries do not arise by construction; `buildWalletOptions` additionally
 * de-duplicates by id as a safeguard.
 */
import { http, createConfig } from "wagmi";
import { robinhoodChain, PUBLIC_RPC_URL } from "./chain";

export const wagmiConfig = createConfig({
  chains: [robinhoodChain],
  // EIP-6963 discovery on; no manual injected connector (avoids grabbing the
  // wrong `window.ethereum` when multiple wallet extensions are installed).
  multiInjectedProviderDiscovery: true,
  connectors: [],
  transports: {
    [robinhoodChain.id]: http(PUBLIC_RPC_URL),
  },
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}

// Pure wallet-selection logic lives in ./walletOptions (no wagmi/viem runtime),
// re-exported here so callers have a single wallet module to import from.
export {
  FEATURED_WALLETS,
  INSTALL_SUGGESTIONS,
  buildWalletOptions,
  type DiscoveredConnector,
  type WalletOption,
} from "./walletOptions";
