import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { getGenesisConfig, genesisCounts } from "@/lib/genesis";
import { leaderboardStatus } from "@/lib/leaderboard";
import { missionStats } from "@/lib/missions";
import { profileStats } from "@/lib/profile";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → read-only ecosystem metrics for the admin panel (admin bearer required). */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "admin_overview", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });

  const adminId = await requireAdmin(req);
  if (!adminId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const [cfg, gCounts, lb, missions, profiles] = await Promise.all([
      getGenesisConfig(),
      genesisCounts(),
      leaderboardStatus(),
      missionStats(),
      profileStats(),
    ]);
    return NextResponse.json({
      genesis: {
        frozenTokens: gCounts.frozenTokens,
        originalMinters: gCounts.originalMinters,
        finalized: cfg.finalized,
        recoveryActivated: cfg.activated,
        recoveryWindowEndsAt: cfg.endsAtMs ? new Date(cfg.endsAtMs).toISOString() : null,
        lockedMembers: gCounts.lockedMembers,
        activeMembers: gCounts.activeMembers,
        revokedMembers: gCounts.revokedMembers,
      },
      leaderboard: {
        lastComplete: lb.lastComplete,
        totalRanked: lb.totalRanked,
        lastStatus: lb.lastStatus,
      },
      missions: {
        activeMissions: missions.activeMissions,
        totalClaims: missions.totalClaims,
        totalAwardedMicro: missions.totalAwardedMicro,
        perMission: missions.perMission,
      },
      profiles,
    });
  } catch {
    return NextResponse.json({ error: "overview_unavailable" }, { status: 502 });
  }
}
