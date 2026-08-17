import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { listMissionsForWallet } from "@/lib/missions";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → all active missions with this wallet's server-evaluated eligibility + claim state. */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_missions", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    const missions = await listMissionsForWallet(wallet);
    return NextResponse.json({ missions });
  } catch {
    return NextResponse.json({ error: "missions_unavailable" }, { status: 502 });
  }
}
