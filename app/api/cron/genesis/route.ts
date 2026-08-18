import { NextResponse, type NextRequest } from "next/server";
import { reconcileAllGenesis } from "@/lib/genesis";
import { isCronAuthorized } from "@/lib/cron";
import { isAdminConfigured } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Global Genesis reconciliation (fresh, authoritative). Locks in / marks
 * ineligible at the recovery boundary and permanently revokes members who no
 * longer hold ANY Genesis NFT from the frozen cohort. One ownerOf multicall over
 * the whole 489-token cohort.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  try {
    const result = await reconcileAllGenesis();
    return NextResponse.json({ ok: true, ...result });
  } catch {
    return NextResponse.json({ ok: false, error: "reconcile_failed" }, { status: 502 });
  }
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}
