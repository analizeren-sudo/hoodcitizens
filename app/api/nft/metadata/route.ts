import { NextResponse, type NextRequest } from "next/server";
import { fetchTokenMetadata } from "@/lib/chainServer";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
// Metadata is immutable per token — allow CDN/browser caching.
export const revalidate = 3600;

/** GET ?tokenId=123 → { tokenId, name, image } (nulls on failure, never 500s the Hub). */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "nft_metadata", 120);
  if (limited) return limited;
  const raw = req.nextUrl.searchParams.get("tokenId");
  const tokenId = Number(raw);
  if (!Number.isInteger(tokenId) || tokenId < 0 || tokenId > 10_000_000) {
    return NextResponse.json({ error: "invalid_token_id" }, { status: 400 });
  }
  const meta = await fetchTokenMetadata(tokenId);
  return NextResponse.json(meta, {
    headers: {
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
