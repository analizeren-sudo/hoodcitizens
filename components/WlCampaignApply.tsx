"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Wallet,
  Twitter,
  MessageSquare,
  Check,
  ArrowRight,
  AlertCircle,
  Loader2,
  ShieldCheck,
  ExternalLink,
  Heart,
  Repeat2,
  MessageCircle,
  X as XIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import {
  fetchCampaignSettings,
  submitCampaignApplication,
  campaignMessage,
  normalizeSource,
  isValidWallet,
  isValidXHandle,
  isValidDiscord,
  cleanHandle,
} from "@/lib/wlCampaign";
import { LINKS, EXTERNAL_LINK_PROPS } from "@/lib/links";
import {
  formatHMS,
  remainingMs,
  serverAlignedNowMs,
  serverClockOffsetMs,
} from "@/lib/wlCountdown";

type Toast = { type: "success" | "error"; msg: string } | null;

type ConfirmKey = "liked" | "reposted" | "commented";

/** The three required self-confirmations, in order. */
const CONFIRM_ITEMS: { key: ConfirmKey; label: string; icon: typeof Heart }[] = [
  { key: "liked", label: "I liked the latest post", icon: Heart },
  { key: "reposted", label: "I reposted the latest post", icon: Repeat2 },
  { key: "commented", label: "I commented on the latest post", icon: MessageCircle },
];

/**
 * Public WL application form for the NEW campaign (the "next chapter"). Collects
 * wallet, X username and Discord username, and silently attributes the applicant
 * to a source (from the ?ref= link, defaulting to "organic"). Completely
 * separate from the original GTD WL form (components/CommunityRegistration).
 */
export default function WlCampaignApply({
  initialRef,
}: {
  initialRef?: string | null;
}) {
  const source = useMemo(() => normalizeSource(initialRef), [initialRef]);
  const referred = source !== "organic";

  const [form, setForm] = useState({ wallet: "", handle: "", discord: "" });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  // Server-authoritative campaign state + 72h deadline. The countdown is aligned
  // to the DB clock via an offset from server_now (never the raw browser clock).
  const [settings, setSettings] = useState<{
    open: boolean;
    closesAtMs: number | null;
  } | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // Self-confirmed community actions (no HC, no X-API verification). All three
  // are required before the WL application can be submitted; the API re-enforces
  // this server-side (code "social_actions_required").
  const [confirms, setConfirms] = useState({
    liked: false,
    reposted: false,
    commented: false,
  });

  useEffect(() => {
    let active = true;
    fetchCampaignSettings().then((s) => {
      if (!active) return;
      setOffsetMs(serverClockOffsetMs(s.serverNowMs, Date.now()));
      setSettings({ open: s.open, closesAtMs: s.closesAtMs });
    });
    return () => {
      active = false;
    };
  }, []);

  // Tick once per second while a deadline is active so the countdown ticks and
  // the form auto-closes the moment it hits 00:00:00.
  const ticking = settings?.open === true && settings.closesAtMs != null;
  useEffect(() => {
    if (!ticking) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [ticking]);

  const serverNow = serverAlignedNowMs(nowMs, offsetMs);
  const remain = settings ? remainingMs(settings.closesAtMs, serverNow) : 0;
  // Effective open for the UI: server said open AND time remains. null = loading.
  const open: boolean | null =
    settings === null ? null : settings.open && remain > 0;
  const setClosed = () => setSettings({ open: false, closesAtMs: null });

  const errors = useMemo(() => {
    const e: Record<string, string | null> = {};
    e.wallet = isValidWallet(form.wallet)
      ? null
      : "Enter a valid EVM wallet address (0x + 40 hex characters).";
    e.handle = isValidXHandle(form.handle)
      ? null
      : "Enter a valid X username (letters, numbers, underscore).";
    e.discord = isValidDiscord(form.discord)
      ? null
      : "Enter a valid Discord username.";
    return e;
  }, [form]);

  const allValid = !errors.wallet && !errors.handle && !errors.discord;
  const allConfirmed = confirms.liked && confirms.reposted && confirms.commented;
  const canSubmit =
    open === true && allValid && allConfirmed && !submitting && !submitted;

  const toggleConfirm = (k: keyof typeof confirms) =>
    setConfirms((c) => ({ ...c, [k]: !c[k] }));

  const setField = (k: keyof typeof form, v: string) =>
    setForm((f) => ({ ...f, [k]: v }));
  const showError = (k: string) => touched[k] && errors[k];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || submitted) return;

    if (open === false) {
      setToast({ type: "error", msg: campaignMessage("campaign_closed") });
      return;
    }
    if (!allValid) {
      setTouched({ wallet: true, handle: true, discord: true });
      return;
    }
    if (!allConfirmed) {
      setToast({ type: "error", msg: campaignMessage("social_actions_required") });
      return;
    }

    setSubmitting(true);
    setToast(null);
    try {
      const res = await submitCampaignApplication({
        wallet: form.wallet.trim(),
        xUsername: cleanHandle(form.handle),
        discordUsername: cleanHandle(form.discord),
        source,
        liked: confirms.liked,
        reposted: confirms.reposted,
        commented: confirms.commented,
      });

      if (res.success) {
        setSubmitted(true);
        setToast({
          type: "success",
          msg: "Application submitted. Your wallet is now on the list for review.",
        });
        return;
      }
      if (res.code === "campaign_closed") setClosed();
      setToast({ type: "error", msg: campaignMessage(res.code) });
    } catch {
      setToast({ type: "error", msg: campaignMessage("network_error") });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="relative min-h-screen">
      {/* ambient neon atmosphere — layered green glow + faint grid, all static
          and GPU-cheap (no continuous animation). */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute left-1/2 top-[-6rem] h-[42rem] w-[42rem] -translate-x-1/2 rounded-full bg-hood-green/[0.10] blur-[150px]" />
        <div className="absolute -left-24 top-1/3 h-[26rem] w-[26rem] rounded-full bg-hood-green/[0.05] blur-[130px]" />
        <div className="absolute -right-24 bottom-0 h-[28rem] w-[28rem] rounded-full bg-hood-green/[0.05] blur-[130px]" />
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(200,255,0,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(200,255,0,0.6) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
            maskImage:
              "radial-gradient(ellipse at 50% 0%, black 0%, transparent 70%)",
            WebkitMaskImage:
              "radial-gradient(ellipse at 50% 0%, black 0%, transparent 70%)",
          }}
        />
      </div>

      {/* minimal top bar (links home) */}
      <header className="relative z-10 border-b border-white/[0.06]">
        <div className="container-hood flex h-20 items-center justify-between">
          <Link
            href={LINKS.home}
            aria-label="Hood Citizens home"
            className="group flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
          >
            <Image
              src="/images/logo.png"
              alt="Hood Citizens"
              width={44}
              height={44}
              priority
              className="h-10 w-10 rounded-full border border-hood-green/60 object-cover"
            />
            <span className="text-sm font-bold uppercase tracking-[0.2em] text-white">
              Hood Citizens
            </span>
          </Link>
          <span className="text-xs uppercase tracking-widest text-muted">
            WL Application
          </span>
        </div>
      </header>

      <div className="container-hood relative z-10 py-12 md:py-16">
        <div className="mx-auto max-w-xl">
          {/* header copy */}
          <div className="text-center">
            {/* prominent, clean logo with a soft neon ring (existing asset) */}
            <div className="mb-6 flex justify-center">
              <div className="group relative">
                <div className="absolute inset-0 -z-10 rounded-full bg-hood-green/25 blur-2xl transition-opacity duration-300 group-hover:opacity-90" />
                <Image
                  src="/images/logo.png"
                  alt="Hood Citizens"
                  width={96}
                  height={96}
                  priority
                  className="h-20 w-20 rounded-full border border-hood-green/60 object-cover shadow-glow transition-transform duration-300 group-hover:scale-[1.03] sm:h-24 sm:w-24"
                />
              </div>
            </div>
            <span className="eyebrow justify-center">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              The Next Chapter
            </span>
            <h1 className="mt-4 font-display text-4xl font-bold uppercase leading-[0.95] tracking-tightest text-white sm:text-5xl">
              Apply for the
              <br />
              <span className="text-hood-green">Hood Citizens</span> WL
            </h1>
            <p className="mx-auto mt-5 max-w-md text-lg leading-relaxed text-muted">
              A new wave of Citizens is joining the Hood. Submit your details to
              apply for a whitelist spot.
            </p>
            <p className="mx-auto mt-4 inline-flex flex-wrap items-center justify-center gap-x-2 rounded-full border border-hood-green/20 bg-hood-green/[0.06] px-4 py-2 text-sm text-white">
              <ShieldCheck className="h-4 w-4 text-hood-green" />
              Applications are reviewed manually before selection.
            </p>
            {open === true && settings?.closesAtMs != null && (
              <p
                aria-live="polite"
                className="mx-auto mt-4 flex w-fit items-center justify-center gap-2 rounded-full border border-hood-green/40 bg-hood-green/[0.08] px-4 py-2 text-sm font-semibold text-hood-green shadow-[0_0_30px_-12px_rgba(200,255,0,0.6)]"
              >
                <span className="h-1.5 w-1.5 animate-pulse-glow rounded-full bg-hood-green" />
                Applications close in
                <span className="font-mono tabular-nums tracking-[0.18em]">
                  {formatHMS(remain)}
                </span>
              </p>
            )}
          </div>

          {/* card */}
          <div className="card-hood mt-8 p-6 md:p-8">
            {submitted ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex flex-col items-center gap-4 py-10 text-center"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-hood-green text-black shadow-glow">
                  <Check className="h-8 w-8" strokeWidth={3} />
                </span>
                <div>
                  <p className="font-display text-xl font-semibold text-white">
                    Application received.
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    Your wallet is now on the list for manual review. Watch the
                    Hood Citizens X and Discord for next steps.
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
                  id="wl-wallet"
                  label="EVM Wallet"
                  placeholder="0x…"
                  value={form.wallet}
                  icon={Wallet}
                  onChange={(v) => setField("wallet", v)}
                  onBlur={() => setTouched((t) => ({ ...t, wallet: true }))}
                  error={showError("wallet") ? errors.wallet : null}
                  mono
                  maxLength={80}
                />
                <Field
                  id="wl-x"
                  label="X Username"
                  placeholder="yourhandle"
                  value={form.handle}
                  icon={Twitter}
                  onChange={(v) => setField("handle", v)}
                  onBlur={() => setTouched((t) => ({ ...t, handle: true }))}
                  error={showError("handle") ? errors.handle : null}
                  maxLength={50}
                />
                <Field
                  id="wl-discord"
                  label="Discord Username"
                  placeholder="yourname"
                  value={form.discord}
                  icon={MessageSquare}
                  onChange={(v) => setField("discord", v)}
                  onBlur={() => setTouched((t) => ({ ...t, discord: true }))}
                  error={showError("discord") ? errors.discord : null}
                  maxLength={40}
                />

                {referred && (
                  <p className="flex items-center justify-center gap-2 rounded-xl border border-hood-green/20 bg-hood-green/[0.05] px-4 py-2.5 text-center text-xs font-medium text-hood-green">
                    <Check className="h-3.5 w-3.5" />
                    Referred by <span className="font-semibold">{source}</span>
                  </p>
                )}

                {/* ---- Required community actions (self-confirmed) ---- */}
                <div className="rounded-2xl border border-hood-green/40 bg-hood-green/[0.06] p-4 shadow-[0_0_30px_-12px_rgba(200,255,0,0.5)] sm:p-5">
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
                    <h2 className="font-display text-sm font-bold uppercase tracking-[0.18em] text-hood-green">
                      Complete Before Applying
                    </h2>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-white/80">
                    Open the official Hood Citizens X profile and, on our{" "}
                    <span className="font-semibold text-white">latest post</span>,
                    do all three actions below — then tick each box to confirm.
                  </p>

                  <a
                    href={LINKS.xProfile}
                    {...EXTERNAL_LINK_PROPS}
                    className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full border border-hood-green/50 bg-hood-green/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-hood-green transition-all hover:bg-hood-green/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                  >
                    <Twitter className="h-4 w-4" />
                    Open X Profile
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>

                  <div className="mt-4 space-y-2.5">
                    {CONFIRM_ITEMS.map((item) => (
                      <ConfirmCheckbox
                        key={item.key}
                        id={`wl-confirm-${item.key}`}
                        icon={item.icon}
                        label={item.label}
                        checked={confirms[item.key]}
                        onChange={() => toggleConfirm(item.key)}
                      />
                    ))}
                  </div>

                  <p className="mt-3 text-[10px] leading-relaxed text-muted/80">
                    Self-confirmed community actions — not verified through the X
                    API. These award no HC Points; HC Points are claimed separately
                    in the Citizens Hub.
                  </p>
                </div>

                {open === false && (
                  <p
                    role="status"
                    className="flex items-center justify-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3 text-center text-sm font-medium text-amber-200"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    WL applications are currently closed.
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit}
                  aria-disabled={!canSubmit}
                  className="btn-glow group flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 focus-visible:ring-offset-2 focus-visible:ring-offset-base disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:hover:bg-hood-green"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Submitting…
                    </>
                  ) : (
                    <>
                      Submit Application
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </>
                  )}
                </button>

                {open === null && (
                  <p className="text-center text-xs font-medium text-muted">
                    Checking application status…
                  </p>
                )}

                <p className="text-center text-xs leading-relaxed text-muted">
                  Submissions are reviewed manually. Applying does not guarantee
                  a whitelist spot.
                </p>
              </form>
            )}
          </div>

          <p className="mt-6 text-center text-xs text-muted">
            <Link
              href={LINKS.home}
              className="text-muted underline-offset-4 transition-colors hover:text-white hover:underline"
            >
              ← Back to Hood Citizens
            </Link>
          </p>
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
    </main>
  );
}

/* -------------------------------------------------------------------------- */
/*  ConfirmCheckbox                                                            */
/* -------------------------------------------------------------------------- */

function ConfirmCheckbox({
  id,
  label,
  icon: Icon,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  icon: typeof Heart;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label
      htmlFor={id}
      className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition-all ${
        checked
          ? "border-hood-green/50 bg-hood-green/[0.10] text-white"
          : "border-white/10 bg-white/[0.02] text-muted hover:border-hood-green/30 hover:text-white"
      }`}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-hood-green/60 ${
          checked
            ? "border-hood-green bg-hood-green text-black"
            : "border-white/25 bg-transparent text-transparent"
        }`}
      >
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
      <Icon
        className={`h-4 w-4 shrink-0 ${checked ? "text-hood-green" : "text-muted"}`}
      />
      <span className="font-medium">{label}</span>
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/*  Field                                                                     */
/* -------------------------------------------------------------------------- */

function Field({
  id,
  label,
  placeholder,
  value,
  onChange,
  onBlur,
  error,
  icon: Icon,
  mono = false,
  maxLength,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onBlur: () => void;
  error?: string | null;
  icon: typeof Wallet;
  mono?: boolean;
  maxLength?: number;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-medium uppercase tracking-widest text-muted"
      >
        {label}
      </label>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          placeholder={placeholder}
          maxLength={maxLength}
          aria-invalid={!!error}
          className={`w-full rounded-xl border bg-white/[0.03] py-3 pl-10 pr-4 text-sm text-white placeholder:text-muted/50 outline-none transition-all focus:bg-white/[0.05] focus-visible:ring-2 ${
            mono ? "font-mono" : ""
          } ${
            error
              ? "border-red-500/50 focus-visible:ring-red-500/30"
              : "border-white/10 focus:border-hood-green/50 focus-visible:ring-hood-green/20"
          }`}
        />
      </div>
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
