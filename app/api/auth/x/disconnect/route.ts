import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { unlinkX } from "@/lib/profile";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST → disconnect the wallet's X account (frees the x_user_id for future linking). */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "x_disconnect", 15);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    await unlinkX(wallet);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "disconnect_failed" }, { status: 500 });
  }
}
