"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MARKETS_LAUNCH_AT_MS } from "@/lib/marketsConfig";

/**
 * Header "Markets" link → /citizens/markets, with a SOON badge before the public
 * launch instant that flips to LIVE afterwards (absolute UTC). The badge label is
 * computed after mount to avoid a hydration mismatch; the authoritative gate is
 * server-side regardless.
 */
export default function MarketsNavLink({ mobile = false, onClick }: { mobile?: boolean; onClick?: () => void }) {
  const pathname = usePathname();
  // Resolve launch state after mount (pure render — no Date.now() during render).
  const [isLive, setIsLive] = useState(false);
  useEffect(() => setIsLive(Date.now() >= MARKETS_LAUNCH_AT_MS), []);
  const active = pathname?.startsWith("/citizens/markets");

  if (mobile) {
    return (
      <Link
        href="/citizens/markets"
        onClick={onClick}
        className={`flex items-center gap-3 border-b border-white/5 py-5 text-4xl font-semibold tracking-tight transition-colors ${
          active ? "text-hood-green" : "text-white"
        }`}
      >
        Markets
        <Badge isLive={isLive} />
      </Link>
    );
  }

  return (
    <Link
      href="/citizens/markets"
      className={`group relative inline-flex items-center gap-1.5 rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${
        active ? "text-hood-green" : "text-muted hover:text-white"
      }`}
    >
      Markets
      <Badge isLive={isLive} />
    </Link>
  );
}

function Badge({ isLive }: { isLive: boolean }) {
  return (
    <span
      className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest ${
        isLive
          ? "bg-hood-green text-black"
          : "border border-hood-green/40 bg-hood-green/[0.08] text-hood-green"
      }`}
    >
      {isLive ? "Live" : "Soon"}
    </span>
  );
}
