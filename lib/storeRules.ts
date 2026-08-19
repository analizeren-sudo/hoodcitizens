/**
 * Store purchase rules — PURE mirror of the authoritative hc_store_purchase RPC
 * (migration 20260819). Zero I/O. Used to (a) unit-test the eligibility logic
 * and (b) drive the Store button state on the client. The SERVER RPC remains the
 * ONLY authority that moves points/stock; this never grants anything.
 */

export type StoreItemView = {
  key: string;
  name: string;
  description: string;
  itemType: "title" | "frame" | "badge";
  unlockId: string;
  priceMicro: string;
  image: string | null;
  active: boolean;
  /** null = unlimited. */
  stock: number | null;
  perWalletLimit: number;
  genesisOnly: boolean;
  startsAtMs: number | null;
  endsAtMs: number | null;
  category: string;
  sortOrder: number;
  /** How many the connected wallet already owns of this item. */
  owned: number;
};

/** Trusted-context flags the caller supplies (server values on the server). */
export type PurchaseContext = {
  spendableMicro: bigint;
  genesisActive: boolean;
  nowMs: number;
};

export type PurchaseCheck =
  | { ok: true }
  | {
      ok: false;
      code:
        | "item_inactive"
        | "not_started"
        | "ended"
        | "genesis_only"
        | "limit_reached"
        | "sold_out"
        | "insufficient_balance";
    };

/**
 * Evaluate whether a purchase COULD succeed. Order + codes mirror the RPC so the
 * client can show the right button ("SOLD OUT" / "GENESIS ONLY" / "OWNED" / …)
 * without ever being trusted for the actual mutation.
 */
export function checkPurchase(item: StoreItemView, ctx: PurchaseContext): PurchaseCheck {
  if (!item.active) return { ok: false, code: "item_inactive" };
  if (item.startsAtMs != null && ctx.nowMs < item.startsAtMs) return { ok: false, code: "not_started" };
  if (item.endsAtMs != null && ctx.nowMs > item.endsAtMs) return { ok: false, code: "ended" };
  if (item.genesisOnly && !ctx.genesisActive) return { ok: false, code: "genesis_only" };
  if (item.owned >= item.perWalletLimit) return { ok: false, code: "limit_reached" };
  if (item.stock != null && item.stock <= 0) return { ok: false, code: "sold_out" };
  if (ctx.spendableMicro < BigInt(item.priceMicro)) return { ok: false, code: "insufficient_balance" };
  return { ok: true };
}

export type StoreButtonState = "buy" | "owned" | "sold_out" | "genesis_only" | "insufficient" | "unavailable";

/** Which button label/state to render for an item given the wallet context. */
export function storeButtonState(item: StoreItemView, ctx: PurchaseContext): StoreButtonState {
  // "Owned" wins when the per-wallet limit is reached (limit 1 = classic owned).
  if (item.owned >= item.perWalletLimit) return "owned";
  const c = checkPurchase(item, ctx);
  if (c.ok) return "buy";
  switch (c.code) {
    case "sold_out":
      return "sold_out";
    case "genesis_only":
      return "genesis_only";
    case "insufficient_balance":
      return "insufficient";
    case "limit_reached":
      return "owned";
    default:
      return "unavailable";
  }
}
