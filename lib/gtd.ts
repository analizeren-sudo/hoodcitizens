/**
 * Shared GTD WL types, validation, error mapping and CSV helpers.
 * Used by the public form, the wallet checker and the admin panel.
 */
import { supabase, isSupabaseConfigured } from "./supabase";
import { TARGET_POST_ID } from "./links";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

export type ApplicationStatus = "pending" | "approved" | "rejected";

/** Self-reported community-task completion claims (verified manually). */
export type TaskClaims = Record<string, boolean>;

export type Application = {
  id: string;
  x_username: string;
  x_username_normalized: string;
  evm_wallet: string;
  evm_wallet_normalized: string;
  tweet_url: string | null;
  comment_url: string | null;
  status: ApplicationStatus;
  admin_note: string | null;
  // Community-task snapshot captured at submission (added 2026-07-14).
  task_claims: TaskClaims | null;
  task_version: string | null;
  active_task_count: number | null;
  completed_task_count: number | null;
  // Per-task completion booleans (added by the target-post migration). Optional
  // so the admin panel still compiles against pre-migration rows.
  follow_completed?: boolean | null;
  like_completed?: boolean | null;
  repost_completed?: boolean | null;
  comment_completed?: boolean | null;
  post_completed?: boolean | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

export type PublicSiteSettings = {
  applications_open: boolean;
  wallet_checker_enabled: boolean;
};

/* -------------------------------------------------------------------------- */
/*  Client-side validation (mirrors the SQL RPC rules)                        */
/* -------------------------------------------------------------------------- */

export const EVM_RE = /^0x[a-fA-F0-9]{40}$/;
export const X_STATUS_RE =
  /^https?:\/\/(www\.)?(x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d+/i;

/** Strip whitespace + optional leading @, keeping a clean handle. */
export function cleanHandle(raw: string): string {
  return raw.replace(/\s+/g, "").replace(/^@+/, "");
}

export function isValidHandle(raw: string): boolean {
  return /^[A-Za-z0-9_]{1,15}$/.test(cleanHandle(raw));
}

export function isValidWallet(raw: string): boolean {
  return EVM_RE.test(raw.trim());
}

/* -------------------------------------------------------------------------- */
/*  X status-link normalization + validation                                  */
/*  Shared by the form and mirrored by the SQL RPC. There is NO real X API    */
/*  check — these rules only validate link shape, not the actual activity.    */
/* -------------------------------------------------------------------------- */

/**
 * Normalize an X/Twitter status link: trim, drop query string + hash, and
 * remove a trailing slash. Two links to the same post normalize identically,
 * which is what the "post ≠ comment" and duplicate checks rely on.
 */
export function normalizeStatusUrl(raw: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const clean = trimmed.replace(/[?#].*$/, "");
  return clean.replace(/\/+$/, "");
}

/** Extract the numeric status id from an X/Twitter status link, or null. */
export function getStatusId(raw: string): string | null {
  const m = normalizeStatusUrl(raw).match(
    /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status\/(\d+)$/i
  );
  return m ? m[1] : null;
}

/**
 * A well-formed link to a single X/Twitter post (…/USERNAME/status/ID). Profile
 * links, the site root and status-less links all fail this check.
 */
export function isValidStatusUrl(raw: string): boolean {
  return getStatusId(raw) !== null;
}

/** True when the link points at the original announcement post itself. */
export function isTargetPost(raw: string): boolean {
  return getStatusId(raw) === TARGET_POST_ID;
}

/* -------------------------------------------------------------------------- */
/*  Error-code → user-friendly message maps                                   */
/* -------------------------------------------------------------------------- */

export const PUBLIC_ERROR_MESSAGES: Record<string, string> = {
  applications_closed: "GTD WL applications are currently closed.",
  invalid_username: "Enter a valid X username (letters, numbers, underscore).",
  invalid_wallet: "Enter a valid EVM wallet address (0x + 40 hex characters).",
  invalid_tweet_url: "Paste a valid X post link (…/status/…).",
  invalid_comment_url: "Paste a valid X comment link (…/status/…).",
  comment_is_original_post:
    "Please submit the link to your own comment, not the original post.",
  post_equals_comment: "Your post link and comment link must be different.",
  tasks_incomplete: "Complete all active community tasks before submitting.",
  duplicate_wallet: "An application already exists for this wallet.",
  duplicate_username: "An application already exists for this X account.",
  duplicate_social_link:
    "That X link has already been used in another application.",
  checker_not_live: "GTD WL results are not live yet.",
  network_error: "Network problem. Please check your connection and try again.",
  unknown_error: "Something went wrong. Please try again.",
};

export const ADMIN_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: "You are not authorized to perform this action.",
  session_expired: "Your session expired. Please sign in again.",
  record_not_found: "That application could not be found.",
  invalid_status: "Invalid status.",
  review_failed: "Could not update the application. Please try again.",
  settings_update_failed: "Could not update site settings. Please try again.",
  export_failed: "Could not export the data. Please try again.",
  not_configured:
    "Supabase is not configured. Set the environment variables and redeploy.",
  network_error: "Network problem. Please try again.",
  unknown_error: "Something went wrong. Please try again.",
};

export function publicMessage(code: string | undefined | null): string {
  return (
    (code && PUBLIC_ERROR_MESSAGES[code]) || PUBLIC_ERROR_MESSAGES.unknown_error
  );
}

export function adminMessage(code: string | undefined | null): string {
  return (
    (code && ADMIN_ERROR_MESSAGES[code]) || ADMIN_ERROR_MESSAGES.unknown_error
  );
}

/* -------------------------------------------------------------------------- */
/*  RPC wrappers                                                              */
/* -------------------------------------------------------------------------- */

type RpcResult = { success: boolean; code?: string; [k: string]: unknown };

/** Public site settings (booleans only). Falls back to closed on any error. */
export async function fetchPublicSiteSettings(): Promise<PublicSiteSettings> {
  if (!isSupabaseConfigured) {
    return { applications_open: false, wallet_checker_enabled: false };
  }
  const { data, error } = await supabase.rpc("get_public_site_settings");
  if (error || !data) {
    return { applications_open: false, wallet_checker_enabled: false };
  }
  const d = data as PublicSiteSettings;
  return {
    applications_open: Boolean(d.applications_open),
    wallet_checker_enabled: Boolean(d.wallet_checker_enabled),
  };
}

export async function submitApplication(input: {
  handle: string;
  wallet: string;
  tweet?: string | null;
  comment?: string | null;
  taskClaims: TaskClaims;
  taskVersion: string;
}): Promise<RpcResult> {
  if (!isSupabaseConfigured) {
    return { success: false, code: "unknown_error" };
  }
  const { data, error } = await supabase.rpc("submit_gtd_application", {
    p_x_username: input.handle,
    p_evm_wallet: input.wallet,
    p_tweet_url: input.tweet ?? null,
    p_comment_url: input.comment ?? null,
    p_task_claims: input.taskClaims,
    p_task_version: input.taskVersion,
  });
  if (error) return { success: false, code: "network_error" };
  return (data as RpcResult) ?? { success: false, code: "unknown_error" };
}

export async function checkWalletStatus(wallet: string): Promise<RpcResult> {
  if (!isSupabaseConfigured) {
    return { success: false, code: "unknown_error" };
  }
  const { data, error } = await supabase.rpc("check_gtd_wallet_status", {
    p_evm_wallet: wallet,
  });
  if (error) return { success: false, code: "network_error" };
  return (data as RpcResult) ?? { success: false, code: "unknown_error" };
}

/* -------------------------------------------------------------------------- */
/*  CSV helpers                                                               */
/* -------------------------------------------------------------------------- */

/** RFC-4180-safe CSV field escaping. */
export function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(rows: (string | number | null)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

/** Trigger a browser download of a CSV string. */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Short-form wallet for compact display (0x1234…abcd). */
export function shortWallet(wallet: string): string {
  if (wallet.length <= 12) return wallet;
  return `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
