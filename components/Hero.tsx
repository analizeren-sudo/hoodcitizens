"use client";

import { useEffect, useRef, useState } from "react";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "framer-motion";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import { LINKS } from "@/lib/links";
import { MINT_AT_MS } from "@/lib/config";
import MagneticButton from "./ui/MagneticButton";
import HeroCarousel from "./HeroCarousel";
import { Sparkles } from "lucide-react";

const TITLE = ["EVERY CHAIN", "NEEDS ITS", "CITIZENS."];

export default function Hero() {
  const root = useRef<HTMLDivElement>(null);
  const bgText = useRef<HTMLDivElement>(null);
  const prefersReduced = useReducedMotion();

  // Time-based mint label (SEP 2 → NOW at the mint instant), resolved after mount
  // so the render stays pure and the SSR/client initial markup matches.
  const [mintLive, setMintLive] = useState(false);
  useEffect(() => setMintLive(Date.now() >= MINT_AT_MS), []);
  const mintLabel = mintLive ? "Mint Now" : "Mint Sep 2";

  // Mouse parallax (desktop only — driven by pointer move on the section)
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 60, damping: 18, mass: 0.6 });
  const sy = useSpring(my, { stiffness: 60, damping: 18, mass: 0.6 });
  const imgX = useTransform(sx, (v) => v * 22);
  const imgY = useTransform(sy, (v) => v * 22);
  const glowX = useTransform(sx, (v) => v * -30);
  const glowY = useTransform(sy, (v) => v * -30);

  const handleMouse = (e: React.MouseEvent) => {
    if (window.innerWidth < 768) return;
    mx.set((e.clientX / window.innerWidth - 0.5) * 2);
    my.set((e.clientY / window.innerHeight - 0.5) * 2);
  };

  useIsomorphicLayoutEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.set("[data-hero-line-inner]", { yPercent: 120 });
      gsap.to("[data-hero-line-inner]", {
        yPercent: 0,
        duration: 1.2,
        ease: "expo.out",
        stagger: 0.14,
        delay: 0.3,
      });

      gsap.from("[data-hero-fade]", {
        opacity: 0,
        y: 26,
        duration: 0.9,
        ease: "power3.out",
        stagger: 0.1,
        delay: 0.85,
      });

      // Giant HOOD text drifts slower than foreground
      gsap.to(bgText.current, {
        yPercent: -14,
        ease: "none",
        scrollTrigger: {
          trigger: root.current,
          start: "top top",
          end: "bottom top",
          scrub: true,
        },
      });

      // Hero image: gentle parallax as the section scrolls (transform/opacity only)
      gsap.to("[data-hero-img]", {
        yPercent: -10,
        ease: "none",
        scrollTrigger: {
          trigger: root.current,
          start: "top top",
          end: "bottom top",
          scrub: true,
        },
      });
      gsap.to("[data-hero-img]", {
        scale: 0.97,
        opacity: 0.85,
        ease: "none",
        scrollTrigger: {
          trigger: root.current,
          start: "center center",
          end: "bottom top",
          scrub: true,
        },
      });
    }, root);
    return () => ctx.revert();
  }, []);

  return (
    <section
      id="top"
      ref={root}
      onMouseMove={handleMouse}
      className="relative flex min-h-[auto] items-center overflow-hidden pb-14 pt-32 md:min-h-[86vh] md:pb-10 md:pt-36"
    >
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-[-8%] h-[440px] w-[440px] -translate-x-1/2 rounded-full bg-hood-green/10 blur-[130px]" />
      </div>

      <div
        ref={bgText}
        className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center"
        aria-hidden
      >
        <span className="select-none font-display text-[34vw] font-bold leading-none tracking-tighter text-white/[0.025] md:text-[24vw]">
          HOOD
        </span>
      </div>

      <div className="container-hood relative z-10 grid items-center gap-10 lg:grid-cols-[1fr_1.05fr]">
        {/* copy */}
        <div>
          <div data-hero-fade className="mb-6">
            <span className="eyebrow rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 backdrop-blur">
              <Sparkles className="h-3.5 w-3.5 text-hood-green" />
              Built on Robinhood Chain
            </span>
          </div>

          <h1 className="font-display text-[13vw] font-bold uppercase leading-[0.92] tracking-tightest text-white sm:text-6xl lg:text-[5.2rem] xl:text-[6rem]">
            {TITLE.map((line, i) => (
              <span key={i} className="block overflow-hidden">
                <span
                  data-hero-line-inner
                  className={`block will-change-transform ${
                    i === 2 ? "text-hood-green" : ""
                  }`}
                >
                  {line}
                </span>
              </span>
            ))}
          </h1>

          <p
            data-hero-fade
            className="mt-7 max-w-md text-lg leading-relaxed text-muted"
          >
            A community-powered ecosystem built around Citizens, HC Points and
            RWA markets on Robinhood Chain.
          </p>

          <div data-hero-fade className="mt-9 flex flex-wrap items-center gap-4">
            <MagneticButton href={LINKS.mint} withArrow>
              {mintLabel}
            </MagneticButton>

            <MagneticButton href="/citizens/markets" variant="outline">
              Explore Hood Markets
            </MagneticButton>
          </div>

          <div data-hero-fade className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <a
              href={LINKS.citizens}
              className="font-semibold text-white/85 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
            >
              Enter Citizens Hub →
            </a>
            <a
              href={LINKS.opensea}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
            >
              View on OpenSea
            </a>
          </div>
        </div>

        {/* hero collection — 10-image Genesis carousel in a premium frame.
            ~17% larger than before to balance the headline on the left. */}
        <div className="relative mx-auto w-full max-w-[340px] sm:max-w-[420px] lg:max-w-[540px]">
          <motion.div
            style={{ x: glowX, y: glowY }}
            className="pointer-events-none absolute -inset-4 -z-10 rounded-[2.4rem] bg-hood-green/[0.18] blur-[80px]"
            aria-hidden
          />
          <motion.div
            data-hero-img
            style={{ x: imgX, y: imgY }}
            className="animate-float-soft will-change-transform"
          >
            <motion.div
              initial={
                prefersReduced
                  ? { opacity: 0 }
                  : { opacity: 0, x: 44, y: 18, scale: 0.96 }
              }
              animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
              transition={{
                duration: 0.9,
                delay: 0.55,
                ease: [0.16, 1, 0.3, 1],
              }}
            >
              <HeroCarousel />
            </motion.div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
