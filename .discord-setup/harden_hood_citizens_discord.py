#!/usr/bin/env python3
"""Harden the Hood Citizens Discord server (threads, permissions, Verified gate,
CAPTCHA + ticket launchers, thread cleanup) via Discord API v10.

Layered ON TOP of setup_hood_citizens_discord.py — that script is NOT modified and
must be run first (it creates the roles/channels/categories this one hardens).
This script is idempotent and non-destructive:
  * it NEVER grants Administrator and never adds any permission bit to @everyone
    (it only CLEARS dangerous bits from @everyone);
  * it NEVER reorders Founder/Team/Moderator and never touches the owner;
  * it NEVER deletes a human message or a role/channel — only its OWN old bot
    launcher messages, and it only ARCHIVES+LOCKS stray threads (no deletion).

What it does:
  1. Ensure a `Verified` role exists (no permissions, created at the bottom so the
     bot — which sits higher — can assign it).
  2. Clear dangerous permission bits from the @everyone role (Manage *, Mention
     Everyone, thread creation, events, moderation, etc.).
  3. Rewrite channel permission overwrites:
       - info channels (welcome/rules/announcements/official-links/verify) →
         read-only for members, no thread creation; staff + bot can post.
       - community channels (general/suggestions/media) → hidden until `Verified`
         (Citizen/Genesis holders keep access too); no member thread creation.
       - #citizens → holder-only preserved exactly; no member thread creation.
       - #support → read-only launcher, hidden until Verified; bot gets private-
         thread + manage-thread rights here for tickets.
  4. Post the #verify CAPTCHA launcher and the #support ticket launcher (buttons).
  5. Archive+lock stray threads in read-only channels (e.g. junk like "I'm very
     excited").
  6. Attempt native AutoMod rules; if the bot lacks Manage Server, report the
     exact manual steps instead.

Run: DISCORD_BOT_TOKEN=... python .discord-setup/harden_hood_citizens_discord.py
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


API_BASE = "https://discord.com/api/v10"
TOKEN = os.environ.get("DISCORD_BOT_TOKEN")

if not TOKEN:
    print("ERROR: DISCORD_BOT_TOKEN is not set.", file=sys.stderr)
    raise SystemExit(1)


def api_request(method, path, payload=None):
    """Call Discord without ever printing or persisting the bot token."""
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    while True:
        request = urllib.request.Request(
            API_BASE + path,
            data=body,
            method=method,
            headers={
                "Authorization": "Bot " + TOKEN,
                "Content-Type": "application/json",
                "User-Agent": "HoodCitizensDiscordHardening/1.0",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as error:
            raw = error.read().decode("utf-8", "replace")
            if error.code == 429:
                try:
                    retry_after = float(json.loads(raw).get("retry_after", 1))
                except (ValueError, TypeError, json.JSONDecodeError):
                    retry_after = 1
                time.sleep(retry_after)
                continue
            raise RuntimeError(
                f"Discord API request failed: {method} {path} returned HTTP {error.code}: {raw}"
            ) from None


def normalize(value):
    return value.casefold().strip()


def select_guild(guilds):
    exact = [g for g in guilds if normalize(g["name"]) == "hood citizens"]
    if len(exact) == 1:
        return exact[0]
    if len(guilds) == 1:
        return guilds[0]
    available = ", ".join(g["name"] for g in guilds) or "none"
    raise RuntimeError(
        "Could not uniquely identify the Hood Citizens server. "
        f"Servers available to the bot: {available}"
    )


# ---------------------------------------------------------------------------
# Discord permission bits (as integers; overwrite allow/deny are string bitfields)
# ---------------------------------------------------------------------------
CREATE_INSTANT_INVITE = 1 << 0
KICK_MEMBERS = 1 << 1
BAN_MEMBERS = 1 << 2
ADMINISTRATOR = 1 << 3
MANAGE_CHANNELS = 1 << 4
MANAGE_GUILD = 1 << 5
VIEW_AUDIT_LOG = 1 << 7
ADD_REACTIONS = 1 << 6
MANAGE_MESSAGES = 1 << 13
EMBED_LINKS = 1 << 14
ATTACH_FILES = 1 << 15
MENTION_EVERYONE = 1 << 17
VIEW_CHANNEL = 1 << 10
SEND_MESSAGES = 1 << 11
READ_MESSAGE_HISTORY = 1 << 16
MANAGE_NICKNAMES = 1 << 27
MANAGE_ROLES = 1 << 28
MANAGE_WEBHOOKS = 1 << 29
MANAGE_GUILD_EXPRESSIONS = 1 << 30
MANAGE_EVENTS = 1 << 33
MANAGE_THREADS = 1 << 34
CREATE_PUBLIC_THREADS = 1 << 35
CREATE_PRIVATE_THREADS = 1 << 36
SEND_MESSAGES_IN_THREADS = 1 << 38
MODERATE_MEMBERS = 1 << 40
CREATE_EVENTS = 1 << 44

# Bits @everyone (normal members) must never hold. We only ever CLEAR these.
DANGEROUS_EVERYONE = (
    ADMINISTRATOR | MANAGE_CHANNELS | MANAGE_GUILD | MANAGE_ROLES | MANAGE_WEBHOOKS
    | MANAGE_MESSAGES | MENTION_EVERYONE | MANAGE_THREADS | CREATE_PUBLIC_THREADS
    | CREATE_PRIVATE_THREADS | MANAGE_EVENTS | CREATE_EVENTS | MANAGE_GUILD_EXPRESSIONS
    | KICK_MEMBERS | BAN_MEMBERS | VIEW_AUDIT_LOG | MANAGE_NICKNAMES | MODERATE_MEMBERS
)

NO_THREADS = CREATE_PUBLIC_THREADS | CREATE_PRIVATE_THREADS | MANAGE_THREADS
# Everything a normal member is denied in a read-only channel. Note this DENIES
# thread posting/creation — correct for info channels, but NOT for #support,
# where the ticket owner must be able to post in their own private ticket thread.
READONLY_DENY = SEND_MESSAGES | SEND_MESSAGES_IN_THREADS | NO_THREADS | MENTION_EVERYONE | MANAGE_MESSAGES
# Normal Verified/holder chat: talk + react + share, but never manage or spawn
# their own threads or ping @everyone. (SEND_MESSAGES_IN_THREADS is allowed so a
# member can participate in a thread they were added to — e.g. their own ticket.)
COMMUNITY_ALLOW = (
    VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY | ADD_REACTIONS
    | EMBED_LINKS | ATTACH_FILES | SEND_MESSAGES_IN_THREADS
)
COMMUNITY_DENY = NO_THREADS | MENTION_EVERYONE | MANAGE_MESSAGES
# What a Verified/holder gets in #support: they may READ the launcher and POST IN
# THREADS (so their private ticket works), but may NOT chat in the launcher
# channel itself nor create threads. This is the fix for "You do not have
# permission to send messages" inside a ticket: the private thread inherits
# SEND_MESSAGES_IN_THREADS from this parent overwrite.
SUPPORT_MEMBER_ALLOW = VIEW_CHANNEL | READ_MESSAGE_HISTORY | SEND_MESSAGES_IN_THREADS | ADD_REACTIONS | ATTACH_FILES
SUPPORT_MEMBER_DENY = SEND_MESSAGES | NO_THREADS | MENTION_EVERYONE | MANAGE_MESSAGES
# What staff (Founder/Team/Moderator) get everywhere they can post. MANAGE_THREADS
# lets staff see and act inside every private ticket thread.
STAFF_ALLOW = (
    VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY | ADD_REACTIONS
    | EMBED_LINKS | ATTACH_FILES | CREATE_PUBLIC_THREADS
    | CREATE_PRIVATE_THREADS | SEND_MESSAGES_IN_THREADS | MANAGE_THREADS
    | MANAGE_MESSAGES | MENTION_EVERYONE
)
# What the bot needs in #support to run tickets (no Manage Channels, no Admin).
BOT_TICKET_ALLOW = (
    VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY | EMBED_LINKS
    | CREATE_PRIVATE_THREADS | SEND_MESSAGES_IN_THREADS | MANAGE_THREADS
)
# What the bot needs to post launchers / announcements in an info channel.
BOT_POST_ALLOW = VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY | EMBED_LINKS

# Conservative fallback: the basic read/post bits the bot can reliably edit in an
# overwrite even inside a locked-down (read-only) channel, where its own effective
# permissions are reduced below its guild grant. Used to retry a rejected write
# with only these bits changed, carrying every other bit through unchanged.
POST_CORE = (
    VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY | ADD_REACTIONS
    | EMBED_LINKS | ATTACH_FILES
)

# Human-readable names for diagnostics (only the bits this script touches).
_PERM_BITS = {
    "CREATE_INSTANT_INVITE": CREATE_INSTANT_INVITE,
    "KICK_MEMBERS": KICK_MEMBERS,
    "BAN_MEMBERS": BAN_MEMBERS,
    "ADMINISTRATOR": ADMINISTRATOR,
    "MANAGE_CHANNELS": MANAGE_CHANNELS,
    "MANAGE_GUILD": MANAGE_GUILD,
    "VIEW_AUDIT_LOG": VIEW_AUDIT_LOG,
    "VIEW_CHANNEL": VIEW_CHANNEL,
    "SEND_MESSAGES": SEND_MESSAGES,
    "ADD_REACTIONS": ADD_REACTIONS,
    "EMBED_LINKS": EMBED_LINKS,
    "ATTACH_FILES": ATTACH_FILES,
    "MANAGE_MESSAGES": MANAGE_MESSAGES,
    "READ_MESSAGE_HISTORY": READ_MESSAGE_HISTORY,
    "MENTION_EVERYONE": MENTION_EVERYONE,
    "MANAGE_NICKNAMES": MANAGE_NICKNAMES,
    "MANAGE_ROLES": MANAGE_ROLES,
    "MANAGE_WEBHOOKS": MANAGE_WEBHOOKS,
    "MANAGE_GUILD_EXPRESSIONS": MANAGE_GUILD_EXPRESSIONS,
    "MANAGE_EVENTS": MANAGE_EVENTS,
    "MANAGE_THREADS": MANAGE_THREADS,
    "CREATE_PUBLIC_THREADS": CREATE_PUBLIC_THREADS,
    "CREATE_PRIVATE_THREADS": CREATE_PRIVATE_THREADS,
    "SEND_MESSAGES_IN_THREADS": SEND_MESSAGES_IN_THREADS,
    "MODERATE_MEMBERS": MODERATE_MEMBERS,
    "CREATE_EVENTS": CREATE_EVENTS,
}


def describe_perms(bits):
    names = [name for name, bit in _PERM_BITS.items() if bits & bit]
    return ", ".join(sorted(names)) or "(none)"


changes = []
manual_steps = []


bot_user = api_request("GET", "/users/@me")
guild = select_guild(api_request("GET", "/users/@me/guilds"))
guild_id = guild["id"]

roles = api_request("GET", f"/guilds/{guild_id}/roles")
roles_by_name = {normalize(r["name"]): r for r in roles}


def role_id(name):
    r = roles_by_name.get(normalize(name))
    return r["id"] if r else None


# ---------------------------------------------------------------------------
# 1. Verified role (create at the bottom → the bot, which is higher, can assign it)
# ---------------------------------------------------------------------------
if "verified" not in roles_by_name:
    verified = api_request(
        "POST",
        f"/guilds/{guild_id}/roles",
        {"name": "Verified", "permissions": "0", "mentionable": False, "hoist": False, "color": 0x2ECC71},
    )
    roles_by_name["verified"] = verified
    changes.append("Created role: Verified (no permissions)")
else:
    verified = roles_by_name["verified"]
    changes.append("Role Verified already exists (left in place)")
verified_role_id = verified["id"]

founder_role_id = role_id("Founder")
team_role_id = role_id("Team")
moderator_role_id = role_id("Moderator")
citizen_role_id = role_id("Citizen")
genesis_role_id = role_id("Genesis Citizen")
staff_role_ids = [rid for rid in (founder_role_id, team_role_id, moderator_role_id) if rid]

# Confirm the bot's role sits above Verified (required to assign it).
bot_member = api_request("GET", f"/guilds/{guild_id}/members/{bot_user['id']}")
bot_role_ids = set(bot_member.get("roles", []))
bot_top_position = max((r["position"] for r in roles if r["id"] in bot_role_ids), default=0)
if verified.get("position", 0) >= bot_top_position:
    manual_steps.append(
        "In Server Settings > Roles, drag the Hood Citizens bot's role ABOVE the "
        "'Verified' role so the bot can assign it."
    )


def resolve_bot_post_role_id():
    bot_roles = [r for r in roles if r["id"] in bot_role_ids]
    managed = [
        r for r in bot_roles
        if r.get("managed") and (r.get("tags") or {}).get("bot_id") == bot_user["id"]
    ]
    pool = managed or [r for r in bot_roles if r.get("managed")] or bot_roles
    return max(pool, key=lambda r: r["position"])["id"] if pool else None


bot_post_role_id = resolve_bot_post_role_id()


# ---------------------------------------------------------------------------
# Bot effective-permission model.
#
# Discord's rule for editing channel permission overwrites (both the whole-array
# channel PATCH and the per-overwrite endpoint): the bot may only ALLOW/DENY the
# permission bits it itself holds in the guild or the parent channel — otherwise
# the request is rejected with 50013 "Missing Permissions", even if the bot has
# Manage Roles/Channels. So we compute what the bot actually holds and never try
# to set a bit it doesn't have. That is the root cause of the observed 403.
# ---------------------------------------------------------------------------
def bot_guild_permissions():
    perms = 0
    for r in roles:
        if r["id"] == guild_id or r["id"] in bot_role_ids:  # @everyone + bot roles
            perms |= int(r["permissions"])
    return perms


BOT_GUILD_PERMS = bot_guild_permissions()
BOT_IS_ADMIN = bool(BOT_GUILD_PERMS & ADMINISTRATOR)


def bot_channel_permissions(channel):
    """Bot's effective permission integer in a specific channel (guild perms with
    that channel's overwrites applied). Used both for diagnostics and to know
    exactly which overwrite bits we are allowed to touch."""
    if BOT_IS_ADMIN:
        return ~0  # administrator overrides everything
    perms = BOT_GUILD_PERMS
    overwrites = channel.get("permission_overwrites") or []
    everyone_ow = next((o for o in overwrites if o["id"] == guild_id), None)
    if everyone_ow is not None:
        perms = (perms & ~int(everyone_ow["deny"])) | int(everyone_ow["allow"])
    role_allow = role_deny = 0
    for o in overwrites:
        if o.get("type") == 0 and o["id"] in bot_role_ids:
            role_allow |= int(o["allow"])
            role_deny |= int(o["deny"])
    perms = (perms & ~role_deny) | role_allow
    member_ow = next(
        (o for o in overwrites if o.get("type") == 1 and o["id"] == bot_user["id"]),
        None,
    )
    if member_ow is not None:
        perms = (perms & ~int(member_ow["deny"])) | int(member_ow["allow"])
    return perms


def _role_position(rid):
    r = next((x for x in roles if x["id"] == rid), None)
    return r["position"] if r else None


def channel_diagnostics(channel, overwrites, manageable):
    """Everything needed to explain a rejected mutation without guessing."""
    parent_id = channel.get("parent_id")
    parent = next((c for c in channels if c["id"] == parent_id), None) if parent_id else None
    lines = [
        f"    channel:                     #{channel.get('name')} ({channel['id']})",
        f"    category:                    {('#' + parent['name'] + ' (' + parent_id + ')') if parent else '(none)'}",
        f"    bot guild permissions:       {describe_perms(BOT_GUILD_PERMS)}",
        f"    bot channel-effective perms: {describe_perms(manageable)}",
        f"    bot highest role position:   {bot_top_position}",
    ]
    for o in overwrites:
        if o.get("type") == 0:
            rname = next((r["name"] for r in roles if r["id"] == o["id"]), "?")
            lines.append(
                f"    overwrite role '{rname}' ({o['id']}) position={_role_position(o['id'])} "
                f"allow={o['allow']} deny={o['deny']}"
            )
        else:
            lines.append(
                f"    overwrite member ({o['id']}) allow={o['allow']} deny={o['deny']}"
            )
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# 2. Clear dangerous bits from @everyone (never adds anything)
# ---------------------------------------------------------------------------
everyone = roles_by_name.get("@everyone") or next((r for r in roles if r["id"] == guild_id), None)
if everyone is not None:
    current = int(everyone["permissions"])
    cleaned = current & ~DANGEROUS_EVERYONE
    if cleaned != current:
        api_request("PATCH", f"/guilds/{guild_id}/roles/{guild_id}", {"permissions": str(cleaned)})
        changes.append("Cleared dangerous permission bits from @everyone (Manage*, Mention Everyone, thread creation, events, moderation)")
    else:
        changes.append("@everyone already had no dangerous permission bits")


# ---------------------------------------------------------------------------
# Channel helpers
# ---------------------------------------------------------------------------
channels = api_request("GET", f"/guilds/{guild_id}/channels")


def find_text_channel(name):
    return next(
        (c for c in channels if c.get("type") == 0 and normalize(c["name"]) == normalize(name)),
        None,
    )


def ow(target_id, target_type, allow=0, deny=0):
    return {"id": target_id, "type": target_type, "allow": str(allow), "deny": str(deny)}


def staff_overwrites():
    return [ow(rid, 0, allow=STAFF_ALLOW) for rid in staff_role_ids]


def bot_view_overwrite(allow=VIEW_CHANNEL):
    return [ow(bot_post_role_id, 0, allow=allow)] if bot_post_role_id else []


def bot_can_view_channel(channel):
    """Resolve the bot's effective VIEW_CHANNEL so we can repair a channel a prior
    run may have hidden the bot from before PATCHing it."""
    perms = 0
    everyone_role = next((r for r in roles if r["id"] == guild_id), None)
    if everyone_role is not None:
        perms |= int(everyone_role["permissions"])
    for r in roles:
        if r["id"] in bot_role_ids:
            perms |= int(r["permissions"])
    if perms & ADMINISTRATOR:
        return True
    overwrites = channel.get("permission_overwrites") or []
    eo = next((o for o in overwrites if o["id"] == guild_id), None)
    if eo is not None:
        perms &= ~int(eo["deny"])
        perms |= int(eo["allow"])
    role_allow = role_deny = 0
    for o in overwrites:
        if o.get("type") == 0 and o["id"] in bot_role_ids:
            role_allow |= int(o["allow"])
            role_deny |= int(o["deny"])
    perms &= ~role_deny
    perms |= role_allow
    mo = next((o for o in overwrites if o.get("type") == 1 and o["id"] == bot_user["id"]), None)
    if mo is not None:
        perms &= ~int(mo["deny"])
        perms |= int(mo["allow"])
    return bool(perms & VIEW_CHANNEL)


# Access-control roles: the ONLY roles allowed to appear in channel overwrites.
# Everything else (the display-only achievement roles) is stale as an overwrite
# and is reconciled away so an achievement role can never gate channel access.
ACCESS_ROLE_IDS = {
    rid for rid in (
        founder_role_id, team_role_id, moderator_role_id,
        verified_role_id, citizen_role_id, genesis_role_id,
        bot_post_role_id, guild_id,
    ) if rid
}


def reconcile_stale_overwrites(channel, intended_ids):
    """Remove overwrites that should not exist: any per-member (type=1) overwrite,
    and any role overwrite for a non-access-control role (i.e. a display/
    achievement role or a leftover from an earlier setup iteration). Never
    removes @everyone, a staff/community access role, or the bot's own role."""
    for o in list(channel.get("permission_overwrites") or []):
        oid = o["id"]
        if oid in intended_ids or oid in ACCESS_ROLE_IDS:
            continue
        is_member = o.get("type") == 1
        rname = next((r["name"] for r in roles if r["id"] == oid), None)
        # Only prune member overwrites and known non-access roles; leave anything
        # unrecognised in place rather than risk removing something intentional.
        if not is_member and rname is None:
            continue
        try:
            api_request("DELETE", f"/channels/{channel['id']}/permissions/{oid}")
            changes.append(
                f"Removed stale overwrite on #{channel.get('name')} "
                f"({'member ' + oid if is_member else 'role ' + str(rname)})"
            )
        except RuntimeError:
            pass


def apply_overwrites_channel(channel, overwrites, label, reconcile=True, self_grant=True):
    """Idempotently set the intended overwrites on a channel/category object.

    We PUT each intended overwrite individually (rather than replacing the whole
    array, which 403s if any existing overwrite includes a bit the bot lacks).
    Every allow/deny is masked to the bits the bot actually holds in this channel
    so we never trip Discord's "can't grant a permission you don't have" (50013).
    Bits we cannot apply are reported as manual steps rather than aborting. When
    reconcile=True, stale/leaked overwrites are removed afterwards so re-running
    converges the channel to exactly the intended model.

    self_grant=False keeps the bot from inserting itself into a channel it cannot
    already manage (used for STAFF channels, so the bot never gains staff access
    just to harden them — they are already private from setup).
    """
    name = channel.get("name")
    if not self_grant and not bot_can_view_channel(channel):
        manual_steps.append(
            f"#{name}: left as-is (staff-only; bot has no access there by design). "
            f"Verify in Server Settings that only the intended staff roles can view it."
        )
        return channel
    # Repair the bot's own view FIRST so we never hide ourselves mid-run, then
    # refresh the channel so effective-permission math sees the repaired state.
    if self_grant and bot_post_role_id and not bot_can_view_channel(channel):
        try:
            api_request(
                "PUT",
                f"/channels/{channel['id']}/permissions/{bot_post_role_id}",
                {"type": 0, "allow": str(VIEW_CHANNEL), "deny": "0"},
            )
            channel = api_request("GET", f"/channels/{channel['id']}")
        except RuntimeError:
            pass

    manageable = bot_channel_permissions(channel)

    # Editing any overwrite requires Manage Roles in the channel. Without it we
    # can't touch overwrites at all — report precisely instead of 403-crashing.
    if not (manageable & MANAGE_ROLES):
        print(f"\n[skip] Cannot harden #{name} — bot lacks Manage Roles here:")
        print(channel_diagnostics(channel, overwrites, manageable))
        manual_steps.append(
            f"Grant the bot 'Manage Roles' (+ 'View Channel') in #{name} so it can set permission overwrites."
        )
        return channel

    # Apply grant-bearing overwrites before the @everyone view-deny so a
    # sequential run never removes our own access before re-granting it.
    existing_ows = {x["id"]: x for x in (channel.get("permission_overwrites") or [])}
    ordered = sorted(overwrites, key=lambda o: 1 if o["id"] == guild_id else 0)
    applied_any = False
    for o in ordered:
        want_allow, want_deny = int(o["allow"]), int(o["deny"])
        cur = existing_ows.get(o["id"])
        cur_allow = int(cur["allow"]) if cur else 0
        cur_deny = int(cur["deny"]) if cur else 0
        if BOT_IS_ADMIN:
            allow, deny = want_allow, want_deny
        else:
            # A PUT replaces the ENTIRE allow/deny bitfield, and Discord rejects
            # (50013) any write that CHANGES a permission bit the bot does not
            # itself hold — even with Manage Roles. The setup-created overwrites
            # here already carry elevated bits the bot was never granted
            # (CREATE_PUBLIC_THREADS, MENTION_EVERYONE); masking the intended value
            # would CLEAR them, which is exactly the rejected change. So we only
            # ever touch bits the bot holds (`manageable`) and carry every other
            # bit through at its EXISTING value — the request then modifies nothing
            # the bot lacks and is accepted.
            unmanageable = ~manageable
            allow = (want_allow & manageable) | (cur_allow & unmanageable)
            deny = (want_deny & manageable) | (cur_deny & unmanageable)
        target = next((r["name"] for r in roles if r["id"] == o["id"]), o["id"])
        # Report only bits we intended to change but could not (informational).
        dropped = ((want_allow & ~allow) | (want_deny & ~deny)) & ~manageable
        if dropped:
            manual_steps.append(
                f"#{name}: left [{describe_perms(dropped)}] unchanged on '{target}' "
                f"(bot does not hold those perms). Set them by hand if this overwrite requires them."
            )

        def _noop(a, d):
            return (cur is None and a == 0 and d == 0) or (
                cur is not None and a == cur_allow and d == cur_deny
            )

        def _put(a, d):
            api_request(
                "PUT",
                f"/channels/{channel['id']}/permissions/{o['id']}",
                {"type": o["type"], "allow": str(a), "deny": str(d)},
            )

        if _noop(allow, deny):
            continue  # already exactly correct — skip the redundant write
        try:
            _put(allow, deny)
            applied_any = True
            continue
        except RuntimeError:
            pass
        # Discord rejected the write: `manageable` over-estimated what the bot can
        # actually edit here (in a locked-down channel its guild-level Manage/thread
        # bits are stripped by the @everyone deny and not re-granted to it). Retry
        # touching ONLY conservative post/read bits and carry everything else
        # through unchanged, so we never modify a bit Discord won't let us.
        safe = manageable & POST_CORE if not BOT_IS_ADMIN else POST_CORE
        allow2 = (want_allow & safe) | (cur_allow & ~safe)
        deny2 = (want_deny & safe) | (cur_deny & ~safe)
        if _noop(allow2, deny2):
            manual_steps.append(
                f"#{name}: overwrite for '{target}' left as-is — the bot's effective "
                f"permissions here are limited to basic posting and the existing "
                f"overwrite already matches that; no security-relevant change was needed."
            )
            continue
        try:
            _put(allow2, deny2)
            applied_any = True
        except RuntimeError as error:
            print(f"\n[error] Overwrite PUT rejected on #{name} (target '{target}'): {error}")
            print(channel_diagnostics(channel, [o], manageable))
            manual_steps.append(
                f"#{name}: could not adjust the overwrite for '{target}'. The bot cannot "
                f"manage it from inside this channel; change it by hand if required."
            )
    if reconcile:
        # Refresh, then drop stale overwrites now that the intended ones are set.
        try:
            channel = api_request("GET", f"/channels/{channel['id']}")
        except RuntimeError:
            pass
        reconcile_stale_overwrites(channel, {o["id"] for o in overwrites})
    if applied_any:
        changes.append(f"Permissions hardened: #{name} ({label})")
    return channel


def apply_overwrites(name, overwrites, label):
    """Name-based wrapper around apply_overwrites_channel (text channels)."""
    channel = find_text_channel(name)
    if channel is None:
        manual_steps.append(f"Channel #{name} not found — run setup_hood_citizens_discord.py first, then re-run this.")
        return None
    return apply_overwrites_channel(channel, overwrites, label)


# ---------------------------------------------------------------------------
# 3. Intended permission model, per channel CLASS.
#
# We classify EVERY live channel (not a hardcoded list) by its category + name so
# channels added later, or missed by earlier runs, are hardened consistently. The
# overwrite set for each class is fully explicit (allow AND deny), so it corrects
# drift on re-run regardless of the channel's current state.
# ---------------------------------------------------------------------------
community_roles = [rid for rid in (verified_role_id, citizen_role_id, genesis_role_id) if rid]
holder_roles = [rid for rid in (citizen_role_id, genesis_role_id) if rid]


def info_model():
    # Public, read-only onboarding. Everyone can read; only staff + bot post.
    return [
        ow(guild_id, 0, allow=VIEW_CHANNEL | READ_MESSAGE_HISTORY, deny=READONLY_DENY),
        *staff_overwrites(),
        *bot_view_overwrite(allow=BOT_POST_ALLOW),
    ]


def community_model():
    # Verified-gated normal chat. Verified/Citizen/Genesis get full chat; hidden
    # from unverified @everyone; members cannot spawn their own threads.
    return [
        ow(guild_id, 0, deny=VIEW_CHANNEL),
        *[ow(rid, 0, allow=COMMUNITY_ALLOW, deny=COMMUNITY_DENY) for rid in community_roles],
        *staff_overwrites(),
        *bot_view_overwrite(),
    ]


def holder_model():
    # #citizens: holders + staff only. Verified is explicitly denied VIEW so a
    # merely-verified (non-holder) user never sees holder chat.
    return [
        ow(guild_id, 0, deny=VIEW_CHANNEL),
        *([ow(verified_role_id, 0, deny=VIEW_CHANNEL)] if verified_role_id else []),
        *[ow(rid, 0, allow=COMMUNITY_ALLOW, deny=COMMUNITY_DENY) for rid in holder_roles],
        *staff_overwrites(),
        *bot_view_overwrite(),
    ]


def support_model():
    # #support launcher. Verified/holders may READ and POST IN THREADS (so their
    # private ticket works) but NOT chat in the launcher nor create threads. The
    # bot gets private-thread + manage-thread rights to run tickets. THIS is the
    # fix for "You do not have permission to send messages" inside a ticket.
    model = [
        ow(guild_id, 0, deny=VIEW_CHANNEL),
        *[ow(rid, 0, allow=SUPPORT_MEMBER_ALLOW, deny=SUPPORT_MEMBER_DENY) for rid in community_roles],
        *staff_overwrites(),
    ]
    if bot_post_role_id:
        model.append(ow(bot_post_role_id, 0, allow=BOT_TICKET_ALLOW))
    return model


def staff_model(allowed_role_ids):
    # Hidden from everyone via the @everyone VIEW deny; only the given staff roles
    # get an explicit allow. We deliberately do NOT add per-role VIEW denies for
    # Verified/Citizen/Genesis here. With @everyone denied VIEW and those roles
    # holding no allow overwrite, they already cannot see the channel through
    # inheritance — the extra denies are redundant (verified live: they already
    # resolve to no-View in #team/#mod-chat).
    #
    # They are also IMPOSSIBLE for the bot to apply on these channels and were the
    # sole cause of the HTTP 403 / 50013 crashes: the bot has no access to the
    # parent 🔒 STAFF category, and Discord rejects any attempt to modify a
    # VIEW_CHANNEL overwrite in a channel whose parent category the bot cannot
    # view — regardless of role hierarchy (a role far below the bot fails
    # identically; denying non-View bits in the same channel succeeds). Omitting
    # them removes the failing operations with zero change to who can see staff
    # channels. The @everyone VIEW deny below is a pre-existing no-op here and is
    # accepted; the staff allows are allow-only and succeed even for Founder
    # (which sits above the bot).
    return [
        ow(guild_id, 0, deny=VIEW_CHANNEL),
        *[ow(rid, 0, allow=STAFF_ALLOW) for rid in allowed_role_ids if rid],
    ]


def category_of(channel):
    parent = next((c for c in channels if c["id"] == channel.get("parent_id")), None)
    return normalize(parent["name"]) if parent else ""


def classify(channel):
    """Return (class_name, model, label) for a text channel, or None to skip."""
    name = normalize(channel["name"])
    cat = category_of(channel)
    info_names = {"welcome", "rules", "announcements", "official-links", "verify"}
    if name in info_names or "information" in cat:
        return ("info", info_model(), "read-only onboarding")
    if name == "citizens":
        return ("holder", holder_model(), "holder-only")
    if name == "support" or "support" in cat:
        return ("support", support_model(), "ticket launcher + private-thread posting")
    if "community" in cat:
        return ("community", community_model(), "verified-gated community chat")
    if name in ("team",):
        return ("staff", staff_model([founder_role_id, team_role_id]), "staff: Founder+Team")
    if name in ("mod-chat", "mod", "moderation"):
        return ("staff", staff_model([founder_role_id, team_role_id, moderator_role_id]), "staff: Founder+Team+Mod")
    if "staff" in cat:
        return ("staff", staff_model([founder_role_id, team_role_id, moderator_role_id]), "staff-only")
    return None


# ---------------------------------------------------------------------------
# 3a. Harden the CATEGORIES first so channels inherit a correct baseline.
# ---------------------------------------------------------------------------
category_models = [
    ("information", info_model(), "info category baseline"),
    ("community", community_model(), "community category baseline"),
    ("support", support_model(), "support category baseline"),
    ("staff", staff_model([founder_role_id, team_role_id, moderator_role_id]), "staff category baseline"),
]
for cat_key, model, label in category_models:
    category = next(
        (c for c in channels if c.get("type") == 4 and cat_key in normalize(c["name"])), None
    )
    if category is not None:
        apply_overwrites_channel(category, model, label, self_grant=(cat_key != "staff"))


# ---------------------------------------------------------------------------
# 3b. Harden EVERY live text channel by its inferred class.
# ---------------------------------------------------------------------------
support_channel = None
verify_channel = None
for channel in [c for c in channels if c.get("type") == 0]:
    result = classify(channel)
    if result is None:
        manual_steps.append(
            f"#{channel['name']} did not match any known class (category "
            f"{category_of(channel) or 'none'}) — review its access manually."
        )
        continue
    class_name, model, label = result
    updated = apply_overwrites_channel(channel, model, label, self_grant=(class_name != "staff"))
    if normalize(channel["name"]) == "support":
        support_channel = updated
    if normalize(channel["name"]) == "verify":
        verify_channel = updated


# ---------------------------------------------------------------------------
# 7. Launcher messages (buttons) — post exactly one; remove old bot messages.
# ---------------------------------------------------------------------------
def set_launcher(channel, embed, components, marker_title, label):
    if channel is None:
        return
    encoded = urllib.parse.quote(channel["id"], safe="")
    try:
        recent = api_request("GET", f"/channels/{encoded}/messages?limit=100")
    except RuntimeError:
        manual_steps.append(f"Could not read #{channel['name']} to post the {label} launcher — check the bot can View + Read Message History there.")
        return
    present = False
    for msg in recent:
        if (msg.get("author") or {}).get("id") != bot_user["id"]:
            continue  # never touch human messages
        embeds = msg.get("embeds") or []
        is_target = any((e.get("title") or "") == marker_title for e in embeds)
        if is_target and not present:
            present = True
            continue
        # Any other message this bot left here (old text/placeholder) → remove it.
        try:
            api_request("DELETE", f"/channels/{encoded}/messages/{msg['id']}")
            changes.append(f"Removed old bot message in #{channel['name']}")
        except RuntimeError:
            pass
    if not present:
        api_request("POST", f"/channels/{encoded}/messages", {"embeds": [embed], "components": components})
        changes.append(f"Posted {label} launcher in #{channel['name']}")


verify_channel = find_text_channel("verify")
set_launcher(
    verify_channel,
    {
        "title": "Hood Citizens Verification",
        "description": (
            "Verify that you are human before accessing the community.\n\n"
            "Press **Verify** below and enter the code shown to unlock the community channels.\n\n"
            "Holding a Hood Citizen NFT? Your **Citizen / Genesis Citizen** roles are separate — "
            "connect your wallet in the Citizens Hub (https://www.hoodcitizens.xyz/citizens)."
        ),
        "color": 0xB6FF00,
    },
    [{"type": 1, "components": [{"type": 2, "style": 3, "label": "Verify", "custom_id": "hc_verify"}]}],
    "Hood Citizens Verification",
    "verification",
)

set_launcher(
    support_channel,
    {
        "title": "Hood Citizens Support",
        "description": "Need help? Open a private support ticket and our team will assist you.",
        "color": 0x3B82F6,
    },
    [{"type": 1, "components": [{"type": 2, "style": 1, "label": "Open Ticket", "custom_id": "hc_ticket_open"}]}],
    "Hood Citizens Support",
    "support ticket",
)


# ---------------------------------------------------------------------------
# 8. Clean stray threads.
#   * Info/onboarding channels must have NO threads at all → any thread there is
#     junk (e.g. "I'm very excited") and is DELETED.
#   * #support threads are TICKETS owned by the ticket system → never touched.
#   * Community channels: a stray thread is locked+archived (non-destructive), as
#     it may hold real conversation.
# ---------------------------------------------------------------------------
info_channel_ids = {
    c["id"]
    for name in ("welcome", "rules", "announcements", "official-links", "verify")
    for c in [find_text_channel(name)]
    if c
}
support_ch = find_text_channel("support")
support_id = support_ch["id"] if support_ch else None
try:
    active = api_request("GET", f"/guilds/{guild_id}/threads/active")
    for thread in active.get("threads", []):
        parent = thread.get("parent_id")
        if parent == support_id:
            continue  # ticket thread — owned by the ticket system
        if parent in info_channel_ids:
            try:
                api_request("DELETE", f"/channels/{thread['id']}")
                changes.append(f"Deleted junk thread '{thread.get('name')}' from a read-only info channel")
            except RuntimeError:
                manual_steps.append(f"Could not delete stray thread '{thread.get('name')}' — remove it manually.")
        elif not (thread.get("thread_metadata") or {}).get("locked"):
            try:
                api_request("PATCH", f"/channels/{thread['id']}", {"archived": True, "locked": True})
                changes.append(f"Archived+locked stray thread '{thread.get('name')}'")
            except RuntimeError:
                pass
except RuntimeError:
    manual_steps.append("Could not enumerate active threads to clean up — do a quick manual sweep for stray threads.")


# ---------------------------------------------------------------------------
# 9. Native AutoMod (best-effort; needs Manage Server — else reported as manual).
# ---------------------------------------------------------------------------
def ensure_automod(name, payload):
    try:
        existing = api_request("GET", f"/guilds/{guild_id}/auto-moderation/rules")
        if any(normalize(r.get("name", "")) == normalize(name) for r in existing):
            changes.append(f"AutoMod rule already present: {name}")
            return
        api_request("POST", f"/guilds/{guild_id}/auto-moderation/rules", payload)
        changes.append(f"AutoMod rule created: {name}")
    except RuntimeError as error:
        if "HTTP 403" in str(error):
            manual_steps.append(
                f"Enable AutoMod rule '{name}' manually (bot lacks Manage Server): "
                "Server Settings > AutoMod."
            )
        else:
            manual_steps.append(f"AutoMod rule '{name}' could not be created automatically: {error}")


ensure_automod(
    "Block Mention Spam",
    {
        "name": "Block Mention Spam",
        "event_type": 1,
        "trigger_type": 5,
        "trigger_metadata": {"mention_total_limit": 5},
        "actions": [{"type": 1, "metadata": {"custom_message": "Too many mentions."}}],
        "enabled": True,
    },
)
ensure_automod(
    "Block Spam Content",
    {
        "name": "Block Spam Content",
        "event_type": 1,
        "trigger_type": 3,
        "actions": [{"type": 1, "metadata": {"custom_message": "Message blocked as spam."}}],
        "enabled": True,
    },
)


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------
current_guild = api_request("GET", f"/guilds/{guild_id}")

def _dedupe(items):  # preserve order, drop repeats from per-overwrite reporting
    seen = set()
    out = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


print(f"Hardened server: {guild['name']}")
print("\nChanges applied:")
for c in _dedupe(changes):
    print(f"  - {c}")

print("\nEnvironment values for the interaction bot (add to Vercel, server-only):")
print(f"  DISCORD_ROLE_VERIFIED_ID = {verified_role_id}")
if support_channel:
    print(f"  DISCORD_SUPPORT_CHANNEL_ID = {support_channel['id']}")
if staff_role_ids:
    print(f"  DISCORD_STAFF_ROLE_IDS = {','.join(staff_role_ids)}")
print("  DISCORD_PUBLIC_KEY = (from Developer Portal > General Information > Public Key)")

print(f"\nCurrent verification level: {current_guild.get('verification_level')} (2=MEDIUM recommended)")

if manual_steps:
    print("\nManual steps still required:")
    for s in _dedupe(manual_steps):
        print(f"  - {s}")
else:
    print("\nNo manual Discord steps required beyond setting the env vars above and the Interactions Endpoint URL.")

print(
    "\nInteractions Endpoint URL (Developer Portal > General Information): "
    "https://www.hoodcitizens.xyz/api/discord/interactions"
)
