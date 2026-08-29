"use client";

import { useEffect, useState } from "react";
import { splitCountdown } from "@/lib/marketsConfig";

/**
 * DAYS : HOURS : MINUTES : SECONDS countdown to an absolute UTC instant.
 *
 * Aligned to the SERVER clock via `serverOffsetMs` (= serverNowMs − Date.now() at
 * fetch) so changing the device clock cannot move the countdown — and the launch
 * gate itself is enforced server-side regardless. `onComplete` fires once when it
 * reaches zero (e.g. to re-fetch state and flip the teaser to the live product).
 */
export default function MarketsCountdown({
  targetMs,
  serverOffsetMs = 0,
  onComplete,
  size = "lg",
}: {
  targetMs: number;
  serverOffsetMs?: number;
  onComplete?: () => void;
  size?: "lg" | "sm";
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [fired, setFired] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const remaining = Math.max(0, targetMs - (nowMs + serverOffsetMs));
  useEffect(() => {
    if (remaining <= 0 && !fired) {
      setFired(true);
      onComplete?.();
    }
  }, [remaining, fired, onComplete]);

  const { days, hours, minutes, seconds } = splitCountdown(remaining);
  const units = [
    { value: days, label: "DAYS" },
    { value: hours, label: "HOURS" },
    { value: minutes, label: "MINUTES" },
    { value: seconds, label: "SECONDS" },
  ];
  const pad = (n: number) => String(n).padStart(2, "0");
  const num =
    size === "lg"
      ? "text-[13vw] sm:text-6xl md:text-7xl"
      : "text-3xl sm:text-4xl";
  const sep = size === "lg" ? "text-[10vw] sm:text-5xl md:text-6xl" : "text-2xl sm:text-3xl";

  return (
    <div className="flex items-start justify-center gap-2 sm:gap-3 md:gap-4" role="timer" aria-label="Countdown">
      {units.map((u, i) => (
        <div key={u.label} className="flex items-start gap-2 sm:gap-3 md:gap-4">
          <div className="flex flex-col items-center">
            <span
              suppressHydrationWarning
              className={`font-display font-bold leading-none tracking-tightest tabular-nums text-hood-green ${num}`}
              style={{ textShadow: "0 0 40px rgba(200,255,0,0.35)" }}
            >
              {pad(u.value)}
            </span>
            <span className="mt-2 text-[9px] font-semibold uppercase tracking-[0.24em] text-muted sm:text-[10px]">
              {u.label}
            </span>
          </div>
          {i < units.length - 1 && (
            <span aria-hidden className={`font-display font-bold leading-none text-white/20 ${sep}`}>
              :
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
