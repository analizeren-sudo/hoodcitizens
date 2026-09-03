import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { resolveAdminPreview } from "@/lib/marketsAdmin";
import { getActiveCompetition, enterMarket, startCompetition, marketsLaunchAtMs } from "@/lib/markets";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TICKER_RE = /^[A-Z]{1,8}$/;

/**
 * POST { assets:[3 tickers], conviction } → lock a portfolio.
 *
 * Server-enforced: wallet auth (SIWE session), launch gating (pre-launch, only
 * the admin may enter — as a non-counting TEST entry), and every economic rule
 * (window, exactly 3 unique eligible assets, conviction ∈ picks, one entry per
 * wallet, sufficient balance, atomic 250k debit) inside the hc_market_enter RPC.
 * A failed submission never deducts points; duplicate/concurrent submissions are
 * rejected by the per-wallet lock + unique(competition,wallet).
 */
export async function POST(req: NextRequest) {
  const limited = enforceRateLimit(req, "markets_enter", 12);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });

  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const { isAdmin } = await resolveAdminPreview(req);
  const beforeLaunch = Date.now() < marketsLaunchAtMs();
  if (beforeLaunch && !isAdmin) {
    return NextResponse.json({ error: "market_not_open" }, { status: 403 });
  }
  // Pre-launch admin entries are non-counting TEST entries (no points deducted,
  // excluded from the pool). After launch, everyone (incl. admin) enters for real.
  const isAdminTest = beforeLaunch && isAdmin;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const rawAssets = (body as { assets?: unknown })?.assets;
  const rawConv = (body as { conviction?: unknown })?.conviction;
  if (!Array.isArray(rawAssets) || typeof rawConv !== "string") {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const assets = rawAssets.map((a) => (typeof a === "string" ? a.trim().toUpperCase() : ""));
  const conviction = rawConv.trim().toUpperCase();
  if (assets.length !== 3 || assets.some((a) => !TICKER_RE.test(a)) || !TICKER_RE.test(conviction)) {
    return NextResponse.json({ error: "invalid_selection" }, { status: 400 });
  }

  const comp = await getActiveCompetition();
  if (!comp) return NextResponse.json({ error: "no_competition" }, { status: 404 });

  const result = await enterMarket(wallet, comp, assets, conviction, isAdminTest);
  if (!result.ok) {
    const status =
      result.code === "insufficient_balance"
        ? 402
        : result.code === "already_entered"
          ? 409
          : result.code === "registration_closed" || result.code === "registration_not_open"
            ? 403
            : result.code === "competition_not_found"
              ? 404
              : 400;
    return NextResponse.json({ error: result.code }, { status });
  }

  // If THIS entry filled the lobby (min reached), the RPC has already atomically
  // closed registration (status → 'starting'). Take the shared start snapshot and
  // confirm now, so the competition is live by the time the client refetches.
  // Idempotent + best-effort: any failure leaves the row in 'starting' for the
  // cron fallback to complete — it never fails the (already-committed) entry.
  let started = false;
  if (result.reachedMin) {
    try {
      const s = await startCompetition(comp);
      started = s.started;
    } catch {
      /* cron fallback will complete the start; entry is committed regardless */
    }
  }

  return NextResponse.json({
    ok: true,
    portfolioId: result.portfolioId,
    isAdminTest: result.isAdminTest,
    spendableMicro: result.spendableMicro,
    reachedMin: result.reachedMin,
    validParticipants: result.validParticipants,
    started,
  });
}
