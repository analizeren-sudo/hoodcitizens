import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { syncAndListAchievements } from "@/lib/achievements";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → the wallet's achievements (earned + locked). Evaluates eligibility from
 * trusted server state and grants any newly-earned badges idempotently. Grants
 * NO HC — achievements are reputation only.
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_achievements", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  try {
    const achievements = await syncAndListAchievements(wallet);
    return NextResponse.json({ achievements });
  } catch {
    return NextResponse.json({ error: "achievements_unavailable" }, { status: 502 });
  }
}
