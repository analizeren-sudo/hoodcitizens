/**
 * Robinhood Chain + Hood Citizens NFT — shared, browser-safe configuration.
 *
 * Verified on-chain (read-only) before writing this file:
 *   chainId 4663 (0x1237) · native ETH · EVM · Multicall3 at the canonical
 *   address · contract 0x5472…439D is an ERC-721 (ERC721A, SeaDrop cloneable),
 *   name "Hood Citizens" / symbol "HCITIZENS", ERC721Metadata yes,
 *   ERC721Enumerable NO. Reads target the PROXY, never the implementation.
 *
 * This module holds only constants, the viem chain definition and the ABI — no
 * secrets, no server client. The RPC used here is the PUBLIC endpoint (safe to
 * expose); the trusted server layer uses its own (optionally private) RPC.
 */
import { defineChain } from "viem";

export const ROBINHOOD_CHAIN_ID = 4663;

/** Public RPC (browser-safe). Override with NEXT_PUBLIC_ROBINHOOD_RPC_URL. */
export const PUBLIC_RPC_URL =
  process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL ??
  "https://rpc.mainnet.chain.robinhood.com";

export const ROBINHOOD_EXPLORER_URL = "https://robinhoodchain.blockscout.com";

/** Hood Citizens ERC-721 SeaDrop proxy — the address to READ ownership from. */
export const HC_CONTRACT =
  "0x5472204A8D4ace7D5786109663D6c4710195439D" as const;

/** Canonical Multicall3 (verified deployed on Robinhood Chain). */
export const MULTICALL3_ADDRESS =
  "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

/** viem chain definition for Robinhood Chain mainnet. */
export const robinhoodChain = defineChain({
  id: ROBINHOOD_CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: {
    default: { http: [PUBLIC_RPC_URL] },
  },
  blockExplorers: {
    default: { name: "Blockscout", url: ROBINHOOD_EXPLORER_URL },
  },
  contracts: {
    multicall3: { address: MULTICALL3_ADDRESS },
  },
});

/**
 * EIP-3085 params for `wallet_addEthereumChain`, so an injected wallet can add
 * Robinhood Chain when it is missing. chainId is the 0x-hex form of 4663.
 */
export const ROBINHOOD_ADD_CHAIN_PARAMS = {
  chainId: `0x${ROBINHOOD_CHAIN_ID.toString(16)}`,
  chainName: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
  blockExplorerUrls: [ROBINHOOD_EXPLORER_URL],
} as const;

/** Minimal ERC-721 read ABI (no write methods — ownership reads only). */
export const HC_NFT_ABI = [
  {
    type: "function",
    name: "name",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "ownerOf",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "tokenURI",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "string" }],
  },
  // Read-only approval getters. Used ONLY to detect that a staked Citizen has
  // been delegated to a marketplace conduit for sale (see lib/listingDetection).
  // No write methods are ever added here — the server never moves an NFT.
  {
    type: "function",
    name: "isApprovedForAll",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "operator", type: "address" },
    ],
    outputs: [{ type: "bool" }],
  },
  {
    type: "function",
    name: "getApproved",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [{ type: "address" }],
  },
  {
    type: "event",
    name: "Transfer",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "tokenId", type: "uint256", indexed: true },
    ],
  },
] as const;

/** Short 0x…abcd form for display. */
export function shortAddress(addr: string): string {
  if (!addr || addr.length < 10) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
