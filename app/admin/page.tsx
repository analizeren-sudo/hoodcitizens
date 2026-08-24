"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Loader2,
  RefreshCw,
  LogOut,
  Search,
  Download,
  ExternalLink,
  Check,
  X as XIcon,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
} from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import {
  fetchStats,
  fetchApplications,
  fetchSiteSettings,
  fetchAllApproved,
  fetchAllApplications,
  type Stats,
  type StatusFilter,
  type SortKey,
} from "@/lib/admin";
import {
  adminMessage,
  toCsv,
  downloadCsv,
  shortWallet,
  formatDateTime,
  type Application,
  type PublicSiteSettings,
} from "@/lib/gtd";
import { EXTERNAL_LINK_PROPS } from "@/lib/links";
import { StatusBadge, CopyButton } from "@/components/admin/ui";
import ApplicationModal from "@/components/admin/ApplicationModal";
import SiteControls from "@/components/admin/SiteControls";
import EcosystemMonitor from "@/components/admin/EcosystemMonitor";
import WlCampaign from "@/components/admin/WlCampaign";

type Auth = "loading" | "unauthorized" | "ready";
type Toast = { type: "success" | "error"; msg: string } | null;
type ModalState = { app: Application; mode: "view" | "approve" | "reject" } | null;

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

export default function AdminDashboardPage() {
  const router = useRouter();

  const [auth, setAuth] = useState<Auth>("loading");
  const [email, setEmail] = useState("");
  const [configError, setConfigError] = useState(false);

  // ---- auth guard ---------------------------------------------------------
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setConfigError(true);
      setAuth("unauthorized");
      return;
    }

    let active = true;

    async function guard() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!active) return;
      if (!session) {
        router.replace("/admin/login");
        return;
      }

      const { data: isAdmin, error } = await supabase.rpc("is_admin");
      if (!active) return;

      if (error || !isAdmin) {
        await supabase.auth.signOut();
        router.replace("/admin/login");
        return;
      }

      setEmail(session.user.email ?? "");
      setAuth("ready");
    }

    guard();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        router.replace("/admin/login");
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [router]);

  async function handleLogout() {
    await supabase.auth.signOut();
    router.replace("/admin/login");
  }

  if (auth === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
      </div>
    );
  }

  if (configError) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="card-hood max-w-md p-6 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-amber-300" />
          <p className="mt-3 font-display text-lg font-semibold text-white">
            Admin panel not configured
          </p>
          <p className="mt-2 text-sm text-muted">
            Set <code className="text-hood-green">NEXT_PUBLIC_SUPABASE_URL</code>{" "}
            and{" "}
            <code className="text-hood-green">
              NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
            </code>{" "}
            in your environment, then redeploy.
          </p>
        </div>
      </div>
    );
  }

  if (auth !== "ready") return null;

  return <Dashboard email={email} onLogout={handleLogout} />;
}

/* ========================================================================== */
/*  Dashboard                                                                 */
/* ========================================================================== */

const PAGE_SIZES = [25, 50];

function Dashboard({
  email,
  onLogout,
}: {
  email: string;
  onLogout: () => void;
}) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [settings, setSettings] = useState<PublicSiteSettings | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sort, setSort] = useState<SortKey>("newest");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  const [rows, setRows] = useState<Application[]>([]);
  const [count, setCount] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(false);

  const [modal, setModal] = useState<ModalState>(null);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<Toast>(null);

  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback((type: "success" | "error", msg: string) => {
    setToast({ type, msg });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  // debounce search
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search), 350);
    return () => window.clearTimeout(t);
  }, [search]);

  // reset to first page when filters change
  useEffect(() => {
    setPage(0);
  }, [statusFilter, debounced, sort, pageSize]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await fetchStats());
    } catch {
      /* stats are non-critical; leave previous value */
    }
  }, []);

  const loadSettings = useCallback(async () => {
    const s = await fetchSiteSettings();
    if (s) setSettings(s);
  }, []);

  const loadList = useCallback(async () => {
    setListLoading(true);
    setListError(false);
    try {
      const res = await fetchApplications({
        status: statusFilter,
        search: debounced,
        sort,
        page,
        pageSize,
      });
      setRows(res.rows);
      setCount(res.count);
    } catch {
      setListError(true);
      setRows([]);
      setCount(0);
    } finally {
      setListLoading(false);
    }
  }, [statusFilter, debounced, sort, page, pageSize]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    loadStats();
    loadSettings();
  }, [loadStats, loadSettings]);

  const refreshAll = useCallback(() => {
    loadList();
    loadStats();
    loadSettings();
  }, [loadList, loadStats, loadSettings]);

  function handleReviewed(updated: Application, message: string) {
    setRows((prev) =>
      prev.map((r) => (r.id === updated.id ? updated : r))
    );
    setModal(null);
    showToast("success", message);
    // authoritative refetch (stats + list respect current filter)
    loadStats();
    loadList();
  }

  // ---- CSV export ---------------------------------------------------------
  async function exportApproved(full: boolean) {
    if (exporting) return;
    setExporting(true);
    try {
      const approved = await fetchAllApproved();
      if (approved.length === 0) {
        showToast("error", "No approved applications to export.");
        return;
      }

      if (full) {
        const rowsCsv: (string | number | null)[][] = [
          ["wallet", "x_username", "approved_at", "application_id"],
          ...approved.map((a) => [
            a.evm_wallet_normalized,
            a.x_username,
            a.reviewed_at,
            a.id,
          ]),
        ];
        downloadCsv("hood-citizens-approved-full.csv", toCsv(rowsCsv));
      } else {
        // wallets only, lowercase, de-duplicated
        const seen = new Set<string>();
        const wallets: (string | number | null)[][] = [["wallet"]];
        for (const a of approved) {
          const w = a.evm_wallet_normalized;
          if (!seen.has(w)) {
            seen.add(w);
            wallets.push([w]);
          }
        }
        downloadCsv("hood-citizens-approved-wallets.csv", toCsv(wallets));
      }
      showToast("success", "Export ready.");
    } catch {
      showToast("error", adminMessage("export_failed"));
    } finally {
      setExporting(false);
    }
  }

  // Export EVERY application (pending + approved + rejected), full dataset.
  async function exportAllApplications() {
    if (exporting) return;
    setExporting(true);
    try {
      const all = await fetchAllApplications();
      if (all.length === 0) {
        showToast("error", "No applications to export.");
        return;
      }

      const rowsCsv: (string | number | null)[][] = [
        ["evm_wallet", "x_username", "created_at", "status", "tweet_url", "comment_url"],
        ...all.map((a) => [
          a.evm_wallet,
          a.x_username,
          a.created_at,
          a.status,
          a.tweet_url,
          a.comment_url,
        ]),
      ];
      downloadCsv("hoodcitizens-all-applications.csv", toCsv(rowsCsv));
      showToast("success", "Export ready.");
    } catch {
      showToast("error", adminMessage("export_failed"));
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(count / pageSize));

  const statCards = useMemo(
    () => [
      { label: "Total Applications", value: stats?.total },
      { label: "Pending", value: stats?.pending },
      { label: "Approved", value: stats?.approved },
      { label: "Rejected", value: stats?.rejected },
    ],
    [stats]
  );

  return (
    <div className="min-h-screen">
      {/* header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-base/85 backdrop-blur-xl">
        <div className="container-hood flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="flex items-center gap-3">
            <Image
              src="/images/logo.png"
              alt="Hood Citizens"
              width={36}
              height={36}
              className="h-9 w-9 object-contain"
            />
            <div>
              <p className="font-display text-sm font-bold uppercase leading-none tracking-tightest text-white">
                Admin Panel
              </p>
              <p className="mt-1 text-xs text-muted">Signed in as {email}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
            >
              <RefreshCw className="h-4 w-4" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:border-red-500/40 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="container-hood space-y-6 py-6">
        {/* Hood Citizens post-mint ecosystem monitoring (Genesis / Leaderboard / Missions / Profiles) */}
        <EcosystemMonitor />

        {/* NEW WL campaign — separate table, separate open/closed flag. The
            GTD panel below (stat cards, site controls, list) is unchanged. */}
        <WlCampaign />

        {/* GTD WL — original campaign (historical data, untouched) */}
        {/* stat cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {statCards.map((c) => (
            <div key={c.label} className="card-hood p-4 md:p-5">
              <p className="text-xs font-medium uppercase tracking-widest text-muted">
                {c.label}
              </p>
              <p className="mt-2 font-display text-3xl font-bold text-white">
                {c.value ?? "—"}
              </p>
            </div>
          ))}
        </div>

        {/* site controls + export row */}
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          {settings ? (
            <SiteControls
              settings={settings}
              onChange={setSettings}
              onToast={showToast}
            />
          ) : (
            <div className="card-hood flex items-center justify-center p-6">
              <Loader2 className="h-5 w-5 animate-spin text-hood-green" />
            </div>
          )}

          <div className="card-hood p-5 md:p-6">
            <h2 className="mb-4 font-display text-base font-semibold text-white">
              Export
            </h2>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => exportApproved(false)}
                disabled={exporting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-hood-green/40 bg-hood-green/10 px-4 py-2.5 text-sm font-semibold text-hood-green transition-colors hover:bg-hood-green/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export Approved Wallets
              </button>
              <button
                type="button"
                onClick={() => exportApproved(true)}
                disabled={exporting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export Full Approved List
              </button>
              <button
                type="button"
                onClick={exportAllApplications}
                disabled={exporting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Export All Applications
              </button>
            </div>
          </div>
        </div>

        {/* filters */}
        <div className="card-hood p-4 md:p-5">
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="tablist"
              aria-label="Filter by status"
              className="flex flex-wrap gap-1.5"
            >
              {STATUS_TABS.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={statusFilter === t.key}
                  onClick={() => setStatusFilter(t.key)}
                  className={`min-h-[40px] rounded-full border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${
                    statusFilter === t.key
                      ? "border-hood-green/50 bg-hood-green/15 text-hood-green"
                      : "border-white/12 text-muted hover:border-white/25 hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <label htmlFor="admin-search" className="sr-only">
                Search by X username or wallet
              </label>
              <input
                id="admin-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search username or wallet…"
                className="min-h-[40px] w-full rounded-full border border-white/12 bg-white/[0.03] py-2 pl-9 pr-3 text-sm text-white placeholder:text-muted/60 outline-none transition-all focus:border-hood-green/50 focus-visible:ring-2 focus-visible:ring-hood-green/20"
              />
            </div>

            <div>
              <label htmlFor="admin-sort" className="sr-only">
                Sort
              </label>
              <select
                id="admin-sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="min-h-[40px] rounded-full border border-white/12 bg-white/[0.03] px-3 py-2 text-sm text-white outline-none focus:border-hood-green/50 focus-visible:ring-2 focus-visible:ring-hood-green/20"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="reviewed">Recently reviewed</option>
              </select>
            </div>
          </div>
        </div>

        {/* list */}
        <div className="card-hood overflow-hidden">
          {listLoading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
            </div>
          ) : listError ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <AlertCircle className="h-7 w-7 text-red-300" />
              <p className="text-sm text-muted">
                Could not load applications.
              </p>
              <button
                type="button"
                onClick={loadList}
                className="rounded-full border border-white/15 px-4 py-2 text-sm font-semibold text-white transition-colors hover:border-white/30"
              >
                Retry
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted">
              {statusFilter === "all" && !debounced
                ? "No applications found."
                : "No applications match this filter."}
            </div>
          ) : (
            <>
              {/* desktop table */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs uppercase tracking-widest text-muted">
                      <th className="px-4 py-3 font-medium">X Username</th>
                      <th className="px-4 py-3 font-medium">EVM Wallet</th>
                      <th className="px-4 py-3 font-medium">Links</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Submitted</th>
                      <th className="px-4 py-3 font-medium">Reviewed</th>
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
                          <a
                            href={`https://x.com/${a.x_username_normalized}`}
                            {...EXTERNAL_LINK_PROPS}
                            className="inline-flex items-center gap-1 font-medium text-white hover:text-hood-green"
                          >
                            @{a.x_username}
                            <ExternalLink className="h-3 w-3 text-muted" />
                          </a>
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
                          <div className="flex items-center gap-2 text-xs">
                            {a.tweet_url ? (
                              <a
                                href={a.tweet_url}
                                {...EXTERNAL_LINK_PROPS}
                                className="text-hood-green hover:opacity-80"
                              >
                                Tweet
                              </a>
                            ) : (
                              <span className="text-muted/50">—</span>
                            )}
                            {a.comment_url ? (
                              <a
                                href={a.comment_url}
                                {...EXTERNAL_LINK_PROPS}
                                className="text-hood-green hover:opacity-80"
                              >
                                Comment
                              </a>
                            ) : (
                              <span className="text-muted/50">—</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={a.status} />
                        </td>
                        <td className="px-4 py-3 text-xs text-muted">
                          {formatDateTime(a.created_at)}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted">
                          {formatDateTime(a.reviewed_at)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <IconAction
                              label="Details"
                              onClick={() => setModal({ app: a, mode: "view" })}
                            >
                              <Eye className="h-4 w-4" />
                            </IconAction>
                            {a.status !== "approved" && (
                              <IconAction
                                label="Approve"
                                tone="approve"
                                onClick={() =>
                                  setModal({ app: a, mode: "approve" })
                                }
                              >
                                <Check className="h-4 w-4" />
                              </IconAction>
                            )}
                            {a.status !== "rejected" && (
                              <IconAction
                                label="Reject"
                                tone="reject"
                                onClick={() =>
                                  setModal({ app: a, mode: "reject" })
                                }
                              >
                                <XIcon className="h-4 w-4" />
                              </IconAction>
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
                      <a
                        href={`https://x.com/${a.x_username_normalized}`}
                        {...EXTERNAL_LINK_PROPS}
                        className="inline-flex items-center gap-1 font-medium text-white hover:text-hood-green"
                      >
                        @{a.x_username}
                        <ExternalLink className="h-3 w-3 text-muted" />
                      </a>
                      <StatusBadge status={a.status} />
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="font-mono text-xs text-muted">
                        {shortWallet(a.evm_wallet)}
                      </span>
                      <CopyButton value={a.evm_wallet} label="Copy" />
                    </div>
                    <p className="mt-2 text-xs text-muted">
                      Submitted {formatDateTime(a.created_at)}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setModal({ app: a, mode: "view" })}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:border-white/30"
                      >
                        <Eye className="h-4 w-4" /> Details
                      </button>
                      {a.status !== "approved" && (
                        <button
                          type="button"
                          onClick={() => setModal({ app: a, mode: "approve" })}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-hood-green px-3.5 py-2 text-sm font-semibold text-black transition-colors hover:bg-[#d6ff33]"
                        >
                          <Check className="h-4 w-4" /> Approve
                        </button>
                      )}
                      {a.status !== "rejected" && (
                        <button
                          type="button"
                          onClick={() => setModal({ app: a, mode: "reject" })}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-red-500 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-400"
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

          {/* pagination */}
          {!listLoading && !listError && rows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-muted">
                <span>
                  Page {page + 1} of {totalPages} · {count} total
                </span>
                <label htmlFor="page-size" className="sr-only">
                  Rows per page
                </label>
                <select
                  id="page-size"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="rounded-lg border border-white/12 bg-white/[0.03] px-2 py-1 text-xs text-white outline-none focus:border-hood-green/50"
                >
                  {PAGE_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} / page
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={page === 0}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-white/15 px-3 py-2 text-sm font-medium text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" /> Prev
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPage((p) => Math.min(totalPages - 1, p + 1))
                  }
                  disabled={page >= totalPages - 1}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-white/15 px-3 py-2 text-sm font-medium text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {modal && (
        <ApplicationModal
          application={modal.app}
          initialMode={modal.mode}
          onClose={() => setModal(null)}
          onReviewed={handleReviewed}
        />
      )}

      {/* toast */}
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
    </div>
  );
}

function IconAction({
  label,
  onClick,
  children,
  tone = "neutral",
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  tone?: "neutral" | "approve" | "reject";
}) {
  const tones: Record<typeof tone, string> = {
    neutral: "border-white/15 text-white hover:border-white/30",
    approve:
      "border-hood-green/40 text-hood-green hover:bg-hood-green/15",
    reject: "border-red-500/40 text-red-300 hover:bg-red-500/15",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 ${tones[tone]}`}
    >
      {children}
    </button>
  );
}
