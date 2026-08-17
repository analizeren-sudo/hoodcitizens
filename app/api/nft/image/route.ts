import { NextResponse, type NextRequest } from "next/server";
import { fetchTokenImageResponse } from "@/lib/chainServer";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
// Image bytes are immutable per token — allow CDN/browser caching.
export const revalidate = 3600;

/**
 * GET ?tokenId=123 → the token's image bytes, proxied through our own origin.
 * The server (unrestricted network) fetches from IPFS with gateway fallback so
 * the browser loads the image from THIS domain and never has to reach a public
 * IPFS gateway (which are region-blocked/throttled for some users). 404 on
 * failure so the card's onError fallback (#tokenId) kicks in — never a 500.
 */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "nft_image", 240);
  if (limited) return limited;
  const raw = req.nextUrl.searchParams.get("tokenId");
  const tokenId = Number(raw);
  if (!Number.isInteger(tokenId) || tokenId < 0 || tokenId > 10_000_000) {
    return NextResponse.json({ error: "invalid_token_id" }, { status: 400 });
  }

  const res = await fetchTokenImageResponse(tokenId);
  if (!res || !res.body) {
    return NextResponse.json({ error: "image_unavailable" }, { status: 404 });
  }

  const contentType = res.headers.get("content-type") ?? "image/png";
  return new NextResponse(res.body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}
