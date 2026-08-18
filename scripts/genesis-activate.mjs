/**
 * Hood Citizens — Genesis recovery window activator (LOCAL / ADMIN, one-time).
 *
 * Opens the SINGLE, one-time 24-hour Genesis recovery window by calling the
 * existing `hc_genesis_activate_recovery` RPC — so activation never requires
 * hand-writing raw SQL in the Supabase dashboard.
 *
 * SAFE BY DEFAULT: with no flags this only PRINTS the current Genesis config
 * (finalized? already activated? window start/end). It changes nothing unless
 * you pass BOTH `--activate` and `--confirm`.
 *
 * IMPOSSIBLE TO ACTIVATE TWICE:
 *   1. This script refuses to call the RPC if the config already shows
 *      `recovery_activated = true` (it prints the existing window instead).
 *   2. The RPC itself is one-way and returns `already_activated` if the window
 *      was ever opened — so even a forced/concurrent double run cannot restart,
 *      extend, or reset the 24h window.
 *
 * The window is always exactly 24h (86400s) unless `--duration-seconds N` is
 * given (kept for testing/staging only).
 *
 * Usage (load env explicitly so nothing is guessed):
 *   node --env-file=.env.local scripts/genesis-activate.mjs                 # status only (default)
 *   node --env-file=.env.local scripts/genesis-activate.mjs --status        # same, explicit
 *   node --env-file=.env.local scripts/genesis-activate.mjs --activate --confirm   # OPEN the 24h window (one-time)
 *
 * Env used:
 *   NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY   (REQUIRED — service role)
 */
const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const flagVal = (f) => {
  const i = args.indexOf(f);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};

const WANT_ACTIVATE = hasFlag("--activate");
const CONFIRMED = hasFlag("--confirm");
const DURATION_SECONDS = Number(flagVal("--duration-seconds") ?? 86400);

function die(msg) {
  console.error(`\n❌ ${msg}\n`);
  process.exit(1);
}

async function sbClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    die(
      "Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (service role) to run this.\n" +
        "   Tip: node --env-file=.env.local scripts/genesis-activate.mjs"
    );
  }
  const { createClient } = await import("@supabase/supabase-js");
  return { sb: createClient(url, key, { auth: { persistSession: false } }), url };
}

async function readConfig(sb) {
  const { data, error } = await sb
    .from("hc_genesis_config")
    .select(
      "genesis_finalized, genesis_count, recovery_activated, recovery_window_started_at, recovery_window_ends_at"
    )
    .eq("id", 1)
    .maybeSingle();
  if (error) die(`Could not read hc_genesis_config: ${error.message}`);
  if (!data) die("No hc_genesis_config row (id=1) found. Run the Genesis migration first.");
  return data;
}

function printConfig(cfg, url) {
  console.log(`\nHood Citizens — Genesis recovery window status`);
  console.log(`  Project:      ${url}`);
  console.log(`  Cohort:       ${cfg.genesis_count} tokens  (finalized: ${cfg.genesis_finalized ? "YES" : "no"})`);
  console.log(`  Activated:    ${cfg.recovery_activated ? "YES" : "no"}`);
  console.log(`  Window start: ${cfg.recovery_window_started_at ?? "—"}`);
  console.log(`  Window end:   ${cfg.recovery_window_ends_at ?? "—"}`);
  if (cfg.recovery_activated && cfg.recovery_window_ends_at) {
    const remainingMs = Date.parse(cfg.recovery_window_ends_at) - Date.now();
    console.log(`  Phase:        ${remainingMs > 0 ? `RECOVERY (open, ~${Math.round(remainingMs / 3600000)}h left)` : "LOCKED (closed)"}`);
  } else {
    console.log(`  Phase:        ${cfg.genesis_finalized ? "PRE-ACTIVATION (window not opened)" : "PRE-ACTIVATION (cohort not finalized)"}`);
  }
}

async function activate(sb, cfg) {
  if (!CONFIRMED) die("--activate requires --confirm (safety). Review the status above first.");
  if (!cfg.genesis_finalized) {
    die("Refusing to activate: the 489-token Genesis cohort is NOT finalized yet. Finalize it first.");
  }
  if (cfg.recovery_activated) {
    die(
      "Refusing to activate: the recovery window is ALREADY activated and is one-time.\n" +
        `   It cannot be restarted, extended, or reset. (ends: ${cfg.recovery_window_ends_at ?? "?"})`
    );
  }
  if (!Number.isInteger(DURATION_SECONDS) || DURATION_SECONDS <= 0) {
    die(`Invalid --duration-seconds: ${DURATION_SECONDS}`);
  }

  const nowIso = new Date().toISOString();
  console.log(`\n  Opening the one-time recovery window (${DURATION_SECONDS}s) at ${nowIso} …`);
  const { data, error } = await sb.rpc("hc_genesis_activate_recovery", {
    p_now: nowIso,
    p_duration_seconds: DURATION_SECONDS,
  });
  if (error) die(`hc_genesis_activate_recovery failed: ${error.message}`);
  if (!data || data.success === false) {
    const code = data?.code ?? "unknown";
    if (code === "already_activated") {
      die("The RPC reports the window was already activated (one-time). Nothing changed.");
    }
    die(`hc_genesis_activate_recovery refused: ${code}`);
  }
  console.log(`\n  ✅ Recovery window OPEN.`);
  console.log(`     started_at: ${data.started_at}`);
  console.log(`     ends_at:    ${data.ends_at}`);
  console.log(`\n  The 24h countdown is now live and server-authoritative. It cannot be restarted.\n`);
}

async function main() {
  const { sb, url } = await sbClient();
  const cfg = await readConfig(sb);
  printConfig(cfg, url);

  if (WANT_ACTIVATE) {
    await activate(sb, cfg);
  } else {
    console.log(`\n  (status only — no changes. Add --activate --confirm to OPEN the one-time 24h window.)\n`);
  }
}

main().catch((e) => die(e?.message ?? String(e)));
