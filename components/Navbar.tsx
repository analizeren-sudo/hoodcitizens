"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Menu, X } from "lucide-react";
import { LINKS } from "@/lib/links";
import { HEADER_ROUTES } from "@/lib/nav";
import MintCta from "./MintCta";
import MarketsNavLink from "./MarketsNavLink";

type NavItem = { label: string; href: string; external?: boolean };

// About · Citizens · Hoodmap (FAQ now lives in the footer). Markets + X + the
// Mint CTA are rendered explicitly after this list.
const NAV_LINKS: NavItem[] = HEADER_ROUTES.map((r) => ({ label: r.label, href: r.path }));

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      <motion.header
        initial={{ y: -80, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: 0.1 }}
        className={`fixed inset-x-0 top-8 z-50 transition-all duration-500 ${
          scrolled
            ? "border-b border-white/[0.06] bg-base/80 backdrop-blur-xl"
            : "border-b border-transparent bg-base/20 backdrop-blur-sm"
        }`}
      >
        <nav className="container-hood flex h-16 items-center justify-between">
          <Link
            href={LINKS.home}
            scroll={false}
            aria-label="Go to Hood Citizens homepage"
            className="group flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
          >
            <span className="relative flex shrink-0 items-center justify-center">
              <Image
                src="/images/logo.png"
                alt="Hood Citizens logo"
                width={48}
                height={48}
                priority
                className="h-10 w-10 rounded-full border border-hood-green/60 object-cover shadow-[0_0_12px_-3px_rgba(200,255,0,0.5)] transition-shadow duration-300 group-hover:shadow-[0_0_18px_-3px_rgba(200,255,0,0.65)] sm:h-12 sm:w-12"
              />
            </span>
            <span className="text-sm font-bold uppercase tracking-[0.2em] text-white">
              Hood Citizens
            </span>
          </Link>

          <div className="hidden items-center gap-8 md:flex">
            {NAV_LINKS.map((l) => {
              const active = !l.external && pathname === l.href;
              if (l.external) {
                return (
                  <a
                    key={l.label}
                    href={l.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Follow Hood Citizens on X"
                    className="group relative rounded text-sm font-medium text-muted transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                  >
                    {l.label}
                    <span className="absolute -bottom-1 left-0 h-px w-0 bg-hood-green transition-all duration-300 group-hover:w-full" />
                  </a>
                );
              }
              return (
                <Link
                  key={l.label}
                  href={l.href}
                  scroll={false}
                  aria-current={active ? "page" : undefined}
                  className={`group relative rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${
                    active ? "text-hood-green" : "text-muted hover:text-white"
                  }`}
                >
                  {l.label}
                  <span
                    className={`absolute -bottom-1 left-0 h-px bg-hood-green transition-all duration-300 ${
                      active ? "w-full" : "w-0 group-hover:w-full"
                    }`}
                  />
                </Link>
              );
            })}
            <MarketsNavLink />
            <a
              href={LINKS.xProfile}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Follow Hood Citizens on X"
              className="group relative rounded text-sm font-medium text-muted transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
            >
              X
              <span className="absolute -bottom-1 left-0 h-px w-0 bg-hood-green transition-all duration-300 group-hover:w-full" />
            </a>
            <MintCta />
          </div>

          <button
            aria-label="Open menu"
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 md:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
        </nav>
      </motion.header>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex flex-col bg-base/95 backdrop-blur-2xl md:hidden"
          >
            <div className="container-hood flex h-[68px] items-center justify-between">
              <span className="text-sm font-bold uppercase tracking-[0.2em]">
                Hood Citizens
              </span>
              <button
                aria-label="Close menu"
                onClick={() => setOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="container-hood flex flex-1 flex-col justify-center gap-1">
              {NAV_LINKS.map((l, i) => {
                const active = !l.external && pathname === l.href;
                const cls = `border-b border-white/5 py-5 text-4xl font-semibold tracking-tight transition-colors ${
                  active ? "text-hood-green" : "text-white"
                }`;
                const anim = {
                  initial: { opacity: 0, x: -30 },
                  animate: { opacity: 1, x: 0 },
                  transition: { delay: 0.06 * i + 0.1 },
                } as const;
                if (l.external) {
                  return (
                    <motion.a
                      key={l.label}
                      href={l.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Follow Hood Citizens on X"
                      onClick={() => setOpen(false)}
                      {...anim}
                      className={cls}
                    >
                      {l.label}
                    </motion.a>
                  );
                }
                return (
                  <motion.div key={l.label} {...anim}>
                    <Link
                      href={l.href}
                      scroll={false}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setOpen(false)}
                      className={`block ${cls}`}
                    >
                      {l.label}
                    </Link>
                  </motion.div>
                );
              })}
              <MarketsNavLink mobile onClick={() => setOpen(false)} />
              <a
                href={LINKS.xProfile}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Follow Hood Citizens on X"
                onClick={() => setOpen(false)}
                className="border-b border-white/5 py-5 text-4xl font-semibold tracking-tight text-white transition-colors"
              >
                X
              </a>
              <div className="mt-8">
                <MintCta full onClick={() => setOpen(false)} />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
