/**
 * Server-only Supabase client using the SERVICE ROLE key. NEVER import this in
 * client code — `server-only` makes that a build error. The service role
 * bypasses RLS, so it is the ONLY thing allowed to touch the HC Points ledger,
 * and it must never reach the browser bundle.
 *
 * Requires (server-only env, do not prefix with NEXT_PUBLIC):
 *   NEXT_PUBLIC_SUPABASE_URL      (already present — the project URL)
 *   SUPABASE_SERVICE_ROLE_KEY     (secret — add to .env.local / Vercel)
 */
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/** True only when the trusted server layer is fully configured. */
export const isAdminConfigured = Boolean(url && serviceKey);

let _admin: SupabaseClient | null = null;

/** Get the service-role client, or throw if the server env is missing. */
export function supabaseAdmin(): SupabaseClient {
  if (!url || !serviceKey) {
    throw new Error(
      "Trusted server not configured: set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
    );
  }
  if (!_admin) {
    _admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return _admin;
}
