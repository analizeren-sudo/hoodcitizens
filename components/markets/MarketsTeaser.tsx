"use client";

import MarketsCountdown from "./MarketsCountdown";

/**
 * Pre-launch teaser. Shown to normal visitors until the public launch instant.
 * The countdown is server-aligned and, on reaching zero, calls `onLaunch` to
 * re-fetch state so the teaser flips to the live product WITHOUT a manual refresh.
 * The launch gate is also enforced server-side (state/enter routes).
 */
export default function MarketsTeaser({
  launchAtMs,
  serverOffsetMs,
  onLaunch,
}: {
  launchAtMs: number;
  serverOffsetMs: number;
  onLaunch: () => void;
}) {
  return (
    <div className="mx-auto max-w-3xl px-1 py-10 text-center md:py-16">
      <span className="eyebrow justify-center text-hood-green">
        <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
        Robinhood Chain · RWA Competition
      </span>

      <h1 className="mt-6 font-display text-5xl font-bold uppercase leading-[0.95] tracking-tightest text-white sm:text-6xl md:text-7xl">
        HOOD MARKETS
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
        Pick 3 RWAs. Choose your conviction. Beat the market.
      </p>

      <div className="card-hood mt-10 px-6 py-10 md:px-10 md:py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-muted">
          HOOD MARKETS OPENS IN
        </p>
        <div className="mt-8">
          <MarketsCountdown targetMs={launchAtMs} serverOffsetMs={serverOffsetMs} onComplete={onLaunch} />
        </div>

        <div className="mx-auto mt-10 grid max-w-md gap-3 text-left sm:grid-cols-2">
          <StampRow label="MINT" value="SEP 2 · 2:00 PM UTC" />
          <StampRow label="HOOD MARKETS" value="SEP 2 · 5:00 PM UTC" />
        </div>
        <p className="mt-6 text-sm text-muted">Launching three hours after the Hood Citizens mint.</p>

        <a
          href="https://opensea.io/collection/hood-citizens-nfts/overview"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 inline-flex items-center justify-center rounded-full border border-hood-green/60 bg-hood-green/[0.06] px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-hood-green transition-colors hover:border-hood-green hover:bg-hood-green/[0.12] hover:text-[#d6ff33]"
        >
          View on OpenSea
        </a>

        <span
          aria-disabled="true"
          className="mt-8 inline-flex cursor-not-allowed items-center justify-center rounded-full border border-white/12 bg-white/[0.03] px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-muted"
        >
          Market Opens Soon
        </span>
      </div>

      <p className="mt-6 text-center text-[11px] leading-relaxed text-muted/60">
        HC Points are a free participation record with no monetary value. Hood Markets is a
        fantasy competition — it does not execute real trades or custody real-world assets.
      </p>
    </div>
  );
}

function StampRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.24em] text-muted">{label}</div>
      <div className="mt-1 font-display text-sm font-bold tracking-tight text-hood-green">{value}</div>
    </div>
  );
}
