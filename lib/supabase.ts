/**
 * Single shared Supabase browser client.
 *
 * Reads the public URL + publishable key from environment variables. Only the
 * publishable/anon key is used — never the service_role key. The client is a
 * singleton so components never call createClient repeatedly.
 *
 * If the env vars are missing the app does not crash: `isSupabaseConfigured`
 * is false and callers surface a friendly config warning. A dev-only console
 * warning is emitted to make local misconfiguration obvious.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** True only when both public env vars are present. */
export const isSupabaseConfigured = Boolean(url && key);

if (!isSupabaseConfigured && process.env.NODE_ENV !== "production") {
  // eslint-disable-next-line no-console
  console.warn(
    "[Hood Citizens] Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL " +
      "and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local (see .env.example)."
  );
}

/**
 * A harmless placeholder URL/key keeps createClient from throwing when the env
 * is empty. Callers must gate real calls behind `isSupabaseConfigured`, so the
 * placeholder client is never actually hit.
 */
export const supabase: SupabaseClient = createClient(
  url ?? "https://placeholder.supabase.co",
  key ?? "public-anon-placeholder-key",
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);
