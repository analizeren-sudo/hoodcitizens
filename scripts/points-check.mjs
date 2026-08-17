/**
 * HC Points accrual math check — mirrors lib/points.ts exactly (single rate
 * source = 100000 HC / NFT / day) and asserts the required identities.
 * Run: node scripts/points-check.mjs
 */
const HC_POINTS_PER_NFT_PER_DAY = 100000; // == lib/hoodmap.ts
const MICRO_PER_HC = 1_000_000n;
const MICRO_PER_DAY_PER_NFT = BigInt(HC_POINTS_PER_NFT_PER_DAY) * MICRO_PER_HC;
const SECONDS_PER_DAY_BI = 86400n;

const accrueMicro = (secs, count) =>
  (BigInt(secs) * MICRO_PER_DAY_PER_NFT * BigInt(count)) / SECONDS_PER_DAY_BI;
const wholeHc = (micro) => micro / MICRO_PER_HC;

const H = 3600;
const cases = [
  ["1 Citizen / 24h", 24 * H, 1, 100000n],
  ["2 Citizens / 24h", 24 * H, 2, 200000n],
  ["5 Citizens / 24h", 24 * H, 5, 500000n],
  ["1 Citizen / 12h", 12 * H, 1, 50000n],
  ["1 Citizen / 6h", 6 * H, 1, 25000n],
  ["2 Citizens / 12h", 12 * H, 2, 100000n],
  ["1 Citizen / 1s", 1, 1, 1n], // 1.157 HC/s → floors to 1 whole HC (micro tracks the rest)
];

let failed = 0;
for (const [name, secs, count, expectWhole] of cases) {
  const micro = accrueMicro(secs, count);
  const got = wholeHc(micro);
  const ok = got === expectWhole;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(20)} => ${got.toString().padStart(7)} HC  (micro ${micro})`);
}

// sub-day precision sanity: 1 NFT for 1 second = 100000e6/86400 micro (floored)
const oneSec = accrueMicro(1, 1);
const expectOneSec = (MICRO_PER_DAY_PER_NFT) / SECONDS_PER_DAY_BI; // 1157407 micro-HC
console.log(`\n1 NFT / 1s = ${oneSec} micro-HC (expected ${expectOneSec})  ${oneSec === expectOneSec ? "PASS" : "FAIL"}`);
if (oneSec !== expectOneSec) failed++;

// linearity: 2 NFTs accrue exactly twice 1 NFT for the same period
const a1 = accrueMicro(7777, 1), a2 = accrueMicro(7777, 2);
console.log(`linearity 2x: ${a2 === a1 * 2n ? "PASS" : "FAIL"}`);
if (a2 !== a1 * 2n) failed++;

console.log(`\n${failed === 0 ? "ALL PASS" : failed + " FAILED"}`);
process.exit(failed === 0 ? 0 : 1);
