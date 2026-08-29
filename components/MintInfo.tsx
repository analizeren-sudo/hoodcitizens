"use client";

import { Globe, Wallet, Boxes, Store, ExternalLink, Lock } from "lucide-react";
import { motion } from "framer-motion";
import RevealHeading from "./ui/RevealHeading";
import { LINKS, EXTERNAL_LINK_PROPS } from "@/lib/links";

type Point = {
  icon: typeof Globe;
  title: string;
  desc: string;
  link?: { label: string; href: string };
};

const POINTS: Point[] = [
  {
    icon: Wallet,
    title: "Mint pricing",
    desc: "Team/Treasury, Genesis wallets and GTD WL mint free. Public mint is $1. Users also cover the standard Robinhood Chain network fee.",
  },
  {
    icon: Globe,
    title: "3,333 Citizens",
    desc: "3,333 Citizens form the founding population of the Hood.",
  },
  {
    icon: Boxes,
    title: "Robinhood Chain",
    desc: "Built natively on Robinhood Chain.",
    link: { label: "Robinhood Chain", href: LINKS.robinhoodChain },
  },
  {
    icon: Store,
    title: "Collection",
    desc: "View and trade Hood Citizens on OpenSea.",
    link: { label: "View on OpenSea", href: LINKS.opensea },
  },
];

const EASE = [0.16, 1, 0.3, 1] as const;

export default function MintInfo() {
  return (
    <section id="mint" className="relative scroll-mt-28 py-10 md:py-14">
      <div className="container-hood">
        <div className="card-hood overflow-hidden p-6 md:p-12">
          {/* contained lime accent — not a full-screen background */}
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-hood-green/[0.10] blur-[90px]" />

          <div className="relative grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16">
            {/* left copy — reveals from the left */}
            <motion.div
              initial={{ opacity: 0, x: -40 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, margin: "-15% 0px" }}
              transition={{ duration: 0.8, ease: EASE }}
            >
              <span className="eyebrow">
                <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
                The mint
              </span>
              <RevealHeading
                lines={["THE MINT"]}
                as="h2"
                className="mt-4 font-display text-5xl font-bold uppercase tracking-tightest sm:text-6xl md:text-7xl"
              />
              <p className="mt-6 max-w-md text-lg leading-relaxed text-muted">
                Hood Citizens is the genesis NFT collection of the Hood, built
                on Robinhood Chain.
              </p>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted/80">
                3,333 Citizens form the founding population of the ecosystem.
              </p>

              {/* Subtle locked-reveal state — the full collection art unlocks
                  only when every Citizen is minted. */}
              <div className="mt-6 max-w-md rounded-2xl border border-white/[0.08] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-hood-green">
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                  <span className="font-display text-sm font-semibold uppercase tracking-widest text-white">
                    Reveal Locked
                  </span>
                </div>
                <p className="mt-2 text-sm text-muted">
                  The Hood reveals 48 hours after all 3,333 Citizens find a home.
                </p>
                <p className="mt-1 text-xs font-medium uppercase tracking-widest text-muted/70">
                  Reveal: 48 hours after sold out
                </p>
              </div>
            </motion.div>

            {/* right content block — reveals from the right, staggered rows */}
            <motion.ul
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, margin: "-12% 0px" }}
              variants={{
                hidden: {},
                show: { transition: { staggerChildren: 0.09 } },
              }}
              className="divide-y divide-white/[0.07] overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.02]"
            >
              {POINTS.map((p) => (
                <motion.li
                  key={p.title}
                  variants={{
                    hidden: { opacity: 0, x: 40 },
                    show: { opacity: 1, x: 0, transition: { duration: 0.6, ease: EASE } },
                  }}
                  className="flex items-start gap-4 px-5 py-4 transition-colors hover:bg-white/[0.02]"
                >
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-hood-green">
                    <p.icon className="h-5 w-5" />
                  </span>
                  <span>
                    <span className="block font-display text-base font-semibold text-white">
                      {p.title}
                    </span>
                    <span className="mt-0.5 block text-sm leading-relaxed text-muted">
                      {p.desc}
                    </span>
                    {p.link && (
                      <a
                        href={p.link.href}
                        {...EXTERNAL_LINK_PROPS}
                        className="mt-1.5 inline-flex items-center gap-1 rounded text-sm font-semibold text-hood-green transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                      >
                        {p.link.label}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </span>
                </motion.li>
              ))}
            </motion.ul>
          </div>
        </div>
      </div>
    </section>
  );
}
