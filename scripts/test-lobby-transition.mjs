/**
 * ISOLATED integration test for the Hood Markets LOBBY model (migration
 * 20260903_hood_markets_lobby.sql). It exercises the REAL RPCs against a
 * THROWAWAY, zero-entry-fee competition (so no balances/ledger are touched) and
 * DELETES it at the end (cascade). It never touches ai-week or any user balance.
 *
 * What it verifies:
 *   A. 9→10 transition: the lobby stays 'registration' until the min-th valid
 *      entry, which flips it to 'starting' (reached_min=true) — never cancelled.
 *   B. Idempotent start: hc_market_confirm → 'live', re-anchors ends_at, and a
 *      second confirm is a no-op.
 *   C. Registration closes at fill: an entry after start is 'registration_closed'.
 *   D. Refresh persistence: re-reading the row shows the transitioned state.
 *   E. Concurrency: with 9 locked, firing many entries at once starts the comp
 *      EXACTLY once (one reached_min=true; final valid count == min).
 *   F. Admin-test entries never count toward the minimum.
 *
 * Requires the 20260903 migration applied. Writes only the temp competition.
 *
 *   node --env-file=.env.local scripts/test-lobby-transition.mjs --confirm
 *   node --env-file=.env.local scripts/test-lobby-transition.mjs --confirm --min=10
 */
import { createClient } from "@supabase/supabase-js";

const args = new Map(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? "true"] : [a, "true"];
}));
if (args.get("confirm") !== "true") {
  console.error("Refusing to run without --confirm (creates + deletes a temp competition in the target DB).");
  process.exit(2);
}
const MIN = Math.max(2, parseInt(args.get("min") || "10", 10));
const MAX = Math.max(MIN, parseInt(args.get("max") || "25", 10));

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("ERROR: Supabase env not set."); process.exit(2); }
const sb = createClient(url, key, { auth: { persistSession: false } });
console.log("Supabase host:", new URL(url).host, "| MIN:", MIN, "MAX:", MAX);

const RATE = "100000000000";
const CONTRACT = "0x5472204a8d4ace7d5786109663d6c4710195439d";
const ASSETS = ["NVDA", "MSFT", "GOOGL"];
const CONV = "NVDA";
const wallet = (n) => "0x" + (0x5e17e57000000000000000000000000000000000n + BigInt(n)).toString(16).padStart(40, "0");
const nowIso = () => new Date().toISOString();

let fails = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? "PASS" : "FAIL"} — ${msg}`); if (!cond) fails++; };

async function enter(compId, n, isAdminTest = false) {
  const { data, error } = await sb.rpc("hc_market_enter", {
    p_wallet: wallet(n), p_competition_id: compId, p_assets: ASSETS, p_conviction: CONV,
    p_now: nowIso(), p_micro_per_day: RATE, p_contract: CONTRACT, p_is_admin_test: isAdminTest,
  });
  if (error) return { success: false, code: "rpc_error:" + error.message };
  return data;
}

async function makeComp(tag) {
  const slug = `zz-lobby-selftest-${tag}-${Date.now()}`;
  const opens = new Date(Date.now() - 3600_000).toISOString();
  const starts = new Date(Date.now() - 60_000).toISOString();          // in the past (irrelevant now)
  const ends = new Date(Date.now() + 7 * 86400_000).toISOString();     // +7d nominal duration
  const { data, error } = await sb.from("hc_market_competitions").insert({
    slug, name: "Lobby Self-Test", status: "registration",
    registration_opens_at: opens, starts_at: starts, ends_at: ends,
    entry_fee_micro: 0, min_participants: MIN, max_participants: MAX,
  }).select("id, slug, ends_at").single();
  if (error) throw new Error("create comp failed: " + error.message);
  const rows = ASSETS.map((t, i) => ({
    competition_id: data.id, ticker: t, name: t, token_address: CONTRACT,
    feed_address: null, sort_order: (i + 1) * 10, excluded: false,
  }));
  const { error: ae } = await sb.from("hc_market_assets").insert(rows);
  if (ae) throw new Error("seed assets failed: " + ae.message);
  return data;
}

async function status(compId) {
  const { data } = await sb.from("hc_market_competitions")
    .select("status, final_participants, ends_at, starts_at").eq("id", compId).single();
  return data;
}
async function validCount(compId) {
  const { count } = await sb.from("hc_market_portfolios")
    .select("id", { count: "exact", head: true })
    .eq("competition_id", compId).eq("status", "locked").eq("is_admin_test", false);
  return count ?? 0;
}
async function cleanup(compId) {
  await sb.from("hc_market_competitions").delete().eq("id", compId); // cascades assets/portfolios/picks
}

const created = [];
try {
  /* ---- A + B + C + D : sequential fill, start, idempotency, persistence ---- */
  console.log("\n[A] 9→10 transition (sequential)");
  const c1 = await makeComp("seq"); created.push(c1.id);
  let lastReached = false;
  for (let n = 1; n < MIN; n++) {
    const r = await enter(c1.id, n);
    if (!r.success) ok(false, `entry ${n} succeeded (got ${r.code})`);
    if (r.reached_min) lastReached = true;
  }
  const st1 = await status(c1.id);
  ok(!lastReached, `no early start before the minimum (reached_min stayed false for entries 1..${MIN - 1})`);
  ok(st1.status === "registration", `still WAITING at ${MIN - 1} players (status=${st1.status}, expected registration)`);

  const rMin = await enter(c1.id, MIN);
  const stMin = await status(c1.id);
  ok(rMin.success && rMin.reached_min === true, `the ${MIN}th entry reports reached_min=true`);
  ok(rMin.valid_participants === MIN, `valid_participants == ${MIN} (got ${rMin.valid_participants})`);
  ok(stMin.status === "starting", `lobby closed → status 'starting' (got ${stMin.status})`);

  console.log("\n[B] idempotent start via hc_market_confirm");
  const confNow = nowIso();
  const { data: conf1 } = await sb.rpc("hc_market_confirm", { p_competition_id: c1.id, p_now: confNow });
  const stLive = await status(c1.id);
  ok(conf1.success && stLive.status === "live", `confirm → live (got ${stLive.status})`);
  ok(stLive.final_participants === MIN, `final_participants frozen at ${MIN} (got ${stLive.final_participants})`);
  ok(new Date(stLive.ends_at).getTime() > Date.now() + 6.9 * 86400_000, `ends_at re-anchored to ~+7d from actual start`);
  const { data: conf2 } = await sb.rpc("hc_market_confirm", { p_competition_id: c1.id, p_now: nowIso() });
  const stLive2 = await status(c1.id);
  ok(conf2.noop === true && stLive2.status === "live" && stLive2.final_participants === MIN,
     `second confirm is a no-op (status/participants unchanged)`);

  console.log("\n[C] registration closes at fill");
  const rAfter = await enter(c1.id, MIN + 1);
  ok(rAfter.success === false && rAfter.code === "registration_closed",
     `entry after start rejected registration_closed (got ${rAfter.code})`);

  console.log("\n[D] refresh persistence");
  const stReread = await status(c1.id);
  const cntReread = await validCount(c1.id);
  ok(stReread.status === "live", `re-read status persists as live`);
  ok(cntReread === MIN, `re-read locked count persists at ${MIN} (got ${cntReread})`);

  /* ---- E : concurrency at the boundary ---- */
  console.log("\n[E] concurrent joins start the competition exactly once");
  const c2 = await makeComp("race"); created.push(c2.id);
  for (let n = 1; n < MIN; n++) {
    const r = await enter(c2.id, n);
    if (!r.success) ok(false, `pre-fill entry ${n} (got ${r.code})`);
  }
  const K = 6; // fire K entrants at once with MIN-1 already locked
  const results = await Promise.all(Array.from({ length: K }, (_, i) => enter(c2.id, MIN + i)));
  const reached = results.filter((r) => r.success && r.reached_min).length;
  const succeeded = results.filter((r) => r.success).length;
  const closed = results.filter((r) => !r.success && r.code === "registration_closed").length;
  const finalCount = await validCount(c2.id);
  const st2 = await status(c2.id);
  ok(reached === 1, `EXACTLY ONE concurrent entry reached the minimum (got ${reached})`);
  ok(succeeded === 1, `only one of the ${K} concurrent entries locked in (got ${succeeded})`);
  ok(closed === K - 1, `the other ${K - 1} were rejected registration_closed (got ${closed})`);
  ok(finalCount === MIN, `final valid count == ${MIN}, never overfilled (got ${finalCount})`);
  ok(st2.status === "starting", `race comp ended in 'starting' (got ${st2.status})`);

  /* ---- F : admin-test entries never count ---- */
  console.log("\n[F] admin-test entries never trigger the start");
  const c3 = await makeComp("admin"); created.push(c3.id);
  let anyReached = false;
  for (let n = 1; n <= MIN + 2; n++) {
    const r = await enter(c3.id, 900 + n, true); // isAdminTest = true
    if (r.reached_min) anyReached = true;
  }
  const st3 = await status(c3.id);
  const cnt3 = await validCount(c3.id);
  ok(!anyReached && st3.status === "registration", `${MIN + 2} admin-test entries did NOT start the comp (status=${st3.status})`);
  ok(cnt3 === 0, `admin-test entries excluded from the valid count (got ${cnt3})`);

} catch (e) {
  console.error("\nFATAL:", e.message);
  fails++;
} finally {
  console.log("\n=== cleanup ===");
  for (const id of created) { await cleanup(id); console.log(`  deleted temp competition ${id}`); }
}

console.log(`\n${fails === 0 ? "ALL CHECKS PASSED ✅" : `${fails} CHECK(S) FAILED ❌`}`);
process.exit(fails === 0 ? 0 : 1);
