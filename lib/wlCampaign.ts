/**
 * NEW WL Campaign ("Next Chapter") — shared types, validation, RPC wrappers
 * and admin data helpers.
 *
 * This campaign is completely separate from the original GTD WL system
 * (lib/gtd.ts + public.applications). It has its own table
 * (public.wl_campaign_applications) and its own open/closed flag
 * (site_settings.wl_campaign_open). CSV helpers are re-exported from lib/gtd
 * so there is a single implementation.
 */
import { supabase, isSupabaseConfigured } from "./supabase";

export { csvCell, toCsv, downloadCsv, shortWallet, formatDateTime } from "./gtd";

// Pure validation/normalization (shared with the SQL RPC + unit tests).
export {
  EVM_RE,
  cleanHandle,
  isValidWallet,
  isValidXHandle,
  isValidDiscord,
  normalizeSource,
} from "./wlCampaignValidation";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

export type CampaignStatus = "pending" | "approved" | "rejected";

export type CampaignApplication = {
  id: string;
  evm_wallet: string;
  evm_wallet_normalized: string;
  x_username: string;
  x_username_normalized: string;
  discord_username: string;
  discord_username_normalized: string;
  source: string;
  status: CampaignStatus;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

export type CampaignSettings = {
  /** EFFECTIVE open: admin flag true AND a deadline is set AND now < deadline. */
  open: boolean;
  /** Authoritative 72h deadline as epoch ms, or null when none is active. */
  closesAtMs: number | null;
  /** Server (DB) clock at fetch time, epoch ms — used to derive a clock offset. */
  serverNowMs: number;
};

/* -------------------------------------------------------------------------- */
/*  Error-code → user-friendly message maps                                   */
/* -------------------------------------------------------------------------- */

export const CAMPAIGN_ERROR_MESSAGES: Record<string, string> = {
  campaign_closed: "WL applications are currently closed.",
  invalid_wallet: "Enter a valid EVM wallet address (0x + 40 hex characters).",
  invalid_x_username:
    "Enter a valid X username (letters, numbers, underscore).",
  invalid_discord_username: "Enter a valid Discord username.",
  duplicate_wallet: "An application already exists for this wallet.",
  duplicate_x_username: "An application already exists for this X account.",
  duplicate_discord_username:
    "An application already exists for this Discord account.",
  social_actions_required:
    "Confirm you liked, reposted and commented on our latest X post first.",
  rate_limited: "Too many attempts. Please wait a moment and try again.",
  network_error: "Network problem. Please check your connection and try again.",
  unknown_error: "Something went wrong. Please try again.",
};

export function campaignMessage(code: string | undefined | null): string {
  return (
    (code && CAMPAIGN_ERROR_MESSAGES[code]) ||
    CAMPAIGN_ERROR_MESSAGES.unknown_error
  );
}

/* -------------------------------------------------------------------------- */
/*  Public RPC wrappers                                                       */
/* -------------------------------------------------------------------------- */

type RpcResult = { success: boolean; code?: string; [k: string]: unknown };

/** Campaign open/closed state + authoritative deadline. Falls back to CLOSED. */
export async function fetchCampaignSettings(): Promise<CampaignSettings> {
  const fallback = (): CampaignSettings => ({
    open: false,
    closesAtMs: null,
    serverNowMs: Date.now(),
  });
  if (!isSupabaseConfigured) return fallback();
  const { data, error } = await supabase.rpc("get_wl_campaign_settings");
  if (error || !data) return fallback();
  const d = data as {
    wl_campaign_open?: boolean;
    wl_campaign_closes_at?: string | null;
    server_now?: string | null;
  };
  const closes = d.wl_campaign_closes_at ? Date.parse(d.wl_campaign_closes_at) : NaN;
  const now = d.server_now ? Date.parse(d.server_now) : NaN;
  return {
    open: Boolean(d.wl_campaign_open),
    closesAtMs: Number.isFinite(closes) ? closes : null,
    serverNowMs: Number.isFinite(now) ? now : Date.now(),
  };
}

/**
 * Submit a campaign application through the server-side API route
 * (app/api/wl-campaign/apply). The browser NO LONGER calls the
 * `submit_wl_campaign_application` RPC directly — that RPC is revoked from
 * anon/authenticated so the IP rate limit in the route cannot be bypassed. The
 * route validates, rate-limits and forwards to the protected RPC server-side,
 * then returns the same { success, code } envelope this used to get from the RPC.
 */
export async function submitCampaignApplication(input: {
  wallet: string;
  xUsername: string;
  discordUsername: string;
  source: string;
  /** Self-confirmed community actions (no HC, no X-API verification). All three
   *  must be true or the API rejects with code "social_actions_required". */
  liked: boolean;
  reposted: boolean;
  commented: boolean;
}): Promise<RpcResult> {
  try {
    const res = await fetch("/api/wl-campaign/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        evm_wallet: input.wallet,
        x_username: input.xUsername,
        discord_username: input.discordUsername,
        source: input.source,
        liked: input.liked,
        reposted: input.reposted,
        commented: input.commented,
      }),
    });
    const data = (await res.json().catch(() => null)) as RpcResult | null;
    if (data && typeof data.success === "boolean") return data;
    return { success: false, code: "network_error" };
  } catch {
    return { success: false, code: "network_error" };
  }
}

/* -------------------------------------------------------------------------- */
/*  Admin data helpers (gated by the admin SELECT RLS policy + admin RPCs)     */
/* -------------------------------------------------------------------------- */

export type CampaignStatusFilter = "all" | CampaignStatus;
export type CampaignSortKey = "newest" | "oldest" | "reviewed";

export type CampaignStats = {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
};

export async function fetchCampaignStats(): Promise<CampaignStats> {
  const base = () =>
    supabase
      .from("wl_campaign_applications")
      .select("id", { count: "exact", head: true });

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

export type CampaignListOptions = {
  status: CampaignStatusFilter;
  source: string; // "all" or a specific source slug
  search: string;
  sort: CampaignSortKey;
  page: number; // 0-based
  pageSize: number;
};

export type CampaignListResult = {
  rows: CampaignApplication[];
  count: number;
};

export async function fetchCampaignApplications(
  opts: CampaignListOptions
): Promise<CampaignListResult> {
  let q = supabase
    .from("wl_campaign_applications")
    .select("*", { count: "exact" });

  if (opts.status !== "all") q = q.eq("status", opts.status);
  if (opts.source && opts.source !== "all") q = q.eq("source", opts.source);

  const term = opts.search.trim().replace(/^@+/, "").toLowerCase();
  if (term) {
    const safe = term.replace(/[^a-z0-9_]/g, "").slice(0, 64);
    if (safe) {
      q = q.or(
        `x_username_normalized.ilike.%${safe}%,evm_wallet_normalized.ilike.%${safe}%,discord_username_normalized.ilike.%${safe}%`
      );
    }
  }

  if (opts.sort === "newest") {
    q = q.order("created_at", { ascending: false });
  } else if (opts.sort === "oldest") {
    q = q.order("created_at", { ascending: true });
  } else {
    q = q
      .order("reviewed_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });
  }

  const from = opts.page * opts.pageSize;
  const to = from + opts.pageSize - 1;
  q = q.range(from, to);

  const { data, count, error } = await q;
  if (error) throw error;
  return { rows: (data as CampaignApplication[]) ?? [], count: count ?? 0 };
}

/** Distinct source slugs present in the campaign, for the admin filter. */
export async function fetchCampaignSources(): Promise<
  { source: string; count: number }[]
> {
  const all = await fetchAllCampaignApplications();
  const counts = new Map<string, number>();
  for (const a of all) counts.set(a.source, (counts.get(a.source) ?? 0) + 1);
  return [...counts.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

/** Fetch every campaign application, paging in chunks (never capped at 1000). */
export async function fetchAllCampaignApplications(): Promise<
  CampaignApplication[]
> {
  const chunk = 1000;
  const all: CampaignApplication[] = [];
  let page = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const from = page * chunk;
    const to = from + chunk - 1;
    const { data, error } = await supabase
      .from("wl_campaign_applications")
      .select("*")
      .order("created_at", { ascending: true })
      .range(from, to);
    if (error) throw error;
    const rows = (data as CampaignApplication[]) ?? [];
    all.push(...rows);
    if (rows.length < chunk) break;
    page += 1;
  }
  return all;
}

export async function reviewCampaignApplication(
  id: string,
  status: CampaignStatus,
  note: string | null
): Promise<RpcResult> {
  if (!isSupabaseConfigured) return { success: false, code: "not_configured" };
  const { data, error } = await supabase.rpc("review_wl_campaign_application", {
    p_application_id: id,
    p_status: status,
    p_admin_note: note,
  });
  if (error) return { success: false, code: "review_failed" };
  return (data as RpcResult) ?? { success: false, code: "review_failed" };
}

/**
 * Bulk approve/reject/reset. The DB caps the batch (≤1000) and is the final
 * authority; this wrapper just forwards the selected ids.
 */
export async function reviewCampaignApplicationsBulk(
  ids: string[],
  status: CampaignStatus,
  note: string | null
): Promise<RpcResult> {
  if (!isSupabaseConfigured) return { success: false, code: "not_configured" };
  if (ids.length === 0) return { success: false, code: "no_ids" };
  const { data, error } = await supabase.rpc(
    "review_wl_campaign_applications_bulk",
    { p_application_ids: ids, p_status: status, p_admin_note: note }
  );
  if (error) return { success: false, code: "review_failed" };
  return (data as RpcResult) ?? { success: false, code: "review_failed" };
}

export async function setCampaignOpen(open: boolean): Promise<RpcResult> {
  if (!isSupabaseConfigured) return { success: false, code: "not_configured" };
  const { data, error } = await supabase.rpc("set_wl_campaign_open", {
    p_open: open,
  });
  if (error) return { success: false, code: "settings_update_failed" };
  return (data as RpcResult) ?? { success: false, code: "settings_update_failed" };
}
