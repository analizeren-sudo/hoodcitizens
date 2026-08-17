import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { completeXAuth } from "@/lib/xOauth";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Redirect back into the Hub Profile tab with a status flag. */
function backToProfile(req: NextRequest, status: string) {
  const url = new URL("/citizens", req.nextUrl.origin);
  url.searchParams.set("tab", "profile");
  url.searchParams.set("x", status);
  return NextResponse.redirect(url);
}

/** GET ?code=&state= → validate state, exchange, link X to the session wallet. */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "x_callback", 15);
  if (limited) return limited;
  if (!isAdminConfigured) return backToProfile(req, "error");

  const wallet = await getSessionWallet(req);
  if (!wallet) return backToProfile(req, "unauthenticated");

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return backToProfile(req, "denied");
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) return backToProfile(req, "error");

  const result = await completeXAuth(wallet, state, code);
  if (!result.ok) {
    const flag = result.code === "linked_to_other_wallet" ? "conflict" : "error";
    return backToProfile(req, flag);
  }
  return backToProfile(req, "connected");
}
