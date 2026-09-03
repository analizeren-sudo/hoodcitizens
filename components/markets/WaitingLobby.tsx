"use client";

import { Users, Lock, Loader2 } from "lucide-react";
import { lobbySlots } from "@/lib/marketsScoring";
import type { PoolView } from "@/lib/marketsTypes";

/**
 * WAITING LOBBY — shown while a competition is filling. The competition is NEVER
 * cancelled for low turnout; it waits here indefinitely until the minimum number
 * of Citizens join, then starts automatically. Every number comes from the
 * server-derived pool (real locked entries) — nothing here is hardcoded. The slot
 * grid renders exactly `pool.minParticipants` slots (configurable), not a literal
 * ten. Black / neon-green Hood Markets language.
 */
export default function WaitingLobby({
  pool,
  hasEntered,
  starting,
}: {
  pool: PoolView;
  hasEntered: boolean;
  /** Lobby full — the start snapshot is being taken (transient). */
  starting?: boolean;
}) {
  const { total, filled, remaining } = lobbySlots(pool.participants, pool.minParticipants);
  const pctToStart = Math.round(pool.minProgress * 100);

  return (
    <div className="card-hood mt-10 overflow-hidden p-6 md:p-8">
      {/* status */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 rounded-full border border-hood-green/40 bg-hood-green/[0.06] px-4 py-1.5 text-xs font-bold uppercase tracking-[0.22em] text-hood-green">
          <span className={`h-1.5 w-1.5 rounded-full bg-hood-green ${starting ? "" : "animate-pulse"}`} />
          {starting ? "Lobby Full — Starting" : "Waiting for Players"}
        </span>
        <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-muted">
          <Users className="h-4 w-4" />
          {pool.participants.toLocaleString("en-US")} / {total.toLocaleString("en-US")} Players
        </span>
      </div>

      {/* headline count */}
      <div className="mt-6">
        <div className="font-display text-5xl font-bold tracking-tight text-white tabular-nums sm:text-6xl">
          {pool.participants}
          <span className="text-hood-green/70"> / {total}</span>
        </div>
        <p className="mt-2 text-sm font-semibold uppercase tracking-[0.18em] text-hood-green">
          {starting
            ? "The competition is starting now…"
            : remaining <= 0
              ? "Lobby full — starting the competition…"
              : `${remaining} more Citizen${remaining === 1 ? "" : "s"} needed to start`}
        </p>
      </div>

      {/* slot grid — exactly `total` slots, driven by config */}
      <div className="mt-6 flex flex-wrap gap-2.5">
        {Array.from({ length: total }).map((_, i) => {
          const isFilled = i < filled;
          return (
            <span
              key={i}
              aria-label={isFilled ? "Player joined" : "Open slot"}
              className={`flex h-11 w-11 items-center justify-center rounded-xl border text-[11px] font-bold tabular-nums transition-colors ${
                isFilled
                  ? "border-hood-green bg-hood-green/[0.12] text-hood-green shadow-[0_0_20px_-8px_rgba(200,255,0,0.7)]"
                  : "border-dashed border-white/15 bg-white/[0.02] text-muted/50"
              }`}
            >
              {isFilled ? <Users className="h-4 w-4" /> : i + 1}
            </span>
          );
        })}
      </div>

      {/* progress bar */}
      <div className="mt-6">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-widest text-muted">
          <span>Lobby progress</span>
          <span className="tabular-nums">{pctToStart}%</span>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className="h-full rounded-full bg-hood-green transition-all duration-500"
            style={{ width: `${Math.min(100, pctToStart)}%` }}
          />
        </div>
      </div>

      {/* supporting copy */}
      <p className="mt-5 text-sm leading-relaxed text-muted">
        Competition starts automatically when {total} Citizens join. No entries are ever refunded for
        low turnout — the lobby simply waits until it fills.
      </p>

      {hasEntered && (
        <div className="mt-5 flex items-start gap-3 rounded-xl border border-hood-green/40 bg-hood-green/[0.05] px-4 py-3">
          {starting ? (
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-hood-green" />
          ) : (
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-hood-green" />
          )}
          <p className="text-sm leading-relaxed text-white/90">
            Your entry is locked in. The competition will begin automatically once the lobby reaches{" "}
            {total} players.
          </p>
        </div>
      )}
    </div>
  );
}
