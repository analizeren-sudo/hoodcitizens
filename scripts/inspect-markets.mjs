/**
 * READ-ONLY inspection of a Hood Markets competition + entries + ledger.
 *
 * It NEVER writes. Use it to see EXACTLY what happened to AI WEEK before any
 * recovery is attempted (per the lobby-model change): current status, whether it
 * was cancelled/refunded, which entries were paid/refunded, whether portfolio
 * picks survived, and a per-wallet recovery assessment.
 *
 * Env (e.g. --env-file=.env.local):
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 * Usage:
 *   node --env-file=.env.local scripts/inspect-markets.mjs              # ai-week
 *   node --env-file=.env.local scripts/inspect-markets.mjs --slug=ai-week
 */
import { createClient } from "@supabase/supabase-js";

const args = new Map(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? "true"] : [a, "true"];
  })
);
const SLUG = args.get("slug") || "ai-week";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("ERROR: Supabase env not set (NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)."); process.exit(2); }
console.log("Supabase host:", new URL(url).host, "| slug:", SLUG);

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
    console.error("=> DNS could not resolve the host. This is a local resolver/VPN issue, NOT the database.");
    console.error("   If a VPN (e.g. ProtonVPN) is active, disconnect it (or fix its DNS) and re-run. No data was touched.");
  }
  process.exit(4);
}

const sb = createClient(url, key, { auth: { persistSession: false } });
const j = (o) => JSON.stringify(o, null, 2);
const HC = 1_000_000n;
const toHc = (m) => (BigInt(m ?? "0") / HC).toLocaleString("en-US");

const { data: comp, error: e1 } = await sb
  .from("hc_market_competitions").select("*").eq("slug", SLUG).maybeSingle();
if (e1) { console.error("comp read failed:", e1.message); process.exit(3); }
if (!comp) { console.log(`No '${SLUG}' competition row found.`); process.exit(0); }

console.log(`\n=== COMPETITION (${SLUG}) ===`);
console.log(j({
  id: comp.id, status: comp.status,
  registration_opens_at: comp.registration_opens_at, starts_at: comp.starts_at, ends_at: comp.ends_at,
  min_participants: comp.min_participants, max_participants: comp.max_participants ?? "(column not yet added)",
  entry_fee_micro: comp.entry_fee_micro, entry_fee_hc: toHc(comp.entry_fee_micro),
  final_participants: comp.final_participants,
  final_entry_pool_micro: comp.final_entry_pool_micro, final_prize_pool_micro: comp.final_prize_pool_micro,
  final_burn_micro: comp.final_burn_micro,
  snapshot_taken_at: comp.snapshot_taken_at, confirmed_at: comp.confirmed_at,
  cancelled_at: comp.cancelled_at, finalized_at: comp.finalized_at,
  burn_status: comp.burn_status, reward_status: comp.reward_status, refund_status: comp.refund_status,
}));

const { data: ports, error: e2 } = await sb
  .from("hc_market_portfolios")
  .select("id, wallet, status, is_admin_test, entry_fee_micro, ledger_id, refund_ledger_id, refunded_at, locked_at, conviction_ticker, reward_micro, final_rank")
  .eq("competition_id", comp.id).order("locked_at", { ascending: true });
if (e2) { console.error("portfolios read failed:", e2.message); process.exit(3); }

let adminTest = 0, realLocked = 0, realRefunded = 0, paid = 0;
console.log(`\n=== PORTFOLIOS (${ports.length}) ===`);
for (const p of ports) {
  if (p.is_admin_test) adminTest++;
  else {
    if (p.status === "locked") realLocked++;
    if (p.status === "refunded") realRefunded++;
    if (BigInt(p.entry_fee_micro || "0") > 0n) paid++;
  }
  console.log(`  ${p.wallet} | status=${p.status} | admin_test=${p.is_admin_test} | fee=${toHc(p.entry_fee_micro)}HC | conv=${p.conviction_ticker} | entry_ledger=${p.ledger_id ? "Y" : "N"} | refund_ledger=${p.refund_ledger_id ? "Y" : "N"} | refunded_at=${p.refunded_at ?? "-"}`);
}
console.log(`\nSummary: total=${ports.length} adminTest=${adminTest} realLocked=${realLocked} realRefunded=${realRefunded} paidEntries(fee>0)=${paid}`);

const ids = ports.map((p) => p.id);
if (ids.length) {
  const { data: pa } = await sb
    .from("hc_market_portfolio_assets").select("portfolio_id, ticker, is_conviction").in("portfolio_id", ids);
  const byP = new Map();
  for (const r of pa ?? []) { const a = byP.get(r.portfolio_id) ?? []; a.push(`${r.ticker}${r.is_conviction ? "*" : ""}`); byP.set(r.portfolio_id, a); }
  console.log(`\n=== PORTFOLIO PICKS (still present? '*' = conviction) ===`);
  for (const p of ports) console.log(`  ${p.wallet}: ${(byP.get(p.id) ?? []).join(", ") || "(NONE — picks lost!)"}`);
}

const { data: adj } = await sb
  .from("hc_points_adjustments")
  .select("wallet, amount_micro, tx_type, reference, created_at")
  .in("tx_type", ["MARKET_ENTRY", "MARKET_REWARD", "MARKET_REFUND"])
  .order("created_at", { ascending: true });
const rel = (adj ?? []).filter((r) => (r.reference ?? "").includes(comp.id) || true);
console.log(`\n=== MARKET LEDGER ROWS (all MARKET_*, newest last) — ${rel.length} ===`);
let entrySum = 0n, refundSum = 0n, rewardSum = 0n;
for (const r of rel) {
  const amt = BigInt(r.amount_micro);
  if (r.tx_type === "MARKET_ENTRY") entrySum += amt;
  if (r.tx_type === "MARKET_REFUND") refundSum += amt;
  if (r.tx_type === "MARKET_REWARD") rewardSum += amt;
  console.log(`  ${r.created_at} | ${r.tx_type} | ${r.wallet} | ${toHc(amt < 0n ? -amt : amt)}HC ${amt < 0n ? "(debit)" : "(credit)"} | ${r.reference}`);
}
console.log(`\nLedger sums (HC): entries=${toHc(entrySum < 0n ? -entrySum : entrySum)}(debit) refunds=${toHc(refundSum)}(credit) rewards=${toHc(rewardSum)}(credit) | net micro=${entrySum + refundSum + rewardSum}`);

const { data: burns } = await sb.from("hc_market_burns").select("*").eq("competition_id", comp.id);
console.log(`\n=== BURN AUDIT ===\n${j(burns ?? [])}`);

const { data: snaps } = await sb
  .from("hc_market_price_snapshots").select("ticker, kind, price_raw, decimals, captured_at")
  .eq("competition_id", comp.id).order("kind", { ascending: true });
console.log(`\n=== PRICE SNAPSHOTS (${(snaps ?? []).length}) ===`);
for (const s of snaps ?? []) console.log(`  ${s.kind} | ${s.ticker} | ${s.price_raw} (dp ${s.decimals}) | ${s.captured_at}`);

/* ------------------------------- assessment ------------------------------- */
console.log(`\n=== RECOVERY ASSESSMENT (read-only) ===`);
if (["registration", "starting", "live", "finalizing", "finalized"].includes(comp.status)) {
  console.log(`  Competition is '${comp.status}' — NOT in a cancelled state. Under the new lobby model`);
  console.log(`  it will simply wait for ${comp.min_participants} players and start automatically. No entry recovery needed.`);
  if (realRefunded > 0) console.log(`  NOTE: ${realRefunded} refunded portfolios still exist and would block those wallets from re-entering (unique per wallet).`);
} else if (["cancelled", "refunding", "refunded"].includes(comp.status)) {
  console.log(`  Competition is '${comp.status}'. ${realRefunded} real entries were refunded, ${realLocked} still locked.`);
  console.log(`  Picks are preserved above (portfolio_assets are NOT deleted by a refund).`);
  console.log(`  To preserve these entrants under the lobby model, each refunded wallet must be RE-LOCKED`);
  console.log(`  (re-charge the ${toHc(comp.entry_fee_micro)}HC entry) — which is only safe if the wallet still holds`);
  console.log(`  the refunded points. Balance-safety must be checked per wallet before any write. This script`);
  console.log(`  does NOT mutate anything; share this output to decide the recovery path.`);
} else {
  console.log(`  Competition is '${comp.status}'.`);
}

console.log("\nDone (read-only — nothing was modified).");
