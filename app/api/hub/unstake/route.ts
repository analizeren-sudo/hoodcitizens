import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { unstakeTokens } from "@/lib/hcLedger";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BATCH = 200;

/** POST { tokenIds:number[] } → settles + closes the wallet's positions. */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_unstake", 20);
  if (limited) return limited;
  if (!isAdminConfigured) {
    return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  }
  const wallet = await getSessionWallet(req);
  if (!wallet) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const raw = (body as { tokenIds?: unknown })?.tokenIds;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_BATCH) {
    return NextResponse.json({ error: "invalid_token_ids" }, { status: 400 });
  }
  const tokenIds = raw
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 10_000_000);
  if (tokenIds.length === 0) {
    return NextResponse.json({ error: "invalid_token_ids" }, { status: 400 });
  }
  try {
    const state = await unstakeTokens(wallet, tokenIds);
    return NextResponse.json(state);
  } catch {
    return NextResponse.json({ error: "unstake_failed" }, { status: 502 });
  }
}
