"use client";

/**
 * Header CTA for the WL campaign: an internal "APPLY FOR GTD WL" link with a
 * compact HH:MM:SS countdown to the server-authoritative 72h deadline. When the
 * deadline passes (or the admin closes the campaign) it becomes a disabled
 * "APPLICATIONS CLOSED" state. Enforcement is server-side; this only reflects it.
 *
 * The countdown is aligned to the DATABASE clock via an offset derived from the
 * RPC's server_now — the local Date.now() is never trusted as the DB clock.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { LINKS } from "@/lib/links";
import { fetchCampaignSettings } from "@/lib/wlCampaign";
import {
  campaignPhase,
  formatHMS,
  remainingMs,
  serverAlignedNowMs,
  serverClockOffsetMs,
} from "@/lib/wlCountdown";

export default function WlHeaderCta({
  full = false,
  onClick,
}: {
  full?: boolean;
  onClick?: () => void;
}) {
  const [settings, setSettings] = useState<{
    open: boolean;
    closesAtMs: number | null;
  } | null>(null);
  const [offsetMs, setOffsetMs] = useState(0); // server − client clock offset
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    fetchCampaignSettings().then((s) => {
      if (!active) return;
      setOffsetMs(serverClockOffsetMs(s.serverNowMs, Date.now()));
      setSettings({ open: s.open, closesAtMs: s.closesAtMs });
    });
    return () => {
      active = false;
    };
  }, []);

  // Tick once per second only while there is an active deadline to count down.
  const ticking = settings?.open === true && settings.closesAtMs != null;
  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [ticking]);

  const serverNow = serverAlignedNowMs(nowMs, offsetMs);
  const remain = settings ? remainingMs(settings.closesAtMs, serverNow) : 0;
  const phase = settings
    ? campaignPhase(settings.open, settings.closesAtMs, serverNow)
    : "loading";
  // Display as open while loading (optimistic — most visitors arrive mid-window)
  // and while genuinely open with time left. The countdown reaching 0 flips the
  // display to closed even before a re-fetch; the server rejects any late submit.
  const showOpen = phase === "loading" || (phase === "open" && remain > 0);

  const base =
    "inline-flex items-center justify-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold uppercase tracking-[0.14em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60";

  if (!showOpen) {
    // Disabled / closed state.
    return (
      <div className={full ? "w-full" : ""}>
        <span
          aria-disabled="true"
          className={`${base} cursor-not-allowed border border-white/12 bg-white/[0.03] text-muted ${
            full ? "w-full" : ""
          }`}
        >
          Applications Closed
        </span>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center gap-0.5 ${full ? "w-full" : ""}`}>
      <Link
        href={LINKS.apply}
        onClick={onClick}
        aria-label="Apply for the Hood Citizens GTD whitelist"
        className={`${base} bg-hood-green text-black hover:bg-[#d6ff33] ${
          full ? "w-full" : ""
        }`}
      >
        Apply for GTD WL
      </Link>
      {phase === "open" && settings?.closesAtMs != null && (
        <span
          aria-label="Time left to apply"
          className="font-mono text-[11px] font-semibold tabular-nums tracking-[0.2em] text-hood-green"
        >
          {formatHMS(remain)}
        </span>
      )}
    </div>
  );
}
