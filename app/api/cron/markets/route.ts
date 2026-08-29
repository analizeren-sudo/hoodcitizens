import { NextResponse, type NextRequest } from "next/server";
import { isCronAuthorized } from "@/lib/cron";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { tickCompetitions } from "@/lib/markets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Cron tick for Hood Markets: takes the shared start price snapshot + confirms
 * or cancels at registration close, finalizes + distributes rewards after the end
 * instant, and refunds cancelled competitions. Every transition is atomic and
 * idempotent server-side, so a missed/duplicated run cannot double-spend, double-
 * burn, double-reward or double-refund. Bearer CRON_SECRET required.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const result = await tickCompetitions();
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}
