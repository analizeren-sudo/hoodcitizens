import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { completeDiscordAuth } from "@/lib/discordOauth";
import { syncDiscordRolesForWallet } from "@/lib/discordRoles";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Redirect back into the Hub Profile tab with a status flag. */
function backToProfile(req: NextRequest, status: string) {
  const url = new URL("/citizens", req.nextUrl.origin);
  url.searchParams.set("tab", "profile");
  url.searchParams.set("discord", status);
  return NextResponse.redirect(url);
}

/** GET ?code=&state= → validate state, exchange, link Discord, then sync roles. */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "discord_callback", 15);
  if (limited) return limited;
  if (!isAdminConfigured) return backToProfile(req, "error");

  const wallet = await getSessionWallet(req);
  if (!wallet) return backToProfile(req, "unauthenticated");

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return backToProfile(req, "denied");
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) return backToProfile(req, "error");

  const result = await completeDiscordAuth(wallet, state, code);
  if (!result.ok) {
    const flag = result.code === "linked_to_other_wallet" ? "conflict" : "error";
    return backToProfile(req, flag);
  }

  // Linked successfully — immediately attempt role sync. Only a CONFIRMED
  // not-in-guild (Discord 404) tells the user to join; a transient check failure
  // must not, since the link is saved and Sync Roles will retry.
  try {
    const sync = await syncDiscordRolesForWallet(wallet);
    if (sync.status === "not_in_guild") return backToProfile(req, "not_in_guild");
    if (sync.status === "check_failed") return backToProfile(req, "linked");
    return backToProfile(req, "connected");
  } catch {
    // Link is saved; roles can be synced later from the profile.
    return backToProfile(req, "linked");
  }
}
