import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { getLeaderboard } from "@/lib/leaderboard";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?limit=&offset= → the latest COMPLETE leaderboard snapshot (top N) plus the
 * connected wallet's own rank (if signed in). Reads a precomputed snapshot only —
 * never scans the chain or recomputes on request.
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_leaderboard", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });

  const wallet = await getSessionWallet(req); // optional — leaderboard is viewable signed-in
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? "100");
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? "0");
  try {
    const page = await getLeaderboard(
      wallet,
      Number.isFinite(limit) ? limit : 100,
      Number.isFinite(offset) && offset > 0 ? offset : 0
    );
    return NextResponse.json(page);
  } catch {
    return NextResponse.json({ error: "leaderboard_unavailable" }, { status: 502 });
  }
}
