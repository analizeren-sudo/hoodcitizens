import { NextResponse, type NextRequest } from "next/server";
import { buildLeaderboardSnapshot } from "@/lib/leaderboard";
import { isCronAuthorized } from "@/lib/cron";
import { isAdminConfigured } from "@/lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function run(req: NextRequest) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const result = await buildLeaderboardSnapshot();
  // A locked/failed build returns 200 with details — the previous snapshot stays live.
  return NextResponse.json(result);
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}
