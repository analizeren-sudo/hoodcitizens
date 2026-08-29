"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import { Copy, Check } from "lucide-react";
import { LINKS, EXTERNAL_LINK_PROPS } from "@/lib/links";

const NAV = [
  { label: "Citizens Hub", href: LINKS.citizens },
  { label: "Hood Markets", href: "/citizens/markets" },
  { label: "Hoodmap", href: LINKS.hoodmap },
  { label: "FAQ", href: LINKS.faq },
];

const LEGAL = [
  { label: "Terms", href: LINKS.terms },
  { label: "Privacy", href: LINKS.privacy },
  { label: "Mint Disclaimer", href: LINKS.mintDisclaimer },
];

export default function Footer() {
  const root = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);

  useIsomorphicLayoutEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-foot-word]",
        { yPercent: 40, opacity: 0 },
        {
          yPercent: 0,
          opacity: 1,
          duration: 1,
          ease: "expo.out",
          scrollTrigger: { trigger: root.current, start: "top 88%" },
        }
      );

      // Columns stagger in, then the copyright row settles last.
      gsap.fromTo(
        "[data-foot-col]",
        { y: 24, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.7,
          ease: "power3.out",
          stagger: 0.1,
          scrollTrigger: { trigger: root.current, start: "top 82%" },
        }
      );
      gsap.fromTo(
        "[data-foot-bottom]",
        { y: 16, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.7,
          ease: "power3.out",
          delay: 0.35,
          scrollTrigger: { trigger: root.current, start: "top 82%" },
        }
      );
    }, root);
    return () => ctx.revert();
  }, []);

  const copy = () => {
    if (!LINKS.contract) return;
    navigator.clipboard?.writeText(LINKS.contract);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <footer
      ref={root}
      className="relative overflow-hidden border-t border-white/[0.06] bg-surface/40 pt-8"
    >
      <div className="pointer-events-none absolute left-1/2 top-0 h-40 w-[440px] -translate-x-1/2 rounded-full bg-hood-green/[0.05] blur-[110px]" />

      <div className="container-hood relative">
        {/* wordmark */}
        <div className="overflow-hidden border-b border-white/[0.06] pb-4">
          <div
            data-foot-word
            className="font-display text-[13vw] font-bold uppercase leading-none tracking-tightest text-white/90 md:text-[7rem]"
          >
            HOOD<span className="text-hood-green">.</span>
          </div>
        </div>

        <div className="grid gap-8 py-8 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div data-foot-col>
            <Link
              href={LINKS.home}
              scroll={false}
              aria-label="Go to Hood Citizens homepage"
              className="inline-flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
            >
              <Image
                src="/images/logo.png"
                alt="Hood Citizens logo"
                width={40}
                height={40}
                className="h-9 w-9 rounded-full border border-hood-green/60 object-cover"
              />
              <span className="text-sm font-bold uppercase tracking-[0.2em]">
                Hood Citizens
              </span>
            </Link>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">
              A community-first NFT collection for the early citizens of
              Robinhood Chain.
            </p>
          </div>

          <div data-foot-col>
            <div className="mb-4 text-xs font-medium uppercase tracking-widest text-muted">
              Navigation
            </div>
            <ul className="space-y-3">
              {NAV.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    scroll={false}
                    className="rounded text-sm text-white/80 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div data-foot-col>
            <div className="mb-4 text-xs font-medium uppercase tracking-widest text-muted">
              Legal
            </div>
            <ul className="space-y-3">
              {LEGAL.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    className="rounded text-sm text-white/80 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div data-foot-col>
            <div className="mb-4 text-xs font-medium uppercase tracking-widest text-muted">
              Connect
            </div>
            <ul className="space-y-3">
              <li>
                <a
                  href={LINKS.xProfile}
                  {...EXTERNAL_LINK_PROPS}
                  aria-label="Follow Hood Citizens on X"
                  className="rounded text-sm text-white/80 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                >
                  X (Twitter)
                </a>
              </li>
              <li>
                <a
                  href={LINKS.opensea}
                  {...EXTERNAL_LINK_PROPS}
                  aria-label="View Hood Citizens on OpenSea"
                  className="rounded text-sm text-white/80 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                >
                  OpenSea
                </a>
              </li>
              <li>
                <a
                  href={LINKS.robinhoodChain}
                  {...EXTERNAL_LINK_PROPS}
                  aria-label="Robinhood Chain (opens in a new tab)"
                  className="rounded text-sm text-white/80 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                >
                  Robinhood Chain
                </a>
              </li>
              <li>
                {/* Only show a real, verified address — never a placeholder one */}
                {LINKS.contract ? (
                  <button
                    onClick={copy}
                    className="group flex items-center gap-2 rounded text-sm text-white/80 transition-colors hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                  >
                    <span className="font-mono text-xs">{LINKS.contract}</span>
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-hood-green" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
                    )}
                  </button>
                ) : (
                  <span className="text-sm text-muted">
                    Contract: To be announced
                  </span>
                )}
              </li>
            </ul>
          </div>
        </div>

        <div
          data-foot-bottom
          className="border-t border-white/[0.06] py-5"
        >
          <div className="flex flex-col items-center justify-between gap-3 text-center sm:flex-row sm:text-left">
            <p className="text-xs text-muted">
              © {new Date().getFullYear()} Hood Citizens. All rights reserved.
            </p>
            <p className="flex items-center gap-2 text-xs text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              Built on Robinhood Chain.
            </p>
          </div>
          <p className="mt-3 text-center text-[11px] leading-relaxed text-muted/70 sm:text-left">
            Independent community project. Not affiliated with Robinhood Markets,
            Inc.
          </p>
        </div>
      </div>
    </footer>
  );
}
