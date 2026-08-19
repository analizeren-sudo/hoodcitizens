/**
 * Server-only leaderboard: 24h snapshot builder + reader.
 *
 * A SINGLE permanent ALL-TIME leaderboard ranked by LIFETIME HC EARNED (live
 * staking micro READ-ONLY + earning ledger adjustments). Store purchases are
 * debits and are excluded from the earned score, so spending never lowers rank.
 *
 * Build (cron): acquire the DB build lock, compute each participant's lifetime
 * earned, rank with the pure tie-break rules, attach X username + active Genesis,
 * write entries, mark the snapshot complete. A failure leaves the previous
 * complete snapshot live.
 *
 * Read (frontend): the latest COMPLETE snapshot, paginated, plus the connected
 * wallet's own rank.
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";
import { getStakingLeaderboardRows } from "./hcLedger";
import { evaluateWalletGenesis } from "./genesis";
import { isEarningAdjustment } from "./earnedScore";
import { combineTotalMicro, rankEntries, type RankInput } from "./leaderboardRank";

export type BuildResult = { ok: boolean; code?: string; snapshotId?: string; totalRanked?: number };

/**
 * Build a fresh leaderboard snapshot. Concurrency-safe via hc_leaderboard_begin
 * (returns acquired=false if another build holds the lock).
 */
export async function buildLeaderboardSnapshot(): Promise<BuildResult> {
  const sb = supabaseAdmin();
  const nowIso = new Date().toISOString();

  const { data: begun } = await sb.rpc("hc_leaderboard_begin", { p_now: nowIso, p_lock_seconds: 900 });
  const lock = begun as { acquired: boolean; snapshot_id?: string; holder?: string } | null;
  if (!lock?.acquired || !lock.snapshot_id || !lock.holder) {
    return { ok: false, code: "locked" };
  }
  const snapshotId = lock.snapshot_id;
  const holder = lock.holder;

  try {
    // 1) staking totals (read-only) for every participant
    const stakingRows = await getStakingLeaderboardRows();

    // 2) point adjustments per wallet. LIFETIME EARNED counts EARNING rows only
    //    (excludes STORE_PURCHASE debits) so spending never lowers rank.
    const { data: adj } = await sb
      .from("hc_points_adjustments")
      .select("wallet, amount_micro, tx_type");
    const earnedAdjByWallet = new Map<string, bigint>();
    for (const a of (adj ?? []) as { wallet: string; amount_micro: string; tx_type: string | null }[]) {
      const amt = BigInt(a.amount_micro || "0");
      if (isEarningAdjustment({ amountMicro: amt, txType: a.tx_type ?? "ADMIN_ADJUSTMENT" })) {
        earnedAdjByWallet.set(a.wallet, (earnedAdjByWallet.get(a.wallet) ?? 0n) + amt);
      }
    }

    // Union of all wallets that have any points (staking or earning adjustments).
    const wallets = new Set<string>();
    for (const r of stakingRows) wallets.add(r.wallet);
    for (const w of earnedAdjByWallet.keys()) wallets.add(w);

    const stakingByWallet = new Map(stakingRows.map((r) => [r.wallet, r]));

    // 3) build rank inputs. LIFETIME points = staking + earning adjustments.
    const rankInputs: RankInput[] = [];
    for (const wallet of wallets) {
      const s = stakingByWallet.get(wallet);
      const stakingMicro = s?.stakingMicro ?? "0";
      const earnedAdjMicro = (earnedAdjByWallet.get(wallet) ?? 0n).toString();
      const pointsMicro = combineTotalMicro(stakingMicro, earnedAdjMicro);

      if (BigInt(pointsMicro) <= 0n) continue; // skip zero-point wallets
      rankInputs.push({
        wallet,
        pointsMicro,
        stakedCount: s?.stakedCount ?? 0,
        firstStakedAtMs: s?.firstStakedAtMs ?? null,
      });
    }

    const ranked = rankEntries(rankInputs);

    // 4) attach X username + active Genesis per ranked wallet
    const walletList = ranked.map((r) => r.wallet);
    const xByWallet = new Map<string, string | null>();
    if (walletList.length > 0) {
      const { data: profs } = await sb
        .from("hc_profiles")
        .select("wallet, x_username")
        .in("wallet", walletList);
      for (const p of (profs ?? []) as { wallet: string; x_username: string | null }[]) {
        xByWallet.set(p.wallet, p.x_username);
      }
    }

    const entries = [];
    for (const r of ranked) {
      // Genesis badge = currently-active status (read path; never mutates here).
      let isGenesis = false;
      try {
        const g = await evaluateWalletGenesis(r.wallet);
        isGenesis = g.badgeActive;
      } catch {
        isGenesis = false;
      }
      entries.push({
        rank: r.rank,
        wallet: r.wallet,
        points_micro: r.pointsMicro,
        staked_count: r.stakedCount,
        is_genesis: isGenesis,
        x_username: xByWallet.get(r.wallet) ?? null,
        first_staked_at: r.firstStakedAtMs ? new Date(r.firstStakedAtMs).toISOString() : null,
      });
    }

    // 5) write entries (chunked) then mark complete
    const CHUNK = 500;
    for (let i = 0; i < entries.length; i += CHUNK) {
      const page = entries.slice(i, i + CHUNK);
      const { data: w, error } = await sb.rpc("hc_leaderboard_write_entries", {
        p_snapshot_id: snapshotId,
        p_entries: page,
      });
      if (error || !(w as { success?: boolean })?.success) throw new Error("write_failed");
    }

    await sb.rpc("hc_leaderboard_complete", {
      p_snapshot_id: snapshotId,
      p_holder: holder,
      p_total: entries.length,
      p_now: new Date().toISOString(),
    });
    return { ok: true, snapshotId, totalRanked: entries.length };
  } catch {
    await sb.rpc("hc_leaderboard_fail", { p_snapshot_id: snapshotId, p_holder: holder });
    return { ok: false, code: "build_failed", snapshotId };
  }
}

export type LeaderboardEntry = {
  rank: number;
  wallet: string;
  pointsMicro: string;
  stakedCount: number;
  isGenesis: boolean;
  xUsername: string | null;
};

export type LeaderboardPage = {
  snapshotId: string | null;
  computedAt: string | null;
  totalRanked: number;
  entries: LeaderboardEntry[];
  you: LeaderboardEntry | null;
};

async function latestCompleteSnapshot() {
  const { data } = await supabaseAdmin()
    .from("hc_leaderboard_snapshots")
    .select("id, computed_at, total_ranked")
    .eq("status", "complete")
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { id: string; computed_at: string; total_ranked: number } | null) ?? null;
}

type EntryRow = {
  rank: number;
  wallet: string;
  points_micro: string;
  staked_count: number;
  is_genesis: boolean;
  x_username: string | null;
};

function mapEntry(e: EntryRow): LeaderboardEntry {
  return {
    rank: e.rank ?? 0,
    wallet: e.wallet,
    pointsMicro: e.points_micro,
    stakedCount: e.staked_count,
    isGenesis: e.is_genesis,
    xUsername: e.x_username,
  };
}

const ENTRY_COLS = "rank, wallet, points_micro, staked_count, is_genesis, x_username";

/**
 * Read the latest complete leaderboard: top `limit` ranked by lifetime earned +
 * the connected wallet's own row.
 */
export async function getLeaderboard(
  viewerWallet: string | null,
  limit = 100,
  offset = 0
): Promise<LeaderboardPage> {
  const snap = await latestCompleteSnapshot();
  const base = { snapshotId: null, computedAt: null, totalRanked: 0, entries: [], you: null };
  if (!snap) return base as LeaderboardPage;

  const cappedLimit = Math.min(Math.max(limit, 1), 200);
  const sb = supabaseAdmin();

  const { data: rows } = await sb
    .from("hc_leaderboard_entries")
    .select(ENTRY_COLS)
    .eq("snapshot_id", snap.id)
    .order("rank", { ascending: true })
    .range(offset, offset + cappedLimit - 1);

  let you: LeaderboardEntry | null = null;
  if (viewerWallet) {
    const w = getAddress(viewerWallet).toLowerCase();
    const { data: mine } = await sb
      .from("hc_leaderboard_entries")
      .select(ENTRY_COLS)
      .eq("snapshot_id", snap.id)
      .eq("wallet", w)
      .maybeSingle();
    const row = mine as EntryRow | null;
    if (row) you = mapEntry(row);
  }

  return {
    snapshotId: snap.id,
    computedAt: snap.computed_at,
    totalRanked: snap.total_ranked,
    entries: ((rows ?? []) as EntryRow[]).map(mapEntry),
    you,
  };
}

/** Admin monitoring: last snapshot summary. */
export async function leaderboardStatus(): Promise<{
  lastComplete: string | null;
  totalRanked: number;
  lastStatus: string | null;
}> {
  const sb = supabaseAdmin();
  const [complete, latest] = await Promise.all([
    latestCompleteSnapshot(),
    sb.from("hc_leaderboard_snapshots").select("status").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    lastComplete: complete?.computed_at ?? null,
    totalRanked: complete?.total_ranked ?? 0,
    lastStatus: (latest.data as { status: string } | null)?.status ?? null,
  };
}
