/**
 * HOOD MARKETS — server-only admin PREVIEW authorization.
 *
 * This creates NO new admin identity. It reuses the EXISTING production admin
 * authorization verbatim: `requireAdmin` (lib/adminAuth) verifies the request's
 * Supabase access-token bearer against the `admin_users` table — the same
 * authority the GTD admin panel and the ecosystem monitor already use. The
 * Markets client attaches that bearer exactly like components/admin/EcosystemMonitor
 * does (supabase.auth.getSession().access_token).
 *
 * Therefore the pre-launch Markets preview is granted to whoever the existing
 * system already recognizes as a Hood Citizens admin (an `admin_users` row keyed
 * by an immutable Supabase Auth user id) — no allowlist, no username check, no
 * second admin system. An account that is not in `admin_users` (e.g. RickLFG)
 * gets nothing. The admin identifier and check are server-side only.
 *
 * The SIWE session wallet is resolved separately (for the admin's own portfolio /
 * test entries); admin status does NOT depend on which wallet is connected.
 */
import "server-only";
import type { NextRequest } from "next/server";
import { getSessionWallet } from "./hcAuth";
import { requireAdmin } from "./adminAuth";

export type AdminPreview = {
  /** The authenticated SIWE session wallet, or null. */
  wallet: string | null;
  /** True when the request carries a valid existing-admin bearer. */
  isAdmin: boolean;
};

/**
 * Resolve whether the CURRENT request is an authorized Hood Citizens admin, using
 * the existing admin authorization. Reads the SIWE session wallet (for the
 * admin's own portfolio) independently of admin status. Server-side only; the
 * client only ever receives the boolean.
 */
export async function resolveAdminPreview(req: NextRequest): Promise<AdminPreview> {
  const [wallet, adminId] = await Promise.all([getSessionWallet(req), requireAdmin(req)]);
  return { wallet, isAdmin: adminId != null };
}
