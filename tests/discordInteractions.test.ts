import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign as edSign } from "node:crypto";
import {
  verifyInteractionSignature,
  buildCustomId,
  parseCustomId,
  ephemeral,
  pong,
  MessageFlags,
  InteractionResponseType,
} from "../lib/discordInteractions.ts";

/* -------------------------------------------------------------------------- */
/*  Ed25519 signature verification — the security gate on the endpoint.        */
/* -------------------------------------------------------------------------- */

function makeSignedRequest(body: string, timestamp: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  const pubHex = Buffer.from(spki.subarray(spki.length - 32)).toString("hex");
  const sig = edSign(null, Buffer.from(timestamp + body, "utf8"), privateKey);
  return { pubHex, sigHex: sig.toString("hex") };
}

test("a correctly signed request verifies", () => {
  const body = JSON.stringify({ type: 1 });
  const ts = "1700000000";
  const { pubHex, sigHex } = makeSignedRequest(body, ts);
  assert.equal(verifyInteractionSignature(body, sigHex, ts, pubHex), true);
});

test("a tampered body fails verification", () => {
  const body = JSON.stringify({ type: 1 });
  const ts = "1700000000";
  const { pubHex, sigHex } = makeSignedRequest(body, ts);
  assert.equal(verifyInteractionSignature(body + " ", sigHex, ts, pubHex), false);
});

test("a mismatched timestamp fails verification", () => {
  const body = JSON.stringify({ type: 1 });
  const { pubHex, sigHex } = makeSignedRequest(body, "1700000000");
  assert.equal(verifyInteractionSignature(body, sigHex, "1700000001", pubHex), false);
});

test("missing signature / timestamp / key all fail closed", () => {
  const body = "{}";
  assert.equal(verifyInteractionSignature(body, null, "1", "aa"), false);
  assert.equal(verifyInteractionSignature(body, "aa", null, "aa"), false);
  assert.equal(verifyInteractionSignature(body, "aa", "1", undefined), false);
});

test("a garbage signature never throws — returns false", () => {
  assert.equal(verifyInteractionSignature("{}", "zzzz", "1", "not-hex"), false);
});

/* -------------------------------------------------------------------------- */
/*  custom_id round-trips                                                       */
/* -------------------------------------------------------------------------- */

test("custom_id builds and parses with and without an argument", () => {
  assert.equal(buildCustomId("hc_verify"), "hc_verify");
  assert.deepEqual(parseCustomId("hc_verify"), { action: "hc_verify", arg: null });

  assert.equal(buildCustomId("hc_ticket_close", "42"), "hc_ticket_close:42");
  assert.deepEqual(parseCustomId("hc_ticket_close:42"), { action: "hc_ticket_close", arg: "42" });
});

test("parseCustomId only splits on the FIRST colon", () => {
  assert.deepEqual(parseCustomId("a:b:c"), { action: "a", arg: "b:c" });
});

/* -------------------------------------------------------------------------- */
/*  Response builders                                                           */
/* -------------------------------------------------------------------------- */

test("ephemeral replies carry the EPHEMERAL flag", () => {
  const r = ephemeral("hi");
  assert.equal(r.type, InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
  assert.equal(r.data.flags, MessageFlags.EPHEMERAL);
  assert.equal(r.data.content, "hi");
});

test("pong is the type-1 handshake", () => {
  assert.deepEqual(pong(), { type: InteractionResponseType.PONG });
});
