import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { syncDiscordRolesForWallet } from "@/lib/discordRoles";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST → re-sync the authenticated wallet's Discord roles now ("Sync Roles"
 * button). Returns the structured sync result so the UI can show what changed or
 * prompt the user to join the server first.
 */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "discord_sync", 10);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    const result = await syncDiscordRolesForWallet(wallet);
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: "sync_failed" }, { status: 502 });
  }
}
