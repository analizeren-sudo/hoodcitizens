/**
 * Pure, unit-tested helpers for the Discord ticket system. No I/O, no secrets —
 * so it carries no `server-only` guard (mirrors lib/discordMembership.ts). The
 * DB-backed ticket orchestration lives in lib/discordTickets.ts.
 */

/**
 * Build a safe thread name. Prefers `ticket-<username>` using only lowercase
 * a-z/0-9/-, and falls back to `ticket-<id>` when the sanitized username is empty
 * (so a hostile or unusual username can never produce an unsafe channel name).
 */
export function ticketThreadName(username: string | null | undefined, ticketId: number): string {
  const clean = String(username ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return clean ? `ticket-${clean}` : `ticket-${ticketId}`;
}
