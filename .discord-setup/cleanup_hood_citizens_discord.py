#!/usr/bin/env python3
"""Idempotent pre-production cleanup of the Hood Citizens Discord server.

Scope (message content only — this script NEVER creates, deletes, or renames
channels/categories, never changes roles or ownership, and never loosens
private-channel permissions):

  1. Rewrite #official-links with the canonical www URL + Hub + X.
  2. Clean up #rules formatting (rule 3 as a bold title + description) and make
     the official-links references clickable channel mentions.
  3. Post the first #announcements message (once).
  4. Post the first #support message (once).
  5. Convert plain-text channel references (e.g. "#rules") in the existing
     setup messages into real <#id> channel mentions.

Every message uses a stable signature prefix so re-running only edits when the
content actually differs and never produces duplicates. To seed #announcements
(where the bot has no SEND overwrite) the script temporarily grants its own
managed role SEND, posts, then removes that overwrite so the channel's
permissions end up byte-for-byte as they started.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


API_BASE = "https://discord.com/api/v10"


def load_env(path):
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".env.local"))

TOKEN = os.environ.get("DISCORD_BOT_TOKEN")
if not TOKEN:
    print("ERROR: DISCORD_BOT_TOKEN is not set.", file=sys.stderr)
    raise SystemExit(1)

# Optional read-only mode: print the plan, touch nothing.
DRY_RUN = "--dry-run" in sys.argv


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
                "User-Agent": "HoodCitizensDiscordCleanup/1.0",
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


bot_user = api_request("GET", "/users/@me")
guild = select_guild(api_request("GET", "/users/@me/guilds"))
guild_id = guild["id"]

roles = api_request("GET", f"/guilds/{guild_id}/roles")
bot_member = api_request("GET", f"/guilds/{guild_id}/members/{bot_user['id']}")
bot_role_ids = set(bot_member.get("roles", []))

# The bot's own managed integration role — the safe anchor for a temporary,
# bot-only SEND overwrite in an otherwise read-only channel.
managed_bot_roles = [
    r
    for r in roles
    if r["id"] in bot_role_ids
    and r.get("managed")
    and (r.get("tags") or {}).get("bot_id") == bot_user["id"]
]
bot_post_role_id = managed_bot_roles[0]["id"] if managed_bot_roles else None

channels = api_request("GET", f"/guilds/{guild_id}/channels")
# Text channels only (type 0), keyed by lowercased name. The "General" VOICE
# channel (type 2) is deliberately excluded so #general resolves to the text one.
text_channels = {normalize(c["name"]): c for c in channels if c["type"] == 0}


def channel_id(name):
    channel = text_channels.get(normalize(name))
    if channel is None:
        raise RuntimeError(f"Expected existing text channel #{name} was not found.")
    return channel["id"]


welcome_id = channel_id("welcome")
rules_id = channel_id("rules")
announcements_id = channel_id("announcements")
official_links_id = channel_id("official-links")
general_id = channel_id("general")
support_id = channel_id("support")

VIEW_CHANNEL = 1024
SEND_MESSAGES = 2048
READ_MESSAGE_HISTORY = 65536
ADMINISTRATOR = 8
view_send_and_history = str(VIEW_CHANNEL | SEND_MESSAGES | READ_MESSAGE_HISTORY)

edited = []
sent = []
removed_duplicates = []
skipped_already_current = []
notes = []


# ---- desired message contents (all channel refs are real <#id> mentions) ----

welcome_message = f"""Welcome to Hood Citizens.

Hood Citizens is building a long-term ecosystem around Citizens, participation and ownership.

Start here:
• Read the <#{rules_id}>
• Check <#{announcements_id}> for the latest news
• Only trust links in <#{official_links_id}>
• Introduce yourself and hang out in <#{general_id}>

Welcome to the Hood."""

rules_message = f"""**Hood Citizens — Community Rules**

**1. No scams or impersonation.** Do not impersonate the team, mods, or other members. Impersonation is an instant ban.
**2. Never share your seed phrase or private keys.** Nobody legitimate will ever ask for them. Anyone who does is a scammer.
**3. The team will NEVER DM you first.**
The Hood Citizens team will never DM you first asking for funds, wallet connections, or "support." Treat any such DM as a scam.
**4. No spam** — no unsolicited advertising, self-promotion, mass mentions, or link dumping.
**5. Respect other members.** No harassment, hate speech, or personal attacks.
**6. Use only official links** from <#{official_links_id}>. Assume every other link, mint site, or airdrop is fake until verified there.

Staying safe here is simple: slow down, verify in <#{official_links_id}>, and never share your keys."""

official_links_message = """**Official Hood Citizens links** — bookmark these. Anything not listed here is not official.

Website: https://www.hoodcitizens.xyz/
Citizens Hub: https://www.hoodcitizens.xyz/citizens
X: https://x.com/HoodCitizens"""

announcements_message = f"""**Welcome to Hood Citizens.**

The mint is complete. 489 Citizens are now part of the Genesis collection.

This Discord will be the main place for official updates, ecosystem announcements, Citizens Hub developments, and everything ahead.

Always verify information through <#{official_links_id}>.

Welcome to the Hood. 🟢"""

support_message = f"""**Hood Citizens Support**

Need help? Describe your issue here and a team member or moderator will assist when available.

**Stay safe:**
• The Hood Citizens team will NEVER DM you first.
• Never share your seed phrase or private keys.
• Never send funds to someone claiming to be support.
• Only use links listed in <#{official_links_id}>.

For wallet verification or Discord roles, use the **Citizens Hub → Profile → Connect Discord** flow."""


def bot_messages_matching(chan_id, signature):
    """Return this bot's own messages in the channel whose content starts with
    the stable signature, newest-first as Discord returns them."""
    encoded = urllib.parse.quote(chan_id, safe="")
    recent = api_request("GET", f"/channels/{encoded}/messages?limit=100")
    return [
        m
        for m in recent
        if (m.get("author") or {}).get("id") == bot_user["id"]
        and (m.get("content") or "").startswith(signature)
    ]


def dedupe_extras(chan_id, matches, keep_id, label):
    """Delete any of THIS bot's extra messages that share the signature, keeping
    only keep_id. Only ever removes the bot's own messages."""
    for message in matches:
        if message["id"] == keep_id:
            continue
        if DRY_RUN:
            removed_duplicates.append(f"{label} (would remove duplicate {message['id']})")
            continue
        try:
            encoded = urllib.parse.quote(chan_id, safe="")
            api_request("DELETE", f"/channels/{encoded}/messages/{message['id']}")
            removed_duplicates.append(f"{label} (removed duplicate {message['id']})")
        except RuntimeError:
            pass


def edit_existing_message(chan_id, signature, desired, label):
    """Reconcile an existing bot setup message in place (PATCH), or post it if
    it is unexpectedly absent. Idempotent; de-dupes any extra copies."""
    matches = bot_messages_matching(chan_id, signature)
    if not matches:
        _post_message(chan_id, desired, label)
        return
    exact = next((m for m in matches if (m.get("content") or "") == desired), None)
    keep = exact or matches[0]
    if exact is not None:
        skipped_already_current.append(label)
    else:
        if DRY_RUN:
            edited.append(f"{label} (would edit {keep['id']})")
        else:
            encoded = urllib.parse.quote(chan_id, safe="")
            api_request(
                "PATCH",
                f"/channels/{encoded}/messages/{keep['id']}",
                {"content": desired},
            )
            edited.append(f"{label} (edited {keep['id']})")
    dedupe_extras(chan_id, matches, keep["id"], label)


def _post_message(chan_id, content, label):
    if DRY_RUN:
        sent.append(f"{label} (would post)")
        return
    encoded = urllib.parse.quote(chan_id, safe="")
    api_request("POST", f"/channels/{encoded}/messages", {"content": content})
    sent.append(label)


def _bot_can_send(chan):
    """Resolve the bot's effective SEND_MESSAGES for a channel using Discord's
    overwrite precedence, so we only add a temporary overwrite when truly needed."""
    perms = 0
    everyone = next((r for r in roles if r["id"] == guild_id), None)
    if everyone is not None:
        perms |= int(everyone["permissions"])
    for r in roles:
        if r["id"] in bot_role_ids:
            perms |= int(r["permissions"])
    if perms & ADMINISTRATOR:
        return True
    overwrites = chan.get("permission_overwrites") or []
    ev = next((o for o in overwrites if o["id"] == guild_id), None)
    if ev is not None:
        perms &= ~int(ev["deny"])
        perms |= int(ev["allow"])
    role_allow = role_deny = 0
    for o in overwrites:
        if o.get("type") == 0 and o["id"] in bot_role_ids:
            role_allow |= int(o["allow"])
            role_deny |= int(o["deny"])
    perms &= ~role_deny
    perms |= role_allow
    member = next(
        (o for o in overwrites if o.get("type") == 1 and o["id"] == bot_user["id"]), None
    )
    if member is not None:
        perms &= ~int(member["deny"])
        perms |= int(member["allow"])
    return bool(perms & SEND_MESSAGES and perms & VIEW_CHANNEL)


def post_once(chan_id, signature, desired, label, may_need_temp_send=False):
    """Post exactly one message the first time; on later runs detect it and do
    nothing. For a read-only channel where the bot lacks SEND, temporarily grant
    the bot's managed role SEND, post, then remove the overwrite to restore the
    channel's original permissions exactly."""
    matches = bot_messages_matching(chan_id, signature)
    if matches:
        exact = next((m for m in matches if (m.get("content") or "") == desired), None)
        keep = exact or matches[0]
        if exact is None:
            # A prior/edited variant exists — bring it current rather than dupe.
            if DRY_RUN:
                edited.append(f"{label} (would edit {keep['id']})")
            else:
                encoded = urllib.parse.quote(chan_id, safe="")
                api_request(
                    "PATCH",
                    f"/channels/{encoded}/messages/{keep['id']}",
                    {"content": desired},
                )
                edited.append(f"{label} (edited {keep['id']})")
        else:
            skipped_already_current.append(label)
        dedupe_extras(chan_id, matches, keep["id"], label)
        return

    chan = next((c for c in channels if c["id"] == chan_id), None)
    needs_temp = (
        may_need_temp_send
        and bot_post_role_id is not None
        and chan is not None
        and not _bot_can_send(chan)
    )
    added_temp = False
    had_prior_overwrite = any(
        o.get("id") == bot_post_role_id and o.get("type") == 0
        for o in (chan.get("permission_overwrites") or [])
    ) if chan else False

    try:
        if needs_temp and not had_prior_overwrite:
            if DRY_RUN:
                notes.append(
                    f"{label}: would temporarily grant bot SEND, post, then remove it "
                    "(restoring original permissions)."
                )
            else:
                api_request(
                    "PUT",
                    f"/channels/{chan_id}/permissions/{bot_post_role_id}",
                    {"type": 0, "allow": view_send_and_history, "deny": "0"},
                )
                added_temp = True
        _post_message(chan_id, desired, label)
    finally:
        if added_temp:
            try:
                api_request(
                    "DELETE", f"/channels/{chan_id}/permissions/{bot_post_role_id}"
                )
                notes.append(
                    f"{label}: temporary bot SEND overwrite added and then removed — "
                    "channel permissions restored to their original state."
                )
            except RuntimeError as error:
                notes.append(
                    f"WARNING: {label}: could not remove the temporary bot SEND "
                    f"overwrite automatically — please remove it manually. ({error})"
                )


# 1 & 5. #official-links — canonical www URL, Hub, X; nothing else changed.
edit_existing_message(
    official_links_id, "**Official Hood Citizens links**", official_links_message, "#official-links"
)

# 2 & 5. #rules — rule 3 reformatted, official-links references made clickable.
edit_existing_message(
    rules_id, "**Hood Citizens — Community Rules**", rules_message, "#rules"
)

# 5. #welcome — plain-text channel refs converted to real <#id> mentions.
edit_existing_message(
    welcome_id, "Welcome to Hood Citizens.", welcome_message, "#welcome"
)

# 3. #announcements — first announcement (read-only channel: needs temp bot SEND).
post_once(
    announcements_id,
    "**Welcome to Hood Citizens.**",
    announcements_message,
    "#announcements",
    may_need_temp_send=True,
)

# 4. #support — first support/safety message (open channel: bot can post directly).
post_once(support_id, "**Hood Citizens Support**", support_message, "#support")


print("=== Hood Citizens Discord cleanup" + (" (DRY RUN)" if DRY_RUN else "") + " ===")
print(f"Guild: {guild['name']} ({guild_id})")
print("Messages edited: " + (", ".join(edited) if edited else "none"))
print("Messages sent: " + (", ".join(sent) if sent else "none"))
print("Already current (unchanged): " + (", ".join(skipped_already_current) if skipped_already_current else "none"))
print("Duplicates removed: " + (", ".join(removed_duplicates) if removed_duplicates else "none"))
for note in notes:
    print("Note: " + note)
