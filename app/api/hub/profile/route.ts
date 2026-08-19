import { NextResponse, type NextRequest } from "next/server";
import { getSessionWallet } from "@/lib/hcAuth";
import { getWalletState } from "@/lib/hcLedger";
import { evaluateWalletGenesis } from "@/lib/genesis";
import { getProfile, ensureProfile, setEmail, getUnlocks } from "@/lib/profile";
import { getLeaderboard } from "@/lib/leaderboard";
import { syncAndListAchievements } from "@/lib/achievements";
import { isAdminConfigured } from "@/lib/supabaseAdmin";
import { enforceRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → the connected wallet's full profile view (identity + summary + rank). */
export async function GET(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_profile", 60);
  if (limited) return limited;
  if (!isAdminConfigured) return NextResponse.json({ error: "server_unconfigured" }, { status: 503 });
  const wallet = await getSessionWallet(req);
  if (!wallet) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  try {
    await ensureProfile(wallet); // an authenticated wallet has a profile identity
    const [state, genesis, profile, board, achievements, unlocks] = await Promise.all([
      getWalletState(wallet),
      evaluateWalletGenesis(wallet),
      getProfile(wallet),
      getLeaderboard(wallet, 1, 0),
      syncAndListAchievements(wallet),
      getUnlocks(wallet),
    ]);
    return NextResponse.json({
      wallet,
      totalMicro: state.totalMicro,
      spendableMicro: state.spendableMicro,
      earnedMicro: state.earnedMicro,
      stakingMicro: state.balanceMicro,
      adjustmentsMicro: state.adjustmentsMicro,
      stakedCount: state.activeCount,
      ownedCount: state.ownedTokenIds.length,
      genesis: { badgeActive: genesis.badgeActive, state: genesis.state },
      rank: board.you?.rank ?? null,
      achievements,
      cosmetics: {
        activeTitle: profile?.active_title ?? null,
        activeFrame: profile?.active_frame ?? null,
        unlockedTitles: unlocks.titles,
        unlockedFrames: unlocks.frames,
        unlockedBadges: unlocks.badges,
      },
      profile: {
        xUserId: profile?.x_user_id ?? null,
        xUsername: profile?.x_username ?? null,
        xAvatarUrl: profile?.x_avatar_url ?? null,
        discordUserId: profile?.discord_user_id ?? null,
        discordUsername: profile?.discord_username ?? null,
        discordLinkedAt: profile?.discord_linked_at ?? null,
        email: profile?.email ?? null,
        emailVerified: Boolean(profile?.email_verified),
      },
    });
  } catch {
    return NextResponse.json({ error: "profile_unavailable" }, { status: 502 });
  }
}

/** PATCH { email } → set/clear the optional unverified email. */
export async function PATCH(req: NextRequest) {
  const limited = enforceRateLimit(req, "hub_profile_write", 20);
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
  const email = (body as { email?: unknown })?.email;
  if (typeof email !== "string" || email.length > 320) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }
  const res = await setEmail(wallet, email);
  if (!res.ok) return NextResponse.json({ error: res.code }, { status: 400 });
  return NextResponse.json({ ok: true, email: res.email });
}
