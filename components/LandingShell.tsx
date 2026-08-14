"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import Marquee from "@/components/Marquee";
import Navbar from "@/components/Navbar";
import Hero from "@/components/Hero";
import Countdown from "@/components/Countdown";
import Stats from "@/components/Stats";
import CommunityRegistration from "@/components/CommunityRegistration";
import CharacterShowcase from "@/components/CharacterShowcase";
import MintInfo from "@/components/MintInfo";
import WalletChecker from "@/components/WalletChecker";
import Faq from "@/components/Faq";
import Footer from "@/components/Footer";
import { sectionForPath } from "@/lib/nav";
import { scrollToSection } from "@/lib/scroll";

/**
 * The single landing experience, rendered once by the (site) route-group
 * layout so it persists across /about → /citizens → /gtd-wl … navigations
 * (no remount, no white flash). It reads the pathname and scrolls to the
 * matching section: on nav clicks (Link scroll={false}) and on direct URL load.
 */
export default function LandingShell() {
  const pathname = usePathname();
  const firstRun = useRef(true);

  useEffect(() => {
    const section = sectionForPath(pathname);
    const initial = firstRun.current;
    firstRun.current = false;

    // Home on first load already sits at the top — don't force a scroll.
    if (initial && section === null) return;

    // On first paint, wait for fonts/images/Lenis to settle so the section
    // offset is measured against the final layout.
    const delay = initial ? 360 : 0;
    const t = window.setTimeout(() => scrollToSection(section), delay);
    return () => window.clearTimeout(t);
  }, [pathname]);

  return (
    <>
      <Marquee />
      <Navbar />
      <main className="relative">
        {/* subtle global grain */}
        <div className="pointer-events-none fixed inset-0 z-[1] grain opacity-[0.03] mix-blend-overlay" />
        <Hero />
        <Countdown />
        <Stats />
        <CommunityRegistration />
        <CharacterShowcase />
        <MintInfo />
        <WalletChecker />
        <Faq />
      </main>
      <Footer />
    </>
  );
}
