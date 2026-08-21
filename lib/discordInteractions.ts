/**
 * Discord HTTP Interactions primitives — signature verification, the interaction
 * type/response enums, small ephemeral-response builders, and custom_id
 * encode/parse helpers.
 *
 * This is the transport layer for the NEW interaction bot (Verify CAPTCHA +
 * support tickets). It is completely independent of the Citizens Hub role-sync
 * (lib/discord.ts) and shares nothing with it except the bot token used by
 * lib/discordBot.ts.
 *
 * Signature verification uses Node's built-in Ed25519 (node:crypto) — no
 * external dependency. Discord signs every interaction request with the
 * application's public key; a request that fails verification is rejected with
 * 401 BEFORE any work is done (Discord requires this, and it blocks forgery).
 *
 * This module is pure transport logic (node:crypto + string helpers) with no
 * secrets and no I/O, so it is unit-tested directly — hence no `server-only`
 * guard (mirroring lib/discordMembership.ts). It is only ever imported by
 * server code in practice.
 */
import { createPublicKey, verify as edVerify } from "node:crypto";

/** Interaction request types (Discord `type` field). */
export const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  APPLICATION_COMMAND_AUTOCOMPLETE: 4,
  MODAL_SUBMIT: 5,
} as const;

/** Interaction response types (our `type` field in the reply). */
export const InteractionResponseType = {
  PONG: 1,
  CHANNEL_MESSAGE_WITH_SOURCE: 4,
  DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE: 5,
  DEFERRED_UPDATE_MESSAGE: 6,
  UPDATE_MESSAGE: 7,
  MODAL: 9,
} as const;

/** Message flags. 64 = EPHEMERAL (visible only to the interacting user). */
export const MessageFlags = { EPHEMERAL: 1 << 6 } as const;

/** Message component types. */
export const ComponentType = {
  ACTION_ROW: 1,
  BUTTON: 2,
  TEXT_INPUT: 4,
} as const;

/** Button styles. */
export const ButtonStyle = {
  PRIMARY: 1,
  SECONDARY: 2,
  SUCCESS: 3,
  DANGER: 4,
  LINK: 5,
} as const;

/** Text input styles (for modals). */
export const TextInputStyle = { SHORT: 1, PARAGRAPH: 2 } as const;

/**
 * Ed25519 SPKI DER prefix for a raw 32-byte public key. Prepending this to the
 * raw key yields a valid SubjectPublicKeyInfo that node:crypto can import,
 * which lets us verify Discord's signatures without any third-party library.
 */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function publicKeyFromHex(hexKey: string) {
  const raw = Buffer.from(hexKey, "hex");
  const der = Buffer.concat([ED25519_SPKI_PREFIX, raw]);
  return createPublicKey({ key: der, format: "der", type: "spki" });
}

/**
 * Verify a Discord interaction request signature. `timestamp` and `rawBody` come
 * straight from the request (the body MUST be the exact raw bytes — never a
 * re-serialized JSON object, or the signature will not match). Returns false on
 * any malformed input rather than throwing, so a bad request is a clean 401.
 */
export function verifyInteractionSignature(
  rawBody: string,
  signatureHex: string | null,
  timestamp: string | null,
  publicKeyHex: string | undefined
): boolean {
  if (!signatureHex || !timestamp || !publicKeyHex) return false;
  try {
    const key = publicKeyFromHex(publicKeyHex);
    const message = Buffer.from(timestamp + rawBody, "utf8");
    const signature = Buffer.from(signatureHex, "hex");
    if (signature.length !== 64) return false;
    return edVerify(null, message, key, signature);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  custom_id encoding — "<action>:<arg>". Kept well under Discord's 100-char  */
/*  limit. Never carries a secret or a CAPTCHA answer (only opaque ids).       */
/* -------------------------------------------------------------------------- */

export const CustomId = {
  VERIFY: "hc_verify",
  CAPTCHA_MODAL: "hc_captcha", // hc_captcha:<nonce>
  CAPTCHA_INPUT: "hc_captcha_code", // text-input field id inside the modal
  TICKET_OPEN: "hc_ticket_open",
  TICKET_CLOSE: "hc_ticket_close", // hc_ticket_close:<ticketId>
} as const;

/** Build "action:arg" (or just "action" when arg is omitted). */
export function buildCustomId(action: string, arg?: string): string {
  return arg === undefined ? action : `${action}:${arg}`;
}

/** Split a custom_id into its action and (optional) argument. */
export function parseCustomId(customId: string): { action: string; arg: string | null } {
  const idx = customId.indexOf(":");
  if (idx === -1) return { action: customId, arg: null };
  return { action: customId.slice(0, idx), arg: customId.slice(idx + 1) };
}

/* -------------------------------------------------------------------------- */
/*  Response builders                                                          */
/* -------------------------------------------------------------------------- */

/** An ephemeral text reply (type 4, flags EPHEMERAL). */
export function ephemeral(content: string) {
  return {
    type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { content, flags: MessageFlags.EPHEMERAL },
  };
}

/** The mandatory PING → PONG handshake reply. */
export function pong() {
  return { type: InteractionResponseType.PONG };
}
