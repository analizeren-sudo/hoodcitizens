/**
 * Support ticket system for the Discord interaction bot. A ticket is a PRIVATE
 * thread in #support that only its creator + staff (via Manage Threads) + the bot
 * can see. State lives in public.discord_tickets so it survives bot restarts, and
 * a DB partial-unique index guarantees at most one OPEN ticket per user.
 *
 * No paid ticket bot, no new infrastructure — private threads + one small table.
 */
import "server-only";
import { supabaseAdmin, isAdminConfigured } from "./supabaseAdmin";
import {
  isTicketBotConfigured,
  supportChannelId,
  createPrivateThread,
  addThreadMember,
  sendChannelMessage,
  archiveAndLockThread,
  deleteChannel,
} from "./discordBot";
import {
  ComponentType,
  ButtonStyle,
  buildCustomId,
  CustomId,
} from "./discordInteractions";
import { ticketThreadName } from "./discordTicketsCore";

export { ticketThreadName } from "./discordTicketsCore";

export type OpenTicketResult =
  | { status: "created"; threadId: string }
  | { status: "exists"; threadId: string | null }
  | { status: "unconfigured" }
  | { status: "error" };

/**
 * Open a ticket for a user. Enforces one-open-ticket-per-user (DB), creates the
 * private thread, adds the user, and posts the opening message with a Close
 * button. On any failure after the row is reserved, the row is rolled back so the
 * user is never stuck with a phantom "open" ticket.
 */
export async function openTicket(
  discordUserId: string,
  username: string | null
): Promise<OpenTicketResult> {
  if (!isAdminConfigured || !isTicketBotConfigured) return { status: "unconfigured" };
  const sb = supabaseAdmin();

  // Already has an open ticket?
  const { data: open } = await sb
    .from("discord_tickets")
    .select("thread_id")
    .eq("discord_user_id", discordUserId)
    .eq("status", "open")
    .maybeSingle();
  if (open) return { status: "exists", threadId: (open as { thread_id: string | null }).thread_id };

  // Reserve the ticket row (the partial-unique index rejects a concurrent 2nd open).
  const { data: inserted, error: insertErr } = await sb
    .from("discord_tickets")
    .insert({ discord_user_id: discordUserId, discord_username: username, status: "open" })
    .select("id")
    .single();
  if (insertErr || !inserted) {
    // Unique-violation → a concurrent request already opened one.
    const { data: race } = await sb
      .from("discord_tickets")
      .select("thread_id")
      .eq("discord_user_id", discordUserId)
      .eq("status", "open")
      .maybeSingle();
    if (race) return { status: "exists", threadId: (race as { thread_id: string | null }).thread_id };
    return { status: "error" };
  }

  const ticketId = (inserted as { id: number }).id;
  const name = ticketThreadName(username, ticketId);

  const thread = await createPrivateThread(supportChannelId(), name);
  if (!thread) {
    await sb.from("discord_tickets").delete().eq("id", ticketId); // rollback
    return { status: "error" };
  }

  await addThreadMember(thread.id, discordUserId);
  const opening = await sendChannelMessage(thread.id, {
    content: `Ticket opened by <@${discordUserId}>. A Hood Citizens team member will assist you shortly. Please describe your issue.`,
    components: [
      {
        type: ComponentType.ACTION_ROW,
        components: [
          {
            type: ComponentType.BUTTON,
            style: ButtonStyle.DANGER,
            label: "Close Ticket",
            custom_id: buildCustomId(CustomId.TICKET_CLOSE, String(ticketId)),
          },
        ],
      },
    ],
  });

  // If the opening message (which carries the Close button) could not be posted
  // — e.g. the bot lacks Send Messages in Threads — the thread is unusable. Roll
  // the ticket back so the user isn't stuck with a phantom "open" row and can
  // retry once permissions are fixed; hide the empty thread. The Discord API
  // status/code was already logged by sendChannelMessage.
  if (!opening) {
    await archiveAndLockThread(thread.id);
    await sb.from("discord_tickets").delete().eq("id", ticketId);
    return { status: "error" };
  }

  await sb.from("discord_tickets").update({ thread_id: thread.id }).eq("id", ticketId);
  return { status: "created", threadId: thread.id };
}

export type CloseTicketResult =
  | { status: "closed"; threadId: string | null }
  | { status: "not_found" }
  | { status: "already_closed" }
  | { status: "forbidden" }
  | { status: "unconfigured" };

/**
 * Close a ticket. Only the ticket creator OR a staff member (isStaff, resolved
 * from the interaction's member roles by the caller) may close it.
 *
 * The row is marked `closed` FIRST (before any Discord call), which (a) satisfies
 * "mark closed before deletion" and (b) immediately frees the one-open-ticket
 * index so the user can open a fresh ticket right away — even during the short
 * delete delay. A closing notice is then posted to the thread. The actual thread
 * DELETE is deferred (see finalizeClosedTicket) so the user briefly sees the
 * notice; the caller schedules it after responding to the interaction.
 */
export async function closeTicket(
  ticketId: number,
  closerUserId: string,
  isStaff: boolean
): Promise<CloseTicketResult> {
  if (!isAdminConfigured || !isTicketBotConfigured) return { status: "unconfigured" };
  const sb = supabaseAdmin();

  const { data } = await sb
    .from("discord_tickets")
    .select("discord_user_id, thread_id, status")
    .eq("id", ticketId)
    .maybeSingle();
  if (!data) return { status: "not_found" };
  const row = data as { discord_user_id: string; thread_id: string | null; status: string };
  if (row.status === "closed") return { status: "already_closed" };

  const isOwner = row.discord_user_id === closerUserId;
  if (!isStaff && !isOwner) return { status: "forbidden" };

  await sb
    .from("discord_tickets")
    .update({ status: "closed", closed_at: new Date().toISOString(), closed_by: closerUserId })
    .eq("id", ticketId);

  if (row.thread_id) {
    // Post the closing notice while the thread is still writable. The thread is
    // DELETED a few seconds later by finalizeClosedTicket (scheduled by the
    // route via next/server `after`, so the interaction still ACKs within 3s).
    await sendChannelMessage(row.thread_id, {
      content: `Ticket closed by <@${closerUserId}>. This ticket will be deleted shortly.`,
    });
  }
  return { status: "closed", threadId: row.thread_id };
}

/** How long the closing notice stays visible before the thread is deleted. */
const TICKET_DELETE_DELAY_MS = 4000;

/**
 * Deferred finalizer for a just-closed ticket: wait a few seconds so the closing
 * notice is seen, then PERMANENTLY DELETE the thread. If deletion fails (the
 * exact Discord status/code/message is logged by deleteChannel), fall back to
 * lock + archive so the ticket is at least inaccessible. The DB row is already
 * `closed` by closeTicket, so no path leaves it open.
 *
 * Called from the route via `after(...)` — it runs AFTER the interaction has
 * been acknowledged, so the 3–5s delay never blocks Discord's 3-second deadline.
 */
export async function finalizeClosedTicket(threadId: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, TICKET_DELETE_DELAY_MS));
  const deleted = await deleteChannel(threadId);
  if (!deleted) await archiveAndLockThread(threadId);
}
