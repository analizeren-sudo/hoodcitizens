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
  discord_user_id: string | null;
  discord_username: string | null;
  discord_linked_at: string | null;
  email: string | null;
  email_verified: boolean;
  active_title: string | null;
  active_frame: string | null;
};

export async function getProfile(walletInput: string): Promise<ProfileRow | null> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data } = await supabaseAdmin()
    .from("hc_profiles")
    .select(
      "wallet, x_user_id, x_username, x_avatar_url, x_linked_at, discord_user_id, discord_username, discord_linked_at, email, email_verified, active_title, active_frame"
    )
    .eq("wallet", wallet)
    .maybeSingle();
  return (data as ProfileRow | null) ?? null;
}

/** A wallet's unlocked cosmetics, grouped by kind (predefined ids only). */
export async function getUnlocks(
  walletInput: string
): Promise<{ titles: string[]; frames: string[]; badges: string[] }> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data } = await supabaseAdmin()
    .from("hc_profile_unlocks")
    .select("unlock_type, unlock_id")
    .eq("wallet", wallet);
  const out = { titles: [] as string[], frames: [] as string[], badges: [] as string[] };
  for (const r of (data ?? []) as { unlock_type: string; unlock_id: string }[]) {
    if (r.unlock_type === "title") out.titles.push(r.unlock_id);
    else if (r.unlock_type === "frame") out.frames.push(r.unlock_id);
    else if (r.unlock_type === "badge") out.badges.push(r.unlock_id);
  }
  return out;
}

export type SetCosmeticResult = { ok: true } | { ok: false; code: string };

/**
 * Set (or clear, with id="") the active title/frame. The RPC re-validates that
 * the wallet actually unlocked the cosmetic — the client can never activate a
 * cosmetic it does not own.
 */
export async function setActiveCosmetic(
  walletInput: string,
  type: "title" | "frame",
  id: string
): Promise<SetCosmeticResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data, error } = await supabaseAdmin().rpc("hc_set_cosmetic", {
    p_wallet: wallet,
    p_type: type,
    p_id: id === "" ? null : id,
    p_now: new Date().toISOString(),
  });
  if (error) return { ok: false, code: "cosmetic_update_failed" };
  const res = data as { success: boolean; code?: string };
  if (!res?.success) return { ok: false, code: res?.code ?? "cosmetic_update_failed" };
  return { ok: true };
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

export type LinkDiscordResult = { ok: true } | { ok: false; code: string };

/**
 * Link a Discord identity to a wallet. One Discord account may belong to at most
 * one wallet — a discord_user_id already owned by a DIFFERENT wallet is rejected
 * (never silently moved). Mirrors linkX().
 */
export async function linkDiscord(
  walletInput: string,
  discord: { id: string; username: string | null }
): Promise<LinkDiscordResult> {
  const wallet = getAddress(walletInput).toLowerCase();
  const { data, error } = await supabaseAdmin().rpc("hc_link_discord", {
    p_wallet: wallet,
    p_discord_user_id: discord.id,
    p_discord_username: discord.username,
    p_now: new Date().toISOString(),
  });
  if (error) return { ok: false, code: "link_failed" };
  const res = data as { success: boolean; code?: string };
  if (!res?.success) return { ok: false, code: res?.code ?? "link_failed" };
  return { ok: true };
}

export async function unlinkDiscord(walletInput: string): Promise<void> {
  const wallet = getAddress(walletInput).toLowerCase();
  await supabaseAdmin().rpc("hc_unlink_discord", { p_wallet: wallet, p_now: new Date().toISOString() });
}

/** A wallet ↔ Discord linkage, for role reconciliation. */
export type DiscordLink = { wallet: string; discordUserId: string; discordUsername: string | null };

/**
 * Every wallet that currently has a linked Discord account. Used by the role
 * reconcile cron. Service-role read (bypasses RLS).
 */
export async function listDiscordLinks(): Promise<DiscordLink[]> {
  const { data } = await supabaseAdmin()
    .from("hc_profiles")
    .select("wallet, discord_user_id, discord_username")
    .not("discord_user_id", "is", null);
  return ((data ?? []) as { wallet: string; discord_user_id: string; discord_username: string | null }[]).map(
    (r) => ({ wallet: r.wallet, discordUserId: r.discord_user_id, discordUsername: r.discord_username })
  );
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
