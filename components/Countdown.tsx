"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

/**
 * Final WL application countdown.
 *
 * The deadline is a fixed absolute instant (UTC), so the timer is identical for
 * every visitor regardless of their local timezone and never "resets" on
 * refresh — it is always derived from `DEADLINE - Date.now()`. Once the instant
 * passes, the counter is replaced by the closed notice; because that state is
 * also computed from the timestamp, it stays correct across reloads too.
 *
 * Deadline: 15 August 2026, 16:31 UTC.
 */
const DEADLINE_MS = Date.UTC(2026, 7, 15, 16, 31, 0); // month is 0-indexed (7 = Aug)

function getRemaining(): number {
  return Math.max(0, DEADLINE_MS - Date.now());
}

function splitTime(ms: number) {
  const totalSeconds = Math.floor(ms / 1000);
  return {
    hours: Math.floor(totalSeconds / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

export default function Countdown() {
  const prefersReduced = useReducedMotion();

  // Rendered only after mount so server/client markup match (the value is
  // time-dependent and would otherwise cause a hydration mismatch).
  const [mounted, setMounted] = useState(false);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    setMounted(true);
    setRemaining(getRemaining());
    const id = window.setInterval(() => {
      const next = getRemaining();
      setRemaining(next);
      if (next <= 0) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const closed = mounted && remaining <= 0;
  const { hours, minutes, seconds } = splitTime(remaining);

  // Subtle urgency in the final hour (never a jarring flash — a soft pulse
  // and a warm accent border only).
  const urgent = mounted && remaining > 0 && remaining <= 60 * 60 * 1000;

  const units: { value: number; label: string }[] = [
    { value: hours, label: "HOURS" },
    { value: minutes, label: "MINUTES" },
    { value: seconds, label: "SECONDS" },
  ];

  return (
    <section
      id="wl-countdown"
      aria-label="Final whitelist application countdown"
      className="relative scroll-mt-28 py-12 md:py-16"
    >
      {/* ambient neon glow */}
      <div
        className={`pointer-events-none absolute left-1/2 top-1/2 h-[360px] w-[min(760px,90vw)] -translate-x-1/2 -translate-y-1/2 rounded-full blur-[130px] transition-colors duration-700 ${
          urgent ? "bg-red-500/[0.10]" : "bg-hood-green/[0.09]"
        }`}
        aria-hidden
      />

      <div className="container-hood relative">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-12% 0px" }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className={`card-hood mx-auto max-w-4xl px-6 py-12 text-center md:px-12 md:py-16 ${
            urgent
              ? "border-red-500/30 shadow-[0_0_80px_-24px_rgba(255,70,70,0.45)]"
              : "border-hood-green/20 shadow-glow-lg"
          } ${urgent && !prefersReduced ? "animate-pulse-glow" : ""}`}
        >
          {/* top hairline accent */}
          <div
            className={`mx-auto mb-8 h-px w-24 ${
              urgent ? "bg-red-400/50" : "bg-hood-green/60"
            }`}
            aria-hidden
          />

          <AnimatePresence mode="wait" initial={false}>
            {closed ? (
              <motion.div
                key="closed"
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
              >
                <h2 className="font-display text-3xl font-bold uppercase leading-[0.95] tracking-tightest text-white sm:text-5xl md:text-6xl">
                  WL APPLICATIONS
                  <br />
                  <span className="text-hood-green">ARE CLOSED</span>
                </h2>
                <p className="mx-auto mt-7 max-w-md text-lg leading-relaxed text-muted">
                  Thank you, Citizens.
                  <br />
                  The final selection is now underway.
                </p>
              </motion.div>
            ) : (
              <motion.div
                key="live"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.4 }}
              >
                <span
                  className={`eyebrow ${
                    urgent ? "text-red-300" : "text-hood-green"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      urgent
                        ? "bg-red-400 animate-pulse-glow"
                        : "bg-hood-green"
                    }`}
                  />
                  Final WL Window
                </span>

                <h2 className="mt-5 font-display text-4xl font-bold uppercase leading-[0.92] tracking-tightest text-white sm:text-6xl md:text-7xl">
                  FINAL WL WINDOW
                </h2>

                <p className="mt-4 text-xs font-medium uppercase tracking-[0.32em] text-muted sm:text-sm">
                  WL Applications Close In
                </p>

                {/* the big counter */}
                <div className="mt-10 flex items-start justify-center gap-2 sm:gap-4 md:gap-6">
                  {units.map((u, i) => (
                    <div key={u.label} className="flex items-start gap-2 sm:gap-4 md:gap-6">
                      <div className="flex flex-col items-center">
                        <span
                          suppressHydrationWarning
                          className={`font-display font-bold leading-none tracking-tightest tabular-nums text-[15vw] sm:text-7xl md:text-8xl lg:text-9xl transition-colors duration-500 ${
                            urgent ? "text-red-300" : "text-hood-green"
                          }`}
                          style={{
                            textShadow: urgent
                              ? "0 0 40px rgba(255,90,90,0.35)"
                              : "0 0 40px rgba(200,255,0,0.35)",
                          }}
                        >
                          {mounted ? pad(u.value) : "00"}
                        </span>
                        <span className="mt-3 text-[10px] font-semibold uppercase tracking-[0.28em] text-muted sm:text-xs">
                          {u.label}
                        </span>
                      </div>
                      {i < units.length - 1 && (
                        <span
                          aria-hidden
                          className="font-display font-bold leading-none text-[12vw] text-white/25 sm:text-6xl md:text-7xl lg:text-8xl"
                        >
                          :
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                <p
                  className="mt-10 text-xs leading-relaxed text-muted"
                  aria-live="off"
                >
                  Deadline: 15 August 2026, 16:31 UTC — the same moment for every
                  Citizen, worldwide.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
    </section>
  );
}
