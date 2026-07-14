/**
 * Shared programmatic-scroll helper. The Lenis smooth-scroll instance lives in
 * SmoothScroll; it registers itself here so route-driven navigation can scroll
 * through Lenis (staying in sync with GSAP ScrollTrigger) instead of fighting it
 * with a raw native scroll. When Lenis is absent (reduced motion, not yet
 * mounted) we fall back to native scrolling, honouring scroll-margin-top.
 */
import type Lenis from "lenis";

let lenis: Lenis | null = null;

export function registerLenis(instance: Lenis | null) {
  lenis = instance;
}

/** Clears the fixed marquee (32px) + navbar (64px) stack, matching scroll-mt-28. */
const HEADER_OFFSET = -108;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Scroll to a section by id, or to the top when `section` is null.
 * Uses Lenis when available, else a native fallback. Reduced motion → instant.
 */
export function scrollToSection(section: string | null) {
  if (typeof window === "undefined") return;
  const reduce = prefersReducedMotion();

  if (!section) {
    if (lenis) lenis.scrollTo(0, { immediate: reduce });
    else window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    return;
  }

  const el = document.getElementById(section);
  if (!el) return;

  if (lenis) {
    lenis.scrollTo(el, { offset: HEADER_OFFSET, immediate: reduce });
  } else {
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }
}
