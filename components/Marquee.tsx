"use client";

const ITEMS = [
  "BUILT ON ROBINHOOD CHAIN",
  "3,333 CITIZENS",
  "GTD FREE",
  "PUBLIC $1",
  "HOOD MARKETS",
  "PICK 3. CHOOSE 1. BEAT THE MARKET.",
];

// Repeat the set enough times that a single row is wider than any viewport,
// so the -50% loop stays seamless on ultra-wide screens.
const ROW_ITEMS = [...ITEMS, ...ITEMS, ...ITEMS];

function Row({ ariaHidden = false }: { ariaHidden?: boolean }) {
  return (
    <div className="flex shrink-0 items-center" aria-hidden={ariaHidden}>
      {ROW_ITEMS.map((item, i) => (
        <div key={`${item}-${i}`} className="flex items-center">
          <span className="px-6 text-[11px] font-semibold uppercase tracking-[0.28em] text-black/80">
            {item}
          </span>
          <span className="text-black/40">◆</span>
        </div>
      ))}
    </div>
  );
}

export default function Marquee() {
  return (
    // Fixed thin bar pinned to the very top; the navbar sits directly below it
    // (top-8) so neither ever covers hero content.
    <div className="fixed inset-x-0 top-0 z-[60] flex h-8 items-center overflow-hidden bg-hood-green">
      {/* Two identical rows translate -50% for a seamless, GPU-friendly loop */}
      <div className="flex w-max animate-marquee whitespace-nowrap">
        <Row />
        <Row ariaHidden />
      </div>
    </div>
  );
}
