"use client";

/**
 * Profile tab. Wallet-centric identity: X connection, optional unverified email,
 * Genesis badge, HC total, staked count, leaderboard rank, owned count.
 */
import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { Loader2, AlertTriangle, Check, Mail, X as XMark, Link2, Unlink, MessageSquare, RefreshCw, Award, Lock, History } from "lucide-react";
import { shortAddress } from "@/lib/chain";
import { formatWholeHc } from "@/lib/points";
import { titleLabel, frameDef, TITLES, FRAMES } from "@/lib/cosmetics";
import {
  fetchProfile,
  updateEmail,
  disconnectX,
  connectXHref,
  connectDiscordHref,
  disconnectDiscord,
  syncDiscordRoles,
  setCosmetic,
  fetchHistory,
  HubError,
  type ProfileView,
  type DiscordSyncResult,
  type AchievementView,
  type HistoryItem,
} from "@/lib/hubClient";
import GenesisBadge from "./GenesisBadge";

/** Clean, user-facing label for a ledger row (never raw DB metadata). */
function historyLabel(item: HistoryItem): string {
  const ref = item.reference ?? "";
  switch (item.txType) {
    case "MISSION_REWARD":
      return `Mission — ${prettyRef(ref)}`;
    case "STORE_PURCHASE":
      return `Store — ${prettyRef(ref)}`;
    case "ACHIEVEMENT_REWARD":
      return `Achievement — ${prettyRef(ref)}`;
    default:
      return "Adjustment";
  }
}

function prettyRef(ref: string): string {
  if (!ref) return "";
  return ref
    .replace(/^(title_|frame_|badge_)/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const X_FLAG_MESSAGES: Record<string, { kind: "ok" | "err"; msg: string }> = {
  connected: { kind: "ok", msg: "X account connected." },
  conflict: { kind: "err", msg: "That X account is already linked to another wallet." },
  denied: { kind: "err", msg: "X connection was cancelled." },
  error: { kind: "err", msg: "Could not connect X. Please try again." },
  unauthenticated: { kind: "err", msg: "Please sign in again to connect X." },
};

const DISCORD_FLAG_MESSAGES: Record<string, { kind: "ok" | "err"; msg: string }> = {
  connected: { kind: "ok", msg: "Discord connected and roles synced." },
  linked: {
    kind: "ok",
    msg: "Discord account linked. Press Sync Roles to confirm membership and get your roles.",
  },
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
      return {
        kind: "err",
        msg: "You're not in the Hood Citizens Discord. Join the server, then press Sync Roles.",
      };
    case "check_failed":
      // Membership could NOT be verified (Discord temporarily unavailable / rate
      // limited). Crucially, do NOT tell the user to join — they may well be in.
      return {
        kind: "err",
        msg: "Could not verify your Discord membership right now. Please try again in a moment.",
      };
    case "not_linked":
      return { kind: "err", msg: "Connect Discord first." };
    case "not_configured":
      return { kind: "err", msg: "Discord roles are not configured yet. Try again later." };
    case "error":
      return { kind: "err", msg: "Could not sync roles right now. Please try again shortly." };
    case "synced": {
      const changed = res.added.length > 0 || res.removed.length > 0;
      return {
        kind: "ok",
        msg: changed
          ? "Discord roles synced successfully."
          : "Membership confirmed. Roles are up to date.",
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
  // Sync-Roles feedback rendered INSIDE the Discord card (never the top alert),
  // so users scrolled to that section see the result without scrolling up.
  const [discordSync, setDiscordSync] = useState<{ kind: "ok" | "err" | "pending"; msg: string } | null>(null);
  const [cosmeticBusy, setCosmeticBusy] = useState(false);

  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyMore, setHistoryMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);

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

  const loadHistory = useCallback(async (offset: number, append: boolean) => {
    setHistoryLoading(true);
    try {
      const page = await fetchHistory(15, offset);
      setHistory((prev) => (append ? [...prev, ...page.items] : page.items));
      setHistoryOffset(offset + page.items.length);
      setHistoryMore(page.hasMore);
    } catch {
      /* history is non-critical; leave what we have */
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadHistory(0, false);
  }, [load, loadHistory]);

  const onSelectCosmetic = useCallback(
    async (type: "title" | "frame", id: string) => {
      setCosmeticBusy(true);
      setNotice(null);
      // optimistic update
      setData((d) =>
        d ? { ...d, cosmetics: { ...d.cosmetics, [type === "title" ? "activeTitle" : "activeFrame"]: id || null } } : d
      );
      try {
        await setCosmetic(type, id);
      } catch {
        setNotice({ kind: "err", msg: "Could not update cosmetic." });
        await load();
      } finally {
        setCosmeticBusy(false);
      }
    },
    [load]
  );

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
    if (discordBusy) return; // guard against double-clicks
    setDiscordBusy(true);
    setDiscordSync({ kind: "pending", msg: "Syncing roles..." });
    try {
      const res = await syncDiscordRoles();
      setDiscordSync(discordSyncNotice(res));
    } catch (e) {
      setDiscordSync({
        kind: "err",
        msg: e instanceof HubError && e.status === 429 ? "Too many requests. Try again shortly." : "Could not sync roles.",
      });
    } finally {
      setDiscordBusy(false);
    }
  }, [discordBusy]);

  const onDisconnectDiscord = useCallback(async () => {
    setDiscordBusy(true);
    setDiscordSync(null);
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

      {/* identity card — active frame + title */}
      <IdentityCard data={p} wallet={wallet} />

      {/* summary stats */}
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Spendable HC" value={p ? formatWholeHc(BigInt(p.spendableMicro)) : "—"} />
        <Stat label="Lifetime HC Earned" value={p ? formatWholeHc(BigInt(p.earnedMicro)) : "—"} />
        <Stat label="Rank" value={p?.rank ? `#${p.rank}` : "—"} />
        <Stat label="Staked" value={p ? String(p.stakedCount) : "—"} />
      </div>

      {/* achievements */}
      <Achievements items={p?.achievements ?? []} />

      {/* cosmetics */}
      {p && (
        <Cosmetics
          activeTitle={p.cosmetics.activeTitle}
          activeFrame={p.cosmetics.activeFrame}
          unlockedTitles={p.cosmetics.unlockedTitles}
          unlockedFrames={p.cosmetics.unlockedFrames}
          busy={cosmeticBusy}
          onSelect={onSelectCosmetic}
        />
      )}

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
                  aria-busy={discordBusy}
                  className="inline-flex items-center gap-2 rounded-full bg-hood-green px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
                >
                  {discordBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  {discordBusy ? "Syncing..." : "Sync Roles"}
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
            {discordSync && (
              <p
                aria-live="polite"
                className={`flex items-center gap-1.5 text-xs font-semibold ${
                  discordSync.kind === "ok"
                    ? "text-hood-green"
                    : discordSync.kind === "err"
                      ? "text-red-300"
                      : "text-muted"
                }`}
              >
                {discordSync.kind === "ok" ? (
                  <Check className="h-4 w-4 shrink-0" />
                ) : discordSync.kind === "err" ? (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                ) : (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                )}
                {discordSync.msg}
              </p>
            )}
            <p className="text-[11px] text-muted/70">
              Sync your <span className="text-white/80">Citizen</span>,{" "}
              <span className="text-white/80">Genesis</span> and earned{" "}
              <span className="text-white/80">Achievement</span> roles with Discord. Not in the server yet? Join the Hood
              Citizens Discord, then press Sync Roles.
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

      {/* HC activity / history */}
      <HcHistory
        items={history}
        hasMore={historyMore}
        loading={historyLoading}
        onMore={() => loadHistory(historyOffset, true)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Identity card — active frame + title                                      */
/* -------------------------------------------------------------------------- */
function IdentityCard({ data, wallet }: { data: ProfileView | null; wallet?: string }) {
  const frame = frameDef(data?.cosmetics.activeFrame);
  const title = titleLabel(data?.cosmetics.activeTitle);
  const addr = wallet ?? data?.wallet ?? "";
  return (
    <div className={`card-hood mt-6 flex items-center gap-4 p-5 ${frame ? frame.className : ""}`}>
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-hood-green/50 bg-hood-green/[0.06] font-display text-lg font-bold text-hood-green">
        {addr ? addr.slice(2, 4).toUpperCase() : "HC"}
      </span>
      <div className="min-w-0">
        {title && (
          <div className="truncate text-[11px] font-bold uppercase tracking-[0.24em] text-hood-green">{title}</div>
        )}
        <div className="flex items-center gap-2 font-mono text-sm text-white/90">
          <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
          {addr ? shortAddress(addr) : "—"}
        </div>
      </div>
      {data?.genesis.badgeActive && <GenesisBadge active size="sm" className="ml-auto" />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Achievements                                                              */
/* -------------------------------------------------------------------------- */
function Achievements({ items }: { items: AchievementView[] }) {
  const earned = items.filter((a) => a.earned).length;
  return (
    <Section title={`Achievements${items.length ? ` · ${earned}/${items.length}` : ""}`}>
      {items.length === 0 ? (
        <p className="text-sm text-muted">No achievements yet. Stake, collect and participate to earn badges.</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
          {items.map((a) => (
            <div
              key={a.key}
              title={`${a.title} — ${a.description}`}
              className={`flex flex-col items-center gap-1.5 rounded-xl border p-3 text-center transition-colors ${
                a.earned ? "border-hood-green/40 bg-hood-green/[0.05]" : "border-white/[0.06] bg-white/[0.01] opacity-50"
              }`}
            >
              <span className={`flex h-8 w-8 items-center justify-center rounded-full border ${a.earned ? "border-hood-green/50 text-hood-green" : "border-white/12 text-muted"}`}>
                {a.earned ? <Award className="h-4 w-4" /> : <Lock className="h-3.5 w-3.5" />}
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wide leading-tight text-white/80">{a.title}</span>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Cosmetics picker — active title + frame (from unlocked only)              */
/* -------------------------------------------------------------------------- */
function Cosmetics({
  activeTitle,
  activeFrame,
  unlockedTitles,
  unlockedFrames,
  busy,
  onSelect,
}: {
  activeTitle: string | null;
  activeFrame: string | null;
  unlockedTitles: string[];
  unlockedFrames: string[];
  busy: boolean;
  onSelect: (type: "title" | "frame", id: string) => void;
}) {
  const hasAny = unlockedTitles.length > 0 || unlockedFrames.length > 0;
  return (
    <Section title="Cosmetics">
      {!hasAny ? (
        <p className="text-sm text-muted">
          No cosmetics unlocked yet. Visit the <span className="text-hood-green">Store</span> to unlock titles and frames.
        </p>
      ) : (
        <div className="space-y-4">
          {unlockedTitles.length > 0 && (
            <div>
              <div className="mb-2 text-[10px] uppercase tracking-[0.2em] text-muted">Active Title</div>
              <div className="flex flex-wrap gap-2">
                <Chip label="None" active={!activeTitle} disabled={busy} onClick={() => onSelect("title", "")} />
                {unlockedTitles.map((id) => (
                  <Chip key={id} label={TITLES[id]?.label ?? id} active={activeTitle === id} disabled={busy} onClick={() => onSelect("title", id)} />
                ))}
              </div>
            </div>
          )}
          {unlockedFrames.length > 0 && (
            <div>
              <div className="mb-2 text-[10px] uppercase tracking-[0.2em] text-muted">Active Frame</div>
              <div className="flex flex-wrap gap-2">
                <Chip label="None" active={!activeFrame} disabled={busy} onClick={() => onSelect("frame", "")} />
                {unlockedFrames.map((id) => (
                  <Chip key={id} label={FRAMES[id]?.label ?? id} active={activeFrame === id} disabled={busy} onClick={() => onSelect("frame", id)} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function Chip({ label, active, disabled, onClick }: { label: string; active: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-widest transition-colors disabled:opacity-50 ${
        active ? "border-hood-green bg-hood-green/[0.1] text-hood-green" : "border-white/15 text-muted hover:border-white/30 hover:text-white"
      }`}
    >
      {label}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*  HC activity / history                                                     */
/* -------------------------------------------------------------------------- */
function HcHistory({ items, hasMore, loading, onMore }: { items: HistoryItem[]; hasMore: boolean; loading: boolean; onMore: () => void }) {
  return (
    <Section title="HC Activity">
      {items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <History className="h-4 w-4" /> No point activity yet.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-white/[0.05]">
            {items.map((it, i) => {
              const amt = BigInt(it.amountMicro);
              const positive = amt >= 0n;
              return (
                <li key={`${it.createdAtMs}-${i}`} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm text-white/90">{historyLabel(it)}</div>
                    <div className="text-[11px] text-muted">{new Date(it.createdAtMs).toLocaleDateString()}</div>
                  </div>
                  <div className={`shrink-0 font-semibold tabular-nums ${positive ? "text-hood-green" : "text-red-300"}`}>
                    {positive ? "+" : "−"}
                    {formatWholeHc(amt < 0n ? -amt : amt)} HC
                  </div>
                </li>
              );
            })}
          </ul>
          {hasMore && (
            <button
              onClick={onMore}
              disabled={loading}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-hood-green/50 hover:text-hood-green disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {loading ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </Section>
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
