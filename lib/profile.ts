/**
 * Server-only wallet-centric profile operations. Profile identity IS the
 * authenticated SIWE wallet (lib/hcAuth). Email is optional + unverified and is
 * never used for auth. X linkage goes through hc_link_x (one X per wallet).
 */
import "server-only";
import { getAddress } from "viem";
import { supabaseAdmin } from "./supabaseAdmin";

export type ProfileRow = {
  wallet: string;
  x_user_id: string | null;
  x_username: string | null;
  x_avatar_url: string | null;
  x_linked_at: string | null;
  email: string | null;
  email_verified: boolean;
};

export async function getProfile(walletInput: string): Promise<ProfileRow | null> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data } = await supabaseAdmin()
    .from("hc_profiles")
    .select("wallet, x_user_id, x_username, x_avatar_url, x_linked_at, email, email_verified")
    .eq("wallet", wallet)
    .maybeSingle();
  return (data as ProfileRow | null) ?? null;
}

export async function ensureProfile(walletInput: string): Promise<void> {
  const wallet = getAddress(walletInput).toLowerCase();
  await supabaseAdmin().rpc("hc_ensure_profile", { p_wallet: wallet, p_now: new Date().toISOString() });
}

/** RFC-lite email validation mirrored from the SQL check. */
export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  if (e === "") return ""; // empty clears the email
  if (e.length > 254) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return null;
  return e;
}

export type SetEmailResult = { ok: true; email: string | null } | { ok: false; code: string };

export async function setEmail(walletInput: string, rawEmail: string): Promise<SetEmailResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  const norm = normalizeEmail(rawEmail);
  if (norm === null) return { ok: false, code: "invalid_email" };
  const { data, error } = await supabaseAdmin().rpc("hc_set_email", {
    p_wallet: wallet,
    p_email: norm === "" ? null : norm,
    p_now: new Date().toISOString(),
  });
  if (error) return { ok: false, code: "email_update_failed" };
  const res = data as { success: boolean; code?: string };
  if (!res?.success) return { ok: false, code: res?.code ?? "email_update_failed" };
  return { ok: true, email: norm === "" ? null : norm };
}

export type LinkXResult = { ok: true } | { ok: false; code: string };

export async function linkX(
  walletInput: string,
  x: { id: string; username: string | null; avatarUrl: string | null }
): Promise<LinkXResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data, error } = await supabaseAdmin().rpc("hc_link_x", {
    p_wallet: wallet,
    p_x_user_id: x.id,
    p_x_username: x.username,
    p_x_avatar_url: x.avatarUrl,
    p_now: new Date().toISOString(),
  });
  if (error) return { ok: false, code: "link_failed" };
  const res = data as { success: boolean; code?: string };
  if (!res?.success) return { ok: false, code: res?.code ?? "link_failed" };
  return { ok: true };
}

export async function unlinkX(walletInput: string): Promise<void> {
  const wallet = getAddress(walletInput).toLowerCase();
  await supabaseAdmin().rpc("hc_unlink_x", { p_wallet: wallet, p_now: new Date().toISOString() });
}

/** Admin monitoring aggregates. */
export async function profileStats(): Promise<{ total: number; xConnected: number; withEmail: number }> {
  const sb = supabaseAdmin();
  const [total, x, email] = await Promise.all([
    sb.from("hc_profiles").select("wallet", { count: "exact", head: true }),
    sb.from("hc_profiles").select("wallet", { count: "exact", head: true }).not("x_user_id", "is", null),
    sb.from("hc_profiles").select("wallet", { count: "exact", head: true }).not("email", "is", null),
  ]);
  return { total: total.count ?? 0, xConnected: x.count ?? 0, withEmail: email.count ?? 0 };
}
