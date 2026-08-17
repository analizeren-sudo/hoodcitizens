import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { evaluateWalletGenesis, getGenesisConfig } from "@/lib/genesis";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → the connected wallet's Genesis status + recovery-window timing.
 * Read path: reuses the cached ownership sweep and can qualify / lock-active,
 * but never performs a permanent downgrade (that requires the fresh cron check).
 * Window deadline is server-derived (never trust browser time for authorization).
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_genesis", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  try {
    const cfg = await getGenesisConfig();
    const status = await evaluateWalletGenesis(wallet, { cfg });
    return NextResponse.json({
      phase: status.phase,
      badgeActive: status.badgeActive,
      state: status.state,
      isOriginalMinter: status.isOriginalMinter,
      windowStartedAt: cfg.startedAtMs ? new Date(cfg.startedAtMs).toISOString() : null,
      windowEndsAt: cfg.endsAtMs ? new Date(cfg.endsAtMs).toISOString() : null,
      serverTimeMs: Date.now(),
    });
  } catch {
    return NextResponse.json({ error: "genesis_unavailable" }, { status: 502 });
  }
}
