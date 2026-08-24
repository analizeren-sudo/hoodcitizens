import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/adminAuth";
import { activeGenesisWallets, getGenesisConfig } from "@/lib/genesis";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → the currently-eligible Genesis wallets for the GTD FREE MINT allowlist
 * (admin bearer required). Reads authoritative membership state via the service
 * role (the HC tables are RLS-denied to anon/authenticated). Read-only: it never
 * mutates Genesis data, never touches the WL campaign table, and never merges
 * the two groups. The Genesis cohort itself is untouched.
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "admin_genesis_export", 30);
  if (limited) return limited;
  if (!isAdminConfigured) {
    return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  }

  const adminId = await requireAdmin(req);
  if (!adminId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const [wallets, cfg] = await Promise.all([
      activeGenesisWallets(),
      getGenesisConfig(),
    ]);
    return NextResponse.json({
      wallets,
      count: wallets.length,
      finalized: cfg.finalized,
      cohortCount: cfg.count,
    });
  } catch {
    return NextResponse.json({ error: "export_unavailable" }, { status: 502 });
  }
}
