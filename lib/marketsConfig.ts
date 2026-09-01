/**
 * HOOD MARKETS — shared, browser-safe configuration constants.
 *
 * Public, non-secret values only (times, fee, competition identity). The admin
 * preview allowlist and any server enforcement live in server-only modules
 * (lib/marketsAdmin.ts, lib/markets.ts). All timestamps are ABSOLUTE UTC instants
 * so every visitor worldwide sees the same countdown — never a local timezone.
 *
 * The launch instant is ALSO enforced server-side (lib/markets.ts reads
 * HOOD_MARKETS_LAUNCH_AT); this constant is the default/display value passed from
 * the server page to the client so the teaser→product flip needs no secret.
 */
import { MICRO_PER_HC } from "./points.ts";

/* -------------------------------------------------------------------------- */
/*  Key instants (UTC).                                                        */
/* -------------------------------------------------------------------------- */

/** Hood Citizens mint. */
export const MINT_AT_ISO = "2026-09-02T13:00:00Z";
export const MINT_AT_MS = Date.parse(MINT_AT_ISO);

/** Default Hood Markets public launch (override server-side via HOOD_MARKETS_LAUNCH_AT). */
export const MARKETS_LAUNCH_AT_ISO = "2026-09-02T17:00:00Z";
export const MARKETS_LAUNCH_AT_MS = Date.parse(MARKETS_LAUNCH_AT_ISO);

/* -------------------------------------------------------------------------- */
/*  Entry economics.                                                           */
/* -------------------------------------------------------------------------- */

/** Entry fee in whole HC Points. */
export const ENTRY_FEE_HC = 250_000;
/** Entry fee in micro-HC (integer ledger unit). */
export const ENTRY_FEE_MICRO = BigInt(ENTRY_FEE_HC) * MICRO_PER_HC;

/** Exactly three assets per portfolio; exactly one is the Conviction Pick. */
export const ASSETS_PER_PORTFOLIO = 3;

/* -------------------------------------------------------------------------- */
/*  First competition — AI WEEK. Times are authoritative in the DB row (seeded */
/*  by the migration); these mirror them for display defaults.                 */
/* -------------------------------------------------------------------------- */

export const AI_WEEK = {
  slug: "ai-week",
  name: "AI WEEK",
  registrationOpensISO: "2026-09-02T15:00:00Z",
  /** Registration closes AND the competition starts (shared price snapshot). */
  startsISO: "2026-09-02T17:00:00Z",
  endsISO: "2026-09-09T17:00:00Z",
} as const;

/* -------------------------------------------------------------------------- */
/*  Display helpers (UTC only — never a local timezone).                       */
/* -------------------------------------------------------------------------- */

/** e.g. "SEP 2 · 3:00 PM UTC". Always UTC. */
export function formatUtcStamp(ms: number): string {
  const d = new Date(ms);
  const mon = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][
    d.getUTCMonth()
  ];
  const day = d.getUTCDate();
  let h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  if (h === 0) h = 12;
  const mm = String(m).padStart(2, "0");
  return `${mon} ${day} · ${h}:${mm} ${ampm} UTC`;
}

/** Compact UTC clock, e.g. "15:04 UTC" (24h). Always UTC. */
export function formatUtcClock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} UTC`;
}

/** Whole-HC group-separated string from a micro-HC base-10 string. */
export function formatHcFromMicro(micro: string): string {
  const whole = BigInt(micro || "0") / MICRO_PER_HC;
  return whole.toLocaleString("en-US");
}

/** Countdown parts from a remaining-ms value (never negative). */
export function splitCountdown(remainingMs: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const s = Math.max(0, Math.floor(remainingMs / 1000));
  return {
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}
