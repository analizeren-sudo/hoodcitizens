"use client";

import { useState, useId, ReactNode } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Plus, ExternalLink } from "lucide-react";
import Reveal from "./ui/Reveal";
import RevealHeading from "./ui/RevealHeading";
import { LINKS, EXTERNAL_LINK_PROPS } from "@/lib/links";

const OpenSeaLink = ({ children }: { children: ReactNode }) => (
  <a
    href={LINKS.opensea}
    {...EXTERNAL_LINK_PROPS}
    className="inline-flex items-center gap-1 font-semibold text-hood-green transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
  >
    {children}
    <ExternalLink className="h-3.5 w-3.5" />
  </a>
);

type Faq = { q: string; a: ReactNode };

const FAQS: Faq[] = [
  {
    q: "Is the mint free?",
    a: "Yes. Hood Citizens is a free mint. Users only cover the standard Robinhood Chain network transaction fee.",
  },
  {
    q: "What is Citizens Hub?",
    a: "Citizens Hub is the holder dashboard for Hood Citizens. Connect your wallet to view your Citizens and access holder features.",
  },
  {
    q: "Where can I view the collection?",
    a: (
      <>
        Hood Citizens can be viewed on{" "}
        <OpenSeaLink>OpenSea</OpenSeaLink>.
      </>
    ),
  },
  {
    q: "What network is Hood Citizens on?",
    a: "Hood Citizens is built on Robinhood Chain.",
  },
  {
    q: "When does the collection reveal?",
    a: "The Hood reveals when all 3,333 Citizens find a home. The full collection reveal unlocks once every Citizen is minted.",
  },
  {
    q: "What is the Hoodmap?",
    a: (
      <>
        The Hoodmap outlines the long-term direction of the Hood Citizens
        ecosystem.{" "}
        <Link
          href={LINKS.hoodmap}
          scroll={false}
          className="font-semibold text-hood-green transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
        >
          View the Hoodmap
        </Link>
        .
      </>
    ),
  },
];

export default function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  const baseId = useId();

  return (
    <section id="faq" className="relative scroll-mt-28 py-10 md:py-14">
      <div className="container-hood">
        <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div>
            <Reveal>
              <span className="eyebrow">
                <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
                Questions
              </span>
            </Reveal>
            <RevealHeading
              lines={["FREQUENTLY", "ASKED"]}
              as="h2"
              accentLines={[1]}
              className="mt-4 font-display text-4xl font-bold uppercase leading-[0.95] tracking-tightest sm:text-5xl md:text-6xl"
            />
            <Reveal delay={0.12}>
              <p className="mt-5 max-w-xs text-muted">
                Everything you need to know before you join the Hood. Still
                curious? Reach out on X.
              </p>
            </Reveal>
          </div>

          <div className="divide-y divide-white/[0.07]">
            {FAQS.map((item, i) => {
              const isOpen = open === i;
              const panelId = `${baseId}-panel-${i}`;
              const btnId = `${baseId}-btn-${i}`;
              return (
                <Reveal key={item.q} delay={i * 0.05} y={18}>
                  <div>
                    <h3>
                      <button
                        id={btnId}
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setOpen(isOpen ? null : i)}
                        className="flex w-full items-center justify-between gap-6 py-5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                      >
                        <span
                          className={`font-display text-xl font-medium transition-colors md:text-2xl ${
                            isOpen ? "text-hood-green" : "text-white"
                          }`}
                        >
                          {item.q}
                        </span>
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-all duration-300 ${
                            isOpen
                              ? "rotate-45 border-hood-green bg-hood-green text-black"
                              : "border-white/15 text-white"
                          }`}
                        >
                          <Plus className="h-4 w-4" />
                        </span>
                      </button>
                    </h3>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          id={panelId}
                          role="region"
                          aria-labelledby={btnId}
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            height: { duration: 0.45, ease: [0.16, 1, 0.3, 1] },
                            opacity: { duration: 0.3, ease: "easeOut" },
                          }}
                          className="overflow-hidden"
                        >
                          <p className="max-w-xl pb-6 pr-10 leading-relaxed text-muted">
                            {item.a}
                          </p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
