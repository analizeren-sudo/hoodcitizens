"use client";

/**
 * Read-only ecosystem monitoring for the admin panel: Genesis, Leaderboard,
 * Missions and Profiles. Fetches /api/admin/overview using the admin's Supabase
 * access token as a Bearer (the HC tables are service-role only). No mutations.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Sparkles, Trophy, Target, Users, Download } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { toCsv, downloadCsv } from "@/lib/gtd";

type Overview = {
  genesis: {
    frozenTokens: number;
    originalMinters: number;
    finalized: boolean;
    recoveryActivated: boolean;
    recoveryWindowEndsAt: string | null;
    lockedMembers: number;
    activeMembers: number;
    revokedMembers: number;
  };
  leaderboard: { lastComplete: string | null; totalRanked: number; lastStatus: string | null };
  missions: {
    activeMissions: number;
    totalClaims: number;
    totalAwardedMicro: string;
    perMission: { key: string; title: string; claims: number }[];
  };
  profiles: { total: number; xConnected: number; withEmail: number };
};

function hc(micro: string): string {
  try {
    return (BigInt(micro) / 1_000_000n).toLocaleString("en-US");
  } catch {
    return "0";
  }
}

function fmtDate(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "—";
}

export default function EcosystemMonitor() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  /**
   * Export the currently-eligible Genesis wallets → GTD FREE MINT allowlist.
   * Separate, deduplicated CSV that never merges with the WL campaign or the
   * original GTD applications. Reads authoritative state via the admin API.
   */
  const exportGenesis = useCallback(async () => {
    setExporting(true);
    setExportMsg(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setExportMsg("Not authenticated.");
        return;
      }
      const res = await fetch("/api/admin/genesis-export", {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setExportMsg("Could not export Genesis wallets.");
        return;
      }
      const body = (await res.json()) as { wallets: string[]; count: number };
      if (!body.wallets?.length) {
        setExportMsg("No eligible Genesis wallets yet.");
        return;
      }
      const rows: (string | number | null)[][] = [
        ["wallet"],
        ...body.wallets.map((w) => [w]),
      ];
      downloadCsv("hoodcitizens-genesis-gtd-free-mint.csv", toCsv(rows));
      setExportMsg(`Exported ${body.count} wallet(s).`);
    } catch {
      setExportMsg("Could not export Genesis wallets.");
    } finally {
      setExporting(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        setError("Not authenticated.");
        return;
      }
      const res = await fetch("/api/admin/overview", { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) {
        setError("Could not load ecosystem metrics.");
        return;
      }
      setData((await res.json()) as Overview);
    } catch {
      setError("Could not load ecosystem metrics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="mb-8 rounded-2xl border border-white/[0.06] bg-card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-sm font-bold uppercase tracking-[0.2em] text-white">Ecosystem Monitor</h2>
        <button
          onClick={load}
          className="inline-flex items-center gap-2 rounded-full border border-white/12 px-3 py-1.5 text-xs uppercase tracking-widest text-muted hover:text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      {loading && !data ? (
        <div className="flex justify-center py-8">
          <Loader2 className="h-5 w-5 animate-spin text-hood-green" />
        </div>
      ) : error ? (
        <p className="text-sm text-red-300">{error}</p>
      ) : data ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Panel icon={Sparkles} title="Genesis">
            <Metric label="Frozen Genesis NFTs" value={String(data.genesis.frozenTokens)} />
            <Metric label="Original minter wallets" value={String(data.genesis.originalMinters)} />
            <Metric label="Cohort finalized" value={data.genesis.finalized ? "Yes" : "No"} />
            <Metric
              label="Recovery window"
              value={
                data.genesis.recoveryActivated
                  ? `Active · ends ${fmtDate(data.genesis.recoveryWindowEndsAt)}`
                  : "Not activated"
              }
            />
            <Metric label="Locked members" value={String(data.genesis.lockedMembers)} />
            <Metric label="Active members" value={String(data.genesis.activeMembers)} />
            <Metric label="Permanently revoked" value={String(data.genesis.revokedMembers)} />
            <div className="mt-3 border-t border-white/[0.06] pt-3">
              <button
                type="button"
                onClick={exportGenesis}
                disabled={exporting}
                className="inline-flex min-h-[38px] w-full items-center justify-center gap-2 rounded-full border border-hood-green/40 bg-hood-green/10 px-4 py-2 text-sm font-semibold text-hood-green transition-colors hover:bg-hood-green/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export GTD Free Mint Wallets
              </button>
              <p className="mt-2 text-center text-xs text-muted">
                Currently-eligible Genesis wallets · separate from WL applicants
              </p>
              {exportMsg && (
                <p className="mt-1 text-center text-xs text-white">{exportMsg}</p>
              )}
            </div>
          </Panel>

          <Panel icon={Trophy} title="Leaderboard">
            <Metric label="Last successful snapshot" value={fmtDate(data.leaderboard.lastComplete)} />
            <Metric label="Total ranked wallets" value={String(data.leaderboard.totalRanked)} />
            <Metric label="Latest snapshot status" value={data.leaderboard.lastStatus ?? "—"} />
          </Panel>

          <Panel icon={Target} title="Missions">
            <Metric label="Active missions" value={String(data.missions.activeMissions)} />
            <Metric label="Total claims" value={String(data.missions.totalClaims)} />
            <Metric label="Total HC awarded" value={hc(data.missions.totalAwardedMicro)} />
            <div className="mt-2 border-t border-white/[0.06] pt-2">
              {data.missions.perMission.map((m) => (
                <Metric key={m.key} label={m.title} value={`${m.claims} claims`} />
              ))}
            </div>
          </Panel>

          <Panel icon={Users} title="Profiles">
            <Metric label="Total profiles" value={String(data.profiles.total)} />
            <Metric label="X-connected" value={String(data.profiles.xConnected)} />
            <Metric label="With email" value={String(data.profiles.withEmail)} />
          </Panel>
        </div>
      ) : null}
    </section>
  );
}

function Panel({ icon: Icon, title, children }: { icon: typeof Sparkles; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-base/40 p-4">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-hood-green">
        <Icon className="h-4 w-4" /> {title}
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted">{label}</span>
      <span className="font-medium tabular-nums text-white">{value}</span>
    </div>
  );
}
