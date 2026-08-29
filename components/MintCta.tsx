"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LINKS } from "@/lib/links";
import { MINT_AT_MS } from "@/lib/config";

/**
 * Header/hero mint CTA. Shows "MINT SEP 2" before the mint instant and flips to
 * "MINT NOW" automatically at mint time (absolute UTC, same moment for everyone).
 * Links to the existing mint section — no invented route. `mounted` gate avoids a
 * hydration mismatch on the time-dependent label.
 */
export default function MintCta({ full = false, onClick }: { full?: boolean; onClick?: () => void }) {
  // Resolve the time-based label after mount (pure render — no Date.now() in the
  // render body). SSR shows "Mint Sep 2"; the client flips to "Mint Now" if the
  // mint instant has passed.
  const [isLive, setIsLive] = useState(false);
  useEffect(() => setIsLive(Date.now() >= MINT_AT_MS), []);
  const label = isLive ? "Mint Now" : "Mint Sep 2";

  return (
    <Link
      href={LINKS.mint}
      onClick={onClick}
      aria-label={isLive ? "Mint a Hood Citizen now" : "Hood Citizens mint opens September 2"}
      className={`inline-flex items-center justify-center gap-2 rounded-full bg-hood-green px-6 py-2.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-colors hover:bg-[#d6ff33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${
        full ? "w-full" : ""
      }`}
    >
      {isLive && <span className="h-1.5 w-1.5 rounded-full bg-black/70" />}
      {label}
    </Link>
  );
}
