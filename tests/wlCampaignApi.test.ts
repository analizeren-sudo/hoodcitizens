import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  handleWlApply,
  type WlApplyDeps,
  type WlApplyRequest,
  type WlApplyRpcArgs,
} from "../lib/wlCampaignApi.ts";

/**
 * Focused tests for the public WL submission API handler
 * (lib/wlCampaignApi.ts, wired by app/api/wl-campaign/apply/route.ts). They
 * exercise the full request lifecycle with injected fakes for the IP rate
 * limiter and the service-role RPC caller, so no server-only import or live
 * Supabase is needed. Two static guards additionally assert the browser no
 * longer calls the RPC directly and the migration revokes it from anon.
 */

const JSON_CT = "application/json";

/**
 * Build a request whose body is JSON.stringify(payload). For object payloads the
 * three self-confirmed community actions default to true (so the pre-RPC social
 * gate passes) unless the payload overrides them or opts.withConfirms is false.
 */
function jsonReq(
  payload: unknown,
  over: Partial<WlApplyRequest> = {},
  opts: { withConfirms?: boolean } = {}
): { req: WlApplyRequest; reads: { count: number } } {
  const withConfirms = opts.withConfirms !== false;
  const merged =
    withConfirms && payload && typeof payload === "object" && !Array.isArray(payload)
      ? { liked: true, reposted: true, commented: true, ...(payload as Record<string, unknown>) }
      : payload;
  const raw = typeof merged === "string" ? merged : JSON.stringify(merged);
  const reads = { count: 0 };
  const req: WlApplyRequest = {
    contentType: JSON_CT,
    contentLength: Buffer.byteLength(raw, "utf8"),
    readBody: async () => {
      reads.count += 1;
      return raw;
    },
    ...over,
  };
  return { req, reads };
}

/** Deps that allow the request and record what the RPC was called with. */
function deps(over: Partial<WlApplyDeps> = {}): {
  d: WlApplyDeps;
  rpcCalls: WlApplyRpcArgs[];
} {
  const rpcCalls: WlApplyRpcArgs[] = [];
  const d: WlApplyDeps = {
    rateCheck: () => ({ allowed: true, retryAfterSec: 0 }),
    configured: true,
    callRpc: async (args) => {
      rpcCalls.push(args);
      return {
        data: { success: true, code: "submitted", status: "pending" },
        error: null,
      };
    },
    maxBodyBytes: 2048,
    ...over,
  };
  return { d, rpcCalls };
}

// ---- success --------------------------------------------------------------
test("successful submission → 200 + RPC friendly result forwarded", async () => {
  const { req } = jsonReq({
    evm_wallet: "0x" + "a".repeat(40),
    x_username: "hood",
    discord_username: "hoodcitizen",
    source: "discord",
  });
  const { d, rpcCalls } = deps();
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.code, "submitted");
  assert.equal(rpcCalls.length, 1);
  // Only the four whitelisted params are forwarded.
  assert.deepEqual(Object.keys(rpcCalls[0]).sort(), [
    "p_discord_username",
    "p_evm_wallet",
    "p_source",
    "p_x_username",
  ]);
});

test("only whitelisted fields are forwarded; extras (e.g. status) are dropped", async () => {
  const { req } = jsonReq({
    evm_wallet: "0x" + "b".repeat(40),
    x_username: "hood",
    discord_username: "hoodcitizen",
    source: "MyCollab!!",
    status: "approved", // attacker-supplied — must NOT reach the RPC
    id: "00000000-0000-0000-0000-000000000000",
  });
  const { d, rpcCalls } = deps();
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  const call = rpcCalls[0] as Record<string, unknown>;
  assert.equal("status" in call, false);
  assert.equal("id" in call, false);
  // The self-confirmation booleans gate the request but are NEVER forwarded.
  assert.equal("liked" in call, false);
  assert.equal("reposted" in call, false);
  assert.equal("commented" in call, false);
  // source is sanitized to a safe slug server-side.
  assert.equal(call.p_source, "mycollab");
});

/* ---- WL social-action confirmation gate ---------------------------------- */
test("missing all confirmations → social_actions_required, RPC never called", async () => {
  const { req } = jsonReq(
    { evm_wallet: "0x" + "a".repeat(40), x_username: "hood", discord_username: "hoodcitizen" },
    {},
    { withConfirms: false }
  );
  const { d, rpcCalls } = deps();
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { success: false, code: "social_actions_required" });
  assert.equal(rpcCalls.length, 0, "RPC must not run when confirmations are missing");
});

test("any single confirmation false → social_actions_required, RPC never called", async () => {
  for (const missing of ["liked", "reposted", "commented"] as const) {
    const { req } = jsonReq({
      evm_wallet: "0x" + "a".repeat(40),
      [missing]: false,
    });
    const { d, rpcCalls } = deps();
    const res = await handleWlApply(req, d);
    assert.equal(res.status, 200, `${missing} false → 200`);
    assert.equal(res.body.code, "social_actions_required", `${missing} false → gated`);
    assert.equal(rpcCalls.length, 0, `${missing} false → RPC not called`);
  }
});

test("a non-boolean 'true' string does NOT satisfy the gate (exactly true required)", async () => {
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40), liked: "true" });
  const { d, rpcCalls } = deps();
  const res = await handleWlApply(req, d);
  assert.equal(res.body.code, "social_actions_required");
  assert.equal(rpcCalls.length, 0);
});

test("all three confirmations true → reaches RPC and submits", async () => {
  const { req } = jsonReq({
    evm_wallet: "0x" + "a".repeat(40),
    x_username: "hood",
    discord_username: "hoodcitizen",
    liked: true,
    reposted: true,
    commented: true,
  });
  const { d, rpcCalls } = deps();
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(rpcCalls.length, 1, "RPC runs when all three are exactly true");
});

// ---- rate limiting --------------------------------------------------------
test("rate-limited → 429 { success:false, code:'rate_limited' }, body never read", async () => {
  const { req, reads } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  let rpcCalled = false;
  const { d } = deps({
    rateCheck: () => ({ allowed: false, retryAfterSec: 42 }),
    callRpc: async () => {
      rpcCalled = true;
      return { data: { success: true }, error: null };
    },
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 429);
  assert.deepEqual(res.body, { success: false, code: "rate_limited" });
  assert.equal(res.headers?.["Retry-After"], "42");
  assert.equal(reads.count, 0, "body must not be read when rate-limited");
  assert.equal(rpcCalled, false, "RPC must not run when rate-limited");
});

// ---- malformed JSON -------------------------------------------------------
test("malformed JSON → 400 bad_request", async () => {
  const { req } = jsonReq("{ not json ");
  const res = await handleWlApply(req, deps().d);
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "bad_request");
});

test("non-object JSON (array) → 400 bad_request", async () => {
  const { req } = jsonReq([1, 2, 3]);
  const res = await handleWlApply(req, deps().d);
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "bad_request");
});

// ---- oversized body -------------------------------------------------------
test("oversized declared content-length → 413, body never read", async () => {
  const { req, reads } = jsonReq(
    { evm_wallet: "0x" + "a".repeat(40) },
    { contentLength: 999_999 }
  );
  const res = await handleWlApply(req, deps({ maxBodyBytes: 2048 }).d);
  assert.equal(res.status, 413);
  assert.equal(res.body.code, "bad_request");
  assert.equal(reads.count, 0, "declared-oversize body must not be streamed");
});

test("oversized actual body (undeclared length) → 413", async () => {
  const big = JSON.stringify({ evm_wallet: "0x", pad: "z".repeat(5000) });
  const req: WlApplyRequest = {
    contentType: JSON_CT,
    contentLength: null, // e.g. chunked; declared length absent
    readBody: async () => big,
  };
  const res = await handleWlApply(req, deps({ maxBodyBytes: 2048 }).d);
  assert.equal(res.status, 413);
  assert.equal(res.body.code, "bad_request");
});

// ---- content type ---------------------------------------------------------
test("non-JSON content type → 415 bad_request", async () => {
  const { req } = jsonReq(
    { evm_wallet: "0x" + "a".repeat(40) },
    { contentType: "text/plain" }
  );
  const res = await handleWlApply(req, deps().d);
  assert.equal(res.status, 415);
  assert.equal(res.body.code, "bad_request");
});

// ---- not configured -------------------------------------------------------
test("server unconfigured → 503 unknown_error", async () => {
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  const res = await handleWlApply(req, deps({ configured: false }).d);
  assert.equal(res.status, 503);
  assert.equal(res.body.code, "unknown_error");
});

// ---- invalid fields (RPC-produced) ----------------------------------------
test("invalid field code from RPC is propagated at 200", async () => {
  const { req } = jsonReq({ evm_wallet: "nope" });
  const { d } = deps({
    callRpc: async () => ({ data: { success: false, code: "invalid_wallet" }, error: null }),
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, "invalid_wallet");
});

// ---- campaign closed ------------------------------------------------------
test("campaign_closed is preserved", async () => {
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  const { d } = deps({
    callRpc: async () => ({ data: { success: false, code: "campaign_closed" }, error: null }),
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  assert.equal(res.body.code, "campaign_closed");
});

// ---- duplicate ------------------------------------------------------------
test("duplicate result code is propagated", async () => {
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  const { d } = deps({
    callRpc: async () => ({ data: { success: false, code: "duplicate_wallet" }, error: null }),
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 200);
  assert.equal(res.body.code, "duplicate_wallet");
});

// ---- internal error sanitization ------------------------------------------
test("RPC error object → 502 unknown_error, internal detail not leaked", async () => {
  const secret = "pg: relation leak 0xDEADBEEF at line 42";
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  const { d } = deps({
    callRpc: async () => ({ data: null, error: { message: secret, details: secret } }),
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 502);
  assert.equal(res.body.code, "unknown_error");
  assert.equal(JSON.stringify(res.body).includes("DEADBEEF"), false);
  assert.equal(JSON.stringify(res.body).includes("relation"), false);
});

test("RPC throwing → 500 unknown_error, no internal detail", async () => {
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  const { d } = deps({
    callRpc: async () => {
      throw new Error("connection string leaked postgres://secret");
    },
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 500);
  assert.equal(res.body.code, "unknown_error");
  assert.equal(JSON.stringify(res.body).includes("postgres://"), false);
});

test("RPC returning a shapeless payload → 502 unknown_error", async () => {
  const { req } = jsonReq({ evm_wallet: "0x" + "a".repeat(40) });
  const { d } = deps({
    callRpc: async () => ({ data: { unexpected: true }, error: null }),
  });
  const res = await handleWlApply(req, d);
  assert.equal(res.status, 502);
  assert.equal(res.body.code, "unknown_error");
});

// ---- static guard: browser no longer calls the RPC directly ---------------
test("client wrapper posts to the API route, not the submit RPC", () => {
  const src = readFileSync(new URL("../lib/wlCampaign.ts", import.meta.url), "utf8");
  assert.equal(
    src.includes("/api/wl-campaign/apply"),
    true,
    "submitCampaignApplication must POST to the API route"
  );
  assert.equal(
    src.includes('rpc("submit_wl_campaign_application"'),
    false,
    "browser code must not call the submit RPC directly"
  );
});

// ---- static guard: apply page uses the existing logo asset ----------------
test("apply page uses the existing repository logo asset (no generated replacement)", () => {
  const src = readFileSync(new URL("../components/WlCampaignApply.tsx", import.meta.url), "utf8");
  assert.equal(src.includes("/images/logo.png"), true, "must reference the existing logo path");
  const logo = readFileSync(new URL("../public/images/logo.png", import.meta.url));
  assert.ok(logo.length > 0, "public/images/logo.png must exist and be non-empty");
});

// ---- static guard: migration revokes the RPC from anon/authenticated ------
test("migration grants submit RPC only to service_role", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20260820_wl_campaign.sql", import.meta.url),
    "utf8"
  );
  // A revoke line that strips public + anon + authenticated.
  const revoke = sql.match(
    /revoke\s+execute\s+on\s+function\s+public\.submit_wl_campaign_application\([^)]*\)\s+from\s+([^;]+);/i
  );
  assert.ok(revoke, "expected a revoke on the submit RPC");
  const revokedFrom = revoke![1].toLowerCase();
  for (const role of ["public", "anon", "authenticated"]) {
    assert.equal(revokedFrom.includes(role), true, `revoke must include ${role}`);
  }
  // Every grant of the submit RPC must target ONLY service_role.
  const grants = [
    ...sql.matchAll(
      /grant\s+execute\s+on\s+function\s+public\.submit_wl_campaign_application\([^)]*\)\s+to\s+([^;]+);/gi
    ),
  ];
  assert.equal(grants.length >= 1, true, "expected a grant on the submit RPC");
  for (const g of grants) {
    const to = g[1].toLowerCase();
    assert.equal(to.includes("service_role"), true, "grant must target service_role");
    assert.equal(to.includes("anon"), false, "grant must NOT include anon");
    assert.equal(to.includes("authenticated"), false, "grant must NOT include authenticated");
  }
});
