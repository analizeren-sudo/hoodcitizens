import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MARKET_ASSETS,
  AI_WEEK_TICKERS,
  aiWeekAssets,
  assetByTicker,
} from "../lib/marketsAssets.ts";

const HEX40 = /^0x[0-9a-fA-F]{40}$/;

test("newly verified AI Week assets AMD/PLTR/ORCL are present with token + feed", () => {
  for (const t of ["AMD", "PLTR", "ORCL"]) {
    const a = MARKET_ASSETS[t];
    assert.ok(a, `${t} missing from catalog`);
    assert.equal(a.ticker, t);
    assert.equal(a.decimals, 18);
    assert.match(a.tokenAddress, HEX40, `${t} token address invalid`);
    assert.match(a.feedAddress, HEX40, `${t} feed address invalid`);
    assert.ok(AI_WEEK_TICKERS.includes(t), `${t} not in AI_WEEK_TICKERS`);
  }
});

test("AI Week has 10 eligible assets, all with distinct verified token + feed", () => {
  const assets = aiWeekAssets();
  assert.equal(assets.length, 10);
  const tokens = new Set(assets.map((a) => a.tokenAddress.toLowerCase()));
  const feeds = new Set(assets.map((a) => a.feedAddress.toLowerCase()));
  assert.equal(tokens.size, 10); // no duplicate token addresses
  assert.equal(feeds.size, 10); // no duplicate feed addresses
  for (const a of assets) {
    assert.match(a.tokenAddress, HEX40);
    assert.match(a.feedAddress, HEX40);
    assert.equal(a.decimals, 18);
  }
});

test("unverified requested assets AVGO/NFLX/CRM are NOT in the catalog", () => {
  for (const t of ["AVGO", "NFLX", "CRM"]) {
    assert.equal(MARKET_ASSETS[t], undefined, `${t} must not be present (no verified feed)`);
    assert.equal(assetByTicker(t), null);
  }
});

test("assetByTicker is case-insensitive and trims", () => {
  assert.equal(assetByTicker("amd")?.ticker, "AMD");
  assert.equal(assetByTicker("  pltr  ")?.ticker, "PLTR");
  assert.equal(assetByTicker("nope"), null);
});
