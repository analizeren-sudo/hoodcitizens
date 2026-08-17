/**
 * Hood Citizens — Genesis cohort snapshot builder (LOCAL / ADMIN, one-time).
 *
 * Builds the frozen set of exactly 489 Genesis NFTs from IMMUTABLE on-chain mint
 * history. A Genesis NFT's original minter = the mint RECIPIENT (Transfer.to from
 * the zero address, or ConsecutiveTransfer.toAddress for ERC-2309 batch mints) —
 * NEVER the transaction sender.
 *
 * SAFE BY DEFAULT: dry-run preview only. Nothing is written unless you pass
 * `--write --confirm`, and even then it targets whatever Supabase project your
 * env points at (never a hard-coded production URL).
 *
 * Usage (load env explicitly so nothing is guessed):
 *   node --env-file=.env.local scripts/genesis-snapshot.mjs                # preview
 *   node --env-file=.env.local scripts/genesis-snapshot.mjs --end-block N  # trim to phase end
 *   node --env-file=.env.local scripts/genesis-snapshot.mjs --timestamps   # also fetch minted_at
 *   node --env-file=.env.local scripts/genesis-snapshot.mjs --write --confirm   # seed the DB (pre-finalization)
 *   node --env-file=.env.local scripts/genesis-snapshot.mjs --finalize --confirm  # lock the 489 (requires exactly 489)
 *
 * Env used:
 *   ROBINHOOD_RPC_URL | NEXT_PUBLIC_ROBINHOOD_RPC_URL   (RPC; falls back to public)
 *   HC_NFT_DEPLOY_BLOCK                                 (REQUIRED — bounds the scan)
 *   GENESIS_MINT_END_BLOCK                              (optional; or --end-block)
 *   NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (only for --write/--finalize)
 */
import { createPublicClient, http, defineChain, parseAbiItem, getAddress } from "viem";

const GENESIS_TARGET = 489;
const ZERO = "0x0000000000000000000000000000000000000000";
const HC_CONTRACT = "0x5472204A8D4ace7D5786109663D6c4710195439D";
const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
const CHUNK = 9000n;

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const flagVal = (f) => {
  const i = args.indexOf(f);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};

const RPC_URL = process.env.ROBINHOOD_RPC_URL ?? process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL ?? PUBLIC_RPC;
const DEPLOY_BLOCK_RAW = process.env.HC_NFT_DEPLOY_BLOCK;
const END_BLOCK_RAW = flagVal("--end-block") ?? process.env.GENESIS_MINT_END_BLOCK ?? null;
const WANT_TIMESTAMPS = hasFlag("--timestamps");
const WANT_WRITE = hasFlag("--write");
const WANT_FINALIZE = hasFlag("--finalize");
const CONFIRMED = hasFlag("--confirm");

const chain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});
const client = createPublicClient({ chain, transport: http(RPC_URL, { batch: true }) });

const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"
);
const CONSECUTIVE = parseAbiItem(
  "event ConsecutiveTransfer(uint256 indexed fromTokenId, uint256 toTokenId, address indexed fromAddress, address indexed toAddress)"
);

function die(msg) {
  console.error(`\n❌ ${msg}\n`);
  process.exit(1);
}

async function scan() {
  if (DEPLOY_BLOCK_RAW == null || DEPLOY_BLOCK_RAW === "") {
    die(
      "HC_NFT_DEPLOY_BLOCK is not set. Refusing to scan from block 0.\n" +
        "   Read the contract's creation block from the explorer and set it:\n" +
        `   https://robinhoodchain.blockscout.com/address/${HC_CONTRACT}`
    );
  }
  const deployBlock = BigInt(DEPLOY_BLOCK_RAW);
  const head = await client.getBlockNumber();
  const endBlock = END_BLOCK_RAW != null ? BigInt(END_BLOCK_RAW) : head;

  console.log(`\nHood Citizens — Genesis snapshot (dry-run${WANT_WRITE ? " + write" : ""})`);
  console.log(`  RPC:         ${RPC_URL === PUBLIC_RPC ? "public (rate-limited)" : "custom"}`);
  console.log(`  Contract:    ${HC_CONTRACT}`);
  console.log(`  Scan range:  ${deployBlock} .. ${endBlock}  (head ${head})`);
  console.log(`  Target:      exactly ${GENESIS_TARGET} Genesis NFTs\n`);

  // tokenId -> { minter, block, tx }
  const mints = new Map();
  let sawTransfer = 0;
  let sawConsecutive = 0;

  for (let from = deployBlock; from <= endBlock; from += CHUNK + 1n) {
    const to = from + CHUNK > endBlock ? endBlock : from + CHUNK;
    process.stdout.write(`\r  scanning blocks ${from} .. ${to}   `);

    // Standard mint Transfers (from = zero).
    let tlogs = [];
    try {
      tlogs = await client.getLogs({
        address: HC_CONTRACT,
        event: TRANSFER,
        args: { from: ZERO },
        fromBlock: from,
        toBlock: to,
      });
    } catch (e) {
      die(`getLogs(Transfer) failed at ${from}..${to}: ${e?.message ?? e}`);
    }
    for (const l of tlogs) {
      sawTransfer++;
      const tokenId = Number(l.args.tokenId);
      if (!mints.has(tokenId)) {
        mints.set(tokenId, { minter: getAddress(l.args.to).toLowerCase(), block: Number(l.blockNumber), tx: l.transactionHash });
      }
    }

    // ERC-2309 batch mints (fromAddress = zero). Some ERC721A configs use these.
    let clogs = [];
    try {
      clogs = await client.getLogs({
        address: HC_CONTRACT,
        event: CONSECUTIVE,
        args: { fromAddress: ZERO },
        fromBlock: from,
        toBlock: to,
      });
    } catch {
      /* contract may not emit ERC-2309 at all — ignore */
    }
    for (const l of clogs) {
      sawConsecutive++;
      const lo = Number(l.args.fromTokenId);
      const hi = Number(l.args.toTokenId);
      const minter = getAddress(l.args.toAddress).toLowerCase();
      for (let id = lo; id <= hi; id++) {
        if (!mints.has(id)) mints.set(id, { minter, block: Number(l.blockNumber), tx: l.transactionHash });
      }
    }
  }
  process.stdout.write("\r".padEnd(60, " ") + "\r");

  console.log(`  Mint events: ${sawTransfer} standard Transfer, ${sawConsecutive} ConsecutiveTransfer (ERC-2309)`);
  console.log(`  Event shape: ${sawConsecutive > 0 ? (sawTransfer > 0 ? "MIXED" : "ERC-2309 only") : "standard Transfer only"}`);

  const tokenIds = [...mints.keys()].sort((a, b) => a - b);
  const minters = new Set([...mints.values()].map((m) => m.minter));

  console.log(`\n  Distinct minted tokens: ${tokenIds.length}`);
  console.log(`  Unique original minters: ${minters.size}`);

  // Duplicate detection (a well-formed mint history has none).
  const seen = new Set();
  const dups = [];
  for (const id of tokenIds) {
    if (seen.has(id)) dups.push(id);
    seen.add(id);
  }
  console.log(`  Duplicate token IDs: ${dups.length === 0 ? "none" : dups.join(", ")}`);

  // Optional block timestamps for minted_at.
  const tsByBlock = new Map();
  if (WANT_TIMESTAMPS) {
    const blocks = [...new Set(tokenIds.map((id) => mints.get(id).block))];
    console.log(`  Fetching timestamps for ${blocks.length} blocks…`);
    for (const b of blocks) {
      try {
        const blk = await client.getBlock({ blockNumber: BigInt(b) });
        tsByBlock.set(b, new Date(Number(blk.timestamp) * 1000).toISOString());
      } catch {
        /* leave null */
      }
    }
  }

  const rows = tokenIds.map((id) => {
    const m = mints.get(id);
    return {
      token_id: id,
      original_minter: m.minter,
      mint_block: m.block,
      mint_tx: m.tx,
      minted_at: tsByBlock.get(m.block) ?? null,
    };
  });

  // Human preview.
  const preview = (r) => `  #${String(r.token_id).padStart(4)}  ${r.original_minter}  blk ${r.mint_block}`;
  console.log("\n  First 10:");
  rows.slice(0, 10).forEach((r) => console.log(preview(r)));
  if (rows.length > 20) console.log("     …");
  console.log("  Last 10:");
  rows.slice(-10).forEach((r) => console.log(preview(r)));

  const ok489 = rows.length === GENESIS_TARGET;
  console.log(
    `\n  ${ok489 ? "✅" : "⚠️ "} Count = ${rows.length} ${ok489 ? "(exactly 489 — OK)" : `(expected ${GENESIS_TARGET}). Use --end-block to trim to the first mint phase.`}`
  );

  return { rows, ok489 };
}

async function seed(rows) {
  if (!CONFIRMED) die("--write requires --confirm (safety). Review the preview above first.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) die("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to write.");
  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(url, key, { auth: { persistSession: false } });

  console.log(`\n  Writing ${rows.length} rows to hc_genesis_tokens at ${url} …`);
  const CHUNK_ROWS = 200;
  for (let i = 0; i < rows.length; i += CHUNK_ROWS) {
    const page = rows.slice(i, i + CHUNK_ROWS);
    const { data, error } = await sb.rpc("hc_genesis_seed", { p_rows: page });
    if (error) die(`hc_genesis_seed failed: ${error.message}`);
    if (data && data.success === false) die(`hc_genesis_seed refused: ${data.code}`);
    process.stdout.write(`\r  seeded ${Math.min(i + CHUNK_ROWS, rows.length)}/${rows.length}   `);
  }
  console.log("\n  ✅ Seed complete (cohort NOT yet finalized). Review, then run --finalize --confirm.");
}

async function finalize() {
  if (!CONFIRMED) die("--finalize requires --confirm.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) die("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to finalize.");
  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc("hc_genesis_finalize");
  if (error) die(`finalize failed: ${error.message}`);
  if (data?.success) console.log(`\n  ✅ Genesis cohort FINALIZED at ${data.count} tokens.`);
  else die(`finalize refused: ${data?.code} (count=${data?.count ?? "?"}). Must be exactly 489.`);
}

async function main() {
  if (WANT_FINALIZE && !WANT_WRITE) {
    await finalize();
    return;
  }
  const { rows, ok489 } = await scan();
  if (WANT_WRITE) {
    if (!ok489) die("Refusing to write: the set is not exactly 489. Trim with --end-block first.");
    await seed(rows);
    if (WANT_FINALIZE) await finalize();
  } else {
    console.log("\n  (dry-run — no data written. Add --write --confirm to seed.)\n");
  }
}

main().catch((e) => die(e?.message ?? String(e)));
