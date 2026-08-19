import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyGuildMemberStatus,
  buildGuildMemberPath,
  diffManagedRoles,
} from "../lib/discordMembership.ts";

const GUILD_ID = "111111111111111111";
const CITIZEN = "role_citizen";
const GENESIS = "role_genesis";

/* -------------------------------------------------------------------------- */
/*  Membership classification — the core of the reported bug.                 */
/* -------------------------------------------------------------------------- */

test("existing guild member is detected correctly (200 → in_guild)", () => {
  assert.equal(classifyGuildMemberStatus(200), "in_guild");
  assert.equal(classifyGuildMemberStatus(201), "in_guild");
});

test("a newly joined member is detected exactly like an existing one (both 200)", () => {
  // Discord returns 200 for ANY current member — there is no signal for, and we
  // never branch on, whether they joined before or after linking their wallet.
  assert.equal(classifyGuildMemberStatus(200), "in_guild");
});

test("Discord 404 => not in guild (the ONLY not-a-member status)", () => {
  assert.equal(classifyGuildMemberStatus(404), "not_member");
});

test("Discord 401 (bad bot token) => check_failed, NOT not-in-guild", () => {
  assert.equal(classifyGuildMemberStatus(401), "check_failed");
});

test("Discord 403 (missing access / intent) => check_failed, NOT not-in-guild", () => {
  assert.equal(classifyGuildMemberStatus(403), "check_failed");
});

test("Discord 429 (rate limited) => check_failed, NOT not-in-guild", () => {
  assert.equal(classifyGuildMemberStatus(429), "check_failed");
});

test("Discord 500 / 502 / 503 (outage) => check_failed, NOT not-in-guild", () => {
  for (const s of [500, 502, 503]) assert.equal(classifyGuildMemberStatus(s), "check_failed");
});

test("a network throw (status 0) => check_failed", () => {
  assert.equal(classifyGuildMemberStatus(0), "check_failed");
});

test("no non-404 failure is ever silently swallowed as not_member", () => {
  // Sweep every plausible error status: none may resolve to not_member except 404.
  for (let s = 400; s <= 599; s++) {
    const outcome = classifyGuildMemberStatus(s);
    if (s === 404) assert.equal(outcome, "not_member");
    else assert.equal(outcome, "check_failed", `status ${s} must be check_failed`);
  }
});

/* -------------------------------------------------------------------------- */
/*  Membership is resolved by the stored Discord user id ONLY (never a name).  */
/* -------------------------------------------------------------------------- */

test("membership lookup uses the linked Discord user id directly in the path", () => {
  const userId = "987654321098765432";
  const path = buildGuildMemberPath(GUILD_ID, userId);
  assert.equal(path, `/guilds/${GUILD_ID}/members/${userId}`);
});

test("snowflake ids stay strings (no Number precision loss) and are used verbatim", () => {
  // A snowflake exceeds Number.MAX_SAFE_INTEGER; coercing via Number would corrupt it.
  const bigSnowflake = "1234567890123456789";
  assert.ok(Number(bigSnowflake) > Number.MAX_SAFE_INTEGER);
  const path = buildGuildMemberPath(GUILD_ID, bigSnowflake);
  assert.ok(path.endsWith(`/members/${bigSnowflake}`));
  // Surrounding whitespace is trimmed but the id itself is untouched.
  assert.equal(buildGuildMemberPath(GUILD_ID, `  ${bigSnowflake}  `), path);
});

test("arbitrary username is never used for membership resolution", () => {
  // The lookup path is a function of (guildId, userId) only — there is no username
  // parameter. A username-shaped value passed here is treated as an OPAQUE id and
  // placed verbatim; it never becomes a name-based search.
  const username = "CoolUser#0001";
  const path = buildGuildMemberPath(GUILD_ID, username);
  assert.equal(path, `/guilds/${GUILD_ID}/members/${username}`);
  assert.ok(!path.includes("search"));
  assert.ok(!path.includes("query"));
  assert.ok(!path.toLowerCase().includes("username"));
});

/* -------------------------------------------------------------------------- */
/*  Managed-role diff — idempotency of repeated Sync Roles.                    */
/* -------------------------------------------------------------------------- */

test("managed roles are added when wanted and missing", () => {
  const held = new Set<string>();
  const diff = diffManagedRoles(held, [
    { roleId: CITIZEN, want: true },
    { roleId: GENESIS, want: true },
  ]);
  assert.deepEqual(diff.toAdd.sort(), [CITIZEN, GENESIS].sort());
  assert.deepEqual(diff.toRemove, []);
});

test("managed roles are removed when not wanted but held", () => {
  const held = new Set([CITIZEN, GENESIS]);
  const diff = diffManagedRoles(held, [
    { roleId: CITIZEN, want: false },
    { roleId: GENESIS, want: false },
  ]);
  assert.deepEqual(diff.toAdd, []);
  assert.deepEqual(diff.toRemove.sort(), [CITIZEN, GENESIS].sort());
});

test("repeated Sync Roles is idempotent: no ops when already in the desired state", () => {
  // Wants Citizen (held), does NOT want Genesis (not held) → nothing to do.
  const held = new Set([CITIZEN]);
  const desired = [
    { roleId: CITIZEN, want: true },
    { roleId: GENESIS, want: false },
  ];
  const first = diffManagedRoles(held, desired);
  assert.deepEqual(first.toAdd, []);
  assert.deepEqual(first.toRemove, []);
  // A second press over the same (unchanged) state is likewise a no-op.
  const second = diffManagedRoles(held, desired);
  assert.deepEqual(second, first);
});
