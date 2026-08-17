import { NextResponse, type NextRequest } from "next/server";
import { createNonceChallenge } from "@/lib/hcAuth";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** POST { address } → { message } to sign. */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "auth_nonce", 10);
  if (limited) return limited;
  if (!isAdminConfigured) {
    return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const address = (body as { address?: string })?.address?.trim();
  if (!address || !ADDR.test(address)) {
    return NextResponse.json({ error: "invalid_address" }, { status: 400 });
  }
  try {
    const { message } = await createNonceChallenge(address);
    return NextResponse.json({ message });
  } catch {
    return NextResponse.json({ error: "nonce_failed" }, { status: 500 });
  }
}
