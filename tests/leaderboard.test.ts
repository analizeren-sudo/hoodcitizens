import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rankEntries,
  compareEntries,
  combineTotalMicro,
  pickLatestComplete,
  type RankInput,
} from "../lib/leaderboardRank.ts";

const MICRO = 1_000_000n;
const hc = (n: number) => (BigInt(n) * MICRO).toString();

// 22. ranking by HC points (highest first)
test("ranks by total HC points, highest first", () => {
  const rows: RankInput[] = [
    { wallet: "0xaaa", pointsMicro: hc(100), stakedCount: 1, firstStakedAtMs: 1000 },
    { wallet: "0xbbb", pointsMicro: hc(300), stakedCount: 2, firstStakedAtMs: 2000 },
    { wallet: "0xccc", pointsMicro: hc(200), stakedCount: 1, firstStakedAtMs: 3000 },
  ];
  const ranked = rankEntries(rows);
  assert.deepEqual(
    ranked.map((r) => [r.rank, r.wallet]),
    [
      [1, "0xbbb"],
      [2, "0xccc"],
      [3, "0xaaa"],
    ]
  );
});

// 23. tie-break: equal points → earlier first-stake wins; then wallet sort
test("tie-break by earlier first-stake, then wallet", () => {
  const rows: RankInput[] = [
    { wallet: "0xff", pointsMicro: hc(100), stakedCount: 1, firstStakedAtMs: 5000 },
    { wallet: "0x11", pointsMicro: hc(100), stakedCount: 1, firstStakedAtMs: 1000 },
    { wallet: "0x22", pointsMicro: hc(100), stakedCount: 1, firstStakedAtMs: 1000 }, // same time → wallet asc
  ];
  const ranked = rankEntries(rows);
  assert.deepEqual(ranked.map((r) => r.wallet), ["0x11", "0x22", "0xff"]);
});

test("null first-stake sinks to the bottom on a points tie", () => {
  const a: RankInput = { wallet: "0xa", pointsMicro: hc(50), stakedCount: 0, firstStakedAtMs: null };
  const b: RankInput = { wallet: "0xb", pointsMicro: hc(50), stakedCount: 1, firstStakedAtMs: 9999 };
  assert.equal(compareEntries(a, b) > 0, true); // a after b
});

test("combineTotalMicro is exact bigint addition", () => {
  assert.equal(combineTotalMicro(hc(10), hc(25)), hc(35));
  assert.equal(combineTotalMicro("0", "0"), "0");
  assert.equal(combineTotalMicro("", ""), "0");
});

// 24. a failed/building snapshot never replaces the last complete one
test("pickLatestComplete ignores building/failed snapshots", () => {
  const snaps = [
    { id: "s1", status: "complete", computedAtMs: 1000 },
    { id: "s2", status: "complete", computedAtMs: 2000 },
    { id: "s3", status: "building", computedAtMs: 3000 },
    { id: "s4", status: "failed", computedAtMs: 4000 },
  ];
  assert.equal(pickLatestComplete(snaps)?.id, "s2");
});

test("pickLatestComplete returns null when nothing is complete", () => {
  assert.equal(pickLatestComplete([{ id: "x", status: "building", computedAtMs: 1 }]), null);
});
