import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { purchaseItem, listStore } from "@/lib/store";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEY_RE = /^[a-z0-9_]{1,64}$/;

/**
 * POST { key } → purchase a Store item. The item, price, eligibility and reward
 * are all read server-side; the wallet's Genesis status is computed server-side.
 * The atomic hc_store_purchase RPC prevents double-spend / duplicate limited
 * purchases. Returns the refreshed Store view so the client updates in place.
 */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_store_purchase", 20);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const key = (body as { key?: unknown })?.key;
  if (typeof key !== "string" || !KEY_RE.test(key)) {
    return NextResponse.json({ error: "invalid_item" }, { status: 400 });
  }

  const result = await purchaseItem(wallet, key);
  if (!result.ok) {
    const status =
      result.code === "insufficient_balance"
        ? 402
        : result.code === "item_not_found"
          ? 404
          : result.code === "limit_reached" || result.code === "sold_out"
            ? 409
            : result.code === "genesis_only"
              ? 403
              : 400;
    return NextResponse.json({ error: result.code }, { status });
  }

  const store = await listStore(wallet);
  return NextResponse.json({
    ok: true,
    spendableMicro: result.spendableMicro,
    itemType: result.itemType,
    unlockId: result.unlockId,
    store,
  });
}
