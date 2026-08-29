/**
 * Global project flags.
 *
 * Flip MINT_LIVE to `true` when the mint goes live — this enables the mint
 * buttons across the navbar and hero. While `false`, buttons render as the
 * non-active "MINT SOON" state.
 */
export const MINT_LIVE = false;

/**
 * Mint instant (UTC). The mint CTA reads this to switch from "MINT SEP 2" to
 * "MINT NOW" automatically at the mint time — a single source of truth shared by
 * the navbar and hero. Absolute UTC so every visitor flips at the same moment.
 */
export const MINT_AT_ISO = "2026-09-02T13:00:00Z";
export const MINT_AT_MS = Date.parse(MINT_AT_ISO);

/**
 * Real, verified contract address. Leave empty until an official address is
 * supplied — the footer intentionally shows nothing rather than a placeholder.
 */
export const CONTRACT_ADDRESS = "";
