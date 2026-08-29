"use client";

import { Layers, Gift, Boxes, Eye } from "lucide-react";
import Reveal from "./ui/Reveal";
import Counter from "./ui/Counter";

const STATS = [
  { icon: Layers, value: 3333, label: "Total Supply", counter: true },
  { icon: Gift, display: "GTD FREE / PUBLIC $1", label: "Mint", accent: true, small: true },
  { icon: Boxes, display: "Robinhood Chain", label: "Network", small: true },
  { icon: Eye, display: "48H", label: "Reveal After Sellout" },
];

export default function Stats() {
  return (
    <section id="about" className="scroll-mt-28 py-8 md:py-10">
      <div className="container-hood">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {STATS.map((s, i) => (
            <Reveal key={s.label} delay={i * 0.09} y={28} blur={6}>
              <div className="card-hood group flex h-full items-center gap-4 p-5 transition-[transform,border-color,box-shadow] duration-300 will-change-transform hover:-translate-y-1 hover:border-hood-green/30 hover:shadow-[0_0_26px_-10px_rgba(200,255,0,0.55)]">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] ${
                    s.accent ? "text-hood-green" : "text-white"
                  }`}
                >
                  <s.icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div
                    className={`font-display font-bold leading-tight tracking-tight ${
                      s.small ? "text-lg" : "text-2xl md:text-3xl"
                    } ${s.accent ? "text-hood-green" : "text-white"}`}
                  >
                    {s.counter ? <Counter value={s.value!} /> : s.display}
                  </div>
                  <div className="mt-0.5 truncate text-xs font-medium uppercase tracking-widest text-muted">
                    {s.label}
                  </div>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
