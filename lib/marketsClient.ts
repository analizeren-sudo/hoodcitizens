/**
 * Typed client wrappers for the Hood Markets API. Presentation only — every
 * value is (re)computed and authorized by the trusted server (lib/markets.ts).
 */
import { supabase, isSupabaseConfigured } from "./supabase";
import type {
  AccessView,
  CompetitionView,
  MyPortfolio,
  LeaderboardView,
} from "./marketsTypes";

export class MarketsError extends Error {
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = "MarketsError";
    this.status = status;
  }
}

export type MarketState = {
  access: AccessView;
  teaser?: boolean;
  competition?: CompetitionView | null;
  myPortfolio?: MyPortfolio | null;
};

/**
 * The existing Hood Citizens admin proves identity to Markets the SAME way as the
 * admin panel: by attaching their Supabase access token as a Bearer. Normal
 * visitors have no admin session, so no header is sent and they get public
 * behavior. Server-side `requireAdmin` decides — the token alone grants nothing
 * unless it maps to an `admin_users` row.
 */
async function adminAuthHeader(): Promise<Record<string, string>> {
  if (!isSupabaseConfigured) return {};
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return token ? { authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function getJson<T>(url: string): Promise<T> {
  const headers = { accept: "application/json", ...(await adminAuthHeader()) };
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new MarketsError(err.error ?? "request_failed", res.status);
  }
  return res.json() as Promise<T>;
}

export async function fetchMarketState(): Promise<MarketState> {
  return getJson<MarketState>("/api/markets/state");
}

export async function fetchLeaderboard(): Promise<LeaderboardView> {
  return getJson<LeaderboardView>("/api/markets/leaderboard");
}

export type EnterResponse = {
  ok: true;
  portfolioId: string;
  isAdminTest: boolean;
  spendableMicro: string | null;
};

export async function enterPortfolio(assets: string[], conviction: string): Promise<EnterResponse> {
  const res = await fetch("/api/markets/enter", {
    method: "POST",
    headers: { "content-type": "application/json", ...(await adminAuthHeader()) },
    body: JSON.stringify({ assets, conviction }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new MarketsError(err.error ?? "enter_failed", res.status);
  }
  return res.json() as Promise<EnterResponse>;
}
