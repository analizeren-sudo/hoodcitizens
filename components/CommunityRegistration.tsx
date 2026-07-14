"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import {
  Twitter,
  Heart,
  Repeat2,
  MessageCircle,
  Megaphone,
  Wallet,
  Check,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  Loader2,
  X as XIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import RevealHeading from "./ui/RevealHeading";
import Reveal from "./ui/Reveal";
import {
  getTasks,
  isTaskComplete,
  isCommentRequired,
  TASK_VERSION,
  TASK_STORAGE_KEY,
  type TaskDef,
  type TaskId,
  type TaskInputs,
} from "@/lib/tasks";
import {
  fetchPublicSiteSettings,
  submitApplication,
  publicMessage,
  normalizeStatusUrl,
  isValidStatusUrl,
  isTargetPost,
} from "@/lib/gtd";
import { scrollToSection } from "@/lib/scroll";

/* -------------------------------------------------------------------------- */
/*  Validation helpers                                                        */
/* -------------------------------------------------------------------------- */

const EVM_RE = /^0x[a-fA-F0-9]{40}$/;

/** Strip spaces + optional leading @, keep a clean handle. */
function cleanHandle(raw: string) {
  return raw.replace(/\s+/g, "").replace(/^@+/, "");
}
function isValidHandle(raw: string) {
  return /^[A-Za-z0-9_]{1,15}$/.test(cleanHandle(raw));
}

/** Per-task icon (kept out of lib/tasks so the data layer stays UI-free). */
const TASK_ICONS: Record<TaskId, typeof Twitter> = {
  follow_x: Twitter,
  like_pinned: Heart,
  repost_pinned: Repeat2,
  comment_pinned: MessageCircle,
  post_about: Megaphone,
  submit_wallet: Wallet,
};

function taskAriaLabel(t: TaskDef): string {
  if (t.kind === "profile") return "Follow Hood Citizens on X";
  if (t.kind === "share") return "Share Hood Citizens on X";
  return `Open task: ${t.title}`;
}

type Toast = { type: "success" | "error"; msg: string } | null;

export default function CommunityRegistration() {
  // Task list follows the pinned-tweet config (3 active tasks, or 6 once live).
  const tasks = useMemo(() => getTasks(), []);
  const commentRequired = useMemo(() => isCommentRequired(), []);

  // Self-reported completion claims (persisted) + which tasks were opened
  // this session (opening is what unlocks the "Mark completed" control).
  const [marks, setMarks] = useState<Partial<Record<TaskId, boolean>>>({});
  const [opened, setOpened] = useState<Partial<Record<TaskId, boolean>>>({});
  const [restored, setRestored] = useState(false);

  // Form state
  const [form, setForm] = useState({
    handle: "",
    wallet: "",
    tweet: "",
    comment: "",
  });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const [highlight, setHighlight] = useState<TaskId | null>(null);
  const highlightTimer = useRef<number | null>(null);

  // Whether the GTD WL form is accepting submissions (server-controlled).
  const [applicationsOpen, setApplicationsOpen] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    fetchPublicSiteSettings().then((s) => {
      if (active) setApplicationsOpen(s.applications_open);
    });
    return () => {
      active = false;
    };
  }, []);

  // Restore persisted completion claims once, version-gated so a task config
  // change never mis-maps old state onto new tasks.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(TASK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          version?: string;
          completed?: string[];
        };
        if (
          parsed &&
          parsed.version === TASK_VERSION &&
          Array.isArray(parsed.completed)
        ) {
          const valid = new Set(tasks.map((t) => t.id));
          const next: Partial<Record<TaskId, boolean>> = {};
          for (const id of parsed.completed) {
            if (valid.has(id as TaskId)) next[id as TaskId] = true;
          }
          setMarks(next);
          setOpened(next); // restored claims are treated as already opened
        }
      }
    } catch {
      /* corrupt storage — ignore, start fresh */
    }
    setRestored(true);
  }, [tasks]);

  // Field-level validation. Comment is only validated when it is required
  // (i.e. once the pinned launch tweet is live).
  const errors = useMemo(() => {
    const e: Record<string, string | null> = {};
    e.handle = isValidHandle(form.handle)
      ? null
      : "Enter a valid X username (letters, numbers, underscore).";
    e.wallet = EVM_RE.test(form.wallet.trim())
      ? null
      : "Enter a valid EVM address (0x + 40 hex characters).";

    // Post link: must be a well-formed …/status/… link.
    e.tweet = isValidStatusUrl(form.tweet)
      ? null
      : "Paste a valid X post link (…/status/…).";

    // Comment link: required once the announcement post is live. Must be a
    // status link, must NOT be the original post, and must differ from the
    // post link (compared on their normalized, query-stripped form).
    if (!commentRequired) {
      e.comment = null;
    } else if (!isValidStatusUrl(form.comment)) {
      e.comment = "Paste a valid X comment link (…/status/…).";
    } else if (isTargetPost(form.comment)) {
      e.comment =
        "Please submit the link to your own comment, not the original post.";
    } else {
      e.comment = null;
    }

    // Cross-field: the post link and the comment link cannot be the same post.
    const tweetNorm = normalizeStatusUrl(form.tweet).toLowerCase();
    const commentNorm = normalizeStatusUrl(form.comment).toLowerCase();
    if (
      commentRequired &&
      !e.tweet &&
      !e.comment &&
      tweetNorm &&
      tweetNorm === commentNorm
    ) {
      e.comment = "Your post link and comment link must be different.";
    }
    return e;
  }, [form, commentRequired]);

  const handleValid = !errors.handle;
  const walletValid = !errors.wallet;
  const tweetValid = !errors.tweet;
  const commentValid = !commentRequired || !errors.comment;

  const inputs: TaskInputs = useMemo(
    () => ({ marks, walletValid, tweetValid, commentValid }),
    [marks, walletValid, tweetValid, commentValid]
  );

  // Progress is computed ONLY from active (enabled) tasks — "Coming soon"
  // tasks never count toward the denominator.
  const enabledTasks = useMemo(() => tasks.filter((t) => t.enabled), [tasks]);
  const total = enabledTasks.length; // 3, or 6 once pinned tasks are live
  const completedCount = enabledTasks.filter((t) =>
    isTaskComplete(t, inputs)
  ).length;
  const allComplete = completedCount === total;
  const progress = total === 0 ? 0 : Math.round((completedCount / total) * 100);
  const anyOpened = Object.values(opened).some(Boolean);

  const canSubmit =
    applicationsOpen === true &&
    allComplete &&
    handleValid &&
    walletValid &&
    tweetValid &&
    commentValid &&
    !submitting &&
    !submitted;

  // Status label (drives the small state line under the progress bar).
  const statusLabel = submitted
    ? "Submitted · Pending Review"
    : allComplete
      ? "Ready to Submit"
      : completedCount > 0 || anyOpened
        ? "In Progress"
        : "Not Started";

  // Persist self-reported claims (never tokens/session/private data).
  useEffect(() => {
    if (!restored || submitted) return;
    try {
      const completed = Object.entries(marks)
        .filter(([, v]) => v)
        .map(([k]) => k);
      localStorage.setItem(
        TASK_STORAGE_KEY,
        JSON.stringify({
          version: TASK_VERSION,
          completed,
          ts: Date.now(),
        })
      );
    } catch {
      /* storage unavailable — non-fatal */
    }
  }, [marks, restored, submitted]);

  useEffect(() => {
    return () => {
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
    };
  }, []);

  const openTask = (t: TaskDef) => {
    if (!t.externalUrl) return; // pinned task not live yet / wallet task
    window.open(t.externalUrl, "_blank", "noopener,noreferrer");
    setOpened((o) => ({ ...o, [t.id]: true }));
  };
  const markDone = (id: TaskId) => setMarks((m) => ({ ...m, [id]: true }));
  const undo = (id: TaskId) => setMarks((m) => ({ ...m, [id]: false }));

  // Wallet task → scroll to and focus the EVM field instead of leaving the page.
  const focusWallet = () => {
    const el = document.getElementById("evm-wallet");
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    window.setTimeout(() => el.focus({ preventScroll: true }), reduce ? 0 : 320);
  };

  const setField = (k: keyof typeof form, v: string) =>
    setForm((f) => ({ ...f, [k]: v }));

  const showError = (k: string) => touched[k] && errors[k];

  const FIELD_IDS: Record<string, string> = {
    handle: "x-username",
    wallet: "evm-wallet",
    tweet: "tweet-link",
    comment: "comment-link",
  };

  /** Disabled-submit affordance: silently guide the user to what is missing. */
  const revealMissing = () => {
    // Scroll to the tasks card and briefly highlight the first incomplete task.
    scrollToSection("community-tasks");
    const firstIncomplete = enabledTasks.find(
      (t) => !isTaskComplete(t, inputs)
    );
    if (firstIncomplete) {
      setHighlight(firstIncomplete.id);
      if (highlightTimer.current) window.clearTimeout(highlightTimer.current);
      highlightTimer.current = window.setTimeout(
        () => setHighlight(null),
        1600
      );
    } else if (!handleValid) {
      setTouched((t) => ({ ...t, handle: true }));
      window.setTimeout(
        () => document.getElementById("x-username")?.focus(),
        320
      );
    }
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || submitted) return;

    if (applicationsOpen === false) {
      setToast({
        type: "error",
        msg: "GTD WL applications are currently closed.",
      });
      return;
    }

    // Task/field gate (this branch also runs the disabled-click affordance).
    if (
      !allComplete ||
      !handleValid ||
      !walletValid ||
      !tweetValid ||
      !commentValid
    ) {
      setTouched({ handle: true, wallet: true, tweet: true, comment: true });
      revealMissing();
      return;
    }

    setSubmitting(true);
    setToast(null);

    // Server re-validates these claims; the client value is never trusted.
    const claims: Record<string, boolean> = {};
    for (const t of tasks) claims[t.id] = isTaskComplete(t, inputs);

    try {
      const res = await submitApplication({
        handle: cleanHandle(form.handle),
        wallet: form.wallet.trim(),
        tweet: normalizeStatusUrl(form.tweet),
        comment: commentRequired ? normalizeStatusUrl(form.comment) : null,
        taskClaims: claims,
        taskVersion: TASK_VERSION,
      });

      if (res.success) {
        setSubmitted(true);
        try {
          localStorage.removeItem(TASK_STORAGE_KEY);
        } catch {
          /* ignore */
        }
        setToast({
          type: "success",
          msg: "Application submitted successfully. Your wallet is now pending manual review.",
        });
        return;
      }

      if (res.code === "applications_closed") setApplicationsOpen(false);
      if (res.code === "tasks_incomplete") revealMissing();
      setToast({ type: "error", msg: publicMessage(res.code) });
    } catch {
      setToast({ type: "error", msg: publicMessage("network_error") });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section id="gtd-wl" className="relative scroll-mt-28 py-10 md:py-14">
      {/* Back-compat anchor for any legacy #register link. */}
      <span id="register" aria-hidden className="sr-only" />
      <div className="pointer-events-none absolute left-1/2 top-16 h-80 w-80 -translate-x-1/2 rounded-full bg-hood-green/[0.05] blur-[120px]" />

      <div className="container-hood relative">
        {/* header */}
        <div className="mx-auto max-w-2xl text-center">
          <Reveal>
            <span className="eyebrow">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              Guaranteed Access
            </span>
          </Reveal>
          <RevealHeading
            lines={["APPLY FOR", "GTD WL"]}
            as="h2"
            accentLines={[1]}
            className="mt-4 font-display text-4xl font-bold uppercase leading-[0.95] tracking-tightest sm:text-5xl md:text-6xl"
          />
          <Reveal delay={0.12}>
            <p className="mt-5 text-lg leading-relaxed text-muted">
              Complete the community tasks and apply for a Guaranteed Whitelist
              spot.
            </p>
            <p className="mx-auto mt-4 inline-flex flex-wrap items-center justify-center gap-x-2 rounded-full border border-hood-green/20 bg-hood-green/[0.06] px-4 py-2 text-sm text-white">
              <ShieldCheck className="h-4 w-4 text-hood-green" />
              Task completion is self-reported and reviewed manually before GTD
              WL approval.
            </p>
          </Reveal>
        </div>

        {/* how it works — compact three-step process */}
        <Reveal delay={0.06}>
          <div className="mx-auto mt-8 max-w-3xl">
            <ol className="grid gap-3 sm:grid-cols-3">
              {[
                { n: "1", label: "Complete Tasks" },
                { n: "2", label: "Submit Wallet" },
                { n: "3", label: "Manual Verification" },
              ].map((s) => (
                <li
                  key={s.n}
                  className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] px-4 py-3"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-hood-green/40 bg-hood-green/10 font-display text-sm font-bold text-hood-green">
                    {s.n}
                  </span>
                  <span className="text-sm font-semibold text-white">
                    {s.label}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-center text-xs leading-relaxed text-muted">
              Submitting an application does not guarantee approval. Approved
              wallets receive guaranteed access during the GTD mint window.
            </p>
          </div>
        </Reveal>

        {/* two-column layout */}
        <div className="mt-10 grid gap-6 lg:grid-cols-2 lg:gap-8">
          {/* LEFT: tasks + progress + explanation */}
          <Reveal y={20} x={-40}>
            <div id="community-tasks" className="card-hood h-full p-6 md:p-8">
              <div className="mb-5 flex items-center justify-between gap-3">
                <h3 className="font-display text-xl font-semibold">
                  Community Tasks
                </h3>
                {submitted ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-hood-green/40 bg-hood-green/10 px-2.5 py-1 font-display text-xs font-semibold text-hood-green">
                    {total}/{total} Submitted
                  </span>
                ) : (
                  <span className="font-display text-sm font-semibold text-hood-green">
                    {completedCount}/{total}
                  </span>
                )}
              </div>

              {/* progress bar (active required tasks only) */}
              <div
                className="mb-2 h-2 overflow-hidden rounded-full bg-white/[0.06]"
                role="progressbar"
                aria-valuenow={submitted ? total : completedCount}
                aria-valuemin={0}
                aria-valuemax={total}
                aria-label="Community task progress"
              >
                <motion.div
                  className="h-full rounded-full bg-hood-green shadow-glow"
                  initial={{ width: 0 }}
                  animate={{ width: `${submitted ? 100 : progress}%` }}
                  transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                />
              </div>

              {/* status line */}
              <div
                className="mb-5 flex items-center justify-between gap-2 text-xs"
                aria-live="polite"
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      submitted || allComplete
                        ? "animate-pulse-glow bg-hood-green"
                        : "bg-white/25"
                    }`}
                  />
                  <span
                    className={
                      submitted || allComplete
                        ? "text-hood-green"
                        : "text-muted"
                    }
                  >
                    {statusLabel}
                  </span>
                </span>
                <span className="font-medium text-muted">
                  Tasks completed: {submitted ? total : completedCount}/{total}
                </span>
              </div>

              <ul className="space-y-2.5">
                {tasks.map((t) => {
                  const locked = !t.enabled;
                  const complete = isTaskComplete(t, inputs);
                  const marked = marks[t.id] === true;
                  const wasOpened = opened[t.id] === true;
                  const isWallet = t.completionType === "wallet";
                  const Icon = TASK_ICONS[t.id];
                  const isHighlighted = highlight === t.id;

                  // Proof-backed task marked but its link is not valid yet.
                  const proofPending = marked && !complete && !isWallet;

                  return (
                    <li
                      key={t.id}
                      className={`flex flex-wrap items-center gap-3 rounded-2xl border p-3 transition-colors ${
                        complete
                          ? "border-hood-green/40 bg-hood-green/[0.06]"
                          : locked
                            ? "border-white/[0.06] bg-white/[0.01] opacity-60"
                            : isHighlighted
                              ? "border-hood-green/70 bg-hood-green/[0.08] animate-pulse-glow"
                              : "border-white/[0.08] bg-white/[0.02]"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                          complete
                            ? "border-hood-green/40 bg-hood-green text-black"
                            : locked
                              ? "border-white/10 bg-white/[0.03] text-muted"
                              : "border-white/10 bg-white/[0.03] text-hood-green"
                        }`}
                      >
                        {complete ? (
                          <Check className="h-4 w-4" strokeWidth={3} />
                        ) : (
                          <Icon className="h-4 w-4" />
                        )}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-white">
                          {t.title}
                        </span>
                        {complete ? (
                          <span className="block text-[11px] font-medium uppercase tracking-wide text-hood-green/80">
                            Completed · self-reported
                          </span>
                        ) : locked ? (
                          <span className="block text-[11px] font-medium text-muted">
                            Available once the launch tweet is live
                          </span>
                        ) : proofPending ? (
                          <span className="block text-[11px] font-medium text-amber-300/90">
                            {t.completionType === "manual_tweet"
                              ? "Add a valid Tweet Link below to complete"
                              : "Add a valid Comment Link below to complete"}
                          </span>
                        ) : isWallet ? (
                          <span className="block text-[11px] font-medium text-muted">
                            Add your wallet in the form
                          </span>
                        ) : null}
                      </span>

                      {/* Controls: opening is separate from completing. */}
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                        {locked ? (
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            className="cursor-not-allowed rounded-full border border-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted/70"
                          >
                            Coming soon
                          </button>
                        ) : isWallet ? (
                          complete ? (
                            <CompletedTag />
                          ) : (
                            <button
                              type="button"
                              onClick={focusWallet}
                              aria-label="Go to the EVM wallet field"
                              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                            >
                              Add wallet
                            </button>
                          )
                        ) : (
                          <>
                            {/* Open task — never marks completion by itself */}
                            <button
                              type="button"
                              onClick={() => openTask(t)}
                              aria-label={taskAriaLabel(t)}
                              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                            >
                              {wasOpened ? "Open again" : "Open task"}
                              <ExternalLink className="h-3 w-3" />
                            </button>

                            {/* Separate completion control: a confirm
                                checkbox that only unlocks after the task link
                                has been opened. Clicking the link never marks
                                the task by itself. */}
                            <TaskCheckbox
                              checked={marked}
                              disabled={!wasOpened}
                              complete={complete}
                              onChange={(v) =>
                                v ? markDone(t.id) : undo(t.id)
                              }
                            />
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              <p className="mt-6 text-xs leading-relaxed text-muted">
                Task completion is self-reported and reviewed manually before GTD
                WL approval.
              </p>
            </div>
          </Reveal>

          {/* RIGHT: registration form */}
          <Reveal y={20} x={40} delay={0.08}>
            <div className="card-hood relative h-full overflow-hidden p-6 md:p-8">
              <div
                className="pointer-events-none absolute -bottom-12 -right-12 z-0 hidden h-56 w-56 opacity-[0.06] [mask-image:radial-gradient(circle_at_70%_70%,black,transparent_70%)] md:block"
                aria-hidden
              >
                <Image
                  src="/images/citizens/citizen-02.png"
                  alt=""
                  width={1254}
                  height={1254}
                  loading="lazy"
                  className="h-full w-full object-contain"
                />
              </div>

              <div className="relative z-10">
                <div className="mb-6 flex items-center justify-between gap-3">
                  <h3 className="font-display text-xl font-semibold">
                    GTD WL Application
                  </h3>
                  <span className="text-xs uppercase tracking-widest text-muted">
                    GTD WL Submission
                  </span>
                </div>

                {submitted ? (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="flex flex-col items-center gap-4 py-14 text-center"
                  >
                    <span className="flex h-16 w-16 items-center justify-center rounded-full bg-hood-green text-black shadow-glow">
                      <Check className="h-8 w-8" strokeWidth={3} />
                    </span>
                    <div>
                      <p className="font-display text-xl font-semibold">
                        Application submitted.
                      </p>
                      <p className="mt-1 text-sm text-muted">
                        Your tasks and wallet are now pending manual
                        verification.
                      </p>
                      <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-hood-green/40 bg-hood-green/10 px-3 py-1 text-xs font-semibold text-hood-green">
                        <span className="h-1.5 w-1.5 animate-pulse-glow rounded-full bg-hood-green" />
                        Submitted · Pending Review
                      </span>
                    </div>
                  </motion.div>
                ) : (
                  <form onSubmit={handleSubmit} noValidate className="space-y-4">
                    <Field
                      label="X Username"
                      placeholder="yourhandle"
                      value={form.handle}
                      onChange={(v) => setField("handle", v)}
                      onBlur={() => setTouched((t) => ({ ...t, handle: true }))}
                      error={showError("handle") ? errors.handle : null}
                      maxLength={50}
                    />
                    <Field
                      label="EVM Wallet"
                      placeholder="0x…"
                      value={form.wallet}
                      onChange={(v) => setField("wallet", v)}
                      onBlur={() => setTouched((t) => ({ ...t, wallet: true }))}
                      error={showError("wallet") ? errors.wallet : null}
                      mono
                      maxLength={80}
                    />
                    <Field
                      label="Tweet Link"
                      placeholder="https://x.com/…/status/…"
                      value={form.tweet}
                      onChange={(v) => setField("tweet", v)}
                      onBlur={() => setTouched((t) => ({ ...t, tweet: true }))}
                      error={showError("tweet") ? errors.tweet : null}
                      maxLength={400}
                    />
                    <Field
                      label="Comment Link"
                      placeholder={
                        commentRequired
                          ? "https://x.com/…/status/…"
                          : "Available after the launch tweet is live"
                      }
                      value={form.comment}
                      onChange={(v) => setField("comment", v)}
                      onBlur={() => setTouched((t) => ({ ...t, comment: true }))}
                      error={showError("comment") ? errors.comment : null}
                      disabled={!commentRequired}
                      maxLength={400}
                    />

                    {applicationsOpen === false && (
                      <p
                        role="status"
                        className="flex items-center justify-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3 text-center text-sm font-medium text-amber-200"
                      >
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        GTD WL applications are currently closed.
                      </p>
                    )}

                    {/* onClick on the wrapper still fires when the button is
                        truly disabled (button gets pointer-events-none), so we
                        can silently guide the user to the missing tasks. */}
                    <div onClick={() => !canSubmit && revealMissing()}>
                      <button
                        type="submit"
                        disabled={!canSubmit}
                        aria-disabled={!canSubmit}
                        className="btn-glow group flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 focus-visible:ring-offset-2 focus-visible:ring-offset-base disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:pointer-events-none disabled:hover:bg-hood-green"
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Submitting…
                          </>
                        ) : allComplete && handleValid ? (
                          <>
                            Submit Registration
                            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                          </>
                        ) : (
                          <>Complete All Tasks</>
                        )}
                      </button>
                    </div>

                    {/* Why the button is disabled (explicit, announced). */}
                    {!canSubmit && applicationsOpen !== false && (
                      <p
                        className="text-center text-xs font-medium text-amber-300/90"
                        aria-live="polite"
                      >
                        {!allComplete
                          ? "Complete all required tasks before submitting."
                          : !handleValid
                            ? "Enter a valid X username to submit."
                            : !walletValid
                              ? "Enter a valid EVM wallet to submit."
                              : !tweetValid
                                ? "Add a valid post link to submit."
                                : !commentValid
                                  ? "Add a valid comment link to submit."
                                  : applicationsOpen === null
                                    ? "Checking application status…"
                                    : ""}
                      </p>
                    )}

                    <p className="text-center text-xs leading-relaxed text-muted">
                      Submissions are reviewed manually. Completing the form does
                      not guarantee approval until verification is complete.
                    </p>
                  </form>
                )}
              </div>
            </div>
          </Reveal>
        </div>
      </div>

      {/* toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed inset-x-0 bottom-6 z-[80] mx-auto flex w-fit max-w-[92vw] items-center gap-3 rounded-full border px-5 py-3 text-sm font-medium backdrop-blur-xl"
            style={{
              borderColor:
                toast.type === "success"
                  ? "rgba(200,255,0,0.4)"
                  : "rgba(255,80,80,0.4)",
              background: "rgba(10,10,10,0.85)",
            }}
            role="status"
          >
            {toast.type === "success" ? (
              <Check className="h-4 w-4 text-hood-green" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-400" />
            )}
            <span className="text-white">{toast.msg}</span>
            <button
              onClick={() => setToast(null)}
              aria-label="Dismiss"
              className="ml-1 text-muted hover:text-white"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Small shared task-control bits                                            */
/* -------------------------------------------------------------------------- */

function CompletedTag() {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-hood-green">
      <Check className="h-3.5 w-3.5" strokeWidth={3} />
      Completed
    </span>
  );
}

/**
 * Confirm checkbox for a task. Stays disabled until the user has opened the
 * task link (`disabled`), turns green once the task counts as complete.
 */
function TaskCheckbox({
  checked,
  disabled,
  complete,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  complete: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`inline-flex select-none items-center gap-2 text-xs font-semibold ${
        disabled
          ? "cursor-not-allowed text-muted/60"
          : complete
            ? "cursor-pointer text-hood-green"
            : "cursor-pointer text-white"
      }`}
      title={
        disabled ? "Open the task link first" : "Confirm you completed this task"
      }
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-hood-green/60 ${
          complete
            ? "border-hood-green bg-hood-green text-black"
            : checked
              ? "border-hood-green bg-hood-green/20 text-hood-green"
              : "border-white/20 bg-white/[0.03]"
        }`}
      >
        {(complete || checked) && (
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        )}
      </span>
      {complete ? "Completed" : "I completed this task"}
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/*  Field                                                                     */
/* -------------------------------------------------------------------------- */

function Field({
  label,
  placeholder,
  value,
  onChange,
  onBlur,
  error,
  mono = false,
  disabled = false,
  maxLength,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  error?: string | null;
  mono?: boolean;
  disabled?: boolean;
  maxLength?: number;
}) {
  const id = label.toLowerCase().replace(/\s+/g, "-");
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-medium uppercase tracking-widest text-muted"
      >
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={maxLength}
        aria-invalid={!!error}
        className={`w-full rounded-xl border bg-white/[0.03] px-4 py-3 text-sm text-white placeholder:text-muted/50 outline-none transition-all focus:bg-white/[0.05] focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
          mono ? "font-mono" : ""
        } ${
          error
            ? "border-red-500/50 focus-visible:ring-red-500/30"
            : "border-white/10 focus:border-hood-green/50 focus-visible:ring-hood-green/20"
        }`}
      />
      <AnimatePresence>
        {error && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-1.5 flex items-center gap-1.5 text-xs text-red-400"
          >
            <AlertCircle className="h-3 w-3 shrink-0" />
            {error}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
