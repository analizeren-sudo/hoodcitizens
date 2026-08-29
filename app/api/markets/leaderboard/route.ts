import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { resolveAdminPreview } from "@/lib/marketsAdmin";
import { getActiveCompetition, getLeaderboardView, marketsLaunchAtMs } from "@/lib/markets";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → the public leaderboard. Visible without a wallet once the product is
 * public; the connected viewer (if any) is highlighted. Pre-launch it is gated to
 * the admin preview only. Selections stay hidden until registration closes (the
 * view returns available:false during registration).
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "markets_leaderboard", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });

  const nowMs = Date.now();
  const { isAdmin } = await resolveAdminPreview(req);
  if (nowMs < marketsLaunchAtMs() && !isAdmin) {
    return NextResponse.json({ available: false, rewardsFinal: false, rows: [], you: null, participants: 0 });
  }

  const comp = await getActiveCompetition();
  if (!comp) return NextResponse.json({ available: false, rewardsFinal: false, rows: [], you: null, participants: 0 });

  const viewer = await getSessionWallet(req);
  const view = await getLeaderboardView(comp, viewer);
  return NextResponse.json(view);
}
