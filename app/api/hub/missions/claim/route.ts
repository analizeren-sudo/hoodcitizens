import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { claimMission, listMissionsForWallet } from "@/lib/missions";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEY_RE = /^[a-z0-9_]{1,64}$/;

/** POST { key } → re-verifies eligibility server-side, then claims atomically. */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_mission_claim", 20);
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
  const key = (body as { key?: unknown })?.key;
  if (typeof key !== "string" || !KEY_RE.test(key)) {
    return NextResponse.json({ error: "invalid_mission" }, { status: 400 });
  }

  const result = await claimMission(wallet, key);
  if (!result.ok) {
    // on_cooldown / already_claimed → 409 (conflict); not_eligible → 403; else 400.
    const status =
      result.code === "already_claimed" || result.code === "on_cooldown"
        ? 409
        : result.code === "not_eligible"
          ? 403
          : 400;
    // Refresh so the client can render the live cooldown countdown immediately.
    const missions = await listMissionsForWallet(wallet).catch(() => undefined);
    return NextResponse.json(
      { error: result.code, nextClaimAt: result.nextClaimAt ?? null, missions },
      { status }
    );
  }
  // Return the refreshed mission list so the client updates without a reload.
  const missions = await listMissionsForWallet(wallet);
  return NextResponse.json({
    ok: true,
    rewardMicro: result.rewardMicro,
    nextClaimAt: result.nextClaimAt,
    missions,
  });
}
