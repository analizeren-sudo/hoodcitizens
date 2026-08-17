/**
 * wagmi client config — MetaMask-only for the current launch.
 *
 * We do NOT register a generic `injected()` connector (which would grab
 * whatever wallet owns `window.ethereum` — often Trust Wallet when several are
 * installed). Instead we rely on EIP-6963 discovery: each announced wallet
 * becomes its own connector whose `id` is its rdns (MetaMask → "io.metamask",
 * Trust → "com.trustwallet.app"). The UI then connects ONLY to the
 * `io.metamask` connector. No WalletConnect/Reown.
 */
import { http, createConfig } from "wagmi";
import { robinhoodChain, PUBLIC_RPC_URL } from "./chain";

/** EIP-6963 rdns that uniquely identifies the MetaMask extension. */
export const METAMASK_RDNS = "io.metamask";

/** True if a discovered connector is MetaMask (by rdns, name as a fallback). */
export function isMetaMaskConnector(c: { id?: string; name?: string }): boolean {
  return c.id === METAMASK_RDNS || c.name?.toLowerCase() === "metamask";
}

export const wagmiConfig = createConfig({
  chains: [robinhoodChain],
  // EIP-6963 discovery on; no manual injected connector (avoids Trust Wallet).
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
