/**
 * Server-only HC Store. Lists items with per-wallet owned counts + the wallet's
 * spendable balance / Genesis status, and executes purchases via the atomic
 * hc_store_purchase RPC (migration 20260819). The RPC is the ONLY authority that
 * moves points, decrements stock and grants unlocks — prices, eligibility and
 * amounts are read from the DB, never from the caller.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { HC_CONTRACT } from "./chain";
import { MICRO_PER_DAY_PER_NFT } from "./points";
import { getWalletState } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import type { StoreItemView } from "./storeRules";

const CONTRACT = HC_CONTRACT.toLowerCase();
const RATE = MICRO_PER_DAY_PER_NFT.toString();

type ItemRow = {
  id: string;
  key: string;
  name: string;
  description: string;
  item_type: "title" | "frame" | "badge";
  unlock_id: string;
  price_micro: string;
  image: string | null;
  active: boolean;
  stock: number | null;
  per_wallet_limit: number;
  genesis_only: boolean;
  starts_at: string | null;
  ends_at: string | null;
  category: string;
  sort_order: number;
};

export type StoreView = {
  spendableMicro: string;
  genesisActive: boolean;
  items: StoreItemView[];
};

function toMs(iso: string | null): number | null {
  return iso ? new Date(iso).getTime() : null;
}

/** Active items + the connected wallet's owned counts, balance and Genesis flag. */
export async function listStore(walletInput: string): Promise<StoreView> {
  const wallet = getAddress(walletInput).toLowerCase();
  const sb = supabaseAdmin();

  const [itemsRes, purchasesRes, state, genesis] = await Promise.all([
    sb
      .from("hc_store_items")
      .select(
        "id, key, name, description, item_type, unlock_id, price_micro, image, active, stock, per_wallet_limit, genesis_only, starts_at, ends_at, category, sort_order"
      )
      .eq("active", true)
      .order("sort_order", { ascending: true }),
    sb.from("hc_store_purchases").select("item_id").eq("wallet", wallet),
    getWalletState(wallet),
    evaluateWalletGenesis(wallet),
  ]);

  const rows = (itemsRes.data ?? []) as ItemRow[];
  const ownedByItem = new Map<string, number>();
  for (const p of (purchasesRes.data ?? []) as { item_id: string }[]) {
    ownedByItem.set(p.item_id, (ownedByItem.get(p.item_id) ?? 0) + 1);
  }

  const items: StoreItemView[] = rows.map((r) => ({
    key: r.key,
    name: r.name,
    description: r.description,
    itemType: r.item_type,
    unlockId: r.unlock_id,
    priceMicro: r.price_micro,
    image: r.image,
    active: r.active,
    stock: r.stock,
    perWalletLimit: r.per_wallet_limit,
    genesisOnly: r.genesis_only,
    startsAtMs: toMs(r.starts_at),
    endsAtMs: toMs(r.ends_at),
    category: r.category,
    sortOrder: r.sort_order,
    owned: ownedByItem.get(r.id) ?? 0,
  }));

  return {
    spendableMicro: state.spendableMicro,
    genesisActive: genesis.badgeActive,
    items,
  };
}

export type PurchaseResult =
  | { ok: true; spendableMicro: string; itemType: string; unlockId: string }
  | { ok: false; code: string };

/**
 * Purchase an item. Genesis status is computed server-side (trusted) and passed
 * to the RPC — the client can never claim Genesis to unlock a Genesis-only item.
 * All validation (active/window/limit/stock/balance) happens atomically inside
 * the RPC under a per-wallet lock, so concurrent requests cannot double-spend or
 * double-claim a limited item.
 */
export async function purchaseItem(walletInput: string, itemKey: string): Promise<PurchaseResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  const genesis = await evaluateWalletGenesis(wallet);

  const { data, error } = await supabaseAdmin().rpc("hc_store_purchase", {
    p_wallet: wallet,
    p_item_key: itemKey,
    p_contract: CONTRACT,
    p_now: new Date().toISOString(),
    p_micro_per_day: RATE,
    p_genesis_active: genesis.badgeActive,
  });
  if (error) return { ok: false, code: "purchase_failed" };
  const res = data as {
    success: boolean;
    code?: string;
    spendable_micro?: string;
    item_type?: string;
    unlock_id?: string;
  };
  if (!res?.success) return { ok: false, code: res?.code ?? "purchase_failed" };
  return {
    ok: true,
    spendableMicro: res.spendable_micro ?? "0",
    itemType: res.item_type ?? "",
    unlockId: res.unlock_id ?? "",
  };
}

/** Admin monitoring aggregates. */
export async function storeStats(): Promise<{ activeItems: number; totalPurchases: number; totalSpentMicro: string }> {
  const sb = supabaseAdmin();
  const [items, purchases] = await Promise.all([
    sb.from("hc_store_items").select("id", { count: "exact", head: true }).eq("active", true),
    sb.from("hc_store_purchases").select("price_micro"),
  ]);
  let spent = 0n;
  for (const p of (purchases.data ?? []) as { price_micro: string }[]) spent += BigInt(p.price_micro || "0");
  return {
    activeItems: items.count ?? 0,
    totalPurchases: (purchases.data ?? []).length,
    totalSpentMicro: spent.toString(),
  };
}
