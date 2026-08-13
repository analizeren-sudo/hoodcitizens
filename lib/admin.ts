/**
 * Admin data layer. All calls run through the authenticated Supabase session
 * and are gated by Row Level Security (admin SELECT policy) and the
 * SECURITY DEFINER review / settings RPCs. No service_role key is used.
 */
import { supabase, isSupabaseConfigured } from "./supabase";
import type { Application, ApplicationStatus, PublicSiteSettings } from "./gtd";

export type StatusFilter = "all" | ApplicationStatus;
export type SortKey = "newest" | "oldest" | "reviewed";

type RpcResult = { success: boolean; code?: string; [k: string]: unknown };

export type Stats = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
};

/** Count-only queries (head:true) — never downloads rows just to count. */
export async function fetchStats(): Promise<Stats> {
  const base = () =>
    supabase.from("applications").select("id", { count: "exact", head: true });

  const [total, pending, approved, rejected] = await Promise.all([
    base(),
    base().eq("status", "pending"),
    base().eq("status", "approved"),
    base().eq("status", "rejected"),
  ]);

  return {
    total: total.count ?? 0,
    pending: pending.count ?? 0,
    approved: approved.count ?? 0,
    rejected: rejected.count ?? 0,
  };
}

export type ListOptions = {
  status: StatusFilter;
  search: string;
  sort: SortKey;
  page: number; // 0-based
  pageSize: number;
};

export type ListResult = {
  rows: Application[];
  count: number;
};

/** Paginated, filtered, sorted list via a Supabase range query. */
export async function fetchApplications(
  opts: ListOptions
): Promise<ListResult> {
  let q = supabase.from("applications").select("*", { count: "exact" });

  if (opts.status !== "all") {
    q = q.eq("status", opts.status);
  }

  const term = opts.search.trim().replace(/^@+/, "").toLowerCase();
  if (term) {
    // Both searchable columns only ever contain [a-z0-9_] (normalized handle /
    // lowercase hex wallet), so strip everything else. This also keeps commas,
    // parens and dots out of the .or() filter grammar.
    const safe = term.replace(/[^a-z0-9_]/g, "").slice(0, 64);
    if (safe) {
      q = q.or(
        `x_username_normalized.ilike.%${safe}%,evm_wallet_normalized.ilike.%${safe}%`
      );
    }
  }

  if (opts.sort === "newest") {
    q = q.order("created_at", { ascending: false });
  } else if (opts.sort === "oldest") {
    q = q.order("created_at", { ascending: true });
  } else {
    // recently reviewed first; unreviewed (null) sink to the bottom
    q = q
      .order("reviewed_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });
  }

  const from = opts.page * opts.pageSize;
  const to = from + opts.pageSize - 1;
  q = q.range(from, to);

  const { data, count, error } = await q;
  if (error) throw error;
  return { rows: (data as Application[]) ?? [], count: count ?? 0 };
}

/** Approve / reject / reset a single application via the review RPC. */
export async function reviewApplication(
  id: string,
  status: ApplicationStatus,
  note: string | null
): Promise<RpcResult> {
  if (!isSupabaseConfigured) return { success: false, code: "not_configured" };
  const { data, error } = await supabase.rpc("review_gtd_application", {
    p_application_id: id,
    p_status: status,
    p_admin_note: note,
  });
  if (error) return { success: false, code: "review_failed" };
  return (data as RpcResult) ?? { success: false, code: "review_failed" };
}

/** Read the two site-settings booleans (admin uses the same public getter). */
export async function fetchSiteSettings(): Promise<PublicSiteSettings | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await supabase.rpc("get_public_site_settings");
  if (error || !data) return null;
  const d = data as PublicSiteSettings;
  return {
    applications_open: Boolean(d.applications_open),
    wallet_checker_enabled: Boolean(d.wallet_checker_enabled),
  };
}

export async function updateSiteSettings(
  applicationsOpen: boolean,
  walletCheckerEnabled: boolean
): Promise<RpcResult> {
  if (!isSupabaseConfigured) return { success: false, code: "not_configured" };
  const { data, error } = await supabase.rpc("update_site_settings", {
    p_applications_open: applicationsOpen,
    p_wallet_checker_enabled: walletCheckerEnabled,
  });
  if (error) return { success: false, code: "settings_update_failed" };
  return (data as RpcResult) ?? { success: false, code: "settings_update_failed" };
}

/**
 * Fetch every approved application, paging through in chunks so the export is
 * never capped at 1000 rows.
 */
export async function fetchAllApproved(): Promise<Application[]> {
  const chunk = 1000;
  const all: Application[] = [];
  let page = 0;
  // Hard ceiling to avoid an accidental infinite loop.
  for (let guard = 0; guard < 1000; guard++) {
    const from = page * chunk;
    const to = from + chunk - 1;
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .eq("status", "approved")
      .order("reviewed_at", { ascending: false, nullsFirst: false })
      .range(from, to);
    if (error) throw error;
    const rows = (data as Application[]) ?? [];
    all.push(...rows);
    if (rows.length < chunk) break;
    page += 1;
  }
  return all;
}

/**
 * Fetch EVERY application regardless of status (pending / approved / rejected),
 * paging through in chunks so the export is never capped at 1000 rows. Read-only
 * and gated by the same admin SELECT RLS policy as the rest of the panel — no
 * status filter is applied, so the full dataset is returned. Ordered oldest
 * first for a stable, one-row-per-application export.
 */
export async function fetchAllApplications(): Promise<Application[]> {
  const chunk = 1000;
  const all: Application[] = [];
  let page = 0;
  // Hard ceiling to avoid an accidental infinite loop.
  for (let guard = 0; guard < 1000; guard++) {
    const from = page * chunk;
    const to = from + chunk - 1;
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .order("created_at", { ascending: true })
      .range(from, to);
    if (error) throw error;
    const rows = (data as Application[]) ?? [];
    all.push(...rows);
    if (rows.length < chunk) break;
    page += 1;
  }
  return all;
}
