import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { getWalletState } from "@/lib/hcLedger";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → authoritative wallet state (reconciles ownership first). */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_state", 60);
  if (limited) return limited;
  if (!isAdminConfigured) {
    return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  }
  const wallet = await getSessionWallet(req);
  if (!wallet) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  try {
    const state = await getWalletState(wallet);
    return NextResponse.json(state);
  } catch {
    return NextResponse.json({ error: "chain_unavailable" }, { status: 502 });
  }
}
