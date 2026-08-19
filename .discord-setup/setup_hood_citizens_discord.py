#!/usr/bin/env python3
"""Idempotently configure the Hood Citizens Discord server via Discord API v10."""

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
                "User-Agent": "HoodCitizensDiscordSetup/1.0",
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
    exact_matches = [guild for guild in guilds if normalize(guild["name"]) == "hood citizens"]
    if len(exact_matches) == 1:
        return exact_matches[0]
    if len(guilds) == 1:
        return guilds[0]
    available = ", ".join(guild["name"] for guild in guilds) or "none"
    raise RuntimeError(
        "Could not uniquely identify the Hood Citizens server. "
        f"Servers available to the bot: {available}"
    )


bot_user = api_request("GET", "/users/@me")
guild = select_guild(api_request("GET", "/users/@me/guilds"))
guild_id = guild["id"]

created_roles = []
updated_roles = []
created_channels = []
configured_channels = []
messages_sent = []
settings_changed = []

# Highest to lowest, as requested.
desired_role_names = ["Founder", "Team", "Moderator", "Genesis Citizen", "Citizen"]

# Founder/Team/Moderator/Genesis Citizen are shown as separate groups; Citizen is not.
hoisted_roles = {"founder", "team", "moderator", "genesis citizen"}

# Professional Hood Citizens role colors (Discord stores color as a 24-bit int).
# White (0xFFFFFF) is a real, visible role color; 0 would mean "no color".
role_colors = {
    "founder": 0xFF3B3B,          # strong red
    "team": 0xA855F7,             # purple
    "moderator": 0x3B82F6,        # blue
    "genesis citizen": 0xB6FF00,  # Hood neon green
    "citizen": 0xFFFFFF,          # clean white
}

# Display-only ACHIEVEMENT roles. These mirror earned Profile achievements and
# grant NO permissions. They sit BELOW Founder/Team/Moderator (in fact below every
# privileged role), are never hoisted, never mentionable, and never Administrator.
# Names MUST match lib/discordAchievementRoles.ts exactly (that is how the website
# detects them by stable name). Genesis Citizen is deliberately NOT here — it is a
# dynamic role handled separately and must never be duplicated.
achievement_role_names = [
    "OG Minter",
    "First Stake",
    "7 Day Staker",
    "30 Day Staker",
    "90 Day Staker",
    "Collector 3+",
    "Whale 10+",
    "1M HC Club",
    "10M HC Club",
    "50M HC Club",
    "100M HC Club",
    "Early Discord",
]

# Colors mirror lib/discordAchievementRoles.ts.
achievement_role_colors = {
    "og minter": 0xE6C200,
    "first stake": 0x9AE600,
    "7 day staker": 0x7BD100,
    "30 day staker": 0x5CB800,
    "90 day staker": 0x3D9E00,
    "collector 3+": 0x00C2A8,
    "whale 10+": 0x00A3FF,
    "1m hc club": 0xC8FF3C,
    "10m hc club": 0xB6FF00,
    "50m hc club": 0x9BE000,
    "100m hc club": 0xFFD700,
    "early discord": 0x5865F2,
}

roles = api_request("GET", f"/guilds/{guild_id}/roles")
roles_by_name = {normalize(role["name"]): role for role in roles}

# New roles are created lowest-first, then all requested roles are explicitly reordered.
# No role is granted any permission bits here (never Administrator).
for role_name in reversed(desired_role_names):
    if normalize(role_name) not in roles_by_name:
        role = api_request(
            "POST",
            f"/guilds/{guild_id}/roles",
            {
                "name": role_name,
                "permissions": "0",
                "mentionable": False,
                "hoist": normalize(role_name) in hoisted_roles,
                "color": role_colors[normalize(role_name)],
            },
        )
        roles_by_name[normalize(role_name)] = role
        created_roles.append(role_name)

# Bring existing roles in line with the desired display (color + hoist +
# non-mentionable) without ever touching their permission bits.
for role_name in desired_role_names:
    role = roles_by_name[normalize(role_name)]
    desired_hoist = normalize(role_name) in hoisted_roles
    desired_color = role_colors[normalize(role_name)]
    if (
        role.get("hoist") != desired_hoist
        or role.get("mentionable") is not False
        or role.get("color") != desired_color
    ):
        role = api_request(
            "PATCH",
            f"/guilds/{guild_id}/roles/{role['id']}",
            {"hoist": desired_hoist, "mentionable": False, "color": desired_color},
        )
        roles_by_name[normalize(role_name)] = role
        if role_name not in created_roles:
            updated_roles.append(role_name)

# Create the display-only achievement roles (idempotent by stable name). No
# permission bits, never hoisted, never mentionable, never Administrator.
for role_name in achievement_role_names:
    if normalize(role_name) not in roles_by_name:
        role = api_request(
            "POST",
            f"/guilds/{guild_id}/roles",
            {
                "name": role_name,
                "permissions": "0",
                "mentionable": False,
                "hoist": False,
                "color": achievement_role_colors[normalize(role_name)],
            },
        )
        roles_by_name[normalize(role_name)] = role
        created_roles.append(role_name)

# Keep existing achievement roles safe/consistent: no permission bits are ever
# written here, only display (hoist off, non-mentionable, color).
for role_name in achievement_role_names:
    role = roles_by_name[normalize(role_name)]
    desired_color = achievement_role_colors[normalize(role_name)]
    if (
        role.get("hoist") is not False
        or role.get("mentionable") is not False
        or role.get("color") != desired_color
    ):
        role = api_request(
            "PATCH",
            f"/guilds/{guild_id}/roles/{role['id']}",
            {"hoist": False, "mentionable": False, "color": desired_color},
        )
        roles_by_name[normalize(role_name)] = role
        if role_name not in created_roles:
            updated_roles.append(role_name)

roles = api_request("GET", f"/guilds/{guild_id}/roles")
roles_by_name = {normalize(role["name"]): role for role in roles}
bot_member = api_request("GET", f"/guilds/{guild_id}/members/{bot_user['id']}")
bot_role_ids = set(bot_member.get("roles", []))
bot_top_position = max(
    (role["position"] for role in roles if role["id"] in bot_role_ids),
    default=0,
)

# The integration-managed role Discord auto-creates for this bot. It is always
# assigned to the bot and cannot be removed, so it is the safe anchor for granting
# the bot posting rights in read-only channels via a per-channel overwrite —
# without ever touching @everyone or granting Administrator.
def resolve_bot_post_role_id():
    bot_roles = [role for role in roles if role["id"] in bot_role_ids]
    managed_bot_roles = [
        role
        for role in bot_roles
        if role.get("managed") and (role.get("tags") or {}).get("bot_id") == bot_user["id"]
    ]
    # Prefer this bot's own managed role; fall back to any managed role it holds,
    # then to its highest role, so posting still works on unusual setups.
    pool = managed_bot_roles or [role for role in bot_roles if role.get("managed")] or bot_roles
    if not pool:
        return None
    return max(pool, key=lambda role: role["position"])["id"]


bot_post_role_id = resolve_bot_post_role_id()

# Discord allows multiple roles to share the same raw "position" integer and
# breaks the tie with an internal ordering, so the bot role can legitimately sit
# above the managed roles while reporting an equal (or even lower) position. A
# raw-position comparison is therefore unreliable in both directions and must NOT
# be used to preemptively block. Discord itself is the source of truth: it will
# reject any reorder that would move a managed role above the bot's highest role,
# and that real error is surfaced below.

# Founder, Team and Moderator are NEVER reordered here. Founder sits at/above the
# bot and the bot cannot move it (Discord returns 50013 Missing Permissions), and
# Team/Moderator are staff roles whose existing hierarchy must be preserved exactly.
# Their role IDs are therefore deliberately kept OUT of the role-position PATCH
# below. The only roles the bot manages/assigns — and thus the only roles it
# reorders — are Genesis Citizen, Citizen and the display-only achievement roles.
protected_role_names = ["Founder", "Team", "Moderator"]
protected_role_ids = {
    roles_by_name[normalize(name)]["id"]
    for name in protected_role_names
    if normalize(name) in roles_by_name
}

# Stack ONLY the managed roles, HIGHEST to LOWEST: Genesis Citizen, Citizen, then
# every achievement role below Citizen.
managed_stack_high_to_low = ["Genesis Citizen", "Citizen"] + achievement_role_names

# Anchor the managed stack just BELOW the lowest of {bot, Founder, Team, Moderator}
# so every managed role stays under the bot (required for the bot to assign them)
# without ever disturbing Founder/Team/Moderator. When Team/Moderator already sit
# between the bot and Genesis Citizen, this leaves them exactly where they are.
# Never drop below 1, since position 0 is permanently reserved for @everyone.
protected_positions = [
    roles_by_name[normalize(name)]["position"]
    for name in protected_role_names
    if normalize(name) in roles_by_name
]
ceiling_position = min([bot_top_position] + protected_positions)
base_position = max(ceiling_position - len(managed_stack_high_to_low), 1)
role_position_updates = []
for offset, role_name in enumerate(reversed(managed_stack_high_to_low)):
    role_position_updates.append(
        {
            "id": roles_by_name[normalize(role_name)]["id"],
            "position": base_position + offset,
        }
    )

# Hard guarantee: a protected role ID must never appear in the position PATCH.
assert not (protected_role_ids & {update["id"] for update in role_position_updates}), (
    "Refusing to send Founder/Team/Moderator role IDs in the role-position PATCH."
)

try:
    api_request("PATCH", f"/guilds/{guild_id}/roles", role_position_updates)
except RuntimeError as error:
    raise RuntimeError(
        "Discord rejected the role reorder. The bot's highest role must sit ABOVE "
        "Genesis Citizen, Citizen and the achievement roles so the website can "
        "assign them — move the bot role above those in Server Settings > Roles and "
        "re-run this script. (Founder, Team and Moderator are never reordered.) "
        f"Discord reported: {error}"
    ) from None

# Resolve the role IDs used throughout the channel permission overwrites.
founder_role_id = roles_by_name["founder"]["id"]
team_role_id = roles_by_name["team"]["id"]
moderator_role_id = roles_by_name["moderator"]["id"]
genesis_role_id = roles_by_name["genesis citizen"]["id"]
citizen_role_id = roles_by_name["citizen"]["id"]

channels = api_request("GET", f"/guilds/{guild_id}/channels")


def get_or_create_category(name, position):
    category = next(
        (
            channel
            for channel in channels
            if channel["type"] == 4 and normalize(channel["name"]) == normalize(name)
        ),
        None,
    )

    if category is None:
        category = api_request(
            "POST",
            f"/guilds/{guild_id}/channels",
            {"name": name, "type": 4, "position": position},
        )
        channels.append(category)
        created_channels.append(name)
    else:
        category = api_request(
            "PATCH",
            f"/channels/{category['id']}",
            {"name": name, "position": position},
        )

    return category


def get_or_create_text_channel(
    name, parent, position, permission_overwrites, slowmode=None, topic=None
):
    matches = [
        channel
        for channel in channels
        if channel["type"] == 0 and normalize(channel["name"]) == normalize(name)
    ]
    channel = next(
        (candidate for candidate in matches if candidate.get("parent_id") == parent["id"]),
        matches[0] if matches else None,
    )

    settings = {
        "name": name,
        "parent_id": parent["id"],
        "position": position,
        "permission_overwrites": permission_overwrites,
    }
    # Only assign slowmode when a value is given, so channels left unspecified
    # (e.g. staff channels) keep any slowmode an admin intentionally configured.
    if slowmode is not None:
        settings["rate_limit_per_user"] = slowmode
    if topic is not None:
        settings["topic"] = topic

    if channel is None:
        settings["type"] = 0
        channel = api_request("POST", f"/guilds/{guild_id}/channels", settings)
        channels.append(channel)
        created_channels.append("#" + name)
    else:
        # A prior run may have left overwrites that deny THIS bot VIEW_CHANNEL,
        # which makes any further PATCH return 50001. Repair access in place
        # first, then apply the desired settings (which themselves keep the bot
        # able to view the channel).
        ensure_bot_channel_access(channel)
        channel = patch_channel_settings(channel, settings)

    configured_channels.append("#" + name)
    return channel


# Discord permission bits used here:
# VIEW_CHANNEL = 1024, SEND_MESSAGES = 2048, READ_MESSAGE_HISTORY = 65536.
ADMINISTRATOR = 8
VIEW_CHANNEL = 1024
SEND_MESSAGES = 2048
READ_MESSAGE_HISTORY = 65536
view_and_history = str(VIEW_CHANNEL | READ_MESSAGE_HISTORY)
view_send_and_history = str(VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY)


# The bot is subject to channel permissions like any other member: a non-admin
# bot that is denied VIEW_CHANNEL on a channel cannot manage it and every request
# against that channel returns HTTP 403 / 50001 (Missing Access). The helpers
# below let us (a) never lock the bot out when writing private overwrites and
# (b) detect and repair channels a previous buggy run already locked it out of.
def _bot_guild_base_permissions():
    """OR of @everyone and every role the bot holds, at the guild (base) level."""
    perms = 0
    everyone_role = next((role for role in roles if role["id"] == guild_id), None)
    if everyone_role is not None:
        perms |= int(everyone_role["permissions"])
    for role in roles:
        if role["id"] in bot_role_ids:
            perms |= int(role["permissions"])
    return perms


_bot_base_permissions = _bot_guild_base_permissions()
_bot_is_admin = bool(_bot_base_permissions & ADMINISTRATOR)


def bot_can_view_channel(channel):
    """Resolve the bot's effective VIEW_CHANNEL for an *existing* channel using
    Discord's documented overwrite precedence (base -> @everyone -> roles ->
    member). Used to spot channels a prior run locked the bot out of before we
    attempt a PATCH that would otherwise fail with 50001."""
    if _bot_is_admin:
        return True
    perms = _bot_base_permissions
    overwrites = channel.get("permission_overwrites") or []

    everyone_overwrite = next((ow for ow in overwrites if ow["id"] == guild_id), None)
    if everyone_overwrite is not None:
        perms &= ~int(everyone_overwrite["deny"])
        perms |= int(everyone_overwrite["allow"])

    role_allow = role_deny = 0
    for overwrite in overwrites:
        if overwrite.get("type") == 0 and overwrite["id"] in bot_role_ids:
            role_allow |= int(overwrite["allow"])
            role_deny |= int(overwrite["deny"])
    perms &= ~role_deny
    perms |= role_allow

    member_overwrite = next(
        (ow for ow in overwrites if ow.get("type") == 1 and ow["id"] == bot_user["id"]),
        None,
    )
    if member_overwrite is not None:
        perms &= ~int(member_overwrite["deny"])
        perms |= int(member_overwrite["allow"])

    return bool(perms & VIEW_CHANNEL)


def ensure_bot_channel_access(channel):
    """If the bot currently cannot view an existing channel, restore at least
    VIEW_CHANNEL for the bot's managed role via the granular overwrite endpoint
    so the subsequent PATCH can proceed. Best-effort: if Discord still refuses
    (the bot is fully locked out and lacks Administrator), we swallow it here and
    let the PATCH surface the actionable message below."""
    if bot_post_role_id is None or bot_can_view_channel(channel):
        return
    try:
        api_request(
            "PUT",
            f"/channels/{channel['id']}/permissions/{bot_post_role_id}",
            {"type": 0, "allow": str(VIEW_CHANNEL), "deny": "0"},
        )
    except RuntimeError:
        pass


def patch_channel_settings(channel, settings):
    """PATCH a channel, turning a 50001 lockout into a clear, actionable error
    instead of a raw traceback. The script stays idempotent: once access is
    restored, re-running finishes cleanly."""
    try:
        return api_request("PATCH", f"/channels/{channel['id']}", settings)
    except RuntimeError as error:
        message = str(error)
        if "HTTP 403" in message and "50001" in message:
            raise RuntimeError(
                f"The bot cannot access #{settings.get('name')} "
                f"(channel id {channel['id']}), so it cannot update the channel. "
                "A previous run made this channel private without leaving the bot "
                "VIEW_CHANNEL access, and a non-admin bot cannot repair a channel "
                "it can't see. One-time fix: in Server Settings for that channel > "
                "Permissions, add this bot (or its integration role) with 'View "
                "Channel' allowed, then re-run this script. It is idempotent and "
                f"will finish cleanly once access is restored. (Discord reported: {message})"
            ) from None
        raise


def read_only_permissions(allow_bot=False):
    """Everyone can read; only Founder + Team can post.

    When allow_bot is set, the bot's own managed role is also granted posting
    rights so this setup script can seed the channel's content. A role-level
    allow overrides the @everyone SEND_MESSAGES deny for the bot only, leaving
    every normal user read-only and @everyone's restrictions untouched.
    """
    overwrites = [
        {
            "id": guild_id,
            "type": 0,
            "allow": view_and_history,
            "deny": str(SEND_MESSAGES),
        },
        {
            "id": founder_role_id,
            "type": 0,
            "allow": view_send_and_history,
            "deny": "0",
        },
        {
            "id": team_role_id,
            "type": 0,
            "allow": view_send_and_history,
            "deny": "0",
        },
    ]
    if allow_bot and bot_post_role_id is not None:
        overwrites.append(
            {
                "id": bot_post_role_id,
                "type": 0,
                "allow": view_send_and_history,
                "deny": "0",
            }
        )
    return overwrites


def open_chat_permissions():
    """Everyone can read and post."""
    return [
        {
            "id": guild_id,
            "type": 0,
            "allow": view_send_and_history,
            "deny": "0",
        }
    ]


def private_permissions(allowed_role_ids):
    """Hidden from @everyone; only the listed roles can read and post.

    The bot's own managed role is additionally granted VIEW_CHANNEL only (no
    SEND — the script never posts in these channels) so the bot can keep
    managing the channel idempotently. This does not expose the channel to any
    human: only the bot holds its managed role, and @everyone stays denied.
    """
    overwrites = [
        {
            "id": guild_id,
            "type": 0,
            "allow": "0",
            "deny": str(VIEW_CHANNEL),
        }
    ]
    for role_id in allowed_role_ids:
        overwrites.append(
            {
                "id": role_id,
                "type": 0,
                "allow": view_send_and_history,
                "deny": "0",
            }
        )
    if bot_post_role_id is not None and bot_post_role_id not in allowed_role_ids:
        overwrites.append(
            {
                "id": bot_post_role_id,
                "type": 0,
                "allow": str(VIEW_CHANNEL),
                "deny": "0",
            }
        )
    return overwrites


information_category = get_or_create_category("📌 INFORMATION", 0)
community_category = get_or_create_category("🏙 COMMUNITY", 1)
support_category = get_or_create_category("🛠 SUPPORT", 2)
staff_category = get_or_create_category("🔒 STAFF", 3)

# 📌 INFORMATION — everyone can view; only Founder + Team can post.
welcome_channel = get_or_create_text_channel(
    "welcome",
    information_category,
    0,
    read_only_permissions(allow_bot=True),
    topic="Start here. Welcome to Hood Citizens.",
)
rules_channel = get_or_create_text_channel(
    "rules",
    information_category,
    1,
    read_only_permissions(allow_bot=True),
    topic="Official Hood Citizens community rules and safety information.",
)
get_or_create_text_channel(
    "announcements",
    information_category,
    2,
    read_only_permissions(),
    topic="Official Hood Citizens updates and announcements.",
)
official_links_channel = get_or_create_text_channel(
    "official-links",
    information_category,
    3,
    read_only_permissions(allow_bot=True),
    topic="The only official Hood Citizens links.",
)
# verify — visible to all; read-only channel holding the official verification steps.
verify_channel = get_or_create_text_channel(
    "verify",
    information_category,
    4,
    read_only_permissions(allow_bot=True),
    topic="Verify through the Citizens Hub to unlock Citizen / Genesis Citizen roles.",
)

# 🏙 COMMUNITY
get_or_create_text_channel(
    "general",
    community_category,
    0,
    open_chat_permissions(),
    slowmode=5,
    topic="Main Hood Citizens community chat.",
)
# citizens — holders/staff only; hidden from @everyone.
get_or_create_text_channel(
    "citizens",
    community_category,
    1,
    private_permissions(
        [citizen_role_id, genesis_role_id, moderator_role_id, team_role_id, founder_role_id]
    ),
    slowmode=5,
    topic="Holder-only Citizen chat.",
)
get_or_create_text_channel(
    "suggestions",
    community_category,
    2,
    open_chat_permissions(),
    slowmode=15,
    topic="Community ideas and feedback.",
)
get_or_create_text_channel(
    "media",
    community_category,
    3,
    open_chat_permissions(),
    slowmode=10,
    topic="Hood Citizens art, memes, screenshots and media.",
)

# 🛠 SUPPORT
get_or_create_text_channel(
    "support",
    support_category,
    0,
    open_chat_permissions(),
    slowmode=10,
    topic="Community support. Team will never DM first.",
)

# 🔒 STAFF — hidden from @everyone, Citizen, and Genesis Citizen.
# No slowmode on staff channels unless already intentionally configured.
get_or_create_text_channel(
    "team",
    staff_category,
    0,
    private_permissions([founder_role_id, team_role_id]),
    topic="Private Team coordination.",
)
get_or_create_text_channel(
    "mod-chat",
    staff_category,
    1,
    private_permissions([founder_role_id, team_role_id, moderator_role_id]),
    topic="Private moderation coordination.",
)


def send_message_once(channel, content, label):
    encoded_channel_id = urllib.parse.quote(channel["id"], safe="")
    recent_messages = api_request(
        "GET", f"/channels/{encoded_channel_id}/messages?limit=100"
    )
    if not any(message.get("content") == content for message in recent_messages):
        api_request(
            "POST",
            f"/channels/{encoded_channel_id}/messages",
            {"content": content},
        )
        messages_sent.append(label)


def set_official_message(channel, content, label):
    """Ensure the channel holds exactly this official bot message.

    Deletes any OTHER message previously posted by THIS bot in the channel (e.g.
    an obsolete "verification coming soon" placeholder) so the current official
    message never sits alongside a stale one, then posts the message if it isn't
    already present. Only this bot's own messages are ever removed; human posts
    are never touched.
    """
    encoded_channel_id = urllib.parse.quote(channel["id"], safe="")
    recent_messages = api_request(
        "GET", f"/channels/{encoded_channel_id}/messages?limit=100"
    )
    already_present = False
    for message in recent_messages:
        if (message.get("author") or {}).get("id") != bot_user["id"]:
            continue
        if message.get("content") == content:
            already_present = True
            continue
        # An outdated bot message (placeholder / previous revision) — remove it.
        try:
            api_request(
                "DELETE",
                f"/channels/{encoded_channel_id}/messages/{message['id']}",
            )
            messages_sent.append(f"{label} (removed obsolete message)")
        except RuntimeError:
            pass
    if not already_present:
        api_request(
            "POST",
            f"/channels/{encoded_channel_id}/messages",
            {"content": content},
        )
        messages_sent.append(label)


welcome_message = """Welcome to Hood Citizens.

Hood Citizens is building a long-term ecosystem around Citizens, participation and ownership.

Start here:
• Read the #rules
• Check #announcements for the latest news
• Only trust links in #official-links
• Introduce yourself and hang out in #general

Welcome to the Hood."""

rules_message = """**Hood Citizens — Community Rules**

**1. No scams or impersonation.** Do not impersonate the team, mods, or other members. Impersonation is an instant ban.
**2. Never share your seed phrase or private keys.** Nobody legitimate will ever ask for them. Anyone who does is a scammer.
**3. The team will NEVER DM you first** asking for funds, wallet connections, or "support." Treat any such DM as a scam.
**4. No spam** — no unsolicited advertising, self-promotion, mass mentions, or link dumping.
**5. Respect other members.** No harassment, hate speech, or personal attacks.
**6. Use only official links** from #official-links. Assume every other link, mint site, or airdrop is fake until verified there.

Staying safe here is simple: slow down, verify in #official-links, and never share your keys."""

official_links_message = """**Official Hood Citizens links** — bookmark these. Anything not listed here is not official.

Website: https://hoodcitizens.xyz
Citizens Hub: https://hoodcitizens.xyz/citizens
X: https://x.com/HoodCitizens"""

verify_message = """**Verify your Hood Citizens roles**

Verification is handled securely in the Citizens Hub — never in DMs.

**How to verify**
1. Go to https://www.hoodcitizens.xyz/citizens
2. Connect your wallet and sign in to the Citizens Hub
3. Open the **Profile** tab
4. Click **Connect Discord** and authorize
5. Your Discord roles are synchronized automatically

**Roles**
• Holding **≥ 1 Hood Citizen** unlocks **Citizen**
• Eligible **Genesis** wallets unlock **Genesis Citizen**
• You can re-check anytime with **Sync Roles** in your Profile

**Stay safe**
• Never share your seed phrase or private keys with anyone.
• The Hood Citizens team will NEVER DM you first asking you to connect a wallet or send funds. Verification only ever happens on https://www.hoodcitizens.xyz/citizens."""

send_message_once(welcome_channel, welcome_message, "#welcome")
send_message_once(rules_channel, rules_message, "#rules")
send_message_once(official_links_channel, official_links_message, "#official-links")
# #verify is now live: post the official verification steps and clean up the old
# "verification coming soon" placeholder so both never appear together.
set_official_message(verify_channel, verify_message, "#verify")

# Non-destructive server hardening. These settings cannot lock the owner out:
#   verification_level 2 = MEDIUM (account registered on Discord for >5 minutes)
#   explicit_content_filter 2 = scan messages from all members
current_guild = api_request("GET", f"/guilds/{guild_id}")
guild_hardening = {}
if current_guild.get("verification_level", 0) < 2:
    guild_hardening["verification_level"] = 2
    settings_changed.append("verification_level=MEDIUM")
if current_guild.get("explicit_content_filter", 0) < 2:
    guild_hardening["explicit_content_filter"] = 2
    settings_changed.append("explicit_content_filter=ALL_MEMBERS")
if guild_hardening:
    api_request("PATCH", f"/guilds/{guild_id}", guild_hardening)

# Community mode readiness (read-only report — this script never enables it).
# Turning on Community is a server-wide change that also requires a moderator-only
# "Community Updates" channel, which we deliberately do NOT auto-create. We only
# report whether the prerequisites are met and what the single manual step is.
guild_features = set(current_guild.get("features") or [])
community_enabled = "COMMUNITY" in guild_features
# Reflect the values after the hardening PATCH above (guild_hardening wins when set).
effective_verification = guild_hardening.get(
    "verification_level", current_guild.get("verification_level", 0)
)
effective_filter = guild_hardening.get(
    "explicit_content_filter", current_guild.get("explicit_content_filter", 0)
)
community_ready = (
    effective_verification >= 2
    and effective_filter >= 2
    and rules_channel is not None
)

# Discord's channel API does not prove that an unmatched channel is disposable or owner-created.
# To avoid destructive guesses, this script removes no unmatched channel automatically,
# and it never deletes roles it did not just create.

print(f"Server configured: {guild['name']}")
print("Roles created: " + (", ".join(created_roles) if created_roles else "none (already existed)"))
print("Roles updated (display): " + (", ".join(updated_roles) if updated_roles else "none"))
print(
    "Achievement roles (display-only, no permissions, below Founder/Team/Moderator): "
    + ", ".join(achievement_role_names)
)
print(
    "MANUAL REQUIREMENT: the bot's role must stay ABOVE these achievement roles in "
    "Server Settings > Roles, or the website cannot assign them at Sync Roles time. "
    "The reorder above places them just under the bot; if you later drag the bot "
    "down, re-run this script."
)
print(
    "Channels/categories created: "
    + (", ".join(created_channels) if created_channels else "none (already existed)")
)
print("Permissions configured: " + ", ".join(configured_channels))
print("Messages sent: " + (", ".join(messages_sent) if messages_sent else "none (already existed)"))
print("Server settings changed: " + (", ".join(settings_changed) if settings_changed else "none (already set)"))
if community_enabled:
    print("Community mode: already ENABLED (left unchanged)")
elif community_ready:
    print(
        "Community mode: NOT enabled by this script, but prerequisites are met "
        "(verification MEDIUM+, explicit content filter ALL_MEMBERS, #rules exists)."
    )
    print(
        "  Fastest manual step: Server Settings -> Enable Community -> use #rules "
        "as the Rules channel and let Discord create the moderator-only "
        "'Community Updates' channel (this script intentionally does not create one)."
    )
else:
    print(
        "Community mode: NOT enabled; prerequisites not fully met yet "
        f"(verification>=MEDIUM: {effective_verification >= 2}, "
        f"content filter ALL_MEMBERS: {effective_filter >= 2}, #rules exists: {rules_channel is not None})."
    )
print("Channels removed: none; safe deletion of unmatched channels could not be proven")
