import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin, isAdminConfigured } from "@/lib/supabaseAdmin";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { handleWlApply } from "@/lib/wlCampaignApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST → submit a NEW WL campaign application.
 *
 * This is the ONLY public entry point for the campaign. The browser posts here
 * instead of calling the `submit_wl_campaign_application` RPC directly, and the
 * migration revokes that RPC from anon/authenticated so it can only be invoked
 * by the service-role client below. That makes the IP rate limit unbypassable:
 * an attacker can no longer hit the RPC straight through PostgREST to flood the
 * table with unique wallets/usernames.
 *
 * All ordering, guards, whitelist and error sanitization live in the pure,
 * unit-tested handler (lib/wlCampaignApi.ts); this route only supplies the real
 * IP limiter and the service-role RPC caller.
 */
const RATE_LIMIT = 5; // submissions per window, per IP
const RATE_WINDOW_MS = 60_000; // 1 minute
const MAX_BODY_BYTES = 2048;

export async function POST(req: NextRequest) {
  const result = await handleWlApply(
    {
      contentType: req.headers.get("content-type"),
      contentLength: parseLength(req.headers.get("content-length")),
      readBody: () => req.text(),
    },
    {
      rateCheck: () =>
        rateLimit(
          "wl_campaign_apply",
          clientIp(req),
          RATE_LIMIT,
          RATE_WINDOW_MS
        ),
      configured: isAdminConfigured,
      callRpc: async (args) => {
        const { data, error } = await supabaseAdmin().rpc(
          "submit_wl_campaign_application",
          args
        );
        return { data, error };
      },
      maxBodyBytes: MAX_BODY_BYTES,
    }
  );

  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

function parseLength(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
