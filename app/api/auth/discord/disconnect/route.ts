import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { getProfile, unlinkDiscord } from "@/lib/profile";
import { removeRole, DISCORD_ROLE_IDS, isDiscordBotConfigured } from "@/lib/discord";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST → disconnect the wallet's Discord account (frees the discord_user_id for
 * future linking). Best-effort: strip the managed roles first so a disconnected
 * user does not keep Citizen / Genesis Citizen, then unlink.
 */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "discord_disconnect", 15);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    // Best-effort role cleanup while we still know the Discord user id.
    if (isDiscordBotConfigured) {
      const profile = await getProfile(wallet);
      const discordUserId = profile?.discord_user_id;
      if (discordUserId) {
        await removeRole(discordUserId, DISCORD_ROLE_IDS.citizen);
        await removeRole(discordUserId, DISCORD_ROLE_IDS.genesis);
      }
    }
    await unlinkDiscord(wallet);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "disconnect_failed" }, { status: 500 });
  }
}
