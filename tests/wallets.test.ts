import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildWalletOptions,
  FEATURED_WALLETS,
  type DiscoveredConnector,
} from "../lib/walletOptions.ts";

const mm: DiscoveredConnector = { id: "io.metamask", name: "MetaMask", icon: "data:mm" };
const rabby: DiscoveredConnector = { id: "io.rabby", name: "Rabby", icon: "data:rabby" };
const coinbase: DiscoveredConnector = { id: "com.coinbase.wallet", name: "Coinbase Wallet" };
const trust: DiscoveredConnector = { id: "com.trustwallet.app", name: "Trust Wallet" };
const other: DiscoveredConnector = { id: "com.example.zeta", name: "Zeta Wallet" };
const otherA: DiscoveredConnector = { id: "com.example.alpha", name: "Alpha Wallet" };

test("empty connector list yields no options", () => {
  assert.deepEqual(buildWalletOptions([]), []);
});

test("a discovered wallet becomes a selectable option carrying id/name/icon", () => {
  const [opt] = buildWalletOptions([mm]);
  assert.equal(opt.id, "io.metamask");
  assert.equal(opt.name, "MetaMask");
  assert.equal(opt.icon, "data:mm");
  assert.equal(opt.featured, true);
});

test("featured wallets are ordered per FEATURED_WALLETS, regardless of input order", () => {
  // Feed them shuffled.
  const opts = buildWalletOptions([trust, coinbase, mm, rabby]);
  assert.deepEqual(
    opts.map((o) => o.id),
    FEATURED_WALLETS.map((f) => f.rdns)
  );
});

test("non-featured EIP-6963 wallets still appear, after featured, sorted by name", () => {
  const opts = buildWalletOptions([other, mm, otherA]);
  assert.deepEqual(
    opts.map((o) => o.id),
    ["io.metamask", "com.example.alpha", "com.example.zeta"]
  );
  // The unknown wallets are not flagged featured.
  assert.equal(opts.find((o) => o.id === "com.example.zeta")?.featured, false);
});

test("duplicate providers announced under the same id are collapsed to one", () => {
  const dupe: DiscoveredConnector = { id: "io.metamask", name: "MetaMask (dupe)", icon: "data:other" };
  const opts = buildWalletOptions([mm, dupe]);
  assert.equal(opts.length, 1);
  // First announcement wins.
  assert.equal(opts[0].name, "MetaMask");
  assert.equal(opts[0].icon, "data:mm");
});

test("connectors without a usable id are ignored (never shown)", () => {
  const noId: DiscoveredConnector = { name: "Ghost" };
  const blankId: DiscoveredConnector = { id: "   ", name: "Blank" };
  const opts = buildWalletOptions([noId, blankId, rabby]);
  assert.deepEqual(opts.map((o) => o.id), ["io.rabby"]);
});

test("falls back to id as the display name when name is missing/blank", () => {
  const named: DiscoveredConnector = { id: "com.example.noname", name: "  " };
  const [opt] = buildWalletOptions([named]);
  assert.equal(opt.name, "com.example.noname");
});
