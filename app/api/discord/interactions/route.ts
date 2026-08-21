/**
 * Discord HTTP Interactions endpoint — the single URL Discord POSTs every button
 * click / modal submit to (set as the app's "Interactions Endpoint URL" in the
 * Developer Portal). It powers TWO independent features:
 *
 *   1. #verify  — a self-hosted CAPTCHA that grants the `Verified` role.
 *   2. #support — an "Open Ticket" launcher that creates a private ticket thread,
 *                 each with a "Close Ticket" button.
 *
 * This is entirely separate from the Citizens Hub wallet → Citizen/Genesis role
 * sync (that flow is untouched). Verification here grants ONLY `Verified` and
 * never any NFT-ownership role.
 *
 * Security: every request is Ed25519-verified against DISCORD_PUBLIC_KEY BEFORE
 * any work — an unsigned/forged request is a hard 401. Responses are ephemeral to
 * keep channels clean. All state lives in the database, so the endpoint is
 * stateless and survives restarts/redeploys.
 */
import { NextResponse, after, type NextRequest } from "next/server";
import {
  InteractionType,
  InteractionResponseType,
  MessageFlags,
  ComponentType,
  TextInputStyle,
  verifyInteractionSignature,
  parseCustomId,
  CustomId,
  ephemeral,
  pong,
} from "@/lib/discordInteractions";
import {
  startChallenge,
  verifySubmission,
  formatCodeForDisplay,
  CODE_LENGTH,
} from "@/lib/discordVerify";
import { addVerifiedRole, verifiedRoleId, isInteractionBotConfigured } from "@/lib/discordBot";
import { openTicket, closeTicket, finalizeClosedTicket } from "@/lib/discordTickets";

export const runtime = "nodejs"; // node:crypto Ed25519 verification
export const dynamic = "force-dynamic";

/** Staff roles allowed to close any ticket (comma-separated role ids in env). */
function staffRoleIds(): Set<string> {
  return new Set(
    (process.env.DISCORD_STAFF_ROLE_IDS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

type Interaction = {
  type: number;
  data?: {
    custom_id?: string;
    components?: { components?: { custom_id?: string; value?: string }[] }[];
  };
  member?: { roles?: string[]; user?: { id?: string; username?: string } };
  user?: { id?: string; username?: string };
};

function actorId(i: Interaction): string | null {
  return i.member?.user?.id ?? i.user?.id ?? null;
}
function actorUsername(i: Interaction): string | null {
  return i.member?.user?.username ?? i.user?.username ?? null;
}
function actorRoles(i: Interaction): string[] {
  return i.member?.roles ?? [];
}

export async function POST(req: NextRequest) {
  // 1. Verify the signature against the RAW body (never a re-serialized object).
  const raw = await req.text();
  const ok = verifyInteractionSignature(
    raw,
    req.headers.get("x-signature-ed25519"),
    req.headers.get("x-signature-timestamp"),
    process.env.DISCORD_PUBLIC_KEY
  );
  if (!ok) return new NextResponse("invalid request signature", { status: 401 });

  let interaction: Interaction;
  try {
    interaction = JSON.parse(raw) as Interaction;
  } catch {
    return new NextResponse("bad request", { status: 400 });
  }

  // 2. Mandatory PING → PONG handshake (Discord's endpoint validation).
  if (interaction.type === InteractionType.PING) return NextResponse.json(pong());

  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    return NextResponse.json(await handleComponent(interaction));
  }
  if (interaction.type === InteractionType.MODAL_SUBMIT) {
    return NextResponse.json(await handleModal(interaction));
  }

  // Anything else: acknowledge harmlessly.
  return NextResponse.json(ephemeral("Unsupported interaction."));
}

/** Button clicks: Verify, Open Ticket, Close Ticket. */
async function handleComponent(i: Interaction) {
  const { action, arg } = parseCustomId(i.data?.custom_id ?? "");
  const userId = actorId(i);
  if (!userId) return ephemeral("Could not identify your account. Please try again.");

  if (action === CustomId.VERIFY) {
    if (!isInteractionBotConfigured) return ephemeral("Verification is not available right now.");
    // Already verified? member.roles is authoritative and needs no extra call.
    if (actorRoles(i).includes(verifiedRoleId())) {
      return ephemeral("You are already verified. Welcome to the Hood.");
    }
    const started = await startChallenge(userId);
    if (!started.ok) {
      if (started.reason === "rate_limited") {
        return ephemeral(
          `Too many attempts. Please wait about ${Math.ceil((started.retryAfterSec ?? 60) / 60)} minute(s) and try again.`
        );
      }
      return ephemeral("Verification is not available right now.");
    }
    // Show the code inside the modal the user must type it back into.
    return {
      type: InteractionResponseType.MODAL,
      data: {
        custom_id: CustomId.CAPTCHA_MODAL,
        title: "Hood Citizens Verification",
        components: [
          {
            type: ComponentType.ACTION_ROW,
            components: [
              {
                type: ComponentType.TEXT_INPUT,
                custom_id: CustomId.CAPTCHA_INPUT,
                style: TextInputStyle.SHORT,
                label: `Type this code: ${formatCodeForDisplay(started.code)}`,
                min_length: CODE_LENGTH,
                max_length: CODE_LENGTH + 6,
                required: true,
                placeholder: "Enter the code shown above",
              },
            ],
          },
        ],
      },
    };
  }

  if (action === CustomId.TICKET_OPEN) {
    const res = await openTicket(userId, actorUsername(i));
    if (res.status === "created") {
      return ephemeral(`Your support ticket has been created: <#${res.threadId}>`);
    }
    if (res.status === "exists") {
      return ephemeral(
        res.threadId
          ? `You already have an open ticket: <#${res.threadId}>. Please use it, or close it before opening another.`
          : "You already have an open ticket. Please use it before opening another."
      );
    }
    if (res.status === "unconfigured") return ephemeral("Support tickets are not available right now.");
    return ephemeral("Could not open a ticket. Please try again shortly.");
  }

  if (action === CustomId.TICKET_CLOSE) {
    const ticketId = Number(arg);
    if (!Number.isInteger(ticketId)) return ephemeral("Invalid ticket.");
    const isStaff = actorRoles(i).some((r) => staffRoleIds().has(r));
    const res = await closeTicket(ticketId, userId, isStaff);
    switch (res.status) {
      case "closed":
        // Delete the thread a few seconds AFTER we ACK this interaction, so the
        // user sees the closing notice and Discord's 3s deadline is never missed.
        if (res.threadId) {
          const threadId = res.threadId;
          after(() => finalizeClosedTicket(threadId));
        }
        return ephemeral("Ticket closed. This ticket will be deleted shortly.");
      case "forbidden":
        return ephemeral("Only the ticket owner or a team member can close this ticket.");
      case "already_closed":
        return ephemeral("This ticket is already closed.");
      case "not_found":
        return ephemeral("This ticket no longer exists.");
      default:
        return ephemeral("Support tickets are not available right now.");
    }
  }

  return ephemeral("Unknown action.");
}

/** Modal submits: the CAPTCHA answer. */
async function handleModal(i: Interaction) {
  const { action } = parseCustomId(i.data?.custom_id ?? "");
  const userId = actorId(i);
  if (!userId) return ephemeral("Could not identify your account. Please try again.");

  if (action === CustomId.CAPTCHA_MODAL) {
    const input =
      i.data?.components
        ?.flatMap((row) => row.components ?? [])
        .find((c) => c.custom_id === CustomId.CAPTCHA_INPUT)?.value ?? "";

    const result = await verifySubmission(userId, input);
    if (result === "success") {
      const granted = await addVerifiedRole(userId);
      return granted
        ? ephemeral("Verified. Welcome to Hood Citizens — the community channels are now unlocked.")
        : ephemeral("You solved the challenge, but the role could not be assigned. Please try again shortly.");
    }
    if (result === "incorrect") {
      return ephemeral("That code was incorrect. Press **Verify** in #verify to get a new code and try again.");
    }
    if (result === "expired") {
      return ephemeral("That code expired. Press **Verify** in #verify to get a new one.");
    }
    return ephemeral("Verification is not available right now.");
  }

  return ephemeral("Unknown submission.");
}
