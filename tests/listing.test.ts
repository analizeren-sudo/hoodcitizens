import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseMarketplaceOperators,
  isListingDetectionEnabled,
  computeListedTokenIds,
} from "../lib/listingDetection.ts";

const OP_A = "0x1111111111111111111111111111111111111111";
const OP_B = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";

test("parseMarketplaceOperators: empty/undefined disables detection", () => {
  assert.deepEqual(parseMarketplaceOperators(undefined), []);
  assert.deepEqual(parseMarketplaceOperators(null), []);
  assert.deepEqual(parseMarketplaceOperators(""), []);
  assert.deepEqual(parseMarketplaceOperators("   "), []);
  assert.equal(isListingDetectionEnabled(parseMarketplaceOperators("")), false);
});

test("parseMarketplaceOperators: lowercases, splits, dedupes, validates", () => {
  assert.deepEqual(
    parseMarketplaceOperators(`${OP_A.toUpperCase()}, ${OP_B}\n ${OP_A}`),
    [OP_A, OP_B]
  );
  // junk / malformed addresses are dropped
  assert.deepEqual(parseMarketplaceOperators("0xnothex, not-an-address, 0x123"), []);
  assert.equal(isListingDetectionEnabled(parseMarketplaceOperators(OP_A)), true);
});

test("computeListedTokenIds: no operators configured → nothing listed", () => {
  assert.deepEqual(
    computeListedTokenIds({
      tokenIds: [1, 2, 3],
      approvedForAllOperators: [OP_A],
      operators: [],
    }),
    []
  );
});

test("computeListedTokenIds: approvedForAll a configured op → all tokens listed", () => {
  assert.deepEqual(
    computeListedTokenIds({
      tokenIds: [3, 1, 2, 1],
      approvedForAllOperators: [OP_A.toUpperCase()],
      operators: [OP_A, OP_B],
    }),
    [1, 2, 3]
  );
});

test("computeListedTokenIds: approvedForAll an UNconfigured op → nothing listed", () => {
  assert.deepEqual(
    computeListedTokenIds({
      tokenIds: [1, 2],
      approvedForAllOperators: [OTHER],
      operators: [OP_A],
    }),
    []
  );
});

test("computeListedTokenIds: per-token approval only flags matching tokens", () => {
  const perToken = new Map<number, string | null>([
    [1, OP_A],
    [2, OTHER],
    [3, null],
    [4, OP_B.toUpperCase()],
  ]);
  assert.deepEqual(
    computeListedTokenIds({
      tokenIds: [1, 2, 3, 4],
      approvedForAllOperators: [],
      perTokenApprovedOperator: perToken,
      operators: [OP_A, OP_B],
    }),
    [1, 4]
  );
});

test("computeListedTokenIds: no per-token map and no approvedForAll → nothing", () => {
  assert.deepEqual(
    computeListedTokenIds({
      tokenIds: [1, 2],
      approvedForAllOperators: [],
      operators: [OP_A],
    }),
    []
  );
});

test("computeListedTokenIds: empty tokenIds → empty", () => {
  assert.deepEqual(
    computeListedTokenIds({
      tokenIds: [],
      approvedForAllOperators: [OP_A],
      operators: [OP_A],
    }),
    []
  );
});
