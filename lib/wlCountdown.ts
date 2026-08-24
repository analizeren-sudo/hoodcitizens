/**
 * WL campaign 72h countdown — PURE helpers, zero imports, no I/O.
 *
 * The DATABASE is the enforcement authority (get_wl_campaign_settings applies the
 * deadline server-side). These helpers only drive the visual countdown and the
 * OPEN/CLOSED/EXPIRED labels, and they mirror the SQL rules so tests can pin the
 * behaviour. To avoid trusting the browser clock, the UI derives a clock OFFSET
 * from the server_now returned by the RPC and computes a server-aligned "now".
 */

/** 72 hours in seconds — the campaign window. Keep in sync with the SQL migration. */
export const WL_WINDOW_SECONDS = 72 * 60 * 60;

/** Offset to add to a local clock to align it with the DB clock: server − client. */
export function serverClockOffsetMs(serverNowMs: number, clientNowMs: number): number {
  return serverNowMs - clientNowMs;
}

/** A server-aligned "now" from a raw local clock reading + the derived offset. */
export function serverAlignedNowMs(clientNowMs: number, offsetMs: number): number {
  return clientNowMs + offsetMs;
}

/** Milliseconds remaining until the deadline, clamped at 0 (never negative). */
export function remainingMs(closesAtMs: number | null, nowMs: number): number {
  if (closesAtMs == null) return 0;
  return Math.max(0, closesAtMs - nowMs);
}

/** "HH:MM:SS" from a remaining-millisecond span (hours zero-padded to ≥2). */
export function formatHMS(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/**
 * Mirror of the SQL effective-open rule (get_wl_campaign_settings /
 * submit_wl_campaign_application): open only when the admin flag is true, a
 * deadline is set, and now() is STRICTLY before it. `nowMs` must be the
 * authoritative (server/DB) time.
 */
export function effectiveOpen(
  flag: boolean,
  closesAtMs: number | null,
  nowMs: number
): boolean {
  return flag && closesAtMs != null && nowMs < closesAtMs;
}

/**
 * Mirror of set_wl_campaign_open: opening stamps a fresh now()+72h deadline;
 * closing clears it. Reopening therefore always starts a brand-new window.
 */
export function nextDeadlineMs(
  open: boolean,
  nowMs: number,
  windowSeconds: number = WL_WINDOW_SECONDS
): number | null {
  return open ? nowMs + windowSeconds * 1000 : null;
}

export type CampaignPhase = "open" | "closed" | "expired";

/**
 * OPEN / CLOSED / EXPIRED for the admin panel and header, from the EFFECTIVE
 * open state (as returned by the RPC), the deadline and the authoritative now:
 *   - open effective          → "open"
 *   - not open, deadline past  → "expired" (auto-closed by the deadline)
 *   - otherwise                → "closed"  (manually closed / never opened)
 */
export function campaignPhase(
  effectiveOpenState: boolean,
  closesAtMs: number | null,
  nowMs: number
): CampaignPhase {
  if (effectiveOpenState) return "open";
  if (closesAtMs != null && nowMs >= closesAtMs) return "expired";
  return "closed";
}
