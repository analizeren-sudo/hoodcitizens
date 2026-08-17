import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { beginXAuth, isXConfigured } from "@/lib/xOauth";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Redirect back into the Hub Profile tab with a status flag (clean UX vs raw JSON). */
function backToProfile(req: NextRequest, status: string) {
  const url = new URL("/citizens", req.nextUrl.origin);
  url.searchParams.set("tab", "profile");
  url.searchParams.set("x", status);
  return NextResponse.redirect(url);
}

/** GET → redirect the authenticated wallet to X's OAuth consent screen. */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "x_start", 15);
  if (limited) return limited;
  // This route is reached by a full-page navigation (the "Connect X" link), so
  // failures redirect back to the profile with a flag instead of rendering JSON.
  if (!isAdminConfigured) return backToProfile(req, "error");
  if (!isXConfigured) return backToProfile(req, "error");

  const wallet = await getSessionWallet(req);
  if (!wallet) return backToProfile(req, "unauthenticated");

  try {
    const url = await beginXAuth(wallet);
    return NextResponse.redirect(url);
  } catch {
    return backToProfile(req, "error");
  }
}
