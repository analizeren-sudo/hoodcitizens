import { NextResponse, type NextRequest } from "next/server";
import { verifyAndCreateSession, SESSION_COOKIE } from "@/lib/hcAuth";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const SIG = /^0x[0-9a-fA-F]+$/;

/** POST { address, message, signature } → sets HttpOnly session cookie. */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "auth_verify", 10);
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
  const { address, message, signature } = (body ?? {}) as {
    address?: string;
    message?: string;
    signature?: string;
  };
  if (
    !address || !ADDR.test(address) ||
    !message || typeof message !== "string" || message.length > 2000 ||
    !signature || !SIG.test(signature)
  ) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const session = await verifyAndCreateSession(
    address,
    message,
    signature as `0x${string}`
  );
  if (!session) {
    return NextResponse.json({ error: "verification_failed" }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true, wallet: session.wallet });
  res.cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: session.expiresAt,
  });
  return res;
}
