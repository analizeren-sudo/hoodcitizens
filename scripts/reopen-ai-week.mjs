/**
 * CLEAN REOPEN of a Hood Markets competition that had ZERO real entrants
 * (e.g. AI WEEK after the old low-turnout auto-cancel), under the lobby model.
 *
 * DRY-RUN BY DEFAULT. The dry run is PURE READ — it needs no migration applied
 * and writes nothing. It prints EXACTLY which fields/rows would change. Only with
 * BOTH --execute and --confirm does it call the hc_market_reopen_clean RPC
 * (migration 20260903_hc_market_reopen_clean), which must be applied first.
 *
 * It NEVER charges/re-locks/refunds any wallet and NEVER changes an HC balance.
 * It refuses if any real (non-admin_test) portfolio exists (use reactivate then).
 *
 * ALWAYS run scripts/inspect-markets.mjs first and review the state.
 *
 * Env (--env-file=.env.local): NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 *   node --env-file=.env.local scripts/reopen-ai-week.mjs                    # dry-run (read-only)
 *   node --env-file=.env.local scripts/reopen-ai-week.mjs --execute --confirm
 *   node --env-file=.env.local scripts/reopen-ai-week.mjs --slug=ai-week --execute --confirm
 */
import { createClient } from "@supabase/supabase-js";

const args = new Map(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? "true"] : [a, "true"];
}));
const SLUG = args.get("slug") || "ai-week";
const EXECUTE = args.get("execute") === "true";
const CONFIRM = args.get("confirm") === "true";
const DRY = !(EXECUTE && CONFIRM);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("ERROR: Supabase env not set."); process.exit(2); }
const sb = createClient(url, key, { auth: { persistSession: false } });
const j = (o) => JSON.stringify(o, null, 2);

console.log(`Supabase host: ${new URL(url).host} | slug: ${SLUG} | mode: ${DRY ? "DRY-RUN (read-only)" : "EXECUTE"}`);
if (EXECUTE && !CONFIRM) console.log("NOTE: --execute requires --confirm too; running DRY-RUN instead.");

/* --- Preflight connectivity probe: surface the REAL cause of "fetch failed" --- */
try {
  const res = await fetch(new URL("/auth/v1/health", url), { method: "GET" });
  console.log(`Preflight: reachable (HTTP ${res.status}).`);
} catch (err) {
  const c = err?.cause ?? err;
  console.error("Preflight FAILED — underlying network error (not a Supabase/data problem):");
  console.error(JSON.stringify({
    message: err?.message, name: c?.name,
    code: c?.code, errno: c?.errno, syscall: c?.syscall, hostname: c?.hostname, address: c?.address,
  }, null, 2));
  if (c?.code === "ENOTFOUND" || c?.syscall === "getaddrinfo") {
    console.error("=> DNS could not resolve the host. Local resolver/VPN issue, NOT the database.");
    console.error("   If a VPN (e.g. ProtonVPN) is active, disconnect it and re-run. No data was touched.");
  }
  process.exit(4);
}

const { data: comp, error } = await sb
  .from("hc_market_competitions")
  .select("id, slug, status, cancelled_at, confirmed_at, finalized_at, snapshot_taken_at, " +
          "final_participants, final_entry_pool_micro, final_prize_pool_micro, final_burn_micro, " +
          "burn_status, reward_status, refund_status, min_participants, max_participants")
  .eq("slug", SLUG).maybeSingle();
if (error) { console.error("comp read failed:", error.message); process.exit(3); }
if (!comp) { console.error(`No '${SLUG}' competition found.`); process.exit(3); }

const REOPENABLE = ["cancelled", "refunding", "refunded", "registration", "starting"];

// --- Guards / current state (read-only) ---
const { count: realCount } = await sb
  .from("hc_market_portfolios").select("*", { count: "exact", head: true })
  .eq("competition_id", comp.id).eq("is_admin_test", false);
const { count: adminCount } = await sb
  .from("hc_market_portfolios").select("*", { count: "exact", head: true })
  .eq("competition_id", comp.id).eq("is_admin_test", true);
const { data: snaps } = await sb
  .from("hc_market_price_snapshots")
  .select("ticker, kind, price_raw, captured_at")
  .eq("competition_id", comp.id).in("kind", ["start", "final"])
  .order("kind", { ascending: true });
const { count: burnCount } = await sb
  .from("hc_market_burns").select("*", { count: "exact", head: true })
  .eq("competition_id", comp.id);

console.log(`\n=== CURRENT STATE (${SLUG}) ===`);
console.log(j({ status: comp.status, min_participants: comp.min_participants, max_participants: comp.max_participants,
  real_portfolios: realCount ?? 0, admin_test_portfolios: adminCount ?? 0,
  start_final_snapshots: (snaps ?? []).length, burn_rows: burnCount ?? 0 }));

console.log(`\n=== PLANNED CHANGE (competition row) ===`);
const plan = [
  ["status", comp.status, "registration"],
  ["cancelled_at", comp.cancelled_at, null],
  ["confirmed_at", comp.confirmed_at, null],
  ["finalized_at", comp.finalized_at, null],
  ["snapshot_taken_at", comp.snapshot_taken_at, null],
  ["final_participants", comp.final_participants, null],
  ["final_entry_pool_micro", comp.final_entry_pool_micro, null],
  ["final_prize_pool_micro", comp.final_prize_pool_micro, null],
  ["final_burn_micro", comp.final_burn_micro, null],
  ["burn_status", comp.burn_status, "none"],
  ["reward_status", comp.reward_status, "none"],
  ["refund_status", comp.refund_status, "none"],
];
for (const [f, before, after] of plan) {
  const same = String(before ?? "∅") === String(after ?? "∅");
  console.log(`  ${f}: ${before ?? "∅"} -> ${after ?? "∅"}${same ? "  (no change)" : ""}`);
}
console.log(`\n=== PLANNED DELETE (stale rows) ===`);
for (const s of snaps ?? []) console.log(`  DELETE snapshot: ${s.kind} | ${s.ticker} | price_raw=${s.price_raw} | captured_at=${s.captured_at}`);
if (!(snaps ?? []).length) console.log("  (no start/final snapshots present)");
console.log(`  DELETE burn rows: ${burnCount ?? 0}`);
console.log(`\nUNTOUCHED: ${adminCount ?? 0} admin_test portfolio(s) + picks, ledger, staking, balances, asset list.`);

// --- Guard checks reported explicitly ---
const problems = [];
if (!REOPENABLE.includes(comp.status)) problems.push(`status '${comp.status}' is not reopenable (must be one of ${REOPENABLE.join("/")})`);
if ((realCount ?? 0) > 0) problems.push(`${realCount} REAL (non-admin_test) portfolio(s) exist — refuse; use scripts/reactivate-ai-week.mjs instead`);
if (problems.length) {
  console.error(`\nBLOCKED — clean reopen is not applicable:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(5);
}

if (DRY) {
  console.log(`\nDRY-RUN only — nothing was written (this was a pure read).`);
  console.log(`After the lobby fills with ${comp.min_participants} real players, the server takes a FRESH`);
  console.log(`start snapshot and starts the full-duration competition from that instant.`);
  console.log(`Apply migration 20260903_hc_market_reopen_clean.sql, then re-run with --execute --confirm.\n`);
  process.exit(0);
}

// --- EXECUTE: atomic, idempotent RPC (requires migration applied) ---
const { data, error: rpcErr } = await sb.rpc("hc_market_reopen_clean", {
  p_competition_id: comp.id,
  p_dry_run: false,
});
if (rpcErr) { console.error("reopen RPC failed:", rpcErr.message); process.exit(3); }
if (!data?.success) { console.error("reopen refused:", j(data)); process.exit(3); }
console.log(`\nApplied:`);
console.log(j(data));
console.log(`\nDone. Lobby is OPEN and waiting for ${comp.min_participants} real players. Re-running is a safe no-op.\n`);
