"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CITIZENS, citizenAlt } from "@/lib/citizens";

/*
 * Hero collection carousel — the Genesis card art on the right of the hero.
 * Data-driven over the 10 citizen images (see lib/citizens) so the markup is
 * written once and the label reflects the real name + ID on each card.
 */
const COUNT = CITIZENS.length;
const SWIPE_THRESHOLD = 60; // px — deliberately not too twitchy

export default function HeroCarousel() {
  const reduce = useReducedMotion();
  // [index, direction] — direction drives the slide-in/out side.
  const [[index, direction], setState] = useState<[number, number]>([0, 0]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const paginate = useCallback((dir: number) => {
    setState(([i]) => [(i + dir + COUNT) % COUNT, dir]);
  }, []);

  const goTo = useCallback((target: number) => {
    setState(([i]) => [target, target > i ? 1 : target < i ? -1 : 0]);
  }, []);

  // Preload the neighbouring slides so the next/prev transition never flashes
  // a blank frame. Only prev + next (not all 10) to stay light on mobile.
  useEffect(() => {
    [(index + 1) % COUNT, (index - 1 + COUNT) % COUNT].forEach((i) => {
      const img = new window.Image();
      img.src = CITIZENS[i].image;
    });
  }, [index]);

  // Keyboard arrows — ignored while typing in the registration form.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") paginate(-1);
      else if (e.key === "ArrowRight") paginate(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paginate]);

  // Touch swipe — horizontal only, so vertical page scroll passes through.
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      paginate(dx < 0 ? 1 : -1);
    }
    touchStart.current = null;
  };

  const current = CITIZENS[index];
  const nn = String(index + 1).padStart(2, "0");

  // Reduced motion → simple crossfade. Otherwise a short slide + soft scale.
  const variants = reduce
    ? {
        enter: { opacity: 0 },
        center: { opacity: 1 },
        exit: { opacity: 0 },
      }
    : {
        enter: (dir: number) => ({
          opacity: 0,
          x: dir > 0 ? 42 : -42,
          scale: 0.985,
        }),
        center: { opacity: 1, x: 0, scale: 1 },
        exit: (dir: number) => ({
          opacity: 0,
          x: dir > 0 ? -42 : 42,
          scale: 0.985,
        }),
      };

  return (
    <div className="select-none">
      {/* carousel row — arrows flank the image (outside it on desktop) */}
      <div className="relative">
        {/* fixed-ratio frame — height never changes as slides swap.
            On desktop it is inset so the arrows sit fully outside the image. */}
        <div
          className="group relative mx-auto aspect-square w-full overflow-hidden rounded-[1.8rem] border border-white/12 bg-surface shadow-[0_40px_100px_-30px_rgba(0,0,0,0.9)] md:w-[calc(100%-8rem)]"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="pointer-events-none absolute inset-0 z-20 rounded-[1.8rem] ring-1 ring-inset ring-hood-green/15" />

        <AnimatePresence initial={false} custom={direction}>
          <motion.div
            key={index}
            custom={direction}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{
              duration: reduce ? 0.3 : 0.45,
              ease: [0.16, 1, 0.3, 1],
            }}
            className="absolute inset-0 will-change-transform"
          >
            <Image
              src={current.image}
              alt={citizenAlt(current)}
              fill
              priority={index === 0}
              loading={index === 0 ? "eager" : "lazy"}
              decoding="async"
              sizes="(max-width: 768px) 85vw, 540px"
              className="object-contain"
            />
          </motion.div>
        </AnimatePresence>
        </div>

        {/* arrows — fully outside the image on desktop, at its edges on mobile.
            They live in the row wrapper's gutters, so no horizontal overflow. */}
        <motion.button
          type="button"
          onClick={() => paginate(-1)}
          aria-label="Previous citizen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: reduce ? 0 : 1, duration: 0.4 }}
          className="absolute left-0 top-1/2 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-hood-green/60 bg-black/55 text-hood-green backdrop-blur-md transition-all duration-300 hover:scale-105 hover:border-hood-green hover:bg-black/75 hover:shadow-[0_0_24px_-2px_rgba(200,255,0,0.65)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 md:h-12 md:w-12"
        >
          <ChevronLeft className="h-5 w-5" />
        </motion.button>
        <motion.button
          type="button"
          onClick={() => paginate(1)}
          aria-label="Next citizen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: reduce ? 0 : 1, duration: 0.4 }}
          className="absolute right-0 top-1/2 z-30 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-hood-green/60 bg-black/55 text-hood-green backdrop-blur-md transition-all duration-300 hover:scale-105 hover:border-hood-green hover:bg-black/75 hover:shadow-[0_0_24px_-2px_rgba(200,255,0,0.65)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 md:h-12 md:w-12"
        >
          <ChevronRight className="h-5 w-5" />
        </motion.button>
      </div>

      {/* dynamic badge — reflects the active slide, no hard-coded name */}
      <div className="mt-4 flex flex-col items-center gap-3">
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/40 px-4 py-2 backdrop-blur-md">
          <span className="h-2 w-2 animate-pulse-glow rounded-full bg-hood-green" />
          <span className="text-xs font-semibold uppercase tracking-widest">
            {current.name} · {current.id} · {nn}/{COUNT}
          </span>
        </div>

        {/* pagination dots — active is a green pill, click to jump */}
        <div className="flex items-center gap-1.5">
          {CITIZENS.map((c, i) => (
            <button
              key={c.image}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Go to ${c.name} ${c.id}`}
              aria-current={i === index}
              className={`h-1.5 rounded-full transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${
                i === index
                  ? "w-5 bg-hood-green"
                  : "w-1.5 bg-white/25 hover:bg-white/45"
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
