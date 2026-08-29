"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion, useScroll, useTransform, useReducedMotion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import RevealHeading from "./ui/RevealHeading";
import Reveal from "./ui/Reveal";
import { HOODMAP_PHASES, type HoodmapPhase } from "@/lib/hoodmap";
import { MARKETS_LAUNCH_AT_MS } from "@/lib/marketsConfig";

const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * HOODMAP — the Hood Citizens milestone path. A vertical "signal" line runs down
 * the left rail and illuminates in toxic green as the section scrolls into view;
 * each phase reveals beside a node on the line. Milestone-based (never dated).
 */
export default function Hoodmap() {
  const railRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  // The Hood Markets phase flips SEP 2 → LIVE at the public launch instant.
  // Resolved after mount so the render stays pure (no Date.now() during render).
  const [marketsLive, setMarketsLive] = useState(false);
  useEffect(() => setMarketsLive(Date.now() >= MARKETS_LAUNCH_AT_MS), []);

  // Progress of the rail through the viewport drives the green fill.
  const { scrollYProgress } = useScroll({
    target: railRef,
    offset: ["start 70%", "end 60%"],
  });
  // When reduced motion is on, keep the line fully lit (no animation).
  const fillScale = useTransform(scrollYProgress, [0, 1], [0, 1]);

  return (
    <section id="hoodmap" className="relative scroll-mt-28 py-16 md:py-24">
      {/* ambient underground glow */}
      <div className="pointer-events-none absolute left-1/2 top-24 h-80 w-80 -translate-x-1/2 rounded-full bg-hood-green/[0.06] blur-[130px]" />

      <div className="container-hood relative">
        {/* -------------------------------------------------------------- */}
        {/*  Header                                                         */}
        {/* -------------------------------------------------------------- */}
        <div className="mx-auto max-w-3xl text-center">
          <Reveal>
            <span className="eyebrow">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              The path of the Hood
            </span>
          </Reveal>
          <RevealHeading
            lines={["HOODMAP"]}
            as="h2"
            className="mt-4 font-display text-6xl font-bold uppercase leading-[0.9] tracking-tightest sm:text-7xl md:text-8xl"
          />
          <Reveal delay={0.1}>
            <p className="mt-5 text-sm font-medium uppercase tracking-[0.28em] text-hood-green/90">
              From Citizen to Ecosystem
            </p>
          </Reveal>
          <Reveal delay={0.16}>
            <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
              Hood Citizens begins with the collection — but the vision goes
              beyond ownership. Five phases, from minting your Citizen to the
              future $HC economy.
            </p>
          </Reveal>
          <Reveal delay={0.22}>
            <p className="mx-auto mt-4 max-w-md text-sm italic leading-relaxed text-muted/70">
              Hood Markets opens September 2. The rest of the Hood rolls out as
              each phase is ready.
            </p>
          </Reveal>
        </div>

        {/* -------------------------------------------------------------- */}
        {/*  Signal path                                                    */}
        {/* -------------------------------------------------------------- */}
        <div ref={railRef} className="relative mx-auto mt-14 max-w-3xl md:mt-20">
          {/* rail track — sits under the nodes on the left */}
          <div className="pointer-events-none absolute bottom-2 left-[19px] top-2 w-px bg-white/10 md:left-[23px]" />
          {/* rail fill — illuminates with scroll */}
          <motion.div
            aria-hidden
            style={{ scaleY: reduce ? 1 : fillScale }}
            className="pointer-events-none absolute bottom-2 left-[19px] top-2 w-px origin-top bg-hood-green shadow-[0_0_12px_0_rgba(200,255,0,0.7)] md:left-[23px]"
          />

          <ol className="space-y-10 md:space-y-14">
            {HOODMAP_PHASES.map((phase, i) => (
              <PhaseRow key={phase.id} phase={phase} index={i} marketsLive={marketsLive} />
            ))}
          </ol>
        </div>

        {/* -------------------------------------------------------------- */}
        {/*  Closing CTA                                                    */}
        {/* -------------------------------------------------------------- */}
        <Reveal delay={0.05}>
          <div className="mx-auto mt-16 max-w-3xl text-center md:mt-20">
            <p className="font-display text-2xl font-bold uppercase tracking-tight text-white sm:text-3xl">
              This is only the beginning.
            </p>
            <Link
              href="/hoodmap/vision"
              className="btn-glow group mt-7 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
            >
              Read the full vision
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  A single phase on the rail                                                */
/* -------------------------------------------------------------------------- */

function PhaseRow({
  phase,
  index,
  marketsLive,
}: {
  phase: HoodmapPhase;
  index: number;
  marketsLive: boolean;
}) {
  const isMarkets = phase.slug === "hood-markets";
  const live = isMarkets ? marketsLive : phase.live;
  const status = isMarkets ? (marketsLive ? "LIVE" : "SEP 2") : phase.status;
  return (
    <motion.li
      initial={{ opacity: 0, y: 32 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-12% 0px" }}
      transition={{ duration: 0.75, ease: EASE, delay: Math.min(index * 0.04, 0.16) }}
      className="relative pl-14 md:pl-20"
    >
      {/* node on the rail */}
      <span className="absolute left-0 top-1 flex h-10 w-10 items-center justify-center md:h-12 md:w-12">
        <span
          className={`relative flex h-4 w-4 items-center justify-center rounded-full border ${
            live
              ? "border-hood-green bg-hood-green shadow-[0_0_14px_0_rgba(200,255,0,0.8)]"
              : "border-white/25 bg-base"
          }`}
        >
          {live && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-hood-green/60" />
          )}
        </span>
      </span>

      <div className="card-hood p-6 md:p-8">
        <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-hood-green/[0.06] blur-[70px]" />
        <div className="relative">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-display text-3xl font-bold tracking-tight text-hood-green/90 md:text-4xl">
              {phase.id}
            </span>
            <span className="font-display text-xl font-bold uppercase tracking-tight text-white md:text-2xl">
              {phase.title}
            </span>
            <StatusPill label={status} live={live} />
          </div>

          <p className="mt-3 text-base font-medium text-white/90">
            {phase.tagline}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {phase.lead}
          </p>

          <ul className="mt-5 grid gap-2 sm:grid-cols-2">
            {phase.points.map((pt) => (
              <li key={pt} className="flex items-start gap-2 text-sm text-white/80">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-hood-green/70" />
                {pt}
              </li>
            ))}
          </ul>

          {phase.quote && (
            <p className="mt-6 border-l-2 border-hood-green/50 pl-4 text-sm italic leading-relaxed text-white/70">
              {phase.quote}
            </p>
          )}
        </div>
      </div>
    </motion.li>
  );
}

function StatusPill({ label, live }: { label: string; live: boolean }) {
  // "upcoming" = a concrete but not-yet-live milestone (e.g. a date) → green
  // outline; generic future milestones ("SOON"/"FUTURE") stay muted.
  const upcoming = !live && label !== "SOON" && label !== "FUTURE";
  const tone = live || upcoming
    ? "border-hood-green/40 bg-hood-green/[0.08] text-hood-green"
    : "border-white/12 bg-white/[0.03] text-muted";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] ${tone}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${live || upcoming ? "bg-hood-green" : "bg-muted/60"}`} />
      {label}
    </span>
  );
}
