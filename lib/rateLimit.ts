/**
 * Lightweight, dependency-free rate limiting for the Citizens Hub API routes.
 *
 * Design: per-instance in-memory fixed-window counter keyed by `${bucket}:${ip}`.
 * This is intentionally infrastructure-free (no Redis/Upstash, no new env, no DB
 * migration) so it ships with the app. On a serverless platform each instance
 * keeps its own counters, so this is BEST-EFFORT abuse protection for a single
 * client hammering one instance — it is not a global/distributed quota. It is
 * paired with the server-side ownership cache (lib/chainServer) which is what
 * actually collapses launch-day RPC load. If a hard global quota is later
 * required, swap the store here for Upstash without touching the routes.
 *
 * Server-only: never import into client code.
 */
import "server-only";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

type Counter = { count: number; resetAt: number };

const store = new Map<string, Counter>();
let lastSweep = 0;

/** Drop expired counters occasionally so the map cannot grow unbounded. */
function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, v] of store) {
    if (v.resetAt <= now) store.delete(k);
  }
}

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for). */
export function clientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export type RateResult = { allowed: boolean; retryAfterSec: number };

/**
 * Fixed-window limiter. Returns whether the call is allowed and, if not, how
 * many seconds until the window resets.
 */
export function rateLimit(
  bucket: string,
  ip: string,
  limit: number,
  windowMs: number
): RateResult {
  const now = Date.now();
  sweep(now);
  const key = `${bucket}:${ip}`;
  const cur = store.get(key);
  if (!cur || cur.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (cur.count >= limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)) };
  }
  cur.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

/** Standard 429 JSON response with a Retry-After header. */
export function tooManyRequests(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: "rate_limited" },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
  );
}

/**
 * Convenience guard: apply a limit for `bucket` to `req`. Returns a ready 429
 * response when the caller should stop, or null when the request may proceed.
 */
export function enforceRateLimit(
  req: NextRequest,
  bucket: string,
  limit: number,
  windowMs = 60_000
): NextResponse | null {
  const { allowed, retryAfterSec } = rateLimit(bucket, clientIp(req), limit, windowMs);
  return allowed ? null : tooManyRequests(retryAfterSec);
}
