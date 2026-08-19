import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { setActiveCosmetic } from "@/lib/profile";
import { isKnownCosmetic } from "@/lib/cosmetics";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { type: "title"|"frame", id: string } → set the wallet's active cosmetic
 * (empty id clears it). The id must be a KNOWN catalogued cosmetic AND actually
 * unlocked by this wallet (re-validated in the RPC). The client can neither
 * activate an unowned cosmetic nor inject arbitrary text — only predefined ids.
 */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_cosmetics", 30);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const { type, id } = (body ?? {}) as { type?: unknown; id?: unknown };
  if (type !== "title" && type !== "frame") {
    return NextResponse.json({ error: "invalid_type" }, { status: 400 });
  }
  const cosmeticId = typeof id === "string" ? id.trim() : "";
  // Empty clears; otherwise it must be a known catalogued id (server-validated).
  if (cosmeticId !== "" && !isKnownCosmetic(type, cosmeticId)) {
    return NextResponse.json({ error: "unknown_cosmetic" }, { status: 400 });
  }

  const res = await setActiveCosmetic(wallet, type, cosmeticId);
  if (!res.ok) {
    const status = res.code === "not_unlocked" ? 403 : 400;
    return NextResponse.json({ error: res.code }, { status });
  }
  return NextResponse.json({ ok: true, type, id: cosmeticId || null });
}
