import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { listStore } from "@/lib/store";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → active Store items + the connected wallet's balance/owned/Genesis flag. */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_store", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  try {
    const view = await listStore(wallet);
    return NextResponse.json(view);
  } catch {
    return NextResponse.json({ error: "store_unavailable" }, { status: 502 });
  }
}
