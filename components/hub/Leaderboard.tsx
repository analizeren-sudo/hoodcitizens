"use client";

/**
 * Leaderboard tab. Reads the latest completed 24h snapshot (never scans chain).
 * A single permanent ALL-TIME leaderboard ranked by LIFETIME HC EARNED. Store
 * spending never lowers a wallet's position. Shows rank, X identity or shortened
 * wallet, lifetime HC, staked count, Genesis badge, and highlights the connected
 * wallet's own row + "Your rank".
 */
import { useEffect, useState } from "react";
import { Loader2, Trophy, AlertTriangle } from "lucide-react";
import { shortAddress } from "@/lib/chain";
import { formatWholeHc } from "@/lib/points";
import { fetchLeaderboard, type LeaderboardPage, type LeaderboardEntry } from "@/lib/hubClient";
import GenesisBadge from "./GenesisBadge";

function timeAgo(iso: string | null): string {
  if (!iso) return "—";
  const diff = Date.now() - Date.parse(iso);
  const h = Math.floor(diff / 3_600_000);
  if (h < 1) return "just now";
  if (h === 1) return "1 hour ago";
  if (h < 24) return `${h} hours ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

export default function Leaderboard({ wallet }: { wallet?: string }) {
  const [page, setPage] = useState<LeaderboardPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchLeaderboard(100, 0)
      .then((p) => active && (setPage(p), setError(null)))
      .catch(() => active && setError("Could not load the leaderboard."))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  const you = page?.you ?? null;
  const meLc = wallet?.toLowerCase() ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-bold uppercase tracking-tight sm:text-4xl">Leaderboard</h2>
          <p className="mt-1 text-sm text-muted">
            Ranked by lifetime HC earned · updated every 24h
            {page?.computedAt ? ` · last updated ${timeAgo(page.computedAt)}` : ""}
          </p>
        </div>
        {you && (
          <div className="rounded-xl border border-hood-green/40 bg-hood-green/[0.06] px-4 py-2.5 text-right">
            <div className="text-[10px] uppercase tracking-[0.24em] text-muted">Your rank</div>
            <div className="font-display text-xl font-bold text-hood-green tabular-nums">#{you.rank}</div>
          </div>
        )}
      </div>

      {error && (
        <p className="mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}

      {loading ? (
        <div className="mt-10 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
        </div>
      ) : !page || page.entries.length === 0 ? (
        <div className="card-hood mt-6 p-10 text-center">
          <Trophy className="mx-auto h-8 w-8 text-white/20" />
          <p className="mt-3 font-display text-lg font-semibold text-white">No leaderboard yet</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
            The first 24h snapshot has not been published yet. Stake your Citizens to start earning your rank.
          </p>
        </div>
      ) : (
        <div className="mt-6 overflow-hidden rounded-2xl border border-white/[0.06]">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/[0.06] text-left text-[10px] uppercase tracking-[0.2em] text-muted">
                <th className="px-4 py-3 font-medium">Rank</th>
                <th className="px-4 py-3 font-medium">Citizen</th>
                <th className="hidden px-4 py-3 text-right font-medium sm:table-cell">Staked</th>
                <th className="px-4 py-3 text-right font-medium">Lifetime HC</th>
              </tr>
            </thead>
            <tbody>
              {page.entries.map((e) => (
                <Row key={e.wallet} entry={e} isMe={meLc === e.wallet.toLowerCase()} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Row({ entry, isMe }: { entry: LeaderboardEntry; isMe: boolean }) {
  return (
    <tr className={`border-b border-white/[0.04] last:border-0 ${isMe ? "bg-hood-green/[0.05]" : ""}`}>
      <td className="px-4 py-3 font-display font-bold tabular-nums text-white">#{entry.rank}</td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`font-medium ${isMe ? "text-hood-green" : "text-white"}`}>
            {entry.xUsername ? `@${entry.xUsername}` : shortAddress(entry.wallet)}
          </span>
          {isMe && <span className="text-[10px] uppercase tracking-widest text-hood-green/70">You</span>}
          <GenesisBadge active={entry.isGenesis} size="sm" />
        </div>
      </td>
      <td className="hidden px-4 py-3 text-right tabular-nums text-muted sm:table-cell">{entry.stakedCount}</td>
      <td className="px-4 py-3 text-right font-semibold tabular-nums text-hood-green">
        {formatWholeHc(BigInt(entry.pointsMicro))}
      </td>
    </tr>
  );
}
