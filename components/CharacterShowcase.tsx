"use client";

import { useRef } from "react";
import Image from "next/image";
import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
} from "framer-motion";
import Reveal from "./ui/Reveal";
import MagneticButton from "./ui/MagneticButton";
import CitizensGallery from "./CitizensGallery";
import { LINKS } from "@/lib/links";

/*
 * Real Genesis Collection artwork (square, self-contained ID cards).
 *   public/images/citizens/citizen-01.png  (ORION #1842)
 *   public/images/citizens/citizen-02.png  (RAVEN #0666)
 *   public/images/citizens/citizen-03.png  (LUNA  #2721)
 */
type Citizen = {
  id: string;
  src: string;
  name: string;
  role: string;
  from: number; // horizontal convergence on reveal
  rest: number; // resting tilt
  center?: boolean;
};

const CITIZENS: Citizen[] = [
  {
    id: "1842",
    src: "/images/citizens/citizen-01.png",
    name: "Orion",
    role: "Market Maker",
    from: -60,
    rest: -5,
  },
  {
    id: "0666",
    src: "/images/citizens/citizen-02.png",
    name: "Raven",
    role: "Liquidity Assassin",
    from: 0,
    rest: 0,
    center: true,
  },
  {
    id: "2721",
    src: "/images/citizens/citizen-03.png",
    name: "Luna",
    role: "Liquidity Hunter",
    from: 60,
    rest: 5,
  },
];

/** Card with subtle pointer-driven 3D tilt + glow (desktop). */
function CitizenCard({ c, index }: { c: Citizen; index: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const rx = useMotionValue(0);
  const ry = useMotionValue(0);
  const srx = useSpring(rx, { stiffness: 150, damping: 15 });
  const sry = useSpring(ry, { stiffness: 150, damping: 15 });
  const rotateX = useTransform(srx, (v) => v);
  const rotateY = useTransform(sry, (v) => v);

  const onMove = (e: React.MouseEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    ry.set(px * 10);
    rx.set(-py * 10);
  };
  const reset = () => {
    rx.set(0);
    ry.set(0);
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: c.from, y: 28, rotate: c.from ? c.rest * 1.6 : 0 }}
      whileInView={{ opacity: 1, x: 0, y: 0, rotate: c.rest }}
      viewport={{ once: true, margin: "-15% 0px" }}
      transition={{ duration: 0.9, delay: index * 0.12, ease: [0.16, 1, 0.3, 1] }}
      className={`group relative w-[250px] will-change-transform ${
        c.center
          ? "z-30 -mx-5 -translate-y-6 lg:w-[300px]"
          : "z-10 lg:w-[264px]"
      }`}
      style={{ perspective: 1000 }}
    >
      <motion.div
        ref={ref}
        onMouseMove={onMove}
        onMouseLeave={reset}
        style={{ rotateX, rotateY, transformStyle: "preserve-3d" }}
        whileHover={{ scale: 1.035 }}
        transition={{ type: "spring", stiffness: 200, damping: 18 }}
      >
        {/* glow that intensifies on hover */}
        <div className="pointer-events-none absolute -inset-3 -z-10 rounded-[2rem] bg-hood-green/0 blur-2xl transition-all duration-500 group-hover:bg-hood-green/20" />
        <div className="relative overflow-hidden rounded-[1.4rem] border border-white/10 bg-base shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)]">
          <div className="pointer-events-none absolute inset-0 z-10 rounded-[1.4rem] ring-1 ring-inset ring-white/10 transition-colors duration-500 group-hover:ring-hood-green/40" />
          <Image
            src={c.src}
            alt={`Hood Citizen ${c.name} #${c.id} — ${c.role}`}
            width={1254}
            height={1254}
            loading="lazy"
            sizes="(max-width: 768px) 80vw, 300px"
            className="h-auto w-full object-cover"
          />
        </div>
      </motion.div>

      <div className="mt-4 text-center">
        <div className="font-display text-base font-semibold uppercase tracking-wide text-white">
          {c.name} <span className="text-muted">· #{c.id}</span>
        </div>
        <div className="text-xs uppercase tracking-[0.25em] text-hood-green">
          {c.role}
        </div>
      </div>
    </motion.div>
  );
}

export default function CharacterShowcase() {
  return (
    <section
      id="citizens"
      className="relative scroll-mt-28 overflow-hidden bg-surface/30 py-10 md:py-14"
    >
      <div className="container-hood">
        <div className="mb-8 flex flex-col items-center gap-3 text-center md:mb-10">
          <Reveal>
            <span className="eyebrow">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              Genesis Collection
            </span>
          </Reveal>
          <Reveal delay={0.08} blur={6}>
            <h2 className="font-display text-4xl font-bold uppercase tracking-tightest sm:text-5xl md:text-6xl">
              Meet the Citizens
            </h2>
          </Reveal>
        </div>

        {/* Desktop: overlapping trio, center forward, pointer tilt */}
        <div className="hidden items-end justify-center md:flex">
          {CITIZENS.map((c, i) => (
            <CitizenCard key={c.id} c={c} index={i} />
          ))}
        </div>

        {/* Mobile: clean stacked cards, gentle alternating tilt */}
        <div className="space-y-6 md:hidden">
          {CITIZENS.map((c, i) => (
            <Reveal key={c.id} delay={i * 0.06} y={26}>
              <div
                className="mx-auto max-w-[280px]"
                style={{ transform: `rotate(${i % 2 === 0 ? -2 : 2}deg)` }}
              >
                <div className="relative overflow-hidden rounded-[1.3rem] border border-white/10 bg-base shadow-2xl">
                  <div className="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-hood-green/15" />
                  <Image
                    src={c.src}
                    alt={`Hood Citizen ${c.name} #${c.id} — ${c.role}`}
                    width={1254}
                    height={1254}
                    loading="lazy"
                    sizes="280px"
                    className="h-auto w-full object-cover"
                  />
                </div>
                <div className="mt-3 text-center">
                  <div className="font-display text-base font-semibold uppercase">
                    {c.name} <span className="text-muted">· #{c.id}</span>
                  </div>
                  <div className="text-xs uppercase tracking-[0.25em] text-hood-green">
                    {c.role}
                  </div>
                </div>
              </div>
            </Reveal>
          ))}
        </div>

        {/* compact closing CTA — leads into the Citizens Hub and the collection */}
        <Reveal delay={0.05}>
          <div className="mx-auto mt-10 flex max-w-xl flex-col items-center gap-4 text-center">
            <p className="font-display text-2xl font-bold uppercase tracking-tight text-white sm:text-3xl">
              We are the <span className="text-hood-green">Citizens.</span>
            </p>
            <p className="text-sm text-muted">
              Explore the founding Citizens of the Hood.
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
              <MagneticButton href={LINKS.citizens} withArrow>
                Enter Citizens Hub
              </MagneticButton>
              <MagneticButton
                href={LINKS.opensea}
                variant="outline"
                target="_blank"
                rel="noopener noreferrer"
              >
                View on OpenSea
              </MagneticButton>
              <CitizensGallery />
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
