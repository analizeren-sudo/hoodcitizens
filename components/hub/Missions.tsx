"use client";

/**
 * Missions tab. Server-evaluated eligibility + claim state; claiming re-checks
 * server-side and credits HC via an auditable adjustment (never staking).
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Lock, Check, AlertTriangle, Target } from "lucide-react";
import {
  fetchMissions,
  claimMission,
  HubError,
  type MissionView,
} from "@/lib/hubClient";

const RATE_LIMITED = "Too many requests. Please wait a moment and try again.";

export default function Missions({ onClaimed }: { onClaimed?: () => void }) {
  const [missions, setMissions] = useState<MissionView[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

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
          setError("Already claimed.");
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
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(missions ?? []).map((m) => (
            <MissionCard key={m.key} mission={m} pending={pending === m.key} onClaim={() => claim(m.key)} />
          ))}
        </div>
      )}
    </div>
  );
}

function MissionCard({
  mission,
  pending,
  onClaim,
}: {
  mission: MissionView;
  pending: boolean;
  onClaim: () => void;
}) {
  const reward = mission.rewardHc.toLocaleString("en-US");
  return (
    <div
      className={`card-hood flex flex-col p-5 transition-colors ${
        mission.state === "ready" ? "border-hood-green/40" : ""
      }`}
    >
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
          {mission.state === "claimed" ? (
            <Check className="h-4 w-4" />
          ) : mission.state === "locked" ? (
            <Lock className="h-4 w-4" />
          ) : (
            <Target className="h-4 w-4" />
          )}
        </span>
        <span className="rounded-full border border-hood-green/30 bg-hood-green/[0.05] px-2.5 py-1 text-[11px] font-bold uppercase tracking-widest text-hood-green">
          +{reward} HC
        </span>
      </div>

      <h3 className="mt-4 font-display text-lg font-bold text-white">{mission.title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted">{mission.description}</p>

      <div className="mt-4 flex-1" />

      {mission.state === "claimed" ? (
        <div className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-hood-green/30 bg-hood-green/[0.06] px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-hood-green">
          <Check className="h-3.5 w-3.5" /> Claimed
        </div>
      ) : mission.state === "ready" ? (
        <button
          onClick={onClaim}
          disabled={pending}
          className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {pending ? "Claiming…" : "Claim"}
        </button>
      ) : (
        <div className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-white/12 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted">
          <Lock className="h-3.5 w-3.5" /> Locked
        </div>
      )}
    </div>
  );
}
