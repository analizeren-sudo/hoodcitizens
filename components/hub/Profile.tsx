"use client";

/**
 * Profile tab. Wallet-centric identity: X connection, optional unverified email,
 * Genesis badge, HC total, staked count, leaderboard rank, owned count.
 */
import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Loader2, AlertTriangle, Check, Mail, X as XMark, Link2, Unlink, MessageSquare, RefreshCw } from "lucide-react";
import { shortAddress } from "@/lib/chain";
import { formatWholeHc } from "@/lib/points";
import {
  fetchProfile,
  updateEmail,
  disconnectX,
  connectXHref,
  connectDiscordHref,
  disconnectDiscord,
  syncDiscordRoles,
  HubError,
  type ProfileView,
  type DiscordSyncResult,
} from "@/lib/hubClient";
import GenesisBadge from "./GenesisBadge";

const X_FLAG_MESSAGES: Record<string, { kind: "ok" | "err"; msg: string }> = {
  connected: { kind: "ok", msg: "X account connected." },
  conflict: { kind: "err", msg: "That X account is already linked to another wallet." },
  denied: { kind: "err", msg: "X connection was cancelled." },
  error: { kind: "err", msg: "Could not connect X. Please try again." },
  unauthenticated: { kind: "err", msg: "Please sign in again to connect X." },
};

const DISCORD_FLAG_MESSAGES: Record<string, { kind: "ok" | "err"; msg: string }> = {
  connected: { kind: "ok", msg: "Discord connected and roles synced." },
  not_in_guild: {
    kind: "err",
    msg: "Discord connected — but you're not in the Hood Citizens server yet. Join it, then press Sync Roles.",
  },
  conflict: { kind: "err", msg: "That Discord account is already linked to another wallet." },
  denied: { kind: "err", msg: "Discord connection was cancelled." },
  error: { kind: "err", msg: "Could not connect Discord. Please try again." },
  unauthenticated: { kind: "err", msg: "Please sign in again to connect Discord." },
};

/** Turn a live sync result into a user-facing notice. */
function discordSyncNotice(res: DiscordSyncResult): { kind: "ok" | "err"; msg: string } {
  switch (res.status) {
    case "not_in_guild":
      return { kind: "err", msg: "Join the Hood Citizens Discord server first, then press Sync Roles." };
    case "not_linked":
      return { kind: "err", msg: "Connect Discord first." };
    case "not_configured":
      return { kind: "err", msg: "Discord roles are not configured yet. Try again later." };
    case "error":
      return { kind: "err", msg: "Could not sync roles right now. Please try again shortly." };
    case "synced": {
      const changes = [
        ...res.added.map((r) => `+${r}`),
        ...res.removed.map((r) => `-${r}`),
      ];
      return {
        kind: "ok",
        msg: changes.length ? `Roles updated: ${changes.join(", ")}.` : "Roles already up to date.",
      };
    }
  }
}

export default function Profile({ wallet }: { wallet?: string }) {
  const [data, setData] = useState<ProfileView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const [emailInput, setEmailInput] = useState("");
  const [editingEmail, setEditingEmail] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [xBusy, setXBusy] = useState(false);
  const [discordBusy, setDiscordBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = await fetchProfile();
      setData(p);
      setEmailInput(p.profile.email ?? "");
      setError(null);
    } catch (e) {
      setError(e instanceof HubError && e.status === 429 ? "Too many requests. Try again shortly." : "Could not load your profile.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Surface the X / Discord OAuth callback result (?x=... / ?discord=...) then
  // clean the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const xFlag = params.get("x");
    const discordFlag = params.get("discord");
    let matched = false;
    if (xFlag && X_FLAG_MESSAGES[xFlag]) {
      setNotice(X_FLAG_MESSAGES[xFlag]);
      params.delete("x");
      matched = true;
    }
    if (discordFlag && DISCORD_FLAG_MESSAGES[discordFlag]) {
      setNotice(DISCORD_FLAG_MESSAGES[discordFlag]);
      params.delete("discord");
      matched = true;
    }
    if (matched) {
      const qs = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
      void load();
    }
  }, [load]);

  const saveEmail = useCallback(async () => {
    setSavingEmail(true);
    setNotice(null);
    try {
      const res = await updateEmail(emailInput.trim());
      setData((d) => (d ? { ...d, profile: { ...d.profile, email: res.email } } : d));
      setEditingEmail(false);
      setNotice({ kind: "ok", msg: res.email ? "Email saved." : "Email removed." });
    } catch (e) {
      setNotice({ kind: "err", msg: e instanceof HubError && e.message === "invalid_email" ? "That email looks invalid." : "Could not save email." });
    } finally {
      setSavingEmail(false);
    }
  }, [emailInput]);

  const onDisconnectX = useCallback(async () => {
    setXBusy(true);
    try {
      await disconnectX();
      await load();
      setNotice({ kind: "ok", msg: "X account disconnected." });
    } finally {
      setXBusy(false);
    }
  }, [load]);

  const onSyncDiscord = useCallback(async () => {
    setDiscordBusy(true);
    setNotice(null);
    try {
      const res = await syncDiscordRoles();
      setNotice(discordSyncNotice(res));
    } catch (e) {
      setNotice({
        kind: "err",
        msg: e instanceof HubError && e.status === 429 ? "Too many requests. Try again shortly." : "Could not sync roles.",
      });
    } finally {
      setDiscordBusy(false);
    }
  }, []);

  const onDisconnectDiscord = useCallback(async () => {
    setDiscordBusy(true);
    try {
      await disconnectDiscord();
      await load();
      setNotice({ kind: "ok", msg: "Discord account disconnected." });
    } finally {
      setDiscordBusy(false);
    }
  }, [load]);

  if (loading && !data) {
    return (
      <div className="mt-10 flex justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
      </div>
    );
  }

  const p = data;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-3xl font-bold uppercase tracking-tight sm:text-4xl">Profile</h2>
        <GenesisBadge active={Boolean(p?.genesis.badgeActive)} />
      </div>

      {error && (
        <p className="mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}
      {notice && (
        <p
          className={`mt-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            notice.kind === "ok"
              ? "border-hood-green/30 bg-hood-green/[0.06] text-hood-green"
              : "border-red-500/30 bg-red-500/[0.06] text-red-300"
          }`}
        >
          {notice.kind === "ok" ? <Check className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />} {notice.msg}
        </p>
      )}

      {/* summary stats */}
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="HC Points" value={p ? formatWholeHc(BigInt(p.totalMicro)) : "—"} />
        <Stat label="Rank" value={p?.rank ? `#${p.rank}` : "—"} />
        <Stat label="Staked" value={p ? String(p.stakedCount) : "—"} />
        <Stat label="Owned" value={p ? String(p.ownedCount) : "—"} />
      </div>

      {/* wallet */}
      <Section title="Wallet">
        <div className="flex items-center gap-2 font-mono text-sm text-white/90">
          <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
          {wallet ? shortAddress(wallet) : p ? shortAddress(p.wallet) : "—"}
        </div>
      </Section>

      {/* X connection */}
      <Section title="X (Twitter)">
        {p?.profile.xUserId ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {p.profile.xAvatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.profile.xAvatarUrl} alt="" className="h-10 w-10 rounded-full border border-white/12" />
              ) : (
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/12 text-muted">
                  <XMark className="h-4 w-4" />
                </span>
              )}
              <div>
                <div className="text-sm font-semibold text-white">
                  {p.profile.xUsername ? `@${p.profile.xUsername}` : "Connected"}
                </div>
                <div className="text-[11px] uppercase tracking-widest text-hood-green">Connected</div>
              </div>
            </div>
            <button
              onClick={onDisconnectX}
              disabled={xBusy}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-red-500/50 hover:text-red-300 disabled:opacity-50"
            >
              {xBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Unlink className="h-3.5 w-3.5" />}
              Disconnect
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">Connect your X account to show your handle on the leaderboard.</p>
            <a
              href={connectXHref()}
              className="inline-flex items-center gap-2 rounded-full bg-hood-green px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33]"
            >
              <Link2 className="h-3.5 w-3.5" /> Connect X
            </a>
          </div>
        )}
      </Section>

      {/* Discord connection */}
      <Section title="Discord">
        {p?.profile.discordUserId ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/12 text-[#5865F2]">
                  <MessageSquare className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-white">
                    {p.profile.discordUsername ? `@${p.profile.discordUsername}` : "Connected"}
                  </div>
                  <div className="text-[11px] uppercase tracking-widest text-hood-green">Connected</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={onSyncDiscord}
                  disabled={discordBusy}
                  className="inline-flex items-center gap-2 rounded-full bg-hood-green px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
                >
                  {discordBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Sync Roles
                </button>
                <button
                  onClick={onDisconnectDiscord}
                  disabled={discordBusy}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-red-500/50 hover:text-red-300 disabled:opacity-50"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </div>
            </div>
            <p className="text-[11px] text-muted/70">
              Roles mirror your wallet: hold a Hood Citizen for <span className="text-white/80">Citizen</span>, keep
              Genesis eligibility for <span className="text-white/80">Genesis Citizen</span>. Not in the server yet?
              Join the Hood Citizens Discord, then press Sync Roles.
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">
              Connect Discord to get your <span className="text-white/80">Citizen</span> /{" "}
              <span className="text-white/80">Genesis Citizen</span> roles. Join the Hood Citizens server first.
            </p>
            <a
              href={connectDiscordHref()}
              className="inline-flex items-center gap-2 rounded-full bg-[#5865F2] px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-all hover:bg-[#6d78f5]"
            >
              <Link2 className="h-3.5 w-3.5" /> Connect Discord
            </a>
          </div>
        )}
      </Section>

      {/* email */}
      <Section title="Email">
        {editingEmail ? (
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="you@example.com"
              className="min-w-[220px] flex-1 rounded-full border border-white/15 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-hood-green/60"
            />
            <button
              onClick={saveEmail}
              disabled={savingEmail}
              className="inline-flex items-center gap-2 rounded-full bg-hood-green px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
            >
              {savingEmail ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Save
            </button>
            <button
              onClick={() => {
                setEditingEmail(false);
                setEmailInput(p?.profile.email ?? "");
              }}
              className="text-xs uppercase tracking-widest text-muted hover:text-white"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-white/90">
              <Mail className="h-4 w-4 text-muted" />
              {p?.profile.email ? p.profile.email : <span className="text-muted">No email added</span>}
            </div>
            <button
              onClick={() => setEditingEmail(true)}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-hood-green/50 hover:text-hood-green"
            >
              {p?.profile.email ? "Edit Email" : "Add Email"}
            </button>
          </div>
        )}
        <p className="mt-2 text-[11px] text-muted/70">
          Optional. Used only for future Hood updates — never for sign-in. Not verified.
        </p>
      </Section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card-hood p-4">
      <div className="text-[10px] uppercase tracking-[0.2em] text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl font-bold tabular-nums text-white">{value}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card-hood mt-4 p-5">
      <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.24em] text-muted">{title}</div>
      {children}
    </div>
  );
}
