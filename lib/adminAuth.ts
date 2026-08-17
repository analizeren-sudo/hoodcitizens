/**
 * Server-only admin authorization for the new ecosystem-monitoring API.
 *
 * The admin panel authenticates with Supabase Auth (email+password) and holds a
 * JWT. Monitoring endpoints read HC tables via the service role (RLS denies the
 * anon client), so the browser passes its Supabase access token as a Bearer and
 * this helper verifies (a) the token resolves to a user and (b) that user is in
 * admin_users — the SAME authority the GTD admin panel already uses.
 */
import "server-only";
import type { NextRequest } from "next/server";
import { supabaseAdmin } from "./supabaseAdmin";

/** Returns the admin user id when the request carries a valid admin bearer token, else null. */
export async function requireAdmin(req: NextRequest): Promise<string | null> {
  const authz = req.headers.get("authorization") ?? "";
  const m = authz.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const token = m[1]!.trim();
  if (!token) return null;

  const sb = supabaseAdmin();
  const { data: userData, error } = await sb.auth.getUser(token);
  if (error || !userData?.user) return null;

  const { data: admin } = await sb
    .from("admin_users")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  return admin ? userData.user.id : null;
}
