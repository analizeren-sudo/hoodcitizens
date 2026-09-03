/**
 * RESET the admin PREVIEW portfolio(s) for a Hood Markets competition, so the
 * admin can then enter the SAME wallet as a REAL participant (the one-portfolio-
 * per-wallet unique constraint otherwise returns 'already_entered').
 *
 * DRY-RUN BY DEFAULT and PURE READ — it prints exactly which portfolio(s) + picks
 * would be deleted and writes nothing. Only with BOTH --execute and --confirm
 * does it delete.
 *
 * HARD SAFETY GUARD: it ONLY ever deletes portfolios with is_admin_test = true.
 * It NEVER touches a real entry, a balance or the ledger. Admin-test entries are
 * free (fee = 0) and create NO ledger row, so deleting one has ZERO balance/pool
 * impact. Picks are removed via ON DELETE CASCADE. Idempotent (a re-run with no
 * admin-test rows left is a harmless no-op).
 *
 * Env (--env-file=.env.local): NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 *   node --env-file=.env.local scripts/reset-admin-preview.mjs                 # dry-run (read-only)
 *   node --env-file=.env.local scripts/reset-admin-preview.mjs --execute --confirm
 *   node --env-file=.env.local scripts/reset-admin-preview.mjs --slug=ai-week --execute --confirm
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
  .from("hc_market_competitions").select("id, slug, status").eq("slug", SLUG).maybeSingle();
if (error) { console.error("comp read failed:", error.message); process.exit(3); }
if (!comp) { console.error(`No '${SLUG}' competition found.`); process.exit(3); }

// Only admin-test portfolios are ever in scope.
const { data: preview, error: pErr } = await sb
  .from("hc_market_portfolios")
  .select("id, wallet, status, is_admin_test, entry_fee_micro, ledger_id, conviction_ticker")
  .eq("competition_id", comp.id).eq("is_admin_test", true);
if (pErr) { console.error("portfolio read failed:", pErr.message); process.exit(3); }

if (!preview?.length) {
  console.log(`\nNo admin-test preview portfolio for '${SLUG}'. Nothing to reset — the wallet is free to enter as a real participant.\n`);
  process.exit(0);
}

// Safety: none of these may be real / fee-bearing / ledger-linked.
const unsafe = preview.filter((p) => !p.is_admin_test || BigInt(p.entry_fee_micro || "0") > 0n || p.ledger_id);
if (unsafe.length) {
  console.error(`\nBLOCKED — refusing to delete: found ${unsafe.length} portfolio(s) that are not free admin-test rows:`);
  console.error(j(unsafe));
  process.exit(5);
}

const ids = preview.map((p) => p.id);
const { data: picks } = await sb
  .from("hc_market_portfolio_assets").select("portfolio_id, ticker, is_conviction").in("portfolio_id", ids);

console.log(`\n=== ADMIN-TEST PREVIEW PORTFOLIO(S) TO RESET (${preview.length}) ===`);
for (const p of preview) {
  const mine = (picks ?? []).filter((a) => a.portfolio_id === p.id)
    .map((a) => `${a.ticker}${a.is_conviction ? "*" : ""}`).join(", ");
  console.log(`  wallet=${p.wallet} | status=${p.status} | fee=${p.entry_fee_micro} | picks=[${mine}] (conviction*)`);
}
console.log(`\nPLANNED DELETE: ${preview.length} portfolio row(s) + ${(picks ?? []).length} pick row(s) (cascade).`);
console.log(`NO ledger rows, NO balance changes, NO real entries affected.`);

if (DRY) {
  console.log(`\nDRY-RUN only — nothing was written (pure read).`);
  console.log(`Re-run with --execute --confirm to clear the preview, then enter the competition normally in the UI.\n`);
  process.exit(0);
}

// EXECUTE: delete picks first (explicit; cascade would also handle it), then portfolios.
const { error: daErr } = await sb.from("hc_market_portfolio_assets").delete().in("portfolio_id", ids);
if (daErr) { console.error("delete picks failed:", daErr.message); process.exit(3); }
const { error: dpErr, count } = await sb
  .from("hc_market_portfolios").delete({ count: "exact" })
  .in("id", ids).eq("is_admin_test", true);   // re-assert the guard at delete time
if (dpErr) { console.error("delete portfolios failed:", dpErr.message); process.exit(3); }

console.log(`\nApplied: deleted ${count ?? preview.length} admin-test portfolio(s) + their picks.`);
console.log(`The wallet is now free to enter '${SLUG}' as a REAL participant via the UI (pays the entry fee, counts toward the minimum).\n`);
