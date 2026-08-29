import { NextResponse, type NextRequest } from "next/server";
import { resolveAdminPreview } from "@/lib/marketsAdmin";
import {
  getActiveCompetition,
  buildCompetitionView,
  getMyPortfolio,
  marketsLaunchAtMs,
} from "@/lib/markets";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";
import type { AccessView } from "@/lib/marketsTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → the Markets state for the current viewer.
 *
 * Launch is enforced HERE (server), not just in the UI: before the public launch
 * instant, a non-admin viewer receives ONLY the access/teaser payload — never the
 * competition assets, pool or portfolio (no direct-request bypass). The authorized
 * admin (immutable X id) gets the full preview. After launch everyone does.
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "markets_state", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });

  const nowMs = Date.now();
  const launchAtMs = marketsLaunchAtMs();
  const { wallet, isAdmin } = await resolveAdminPreview(req);
  const isLaunched = nowMs >= launchAtMs;
  const access: AccessView = { launchAtMs, serverNowMs: nowMs, isLaunched, isAdminPreview: isAdmin };

  // Pre-launch, non-admin: teaser only. No protected market data leaves the server.
  if (!isLaunched && !isAdmin) {
    return NextResponse.json({ access, teaser: true });
  }

  const comp = await getActiveCompetition();
  if (!comp) return NextResponse.json({ access, competition: null });

  const competition = await buildCompetitionView(comp, nowMs);
  const myPortfolio = wallet ? await getMyPortfolio(comp, wallet) : null;
  return NextResponse.json({ access, competition, myPortfolio });
}
