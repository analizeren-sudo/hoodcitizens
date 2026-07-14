"use client";

import { useState } from "react";
import {
  ExternalLink,
  Loader2,
  Check,
  X as XIcon,
  RotateCcw,
  Minus,
  Info,
} from "lucide-react";
import Modal from "./Modal";
import { StatusBadge, CopyButton } from "./ui";
import { reviewApplication } from "@/lib/admin";
import {
  adminMessage,
  formatDateTime,
  type Application,
  type ApplicationStatus,
} from "@/lib/gtd";
import { EXTERNAL_LINK_PROPS } from "@/lib/links";

type Mode = "view" | "approve" | "reject";

const REJECT_REASONS = [
  "Tasks incomplete",
  "Invalid X username",
  "Invalid tweet or comment",
  "Duplicate or suspicious application",
  "Other",
];

export default function ApplicationModal({
  application,
  initialMode = "view",
  onClose,
  onReviewed,
}: {
  application: Application;
  initialMode?: Mode;
  onClose: () => void;
  onReviewed: (updated: Application, message: string) => void;
}) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [note, setNote] = useState(application.admin_note ?? "");
  const [reason, setReason] = useState<string>(REJECT_REASONS[0]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profileUrl = `https://x.com/${application.x_username_normalized}`;

  async function runReview(status: ApplicationStatus, adminNote: string | null) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const res = await reviewApplication(application.id, status, adminNote);
    setSubmitting(false);

    if (!res.success) {
      setError(adminMessage(res.code));
      return;
    }

    const updated: Application = {
      ...application,
      status: (res.status as ApplicationStatus) ?? status,
      reviewed_at: (res.reviewed_at as string | null) ?? null,
      admin_note: adminNote,
    };
    const message =
      status === "approved"
        ? "Application approved successfully."
        : status === "rejected"
          ? "Application rejected."
          : "Application reset to pending.";
    onReviewed(updated, message);
  }

  return (
    <Modal
      title={
        mode === "approve"
          ? "Approve this application?"
          : mode === "reject"
            ? "Reject this application?"
            : "Application details"
      }
      onClose={onClose}
    >
      {/* ---- APPROVE CONFIRM ------------------------------------------------ */}
      {mode === "approve" && (
        <div className="space-y-4">
          <p className="text-sm text-muted">
            This wallet will appear as approved in the public GTD WL checker.
          </p>
          <div>
            <label
              htmlFor="approve-note"
              className="mb-1.5 block text-xs font-medium uppercase tracking-widest text-muted"
            >
              Admin note (optional)
            </label>
            <textarea
              id="approve-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white placeholder:text-muted/50 outline-none transition-all focus:border-hood-green/50 focus-visible:ring-2 focus-visible:ring-hood-green/20"
              placeholder="Internal note — not shown publicly"
            />
          </div>
          {error && <ErrorLine msg={error} />}
          <div className="flex gap-3">
            <SecondaryButton onClick={() => setMode("view")} disabled={submitting}>
              Cancel
            </SecondaryButton>
            <button
              type="button"
              onClick={() => runReview("approved", note.trim() || null)}
              disabled={submitting}
              aria-busy={submitting}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-hood-green px-5 py-2.5 text-sm font-semibold uppercase tracking-wide text-black transition-colors hover:bg-[#d6ff33] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Approve Application
            </button>
          </div>
        </div>
      )}

      {/* ---- REJECT CONFIRM ------------------------------------------------- */}
      {mode === "reject" && (
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Select a reason. It is saved to the admin note (never shown publicly).
          </p>
          <div className="space-y-2">
            {REJECT_REASONS.map((r) => (
              <label
                key={r}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5 text-sm text-white transition-colors hover:border-white/20"
              >
                <input
                  type="radio"
                  name="reject-reason"
                  value={r}
                  checked={reason === r}
                  onChange={() => setReason(r)}
                  className="accent-hood-green"
                />
                {r}
              </label>
            ))}
          </div>
          <div>
            <label
              htmlFor="reject-note"
              className="mb-1.5 block text-xs font-medium uppercase tracking-widest text-muted"
            >
              Custom note (optional)
            </label>
            <textarea
              id="reject-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white placeholder:text-muted/50 outline-none transition-all focus:border-hood-green/50 focus-visible:ring-2 focus-visible:ring-hood-green/20"
              placeholder="Add extra detail…"
            />
          </div>
          {error && <ErrorLine msg={error} />}
          <div className="flex gap-3">
            <SecondaryButton onClick={() => setMode("view")} disabled={submitting}>
              Cancel
            </SecondaryButton>
            <button
              type="button"
              onClick={() => {
                const composed = [reason, note.trim()]
                  .filter(Boolean)
                  .join(" — ");
                runReview("rejected", composed || null);
              }}
              disabled={submitting}
              aria-busy={submitting}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-red-500 px-5 py-2.5 text-sm font-semibold uppercase tracking-wide text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <XIcon className="h-4 w-4" />
              )}
              Reject Application
            </button>
          </div>
        </div>
      )}

      {/* ---- DETAIL VIEW ---------------------------------------------------- */}
      {mode === "view" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <StatusBadge status={application.status} />
            <span className="text-xs text-muted">
              Submitted {formatDateTime(application.created_at)}
            </span>
          </div>

          <DetailRow label="X Username">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-white">
                @{application.x_username}
              </span>
              <a
                href={profileUrl}
                {...EXTERNAL_LINK_PROPS}
                className="inline-flex items-center gap-1 text-xs font-semibold text-hood-green hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
              >
                Open profile <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </DetailRow>

          <DetailRow label="EVM Wallet">
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-all font-mono text-xs text-white">
                {application.evm_wallet}
              </span>
              <CopyButton value={application.evm_wallet} label="Copy" />
            </div>
          </DetailRow>

          <DetailRow label="Tweet">
            {application.tweet_url ? (
              <a
                href={application.tweet_url}
                {...EXTERNAL_LINK_PROPS}
                className="inline-flex items-center gap-1 break-all text-xs font-semibold text-hood-green hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
              >
                Open tweet <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <span className="text-xs text-muted">—</span>
            )}
          </DetailRow>

          <DetailRow label="Comment">
            {application.comment_url ? (
              <a
                href={application.comment_url}
                {...EXTERNAL_LINK_PROPS}
                className="inline-flex items-center gap-1 break-all text-xs font-semibold text-hood-green hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
              >
                Open comment <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <span className="text-xs text-muted">—</span>
            )}
          </DetailRow>

          <TaskClaimsSection application={application} />

          <DetailRow label="Reviewed At">
            <span className="text-xs text-white">
              {formatDateTime(application.reviewed_at)}
            </span>
          </DetailRow>

          {application.admin_note && (
            <DetailRow label="Admin Note">
              <span className="text-sm text-white">{application.admin_note}</span>
            </DetailRow>
          )}

          {error && <ErrorLine msg={error} />}

          {/* actions */}
          <div className="flex flex-wrap gap-2 pt-2">
            {application.status !== "approved" && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNote("");
                  setMode("approve");
                }}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-hood-green px-4 py-2.5 text-sm font-semibold uppercase tracking-wide text-black transition-colors hover:bg-[#d6ff33]"
              >
                <Check className="h-4 w-4" /> Approve
              </button>
            )}
            {application.status !== "rejected" && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNote("");
                  setReason(REJECT_REASONS[0]);
                  setMode("reject");
                }}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-red-500 px-4 py-2.5 text-sm font-semibold uppercase tracking-wide text-white transition-colors hover:bg-red-400"
              >
                <XIcon className="h-4 w-4" /> Reject
              </button>
            )}
            {application.status !== "pending" && (
              <button
                type="button"
                onClick={() => runReview("pending", application.admin_note)}
                disabled={submitting}
                aria-busy={submitting}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold uppercase tracking-wide text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                Reset
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*  Task claims (self-reported — NOT real verification)                       */
/* -------------------------------------------------------------------------- */

const TASK_ROWS: { id: string; label: string; pinned: boolean }[] = [
  { id: "follow_x", label: "Follow on X", pinned: false },
  { id: "like_pinned", label: "Like pinned post", pinned: true },
  { id: "repost_pinned", label: "Repost pinned post", pinned: true },
  { id: "comment_pinned", label: "Comment on pinned post", pinned: true },
  { id: "post_about", label: "Post about Hood Citizens", pinned: false },
  { id: "submit_wallet", label: "Submit EVM wallet", pinned: false },
];

function TaskClaimsSection({ application }: { application: Application }) {
  const claims = application.task_claims;
  const active = application.active_task_count ?? 0;
  const completed = application.completed_task_count ?? 0;
  const version = application.task_version ?? "—";
  const pinnedActive = active >= 6;
  const hasData = claims != null && Object.keys(claims).length > 0;

  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-widest text-muted">
          Task Claims
        </p>
        <span className="text-[11px] text-muted">
          {completed}/{active} · {version}
        </span>
      </div>
      <p className="mb-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-300/80">
        <Info className="mt-0.5 h-3 w-3 shrink-0" />
        Task completion is self-reported. Verify X activity manually before
        approving.
      </p>

      {!hasData ? (
        <p className="text-xs text-muted">
          No task data recorded (legacy submission).
        </p>
      ) : (
        <ul className="space-y-1.5">
          {TASK_ROWS.map((row) => {
            const notActive = row.pinned && !pinnedActive;
            const claimed = claims?.[row.id] === true;
            return (
              <li
                key={row.id}
                className="flex items-center justify-between gap-3 text-xs"
              >
                <span className="text-white/90">{row.label}</span>
                {notActive ? (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Minus className="h-3 w-3" />
                    Not active at submission
                  </span>
                ) : claimed ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-hood-green">
                    <Check className="h-3 w-3" strokeWidth={3} />
                    Claimed complete
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-red-300/80">
                    <XIcon className="h-3 w-3" />
                    Not claimed
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/[0.06] pt-2 text-[11px] text-muted">
        <span>
          Active tasks at submission:{" "}
          <span className="text-white/80">{active}</span>
        </span>
        <span>
          Completed tasks at submission:{" "}
          <span className="text-white/80">{completed}</span>
        </span>
      </div>
    </div>
  );
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
      <p className="mb-1 text-[11px] font-medium uppercase tracking-widest text-muted">
        {label}
      </p>
      {children}
    </div>
  );
}

function ErrorLine({ msg }: { msg: string }) {
  return (
    <p
      role="alert"
      className="rounded-xl border border-red-500/30 bg-red-500/[0.06] px-3 py-2 text-sm text-red-300"
    >
      {msg}
    </p>
  );
}

function SecondaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="min-h-[44px] rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold uppercase tracking-wide text-white transition-colors hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}
