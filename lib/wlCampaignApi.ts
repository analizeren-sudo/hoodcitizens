/**
 * NEW WL Campaign ("Next Chapter") — PURE request handler core for the public
 * submission API route (app/api/wl-campaign/apply/route.ts).
 *
 * Dependency-injected and free of any `server-only` import (unlike
 * lib/rateLimit and lib/supabaseAdmin) so the full request lifecycle can be
 * unit-tested in isolation (tests/wlCampaignApi.test.ts), exactly like the
 * other pure modules in lib/. The route supplies the real IP rate limiter and
 * the service-role Supabase RPC caller; this module owns the ordering, guards,
 * whitelist and error sanitization.
 *
 * Security posture:
 *   - IP rate limit runs FIRST, before the body is even read or any DB work.
 *   - Only evm_wallet / x_username / discord_username / (sanitized) source are
 *     forwarded; every other field in the payload is dropped.
 *   - The SQL RPC remains the single validation/normalization authority and the
 *     DB unique indexes remain the final duplicate protection.
 *   - Internal DB error text is NEVER surfaced — failures collapse to
 *     { success:false, code:"unknown_error" }.
 *
 * Intentionally import-free (no server-only, no sibling modules) so it runs
 * verbatim under `node --test` like the other pure lib/ modules.
 */

/** JSON envelope returned to the browser (mirrors the RPC's friendly shape). */
export type WlApplyBody = { success: boolean; code: string } & Record<
  string,
  unknown
>;

export type WlApplyResult = {
  status: number;
  body: WlApplyBody;
  headers?: Record<string, string>;
};

export type WlApplyRpcArgs = {
  p_evm_wallet: string;
  p_x_username: string;
  p_discord_username: string;
  p_source: string | null;
};

export type WlApplyDeps = {
  /** IP fixed-window check. Called once, BEFORE the body is read. */
  rateCheck: () => { allowed: boolean; retryAfterSec: number };
  /** Whether the trusted server (service-role client) is configured. */
  configured: boolean;
  /** Invoke the protected submit RPC via the service-role client. */
  callRpc: (args: WlApplyRpcArgs) => Promise<{ data: unknown; error: unknown }>;
  /** Hard cap on the request body. Defaults to 2 KB. */
  maxBodyBytes?: number;
};

export type WlApplyRequest = {
  contentType: string | null;
  contentLength: number | null;
  /** Read the raw body. Only called AFTER the rate + content-type + declared
   *  length guards pass, so a throttled or malformed request never streams it. */
  readBody: () => Promise<string>;
};

const DEFAULT_MAX_BODY_BYTES = 2048;

function asStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/**
 * Sanitize a raw ?ref= value into a safe attribution slug. Mirror of
 * normalizeSource() in lib/wlCampaignValidation.ts AND the SQL RPC (lowercase,
 * keep only [a-z0-9_-], 200-char pre-truncation, 40-char cap, "organic"
 * fallback). Inlined so this handler stays import-free; the RPC re-sanitizes
 * identically and remains the authority, so there is no drift risk.
 */
function sanitizeSource(raw: string): string {
  const slug = raw
    .slice(0, 200)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 40);
  return slug || "organic";
}

function reject(status: number, code: string): WlApplyResult {
  return { status, body: { success: false, code } };
}

export async function handleWlApply(
  req: WlApplyRequest,
  deps: WlApplyDeps
): Promise<WlApplyResult> {
  const maxBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  // 1. IP rate limit FIRST — before reading the body or any DB work.
  const rate = deps.rateCheck();
  if (!rate.allowed) {
    return {
      status: 429,
      body: { success: false, code: "rate_limited" },
      headers: { "Retry-After": String(Math.max(1, rate.retryAfterSec)) },
    };
  }

  // 2. Trusted server must be configured (never leak why beyond a generic code).
  if (!deps.configured) return reject(503, "unknown_error");

  // 3. Content-Type must be JSON.
  if (!(req.contentType ?? "").toLowerCase().includes("application/json")) {
    return reject(415, "bad_request");
  }

  // 4. Reject an oversized body by its declared length before streaming it.
  if (req.contentLength != null && req.contentLength > maxBytes) {
    return reject(413, "bad_request");
  }

  // 5. Now read the body, and re-check the real byte length.
  const raw = await req.readBody();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    return reject(413, "bad_request");
  }

  // 6. Parse JSON safely.
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return reject(400, "bad_request");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return reject(400, "bad_request");
  }
  const body = parsed as Record<string, unknown>;

  // 7. Require the three SELF-CONFIRMED community actions (like / repost /
  //    comment on the latest X post), each exactly boolean true. These award NO
  //    HC and are NOT verified through any X API — they are an honor-system gate
  //    on the WL form. Rejected BEFORE the submit RPC is ever called, so a
  //    tampered client that skips the checkboxes cannot apply.
  if (body.liked !== true || body.reposted !== true || body.commented !== true) {
    return { status: 200, body: { success: false, code: "social_actions_required" } };
  }

  // 8. Whitelist ONLY the four accepted inputs. The RPC is the validation and
  //    normalization authority; source is additionally sanitized here. The three
  //    confirmations are used only as a gate above and are NEVER forwarded/stored.
  const args: WlApplyRpcArgs = {
    p_evm_wallet: asStr(body.evm_wallet),
    p_x_username: asStr(body.x_username),
    p_discord_username: asStr(body.discord_username),
    p_source: sanitizeSource(asStr(body.source)),
  };

  // 9. Call the protected RPC server-side; sanitize every failure mode.
  let data: unknown;
  let error: unknown;
  try {
    ({ data, error } = await deps.callRpc(args));
  } catch {
    return reject(500, "unknown_error");
  }
  if (error) return reject(502, "unknown_error");

  const result = data as { success?: unknown } | null;
  if (!result || typeof result.success !== "boolean") {
    return reject(502, "unknown_error");
  }

  // 9. Pass the RPC's friendly result through verbatim (submitted /
  //    campaign_closed / duplicate_* / invalid_*). Business-logic rejections stay
  //    HTTP 200 so the client always reads one { success, code } envelope.
  return { status: 200, body: result as WlApplyBody };
}
