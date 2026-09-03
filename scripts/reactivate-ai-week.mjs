/**
 * SAFE reactivation of a cancelled/refunded Hood Markets competition under the
 * lobby model. DRY-RUN BY DEFAULT — it reports what WOULD happen and writes
 * nothing until you pass BOTH --execute and --confirm.
 *
 * It calls the hc_market_reactivate RPC (migration 20260903_hc_market_reactivate),
 * which re-locks every refunded real entry whose wallet still holds the entry fee
 * (never overdraws, never fabricates) and reopens the waiting lobby. Wallets that
 * spent their refund are skipped and reported for a manual decision.
 *
 * ALWAYS run scripts/inspect-markets.mjs first and review the state.
 *
 * Env (--env-file=.env.local): NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 *   node --env-file=.env.local scripts/reactivate-ai-week.mjs                 # dry-run
 *   node --env-file=.env.local scripts/reactivate-ai-week.mjs --execute --confirm
 *   node --env-file=.env.local scripts/reactivate-ai-week.mjs --slug=ai-week --execute --confirm
 */
import { createClient } from "@supabase/supabase-js";

const args = new Map(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? "true"] : [a, "true"];
}));
const SLUG = args.get("slug") || "ai-week";
const EXECUTE = args.get("execute") === "true";
const CONFIRM = args.get("confirm") === "true";
const DRY = !(EXECUTE && CONFIRM);

// Mirror lib/points RATE + HC contract (single source of truth for the settle math).
const MICRO_PER_DAY_PER_NFT = (100000n * 1_000_000n).toString(); // 1e11
const CONTRACT = "0x5472204A8D4ace7D5786109663D6c4710195439D".toLowerCase();
const HC = 1_000_000n;
const toHc = (m) => (BigInt(m ?? "0") / HC).toLocaleString("en-US");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("ERROR: Supabase env not set."); process.exit(2); }
const sb = createClient(url, key, { auth: { persistSession: false } });
console.log(`Supabase host: ${new URL(url).host} | slug: ${SLUG} | mode: ${DRY ? "DRY-RUN" : "EXECUTE"}`);
if (EXECUTE && !CONFIRM) console.log("NOTE: --execute requires --confirm too; running DRY-RUN instead.");

const { data: comp, error } = await sb
  .from("hc_market_competitions").select("id, slug, status").eq("slug", SLUG).maybeSingle();
if (error) { console.error("comp read failed:", error.message); process.exit(3); }
if (!comp) { console.error(`No '${SLUG}' competition found.`); process.exit(3); }

const { data, error: rpcErr } = await sb.rpc("hc_market_reactivate", {
  p_competition_id: comp.id,
  p_now: new Date().toISOString(),
  p_micro_per_day: MICRO_PER_DAY_PER_NFT,
  p_contract: CONTRACT,
  p_dry_run: DRY,
});
if (rpcErr) { console.error("reactivate RPC failed:", rpcErr.message); process.exit(3); }
if (!data?.success) { console.error("reactivate refused:", JSON.stringify(data)); process.exit(3); }

console.log(`\nstatus: ${data.status_before} -> ${data.status_after}`);
console.log(`relocked: ${data.relocked} | skipped_insufficient (refund appears spent): ${data.skipped_insufficient}`);
console.log(`\nper-wallet:`);
for (const d of data.details ?? []) {
  console.log(`  ${d.wallet} | ${d.outcome} | fee=${toHc(d.entry_fee_micro)}HC | spendable=${toHc(d.spendable_micro)}HC`);
}

if (DRY) {
  console.log(`\nDRY-RUN only — nothing was written. Spendable shown is a CONSERVATIVE estimate`);
  console.log(`(staking accrual is settled only during a real --execute run, so real eligibility`);
  console.log(`can only be equal or higher). Re-run with --execute --confirm to apply.\n`);
} else {
  console.log(`\nApplied. Re-running is a safe no-op (idempotent). The lobby is open again and will`);
  console.log(`start automatically when it reaches the minimum. Skipped wallets keep their refund and`);
  console.log(`their old 'refunded' entry — decide those individually.\n`);
}
