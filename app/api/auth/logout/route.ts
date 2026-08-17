import { NextResponse, type NextRequest } from "next/server";
import { destroySession, SESSION_COOKIE } from "@/lib/hcAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST → destroy session + clear cookie. */
export async function POST(req: NextRequest) {
  try {
    await destroySession(req);
  } catch {
    // best-effort; clear the cookie regardless
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
