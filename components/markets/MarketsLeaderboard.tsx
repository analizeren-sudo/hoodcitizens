"use client";

import { useCallback, useEffect, useState } from "react";
import { Trophy, Loader2 } from "lucide-react";
import { fetchLeaderboard } from "@/lib/marketsClient";
import { formatHcFromMicro } from "@/lib/marketsConfig";
import type { LeaderboardView, LeaderboardRow } from "@/lib/marketsTypes";

function pct(n: number): string {
  const s = n >= 0 ? "+" : "";
  return `${s}${n.toFixed(2)}%`;
}

/**
 * Public leaderboard. Viewable without a wallet; the connected viewer is
 * highlighted and pinned in "YOUR RANK". Selections stay hidden until
 * registration closes (server returns available:false during registration).
 */
export default function MarketsLeaderboard({ refreshKey, live }: { refreshKey: number; live: boolean }) {
  const [view, setView] = useState<LeaderboardView | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const v = await fetchLeaderboard();
      setView(v);
    } catch {
      /* keep last good view */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Poll while the board is live so returns update without a refresh.
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(id);
  }, [live, load]);

  return (
    <section className="mt-16">
      <div className="flex items-center gap-3">
        <Trophy className="h-6 w-6 text-hood-green" />
        <h2 className="font-display text-2xl font-bold uppercase tracking-tight sm:text-3xl">Leaderboard</h2>
      </div>

      {loading && !view ? (
        <div className="card-hood mt-6 flex items-center justify-center p-10 text-muted">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : !view || !view.available ? (
        <div className="card-hood mt-6 p-8 text-center">
          <p className="font-display text-base font-semibold text-white">Waiting for competition to start…</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
            {view && view.participants > 0
              ? `${view.participants} portfolio${view.participants === 1 ? "" : "s"} locked in so far. `
              : ""}
            Portfolio selections stay hidden until the lobby fills. The leaderboard will go live
            automatically when the {view?.minParticipants ?? 10}th player joins.
          </p>
        </div>
      ) : (
        <>
          {view.you && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hood-green/40 bg-hood-green/[0.05] px-5 py-4">
              <span className="font-display text-lg font-bold uppercase tracking-tight text-hood-green">
                Your Rank: #{view.you.rank}
              </span>
              <span className="text-sm text-muted">
                Score <span className="font-semibold text-white tabular-nums">{pct(view.you.scorePct)}</span>
                {BigInt(view.you.rewardMicro || "0") > 0n && (
                  <>
                    {" · "}
                    {view.rewardsFinal ? "Won " : "Projected "}
                    <span className="font-semibold text-hood-green tabular-nums">
                      {formatHcFromMicro(view.you.rewardMicro)} HC
                    </span>
                  </>
                )}
              </span>
            </div>
          )}

          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-y-2 text-left">
              <thead>
                <tr className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">
                  <th className="px-4 py-2">Rank</th>
                  <th className="px-4 py-2">Citizen</th>
                  <th className="px-4 py-2 text-right">Portfolio Return</th>
                  <th className="px-4 py-2 text-center">Conviction</th>
                  <th className="px-4 py-2 text-right">Score</th>
                  <th className="px-4 py-2 text-right">{view.rewardsFinal ? "Reward" : "Projected Reward"}</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => (
                  <Row key={r.rank} r={r} rewardsFinal={view.rewardsFinal} />
                ))}
              </tbody>
            </table>
          </div>

          {view.rewardsFinal && (
            <p className="mt-4 text-center text-xs font-semibold uppercase tracking-widest text-hood-green">
              Rewards Distributed
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Row({ r, rewardsFinal }: { r: LeaderboardRow; rewardsFinal: boolean }) {
  const [open, setOpen] = useState(false);
  const top3 = r.rank <= 3;
  const reward = BigInt(r.rewardMicro || "0");
  const hasBreakdown = r.breakdown.length > 0;
  const rowTone = r.isYou
    ? "bg-hood-green/[0.06] [&>td]:border-hood-green/40"
    : "bg-white/[0.02] [&>td]:border-white/[0.06]";
  return (
    <>
      <tr
        className={`text-sm ${rowTone} ${hasBreakdown ? "cursor-pointer" : ""}`}
        onClick={hasBreakdown ? () => setOpen((o) => !o) : undefined}
      >
        <td className="rounded-l-xl border-y border-l px-4 py-3">
          <span
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full font-display text-xs font-bold ${
              top3 ? "bg-hood-green text-black" : "border border-white/15 text-white"
            }`}
          >
            {r.rank}
          </span>
        </td>
        <td className="border-y px-4 py-3 font-medium text-white">
          {hasBreakdown && <span className="mr-2 text-hood-green">{open ? "▾" : "▸"}</span>}
          {r.citizen}
          {r.isYou && <span className="ml-2 text-[10px] font-bold uppercase tracking-widest text-hood-green">You</span>}
        </td>
        <td className={`border-y px-4 py-3 text-right tabular-nums ${r.portfolioReturnPct >= 0 ? "text-hood-green" : "text-red-300"}`}>
          {pct(r.portfolioReturnPct)}
        </td>
        <td className="border-y px-4 py-3 text-center font-semibold text-white">{r.convictionTicker}</td>
        <td className={`border-y px-4 py-3 text-right font-semibold tabular-nums ${r.scorePct >= 0 ? "text-white" : "text-red-300"}`}>
          {pct(r.scorePct)}
        </td>
        <td className="rounded-r-xl border-y border-r px-4 py-3 text-right tabular-nums">
          {reward > 0n ? (
            <span className="font-semibold text-hood-green">{formatHcFromMicro(r.rewardMicro)} HC</span>
          ) : (
            <span className="text-muted">{rewardsFinal ? "—" : "—"}</span>
          )}
        </td>
      </tr>
      {open && hasBreakdown && (
        <tr className={rowTone}>
          <td colSpan={6} className="rounded-b-xl border-x border-b px-4 py-3">
            <div className="grid gap-2 sm:grid-cols-3">
              {r.breakdown.map((a) => (
                <div key={a.ticker} className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-bold text-white">
                      {a.ticker}
                      {a.isConviction && <span className="ml-1 text-[9px] font-bold uppercase tracking-widest text-hood-green">2X</span>}
                    </span>
                    <span className="text-[11px] tabular-nums text-white">{a.priceDisplay ? `$${a.priceDisplay}` : "—"}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums">
                    <span className="text-muted">
                      Since start{" "}
                      <span className={a.sinceStartPct == null ? "text-muted" : a.sinceStartPct >= 0 ? "text-hood-green" : "text-red-300"}>
                        {a.sinceStartPct == null ? "—" : pct(a.sinceStartPct)}
                      </span>
                    </span>
                    <span className="text-muted">
                      24h{" "}
                      <span className={a.change24hPct == null ? "text-muted" : a.change24hPct >= 0 ? "text-hood-green" : "text-red-300"}>
                        {a.change24hPct == null ? "—" : pct(a.change24hPct)}
                      </span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
