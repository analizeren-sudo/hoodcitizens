"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  RefreshCw,
  Download,
  ExternalLink,
  Check,
  X as XIcon,
  AlertCircle,
  Search,
  Rocket,
} from "lucide-react";
import { EXTERNAL_LINK_PROPS } from "@/lib/links";
import { StatusBadge, CopyButton } from "@/components/admin/ui";
import {
  fetchCampaignSettings,
  setCampaignOpen,
  fetchCampaignStats,
  fetchCampaignApplications,
  fetchCampaignSources,
  fetchAllCampaignApplications,
  reviewCampaignApplication,
  reviewCampaignApplicationsBulk,
  toCsv,
  downloadCsv,
  shortWallet,
  formatDateTime,
  campaignMessage,
  type CampaignApplication,
  type CampaignStats,
  type CampaignStatusFilter,
  type CampaignSortKey,
} from "@/lib/wlCampaign";
import {
  campaignPhase,
  formatHMS,
  remainingMs,
  serverAlignedNowMs,
  serverClockOffsetMs,
} from "@/lib/wlCountdown";

type Toast = { type: "success" | "error"; msg: string } | null;

const STATUS_TABS: { key: CampaignStatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

const PAGE_SIZE = 25;

/**
 * Admin section for the NEW WL campaign. Self-contained: it never touches the
 * original GTD applications table or the Genesis cohort. Provides the campaign
 * open/closed control, stats, source filtering, review actions and CSV export.
 */
export default function WlCampaign() {
  const [open, setOpen] = useState<boolean | null>(null);
  const [closesAtMs, setClosesAtMs] = useState<number | null>(null);
  const [offsetMs, setOffsetMs] = useState(0); // server − client clock offset
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [savingOpen, setSavingOpen] = useState(false);

  const [stats, setStats] = useState<CampaignStats | null>(null);
  const [sources, setSources] = useState<{ source: string; count: number }[]>([]);

  const [statusFilter, setStatusFilter] = useState<CampaignStatusFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sort, setSort] = useState<CampaignSortKey>("newest");
  const [page, setPage] = useState(0);

  const [rows, setRows] = useState<CampaignApplication[]>([]);
  const [count, setCount] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<Toast>(null);

  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback((type: "success" | "error", msg: string) => {
    setToast({ type, msg });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search), 350);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(0);
  }, [statusFilter, sourceFilter, debounced, sort]);

  const loadMeta = useCallback(async () => {
    const s = await fetchCampaignSettings();
    setOffsetMs(serverClockOffsetMs(s.serverNowMs, Date.now()));
    setOpen(s.open);
    setClosesAtMs(s.closesAtMs);
    try {
      setStats(await fetchCampaignStats());
      setSources(await fetchCampaignSources());
    } catch {
      /* non-critical */
    }
  }, []);

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(false);
    try {
      const res = await fetchCampaignApplications({
        status: statusFilter,
        source: sourceFilter,
        search: debounced,
        sort,
        page,
        pageSize: PAGE_SIZE,
      });
      setRows(res.rows);
      setCount(res.count);
      setSelected(new Set()); // selection is per-view; reset on any reload
    } catch {
      setListError(true);
      setRows([]);
      setCount(0);
    } finally {
      setListLoading(false);
    }
  }, [statusFilter, sourceFilter, debounced, sort, page]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);
  useEffect(() => {
    loadList();
  }, [loadList]);

  // Tick once per second while a deadline is active so the remaining time and
  // OPEN → EXPIRED transition update live.
  const ticking = open === true && closesAtMs != null;
  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [ticking]);

  const serverNow = serverAlignedNowMs(nowMs, offsetMs);
  const remain = remainingMs(closesAtMs, serverNow);
  const phase =
    open === null ? null : campaignPhase(open && remain > 0, closesAtMs, serverNow);
  const closesAtLabel =
    closesAtMs != null
      ? new Date(closesAtMs).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : null;

  async function toggleOpen() {
    if (savingOpen || open === null) return;
    const next = !open;
    setSavingOpen(true);
    const res = await setCampaignOpen(next);
    if (!res.success) {
      setSavingOpen(false);
      showToast("error", campaignMessage(res.code ?? "unknown_error"));
      return;
    }
    // Re-fetch so the panel shows the authoritative deadline the DB just stamped
    // (opening starts a fresh 72h window; closing clears it).
    await loadMeta();
    setSavingOpen(false);
    showToast(
      "success",
      next ? "WL campaign is now OPEN — 72h countdown started." : "WL campaign is now CLOSED."
    );
  }

  async function review(a: CampaignApplication, status: "approved" | "rejected") {
    if (reviewingId) return;
    setReviewingId(a.id);
    const res = await reviewCampaignApplication(a.id, status, null);
    setReviewingId(null);
    if (!res.success) {
      showToast("error", campaignMessage(res.code ?? "review_failed"));
      return;
    }
    showToast("success", `Application ${status}.`);
    loadList();
    fetchCampaignStats().then(setStats).catch(() => {});
  }

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((prev) =>
      prev.size === rows.length ? new Set() : new Set(rows.map((r) => r.id))
    );
  }

  async function bulkReview(status: "approved" | "rejected") {
    if (bulkBusy || selected.size === 0) return;
    setBulkBusy(true);
    const ids = [...selected];
    const res = await reviewCampaignApplicationsBulk(ids, status, null);
    setBulkBusy(false);
    if (!res.success) {
      showToast("error", campaignMessage(res.code ?? "review_failed"));
      return;
    }
    const n = typeof res.updated === "number" ? res.updated : ids.length;
    showToast("success", `${n} application(s) ${status}.`);
    loadList();
    fetchCampaignStats().then(setStats).catch(() => {});
  }

  async function exportCsv(mode: "approved" | "wallets" | "full") {
    if (exporting) return;
    setExporting(true);
    try {
      const all = await fetchAllCampaignApplications();
      if (all.length === 0) {
        showToast("error", "No applications to export.");
        return;
      }
      if (mode === "approved") {
        // The APPROVED new-WL allowlist: approved rows only, deduplicated by
        // wallet. Completely separate from the Genesis GTD Free Mint export.
        const seen = new Set<string>();
        const wallets: (string | number | null)[][] = [["wallet", "source"]];
        for (const a of all) {
          if (a.status !== "approved") continue;
          if (!seen.has(a.evm_wallet_normalized)) {
            seen.add(a.evm_wallet_normalized);
            wallets.push([a.evm_wallet_normalized, a.source]);
          }
        }
        if (wallets.length === 1) {
          showToast("error", "No approved applicants to export.");
          return;
        }
        downloadCsv("hoodcitizens-wl-campaign-approved.csv", toCsv(wallets));
      } else if (mode === "wallets") {
        const seen = new Set<string>();
        const wallets: (string | number | null)[][] = [["wallet", "source"]];
        for (const a of all) {
          if (!seen.has(a.evm_wallet_normalized)) {
            seen.add(a.evm_wallet_normalized);
            wallets.push([a.evm_wallet_normalized, a.source]);
          }
        }
        downloadCsv("hoodcitizens-wl-campaign-wallets.csv", toCsv(wallets));
      } else {
        const rowsCsv: (string | number | null)[][] = [
          [
            "evm_wallet",
            "x_username",
            "discord_username",
            "source",
            "status",
            "created_at",
            "reviewed_at",
          ],
          ...all.map((a) => [
            a.evm_wallet_normalized,
            a.x_username,
            a.discord_username,
            a.source,
            a.status,
            a.created_at,
            a.reviewed_at,
          ]),
        ];
        downloadCsv("hoodcitizens-wl-campaign-full.csv", toCsv(rowsCsv));
      }
      showToast("success", "Export ready.");
    } catch {
      showToast("error", "Could not export the data. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const statCards = useMemo(
    () => [
      { label: "Total", value: stats?.total },
      { label: "Pending", value: stats?.pending },
      { label: "Approved", value: stats?.approved },
      { label: "Rejected", value: stats?.rejected },
    ],
    [stats]
  );

  return (
    <section className="card-hood p-5 md:p-6">
      {/* header + open toggle */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Rocket className="h-4 w-4 text-hood-green" />
          <h2 className="font-display text-base font-semibold text-white">
            WL Campaign · Next Chapter
          </h2>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={loadMeta}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:border-white/30"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.02] px-3 py-1.5">
            <span
              className={`text-xs font-semibold ${
                phase === "open"
                  ? "text-hood-green"
                  : phase === "expired"
                    ? "text-amber-300"
                    : "text-muted"
              }`}
            >
              {phase === null
                ? "…"
                : phase === "open"
                  ? "OPEN"
                  : phase === "expired"
                    ? "EXPIRED"
                    : "CLOSED"}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={!!open}
              aria-label="Toggle WL campaign open"
              aria-busy={savingOpen}
              disabled={savingOpen || open === null}
              onClick={toggleOpen}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 disabled:cursor-not-allowed ${
                open
                  ? "border-hood-green/50 bg-hood-green/80"
                  : "border-white/15 bg-white/[0.06]"
              }`}
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transition-transform ${
                  open ? "translate-x-6" : "translate-x-1"
                }`}
              >
                {savingOpen && (
                  <Loader2 className="h-3 w-3 animate-spin text-black/60" />
                )}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* deadline status — server-authoritative 72h window */}
      <div className="mb-5 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-sm">
        {phase === "open" ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-semibold text-hood-green">
              Applications open · closes automatically in{" "}
              <span className="font-mono tabular-nums tracking-[0.14em]">
                {formatHMS(remain)}
              </span>
            </span>
            {closesAtLabel && (
              <span className="text-muted">Deadline: {closesAtLabel}</span>
            )}
          </div>
        ) : phase === "expired" ? (
          <span className="font-medium text-amber-300">
            Expired — the 72h window elapsed{closesAtLabel ? ` at ${closesAtLabel}` : ""}. New
            applications are closed. Toggle open to start a fresh 72h window.
          </span>
        ) : (
          <span className="text-muted">
            Closed — applications are not accepted. Toggle open to start a fresh 72-hour window.
          </span>
        )}
      </div>

      {/* stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {statCards.map((c) => (
          <div
            key={c.label}
            className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4"
          >
            <p className="text-xs font-medium uppercase tracking-widest text-muted">
              {c.label}
            </p>
            <p className="mt-1.5 font-display text-2xl font-bold text-white">
              {c.value ?? "—"}
            </p>
          </div>
        ))}
      </div>

      {/* export */}
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => exportCsv("approved")}
          disabled={exporting}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-hood-green/40 bg-hood-green/10 px-4 py-2 text-sm font-semibold text-hood-green transition-colors hover:bg-hood-green/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          Export Approved Allowlist
        </button>
        <button
          type="button"
          onClick={() => exportCsv("wallets")}
          disabled={exporting}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm font-semibold text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          Export All Wallets
        </button>
        <button
          type="button"
          onClick={() => exportCsv("full")}
          disabled={exporting}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm font-semibold text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {exporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          Export Full List
        </button>
      </div>

      {/* filters */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={statusFilter === t.key}
              onClick={() => setStatusFilter(t.key)}
              className={`min-h-[38px] rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${
                statusFilter === t.key
                  ? "border-hood-green/50 bg-hood-green/15 text-hood-green"
                  : "border-white/12 text-muted hover:border-white/25 hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div>
          <label htmlFor="wl-source" className="sr-only">
            Filter by source
          </label>
          <select
            id="wl-source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="min-h-[38px] rounded-full border border-white/12 bg-white/[0.03] px-3 py-1.5 text-sm text-white outline-none focus:border-hood-green/50"
          >
            <option value="all">All sources</option>
            {sources.map((s) => (
              <option key={s.source} value={s.source}>
                {s.source} ({s.count})
              </option>
            ))}
          </select>
        </div>

        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <label htmlFor="wl-search" className="sr-only">
            Search
          </label>
          <input
            id="wl-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search wallet, X or Discord…"
            className="min-h-[38px] w-full rounded-full border border-white/12 bg-white/[0.03] py-1.5 pl-9 pr-3 text-sm text-white placeholder:text-muted/60 outline-none focus:border-hood-green/50"
          />
        </div>

        <div>
          <label htmlFor="wl-sort" className="sr-only">
            Sort
          </label>
          <select
            id="wl-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as CampaignSortKey)}
            className="min-h-[38px] rounded-full border border-white/12 bg-white/[0.03] px-3 py-1.5 text-sm text-white outline-none focus:border-hood-green/50"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="reviewed">Recently reviewed</option>
          </select>
        </div>
      </div>

      {/* bulk action bar */}
      {selected.size > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hood-green/30 bg-hood-green/[0.05] px-4 py-2.5">
          <span className="text-sm font-medium text-white">
            {selected.size} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => bulkReview("approved")}
              disabled={bulkBusy}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-hood-green px-3.5 py-2 text-sm font-semibold text-black transition-colors hover:bg-[#d6ff33] disabled:opacity-50"
            >
              {bulkBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Approve selected
            </button>
            <button
              type="button"
              onClick={() => bulkReview("rejected")}
              disabled={bulkBusy}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-red-500 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:opacity-50"
            >
              {bulkBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <XIcon className="h-4 w-4" />
              )}
              Reject selected
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              disabled={bulkBusy}
              className="inline-flex min-h-[38px] items-center rounded-full border border-white/15 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:border-white/30 disabled:opacity-50"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* list */}
      <div className="mt-4 overflow-hidden rounded-2xl border border-white/[0.06]">
        {listLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
          </div>
        ) : listError ? (
          <div className="flex flex-col items-center gap-3 py-14 text-center">
            <AlertCircle className="h-7 w-7 text-red-300" />
            <p className="text-sm text-muted">Could not load applications.</p>
            <button
              type="button"
              onClick={loadList}
              className="rounded-full border border-white/15 px-4 py-2 text-sm font-semibold text-white transition-colors hover:border-white/30"
            >
              Retry
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-14 text-center text-sm text-muted">
            No applications match this view.
          </div>
        ) : (
          <>
            {/* desktop table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs uppercase tracking-widest text-muted">
                    <th className="px-4 py-3 font-medium">
                      <input
                        type="checkbox"
                        aria-label="Select all on this page"
                        checked={rows.length > 0 && selected.size === rows.length}
                        onChange={toggleAll}
                        className="h-4 w-4 cursor-pointer accent-hood-green"
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">X</th>
                    <th className="px-4 py-3 font-medium">Discord</th>
                    <th className="px-4 py-3 font-medium">Wallet</th>
                    <th className="px-4 py-3 font-medium">Source</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Submitted</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr
                      key={a.id}
                      className="border-b border-white/[0.05] transition-colors hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select @${a.x_username}`}
                          checked={selected.has(a.id)}
                          onChange={() => toggleRow(a.id)}
                          className="h-4 w-4 cursor-pointer accent-hood-green"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <a
                          href={`https://x.com/${a.x_username_normalized}`}
                          {...EXTERNAL_LINK_PROPS}
                          className="inline-flex items-center gap-1 font-medium text-white hover:text-hood-green"
                        >
                          @{a.x_username}
                          <ExternalLink className="h-3 w-3 text-muted" />
                        </a>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {a.discord_username}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-muted">
                            {shortWallet(a.evm_wallet)}
                          </span>
                          <CopyButton value={a.evm_wallet} label="" />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.03] px-2 py-0.5 text-xs text-white">
                          {a.source}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={a.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {formatDateTime(a.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {a.status !== "approved" && (
                            <RowAction
                              label="Approve"
                              tone="approve"
                              busy={reviewingId === a.id}
                              onClick={() => review(a, "approved")}
                            >
                              <Check className="h-4 w-4" />
                            </RowAction>
                          )}
                          {a.status !== "rejected" && (
                            <RowAction
                              label="Reject"
                              tone="reject"
                              busy={reviewingId === a.id}
                              onClick={() => review(a, "rejected")}
                            >
                              <XIcon className="h-4 w-4" />
                            </RowAction>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* mobile cards */}
            <div className="divide-y divide-white/[0.06] lg:hidden">
              {rows.map((a) => (
                <div key={a.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Select @${a.x_username}`}
                        checked={selected.has(a.id)}
                        onChange={() => toggleRow(a.id)}
                        className="h-4 w-4 cursor-pointer accent-hood-green"
                      />
                      <a
                        href={`https://x.com/${a.x_username_normalized}`}
                        {...EXTERNAL_LINK_PROPS}
                        className="inline-flex items-center gap-1 font-medium text-white hover:text-hood-green"
                      >
                        @{a.x_username}
                        <ExternalLink className="h-3 w-3 text-muted" />
                      </a>
                    </div>
                    <StatusBadge status={a.status} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    Discord: {a.discord_username}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="font-mono text-xs text-muted">
                      {shortWallet(a.evm_wallet)}
                    </span>
                    <CopyButton value={a.evm_wallet} label="Copy" />
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    Source:{" "}
                    <span className="text-white">{a.source}</span> ·{" "}
                    {formatDateTime(a.created_at)}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {a.status !== "approved" && (
                      <button
                        type="button"
                        onClick={() => review(a, "approved")}
                        disabled={reviewingId === a.id}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-hood-green px-3.5 py-2 text-sm font-semibold text-black transition-colors hover:bg-[#d6ff33] disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" /> Approve
                      </button>
                    )}
                    {a.status !== "rejected" && (
                      <button
                        type="button"
                        onClick={() => review(a, "rejected")}
                        disabled={reviewingId === a.id}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-red-500 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:opacity-50"
                      >
                        <XIcon className="h-4 w-4" /> Reject
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {!listLoading && !listError && rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] px-4 py-3">
            <span className="text-xs text-muted">
              Page {page + 1} of {totalPages} · {count} total
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
                className="inline-flex min-h-[36px] items-center rounded-full border border-white/15 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
                className="inline-flex min-h-[36px] items-center rounded-full border border-white/15 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-0 bottom-6 z-[110] mx-auto flex w-fit max-w-[92vw] items-center gap-3 rounded-full border px-5 py-3 text-sm font-medium backdrop-blur-xl"
          style={{
            borderColor:
              toast.type === "success"
                ? "rgba(200,255,0,0.4)"
                : "rgba(255,80,80,0.4)",
            background: "rgba(10,10,10,0.9)",
          }}
        >
          {toast.type === "success" ? (
            <Check className="h-4 w-4 text-hood-green" />
          ) : (
            <AlertCircle className="h-4 w-4 text-red-400" />
          )}
          <span className="text-white">{toast.msg}</span>
        </div>
      )}
    </section>
  );
}

function RowAction({
  label,
  onClick,
  children,
  tone,
  busy,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  tone: "approve" | "reject";
  busy: boolean;
}) {
  const tones = {
    approve: "border-hood-green/40 text-hood-green hover:bg-hood-green/15",
    reject: "border-red-500/40 text-red-300 hover:bg-red-500/15",
  } as const;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      disabled={busy}
      className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 disabled:opacity-50 ${tones[tone]}`}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : children}
    </button>
  );
}
