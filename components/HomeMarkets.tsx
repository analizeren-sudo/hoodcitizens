"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import RevealHeading from "./ui/RevealHeading";
import Reveal from "./ui/Reveal";
import MarketsCountdown from "./markets/MarketsCountdown";
import { MARKETS_LAUNCH_AT_MS, formatUtcStamp } from "@/lib/marketsConfig";

/**
 * Homepage Hood Markets teaser — placed right after "Meet the Citizens". Explains
 * the product in a few seconds and switches from a launch countdown to a NOW LIVE
 * state at the public launch instant (UTC). Product access itself is gated
 * server-side; this section is marketing only.
 */
export default function HomeMarkets() {
  const [mounted, setMounted] = useState(false);
  const [now, setNow] = useState(0);
  useEffect(() => {
    setMounted(true);
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const isLive = mounted && now >= MARKETS_LAUNCH_AT_MS;

  return (
    <section id="markets" className="relative scroll-mt-28 py-16 md:py-24">
      <div className="pointer-events-none absolute left-1/2 top-16 h-72 w-[min(760px,90vw)] -translate-x-1/2 rounded-full bg-hood-green/[0.07] blur-[130px]" />
      <div className="container-hood relative">
        <motion.div
          initial={{ opacity: 0, y: 28 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-12% 0px" }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className="card-hood overflow-hidden px-6 py-12 text-center md:px-12 md:py-16"
        >
          <Reveal>
            <span className="eyebrow justify-center">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              Powered by HC Points
            </span>
          </Reveal>

          <RevealHeading
            lines={["HOOD MARKETS"]}
            as="h2"
            className="mt-4 font-display text-5xl font-bold uppercase leading-[0.92] tracking-tightest sm:text-6xl md:text-7xl"
          />

          <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
            The RWA competition powered by HC Points.
          </p>
          <p className="mx-auto mt-2 max-w-xl text-base leading-relaxed text-white/80">
            Pick 3 RWAs. Choose your conviction. Beat the market.
          </p>

          <p className="mt-8 font-display text-sm font-semibold uppercase tracking-[0.2em] text-muted">
            PICK 3 <span className="text-hood-green">→</span> CHOOSE 1 FOR 2X{" "}
            <span className="text-hood-green">→</span> CLIMB THE LEADERBOARD
          </p>

          <div className="mt-10">
            {isLive ? (
              <div className="font-display text-4xl font-bold uppercase tracking-tight text-hood-green sm:text-5xl">
                Now Live
              </div>
            ) : (
              <>
                <MarketsCountdown targetMs={MARKETS_LAUNCH_AT_MS} size="sm" />
                <p className="mt-5 text-xs font-semibold uppercase tracking-[0.24em] text-muted">
                  {formatUtcStamp(MARKETS_LAUNCH_AT_MS)}
                </p>
              </>
            )}
          </div>

          <Link
            href="/citizens/markets"
            className="btn-glow group mt-9 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
          >
            {isLive ? "Enter Hood Markets" : "Explore Hood Markets"}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
