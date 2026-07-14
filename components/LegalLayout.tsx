import { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * Shared shell for the static legal pages (/terms, /privacy, /mint-disclaimer).
 * Keeps the black + neon-green identity without pulling in the anchor-based
 * marketing navbar (whose #hash links don't exist on these routes).
 */
export default function LegalLayout({
  title,
  updated,
  children,
}: {
  title: string;
  updated?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-base text-white">
      <header className="border-b border-white/[0.06] bg-base/80 backdrop-blur-xl">
        <div className="container-hood flex h-16 items-center justify-between">
          <Link
            href="/"
            className="group flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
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
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-hood-green/60 hover:text-hood-green focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to site
          </Link>
        </div>
      </header>

      <main className="container-hood py-12 md:py-16">
        <div className="mx-auto max-w-2xl">
          <h1 className="font-display text-4xl font-bold uppercase tracking-tightest sm:text-5xl">
            {title}
          </h1>
          {updated && (
            <p className="mt-3 text-xs uppercase tracking-widest text-muted">
              Last updated {updated}
            </p>
          )}
          <div className="mt-8 space-y-6 leading-relaxed text-muted [&_a]:text-hood-green [&_a:hover]:underline [&_h2]:mt-8 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white [&_li]:ml-1 [&_strong]:text-white [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
            {children}
          </div>

          <p className="mt-12 border-t border-white/[0.06] pt-6 text-[11px] leading-relaxed text-muted/70">
            Independent community project. Not affiliated with Robinhood Markets,
            Inc. This page does not constitute financial advice.
          </p>
        </div>
      </main>
    </div>
  );
}
