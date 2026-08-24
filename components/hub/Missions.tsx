"use client";

/**
 * Missions tab (V2). Server-evaluated eligibility + claim state; claiming
 * re-checks server-side and credits HC via an auditable ledger row (never
 * staking). Missions are grouped by category with progress + clear statuses.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Lock, Check, AlertTriangle, Target, ExternalLink } from "lucide-react";
import { fetchMissions, claimMission, HubError, type MissionView } from "@/lib/hubClient";
import { EXTERNAL_LINK_PROPS } from "@/lib/links";

const RATE_LIMITED = "Too many requests. Please wait a moment and try again.";

/** Display order + labels for mission categories. */
const CATEGORY_ORDER: { key: string; label: string }[] = [
  { key: "starter", label: "Starter" },
  { key: "collector", label: "Collector" },
  { key: "staking", label: "Staking" },
  { key: "social", label: "Community" },
  { key: "longterm", label: "Long-Term" },
  { key: "early", label: "Early Missions" },
];

export default function Missions({ onClaimed }: { onClaimed?: () => void }) {
  const [missions, setMissions] = useState<MissionView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  // Live clock so recurring-mission countdowns tick and auto-flip to claimable
  // without a page refresh. Only runs while a mission is actually on cooldown.
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const hasCooldown = useMemo(
    () => (missions ?? []).some((m) => m.state === "cooldown"),
    [missions]
  );
  useEffect(() => {
    if (!hasCooldown) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [hasCooldown]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMissions(await fetchMissions());
      setError(null);
    } catch (e) {
      setError(e instanceof HubError && e.status === 429 ? RATE_LIMITED : "Could not load missions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const claim = useCallback(
    async (key: string) => {
      setPending(key);
      setError(null);
      try {
        const res = await claimMission(key);
        setMissions(res.missions);
        onClaimed?.();
      } catch (e) {
        if (e instanceof HubError && e.status === 429) setError(RATE_LIMITED);
        else if (e instanceof HubError && e.status === 409) {
          // Recurring cooldown or a double-click race — refresh to show the
          // authoritative countdown instead of a misleading "already claimed".
          setError(e.message === "on_cooldown" ? null : "Already claimed.");
          void load();
        } else if (e instanceof HubError && e.status === 403) {
          setError("You are no longer eligible for that mission.");
          void load();
        } else setError("Claim failed. Please try again.");
      } finally {
        setPending(null);
      }
    },
    [load, onClaimed]
  );

  // Group missions by category, preserving CATEGORY_ORDER; sort within by sortOrder.
  const grouped = useMemo(() => {
    const byCat = new Map<string, MissionView[]>();
    for (const m of missions ?? []) {
      const arr = byCat.get(m.category) ?? [];
      arr.push(m);
      byCat.set(m.category, arr);
    }
    const known = new Set(CATEGORY_ORDER.map((c) => c.key));
    const order = [...CATEGORY_ORDER, ...[...byCat.keys()].filter((k) => !known.has(k)).map((k) => ({ key: k, label: k }))];
    return order
      .filter((c) => (byCat.get(c.key)?.length ?? 0) > 0)
      .map((c) => ({ ...c, items: [...(byCat.get(c.key) ?? [])].sort((a, b) => a.sortOrder - b.sortOrder) }));
  }, [missions]);

  return (
    <div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-bold uppercase tracking-tight sm:text-4xl">Missions</h2>
          <p className="mt-1 text-sm text-muted">
            One-time HC rewards for participating in the Hood. Each reward is credited once per wallet and stays with your wallet.
          </p>
        </div>
      </div>

      {error && (
        <p className="mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}

      {loading && !missions ? (
        <div className="mt-10 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
        </div>
      ) : (
        <div className="mt-8 space-y-10">
          {grouped.map((group) => (
            <section key={group.key}>
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.24em] text-muted">{group.label}</h3>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((m) => (
                  <MissionCard key={m.key} mission={m} nowMs={nowMs} pending={pending === m.key} onClaim={() => claim(m.key)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** "23h 59m" / "12m 30s" / "45s" from a remaining-millisecond span. */
function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function MissionCard({
  mission,
  nowMs,
  pending,
  onClaim,
}: {
  mission: MissionView;
  nowMs: number;
  pending: boolean;
  onClaim: () => void;
}) {
  const reward = mission.rewardHc.toLocaleString("en-US");
  const p = mission.progress;
  const pct = p && p.target > 0 ? Math.min(100, Math.round((p.current / p.target) * 100)) : 0;
  // A recurring mission whose cooldown has elapsed flips to claimable purely from
  // the ticking clock — no page refresh. The actual claim is still re-verified by
  // the server (DB now()), so this can never grant an early reward.
  const cooldownRemaining =
    mission.state === "cooldown" && mission.nextClaimAtMs != null ? mission.nextClaimAtMs - nowMs : 0;
  const onCooldown = mission.state === "cooldown" && cooldownRemaining > 0;
  const showClaim = mission.state === "ready" || (mission.state === "cooldown" && cooldownRemaining <= 0);
  return (
    <div className={`card-hood flex flex-col p-5 transition-colors ${mission.state === "ready" ? "border-hood-green/40" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <span
          className={`flex h-9 w-9 items-center justify-center rounded-full border ${
            mission.state === "claimed"
              ? "border-hood-green/40 bg-hood-green/[0.08] text-hood-green"
              : mission.state === "ready"
                ? "border-hood-green/40 text-hood-green"
                : "border-white/12 text-muted"
          }`}
        >
          {mission.state === "claimed" ? <Check className="h-4 w-4" /> : mission.state === "locked" ? <Lock className="h-4 w-4" /> : <Target className="h-4 w-4" />}
        </span>
        <span className="rounded-full border border-hood-green/30 bg-hood-green/[0.05] px-2.5 py-1 text-[11px] font-bold uppercase tracking-widest text-hood-green">
          +{reward} HC
        </span>
      </div>

      <h3 className="mt-4 font-display text-lg font-bold text-white">{mission.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted">{mission.description}</p>

      {/* progress (only while not yet claimed and the mission is measurable) */}
      {p && mission.state !== "claimed" && (
        <div className="mt-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-widest text-muted">
            <span>Progress</span>
            <span className="tabular-nums text-white/80">
              {p.current} / {p.target} {p.unit}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full bg-hood-green transition-all" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      <div className="mt-4 flex-1" />

      {/* Community/social action: open the official X profile in a new tab, do
          the action, then claim. No X API verification — labelled as such so the
          card never implies "X Verified". */}
      {mission.externalUrl && mission.state !== "claimed" && (
        <div className="mb-2">
          <a
            href={mission.externalUrl}
            {...EXTERNAL_LINK_PROPS}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-white/12 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-hood-green/50 hover:text-hood-green"
          >
            {mission.externalLabel ?? "Open Link"}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <p className="mt-1.5 text-center text-[10px] leading-relaxed text-muted/80">
            Interact with our latest post · self-confirmed community action, no X verification
          </p>
        </div>
      )}

      {mission.state === "claimed" ? (
        <div className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-hood-green/30 bg-hood-green/[0.06] px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-hood-green">
          <Check className="h-3.5 w-3.5" /> Claimed
        </div>
      ) : showClaim ? (
        <button
          onClick={onClaim}
          disabled={pending}
          className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {pending ? "Claiming…" : mission.recurring ? "Claim Daily" : "Claim"}
        </button>
      ) : onCooldown ? (
        <div
          className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-hood-green/25 bg-hood-green/[0.04] px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-hood-green/80"
          aria-live="polite"
        >
          <Check className="h-3.5 w-3.5" />
          Available again in {formatCountdown(cooldownRemaining)}
        </div>
      ) : (
        <div className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-white/12 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted">
          <Lock className="h-3.5 w-3.5" /> Locked
        </div>
      )}
    </div>
  );
}
