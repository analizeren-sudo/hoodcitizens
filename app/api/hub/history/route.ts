import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { getPointHistory } from "@/lib/hcLedger";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?limit=&offset= → the wallet's HC point ledger history (newest first). */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_history", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const limit = Number(req.nextUrl.searchParams.get("limit") ?? "20");
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? "0");
  try {
    const page = await getPointHistory(
      wallet,
      Number.isFinite(limit) ? limit : 20,
      Number.isFinite(offset) && offset > 0 ? offset : 0
    );
    return NextResponse.json(page);
  } catch {
    return NextResponse.json({ error: "history_unavailable" }, { status: 502 });
  }
}
