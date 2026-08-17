/**
 * Server-only cron authorization. Scheduled jobs must present the CRON_SECRET
 * as `Authorization: Bearer <secret>` (Vercel Cron sends this automatically when
 * CRON_SECRET is set). If CRON_SECRET is unset the endpoints refuse to run so a
 * public URL can never trigger an unauthenticated build.
 */
import "server-only";
import type { NextRequest } from "next/server";

export function isCronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed
  const authz = req.headers.get("authorization") ?? "";
  const m = authz.match(/^Bearer\s+(.+)$/i);
  const provided = m?.[1]?.trim();
  return provided === secret;
}
