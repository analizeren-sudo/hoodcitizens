"use client";

/**
 * Genesis Recovery Window banner. Shown ONLY while the server reports the
 * recovery phase is open; it disappears once the window closes (no permanent
 * warning banner). The deadline is server-derived — the countdown is anchored to
 * the server clock, never browser-local time, so it can't be gamed by the client.
 */
import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import type { GenesisStatus } from "@/lib/hubClient";

function fmt(ms: number): string {
  if (ms <= 0) return "00H 00M 00S";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}H ${pad(m)}M ${pad(sec)}S`;
}

export default function RecoveryBanner({
  status,
  anchorMs,
}: {
  status: GenesisStatus | null;
  anchorMs: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!status || status.phase !== "recovery" || !status.windowEndsAt) return null;

  // Estimate server-now = server time at fetch + client elapsed since fetch.
  const serverNow = status.serverTimeMs + (now - anchorMs);
  const endsAt = Date.parse(status.windowEndsAt ?? "");
  const remaining = endsAt - serverNow;
  if (!Number.isFinite(remaining) || remaining <= 0) return null;

  const eligible = status.badgeActive;

  return (
    <div className="mb-8 overflow-hidden rounded-2xl border border-hood-green/40 bg-gradient-to-r from-hood-green/[0.08] to-transparent p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-hood-green/40 bg-hood-green/[0.06] text-hood-green">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <div className="font-display text-sm font-bold uppercase tracking-[0.18em] text-hood-green">
              Genesis Recovery Window
            </div>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
              {status.isOriginalMinter
                ? eligible
                  ? "You qualify as a Genesis Citizen. Keep holding at least one of the Citizens you originally minted before the window closes to lock it in."
                  : "You are an original Genesis minter. Hold at least one of the Citizens you originally minted before the window closes to qualify — this is the only chance to recover Genesis."
                : "Original Genesis minters must hold at least one of the Citizens they originally minted before this window closes."}
            </p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-[0.24em] text-muted">Closes in</div>
          <div className="font-mono text-xl font-bold tabular-nums text-hood-green">{fmt(remaining)}</div>
        </div>
      </div>
    </div>
  );
}
