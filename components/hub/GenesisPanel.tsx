"use client";

/**
 * Genesis status panel — the single, comprehensive surface for EVERY Genesis
 * lifecycle state in the Citizens Hub. It replaces the old recovery-only banner
 * so a wallet always sees an accurate, honest message for exactly where it sits
 * in the Genesis lifecycle:
 *
 *   pre_activation         → renders nothing (system dormant; window not opened).
 *   recovery + eligible    → "Genesis secured" while the 24h timer runs.
 *   recovery + pending     → "Hold ANY Hood Citizen from the Genesis collection".
 *   recovery + non-minter  → "Buying a Citizen does NOT grant Genesis".
 *   locked  + locked_active→ permanent "Genesis Citizen" confirmation.
 *   locked  + ineligible   → terminal "window closed, did not qualify".
 *   locked  + revoked      → terminal "permanently revoked (holds none)".
 *
 * TIMER TRUST MODEL: the deadline (`windowEndsAt`) is server-derived and the
 * countdown is anchored to the SERVER clock captured at fetch time
 * (`serverTimeMs`), advanced only by locally-measured elapsed time since that
 * fetch. It is therefore immune to the browser clock being changed, and cannot
 * be extended by refreshing, reconnecting, or redeploying — every re-fetch
 * simply re-reads the same immutable server deadline. The countdown is DISPLAY
 * ONLY; all real authorization is recomputed server-side from the same
 * timestamp on every request.
 */
import { useEffect, useState } from "react";
import { Sparkles, ShieldCheck, AlertTriangle, Info, XCircle } from "lucide-react";
import type { GenesisStatus } from "@/lib/hubClient";

function fmt(ms: number): string {
  if (ms <= 0) return "00H 00M 00S";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}H ${pad(m)}M ${pad(sec)}S`;
}

type Tone = "green" | "amber" | "red" | "neutral";

const TONE: Record<
  Tone,
  { wrap: string; icon: string; title: string; timer: string }
> = {
  green: {
    wrap: "border-hood-green/40 from-hood-green/[0.08]",
    icon: "border-hood-green/40 bg-hood-green/[0.06] text-hood-green",
    title: "text-hood-green",
    timer: "text-hood-green",
  },
  amber: {
    wrap: "border-amber-400/40 from-amber-400/[0.08]",
    icon: "border-amber-400/40 bg-amber-400/[0.06] text-amber-300",
    title: "text-amber-300",
    timer: "text-amber-300",
  },
  red: {
    wrap: "border-red-500/40 from-red-500/[0.08]",
    icon: "border-red-500/40 bg-red-500/[0.06] text-red-300",
    title: "text-red-300",
    timer: "text-red-300",
  },
  neutral: {
    wrap: "border-white/12 from-white/[0.04]",
    icon: "border-white/15 bg-white/[0.04] text-muted",
    title: "text-white",
    timer: "text-white",
  },
};

type PanelContent = {
  tone: Tone;
  icon: typeof Sparkles;
  title: string;
  body: string;
  /** Show the live recovery countdown (recovery phase only). */
  showTimer: boolean;
};

/** Map the server-authoritative status into exactly one panel, or null. */
function resolve(status: GenesisStatus): PanelContent | null {
  const { phase, state, isOriginalMinter } = status;

  if (phase === "pre_activation") return null; // dormant — window not opened

  if (phase === "recovery") {
    if (state === "recovery_eligible") {
      return {
        tone: "green",
        icon: Sparkles,
        title: "Genesis Recovery — Secured",
        body:
          "You qualify as a Genesis Citizen. Keep holding at least one Hood Citizen from the Genesis collection until the window closes to lock it in permanently — it doesn't have to be one you originally minted.",
        showTimer: true,
      };
    }
    if (isOriginalMinter) {
      // recovery_pending — original minter not currently holding any Genesis token.
      return {
        tone: "amber",
        icon: AlertTriangle,
        title: "Genesis Recovery — Action Needed",
        body:
          "You are an original Genesis minter but don't currently hold any Hood Citizen. Acquire ANY Hood Citizen from the Genesis collection before the timer ends — it doesn't have to be one you originally minted. This is the only way, and the only time, to recover Genesis.",
        showTimer: true,
      };
    }
    // Non-minter during recovery.
    return {
      tone: "neutral",
      icon: Info,
      title: "Genesis Recovery Window",
      body:
        "Genesis Citizen status belongs only to the wallets that originally minted. Buying a Hood Citizen — even a Genesis one minted by someone else — does NOT grant Genesis Citizen status.",
      showTimer: true,
    };
  }

  // phase === "locked" (window closed).
  if (state === "locked_active") {
    return {
      tone: "green",
      icon: ShieldCheck,
      title: "Genesis Citizen — Secured",
      body:
        "Your Genesis Citizen status is locked in. Keep holding at least one Hood Citizen from the Genesis collection to retain it — it doesn't have to be one you originally minted.",
      showTimer: false,
    };
  }
  if (state === "permanently_revoked") {
    return {
      tone: "red",
      icon: XCircle,
      title: "Genesis Status Revoked",
      body:
        "This wallet was a Genesis Citizen but no longer holds any Hood Citizen from the Genesis collection. Genesis status is permanently revoked and cannot be recovered — even by buying back.",
      showTimer: false,
    };
  }
  if (isOriginalMinter) {
    // ineligible, or recovery_pending awaiting the reconcile that finalizes it.
    return {
      tone: "neutral",
      icon: XCircle,
      title: "Genesis Recovery Window Closed",
      body:
        "The one-time 24-hour Genesis recovery window has closed and this wallet did not qualify. Genesis eligibility is now permanently locked — it can no longer be obtained.",
      showTimer: false,
    };
  }
  // Non-minter after close: nothing to say.
  return null;
}

export default function GenesisPanel({
  status,
  anchorMs,
}: {
  status: GenesisStatus | null;
  anchorMs: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!status) return null;
  const content = resolve(status);
  if (!content) return null;

  // Server-authoritative remaining time: server clock at fetch + client elapsed.
  let remaining: number | null = null;
  if (content.showTimer && status.windowEndsAt) {
    const serverNow = status.serverTimeMs + (now - anchorMs);
    const endsAt = Date.parse(status.windowEndsAt);
    const r = endsAt - serverNow;
    remaining = Number.isFinite(r) ? Math.max(0, r) : null;
  }

  const t = TONE[content.tone];
  const Icon = content.icon;

  return (
    <div className={`mb-8 overflow-hidden rounded-2xl border bg-gradient-to-r to-transparent p-5 md:p-6 ${t.wrap}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${t.icon}`}>
            <Icon className="h-4 w-4" />
          </span>
          <div>
            <div className={`font-display text-sm font-bold uppercase tracking-[0.18em] ${t.title}`}>
              {content.title}
            </div>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">{content.body}</p>
          </div>
        </div>
        {content.showTimer && remaining !== null && (
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-[0.24em] text-muted">Closes in</div>
            <div className={`font-mono text-xl font-bold tabular-nums ${t.timer}`}>{fmt(remaining)}</div>
          </div>
        )}
      </div>
    </div>
  );
}
