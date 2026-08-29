"use client";

const CARDS = [
  { n: "01", title: "PICK 3 RWAs", desc: "Choose three assets for your weekly portfolio." },
  { n: "02", title: "CHOOSE YOUR CONVICTION", desc: "Select the asset you believe in most. Its performance counts 2X." },
  { n: "03", title: "BEAT THE MARKET", desc: "Track your portfolio and climb the live leaderboard." },
];

/** Compact three-card "How It Works" + the one-line visual flow. */
export default function HowItWorks() {
  return (
    <section className="mt-14">
      <div className="grid gap-4 md:grid-cols-3">
        {CARDS.map((c) => (
          <div key={c.n} className="card-hood p-6">
            <div className="font-display text-sm font-bold tracking-widest text-hood-green">{c.n}</div>
            <div className="mt-3 font-display text-lg font-bold uppercase tracking-tight text-white">{c.title}</div>
            <p className="mt-2 text-sm leading-relaxed text-muted">{c.desc}</p>
          </div>
        ))}
      </div>
      <p className="mt-6 text-center font-display text-sm font-semibold uppercase tracking-[0.2em] text-muted">
        SELECT 3 <span className="text-hood-green">→</span> CHOOSE 1 FOR 2X{" "}
        <span className="text-hood-green">→</span> CLIMB THE LEADERBOARD
      </p>
    </section>
  );
}
