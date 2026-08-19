import { NextResponse, type NextRequest } from "next/server";
import { reconcileAllDiscordRoles } from "@/lib/discordRoles";
import { isCronAuthorized } from "@/lib/cron";
import { isAdminConfigured } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Reconcile Discord roles for every linked wallet: mirror current ownership
 * (sold/transferred NFTs eventually lose Citizen) and the authoritative Genesis
 * badge state. One failing/throttled member never aborts the rest.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  try {
    const result = await reconcileAllDiscordRoles();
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
