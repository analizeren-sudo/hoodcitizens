"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X, ArrowLeft } from "lucide-react";
import { CITIZENS, citizenAlt } from "@/lib/citizens";

/*
 * "Explore all Citizens" — a lightweight accessible lightbox over the same 10
 * carousel images (no duplicated assets). Grid → tap → large preview.
 * Escape / backdrop / close button all dismiss; body scroll is locked while open.
 */
export default function CitizensGallery() {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setActive(null);
    setOpen(false);
  }, []);

  // Lock background scroll + restore focus to the trigger on close.
  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = "";
      trigger?.focus();
    };
  }, [open]);

  // Escape steps back from preview → grid, then closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (active !== null) setActive(null);
        else close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, active, close]);

  const fade = reduce ? 0.15 : 0.3;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-white/20 bg-white/[0.02] px-6 py-3 text-sm font-semibold uppercase tracking-[0.14em] text-white backdrop-blur-md transition-colors duration-300 hover:border-hood-green/60 hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
      >
        Explore all Citizens
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: fade }}
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md sm:p-6"
            onClick={close}
            role="dialog"
            aria-modal="true"
            aria-label="Hood Citizens collection gallery"
          >
            <div
              ref={dialogRef}
              tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              data-lenis-prevent
              className="relative max-h-[88vh] w-full max-w-4xl overflow-y-auto rounded-3xl border border-white/10 bg-surface p-5 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] outline-none sm:p-7"
            >
              <div className="mb-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {active !== null && (
                    <button
                      type="button"
                      onClick={() => setActive(null)}
                      aria-label="Back to gallery"
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 text-white transition-colors hover:border-hood-green/60 hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  )}
                  <h3 className="font-display text-lg font-semibold uppercase tracking-wide">
                    {active !== null
                      ? `${CITIZENS[active].name} · ${CITIZENS[active].id}`
                      : "Genesis Collection"}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close gallery"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 text-white transition-colors hover:border-hood-green/60 hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {active === null ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {CITIZENS.map((c, i) => (
                    <button
                      key={c.image}
                      type="button"
                      onClick={() => setActive(i)}
                      aria-label={`Open ${c.name} ${c.id}`}
                      className="group relative aspect-square overflow-hidden rounded-xl border border-white/10 bg-base transition-all duration-300 hover:border-hood-green/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                    >
                      <Image
                        src={c.image}
                        alt={citizenAlt(c)}
                        fill
                        loading="lazy"
                        decoding="async"
                        sizes="(max-width: 640px) 45vw, (max-width: 768px) 30vw, 200px"
                        className="object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                      <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wide text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                        {c.name} · {c.id}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <motion.div
                  key={active}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: fade }}
                  className="relative mx-auto aspect-square w-full max-w-lg overflow-hidden rounded-2xl border border-white/10 bg-base"
                >
                  <Image
                    src={CITIZENS[active].image}
                    alt={citizenAlt(CITIZENS[active])}
                    fill
                    priority
                    sizes="(max-width: 640px) 90vw, 512px"
                    className="object-contain"
                  />
                </motion.div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
