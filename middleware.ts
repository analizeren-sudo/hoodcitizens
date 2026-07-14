import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Canonical-domain redirect: the bare apex (hoodcitizens.xyz) → www, preserving
 * path + query with a permanent 308.
 *
 * This only fires for the exact production apex host. It never touches
 * localhost or Vercel preview domains. If the hosting platform already performs
 * the apex→www redirect at the edge, requests arrive as www and this is a
 * harmless no-op (it never sees the apex host).
 */
export function middleware(req: NextRequest) {
  const host = req.headers.get("host");
  if (host === "hoodcitizens.xyz") {
    const url = req.nextUrl.clone();
    url.protocol = "https:";
    url.host = "www.hoodcitizens.xyz";
    url.port = "";
    return NextResponse.redirect(url, 308);
  }
  return NextResponse.next();
}

export const config = {
  // Skip Next internals and static asset requests.
  matcher: ["/((?!_next/|.*\\..*).*)"],
};
