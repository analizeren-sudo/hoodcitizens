import { test } from "node:test";
import assert from "node:assert/strict";
import { TITLES, FRAMES, titleLabel, frameDef, isKnownCosmetic } from "../lib/cosmetics.ts";

test("titles/frames resolve to fixed labels (never user text)", () => {
  assert.equal(titleLabel("hood_og"), "HOOD OG");
  assert.equal(titleLabel("builder"), "BUILDER");
  assert.equal(frameDef("neon")?.label, "NEON");
  assert.equal(frameDef("genesis")?.label, "GENESIS");
});

test("unknown / empty ids resolve to null (ignored, never rendered)", () => {
  assert.equal(titleLabel("<script>"), null);
  assert.equal(titleLabel(null), null);
  assert.equal(titleLabel(undefined), null);
  assert.equal(frameDef("not_a_frame"), null);
});

test("isKnownCosmetic gates activation to the catalog", () => {
  assert.equal(isKnownCosmetic("title", "hood_og"), true);
  assert.equal(isKnownCosmetic("frame", "void"), true);
  assert.equal(isKnownCosmetic("title", "void"), false); // right id, wrong kind
  assert.equal(isKnownCosmetic("frame", "hood_og"), false);
  assert.equal(isKnownCosmetic("title", "arbitrary"), false);
});

test("every catalog id is self-consistent (id === map key)", () => {
  for (const [key, def] of Object.entries(TITLES)) assert.equal(def.id, key);
  for (const [key, def] of Object.entries(FRAMES)) assert.equal(def.id, key);
});
