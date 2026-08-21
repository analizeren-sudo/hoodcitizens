#!/usr/bin/env python3
"""READ-ONLY live audit of the Hood Citizens Discord permission model.

Mutates NOTHING. Never prints the bot token or any secret. Enumerates every
category / channel / role / overwrite and computes the effective
View / Send / SendInThreads / CreateThread / ManageThreads permission for each
relevant role class, so the corrected model applied by
harden_hood_citizens_discord.py can be verified against the live server.

Run (token + guild id from the environment, or auto-read from ../.env.local):
    DISCORD_BOT_TOKEN=... DISCORD_GUILD_ID=... python .discord-setup/audit_hood_citizens_discord.py
"""
import json
import os
import sys
import urllib.error
import urllib.request

API = "https://discord.com/api/v10"


def _load_env_local():
    """Best-effort: fill DISCORD_* from a sibling ../.env.local if not already set."""
    path = os.path.join(os.path.dirname(__file__), "..", ".env.local")
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        os.environ.setdefault(k, v)


_load_env_local()
TOKEN = os.environ.get("DISCORD_BOT_TOKEN")
GUILD = os.environ.get("DISCORD_GUILD_ID")
if not TOKEN or not GUILD:
    print("ERROR: set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID (or add them to .env.local).", file=sys.stderr)
    raise SystemExit(1)


def api(method, path):
    req = urllib.request.Request(
        API + path, method=method,
        headers={"Authorization": "Bot " + TOKEN, "User-Agent": "HCaudit/1.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        print(f"[HTTP {e.code}] {method} {path}: {e.read().decode('utf-8', 'replace')[:200]}")
        return None


VIEW = 1 << 10; SEND = 1 << 11; SIT = 1 << 38
CPUB = 1 << 35; CPRIV = 1 << 36; MT = 1 << 34; ADMIN = 1 << 3

bot = api("GET", "/users/@me")
roles = api("GET", f"/guilds/{GUILD}/roles")
channels = api("GET", f"/guilds/{GUILD}/channels")
guild = api("GET", f"/guilds/{GUILD}")
if not (bot and roles and channels and guild):
    raise SystemExit("Could not read the guild (check the token is valid and the bot is in the server).")
bot_member = api("GET", f"/guilds/{GUILD}/members/{bot['id']}")
bot_role_ids = set((bot_member or {}).get("roles", []))

by_id = {r["id"]: r for r in roles}
by_name = {r["name"].casefold(): r for r in roles}


def rid(name):
    r = by_name.get(name.casefold())
    return r["id"] if r else None


CLASSES = {
    "@everyone": [], "Verified": ["Verified"], "Citizen": ["Citizen"],
    "Genesis": ["Genesis Citizen"], "Mod": ["Moderator"], "Team": ["Team"],
    "Founder": ["Founder"], "BOT": None,
}


def base_perms(role_ids):
    perms = int(by_id[GUILD]["permissions"])
    for r in role_ids:
        if r in by_id:
            perms |= int(by_id[r]["permissions"])
    return perms


def effective(channel, class_role_ids, member_id=None):
    perms = base_perms(class_role_ids)
    if perms & ADMIN:
        return ~0
    ows = channel.get("permission_overwrites") or []
    eo = next((o for o in ows if o["id"] == GUILD), None)
    if eo:
        perms = (perms & ~int(eo["deny"])) | int(eo["allow"])
    allow = deny = 0
    for o in ows:
        if o.get("type") == 0 and o["id"] in set(class_role_ids):
            allow |= int(o["allow"]); deny |= int(o["deny"])
    perms = (perms & ~deny) | allow
    if member_id:
        mo = next((o for o in ows if o.get("type") == 1 and o["id"] == member_id), None)
        if mo:
            perms = (perms & ~int(mo["deny"])) | int(mo["allow"])
    return perms


def resolve(names):
    return [i for i in (rid(n) for n in names) if i]


def flagstr(p):
    return "".join(c if p & b else "-" for c, b in
                   [("V", VIEW), ("S", SEND), ("t", SIT), ("T", CPUB | CPRIV), ("M", MT)])


cats = {c["id"]: c for c in channels if c.get("type") == 4}
TYPE = {0: "text", 2: "voice", 4: "CATEGORY", 5: "news", 13: "stage", 15: "forum"}
print("=" * 72)
print(f"GUILD {guild['name']}  verification_level={guild.get('verification_level')}")
print(f"BOT guild-admin: {bool(base_perms(list(bot_role_ids)) & ADMIN)}  (should be False)")
print("=" * 72)
print("MATRIX  V=View S=Send t=SendInThreads T=CreateThread M=ManageThreads\n")
header = f"{'channel':<16}" + "".join(f"{c:<8}" for c in CLASSES)
print(header)


def sort_key(c):
    p = c.get("parent_id") or ""
    return (cats.get(p, {}).get("position", -1) if p else -1, p, c.get("position", 0))


for c in sorted([c for c in channels if c.get("type") in (0, 4)], key=sort_key):
    prefix = "CATEGORY " if c.get("type") == 4 else "#"
    row = f"{prefix + c['name']:<16}"
    for label, names in CLASSES.items():
        ids = list(bot_role_ids) if names is None else resolve(names)
        mid = bot["id"] if names is None else None
        row += f"{flagstr(effective(c, ids, mid)):<8}"
    print(row)

print("\nACTIVE THREADS (tickets live under #support; junk lives elsewhere):")
at = api("GET", f"/guilds/{GUILD}/threads/active")
for t in (at or {}).get("threads", []):
    pc = next((c for c in channels if c["id"] == t.get("parent_id")), {})
    meta = t.get("thread_metadata") or {}
    print(f"  '{t.get('name')}' parent=#{pc.get('name', '?')} type={t.get('type')} "
          f"archived={meta.get('archived')} locked={meta.get('locked')}")
