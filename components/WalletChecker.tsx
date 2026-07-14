"use client";

import { useEffect, useState } from "react";
import {
  Search,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  Twitter,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import RevealHeading from "./ui/RevealHeading";
import Reveal from "./ui/Reveal";
import { LINKS, EXTERNAL_LINK_PROPS } from "@/lib/links";
import {
  fetchPublicSiteSettings,
  checkWalletStatus,
  isValidWallet,
  formatDateTime,
  type ApplicationStatus,
} from "@/lib/gtd";

type Result =
  | { kind: "pending"; reviewedAt: string | null }
  | { kind: "approved"; reviewedAt: string | null; wallet: string }
  | { kind: "rejected"; reviewedAt: string | null }
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "error"; msg: string };

export default function WalletChecker() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [wallet, setWallet] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    let active = true;
    fetchPublicSiteSettings().then((s) => {
      if (active) setEnabled(s.wallet_checker_enabled);
    });
    return () => {
      active = false;
    };
  }, []);

  // Clear a stale result whenever the input changes.
  const onChange = (v: string) => {
    setWallet(v);
    if (result) setResult(null);
  };

  async function handleCheck(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;

    const trimmed = wallet.trim();
    if (!isValidWallet(trimmed)) {
      setResult({ kind: "invalid" });
      return;
    }

    setLoading(true);
    setResult(null);
    try {
      const res = await checkWalletStatus(trimmed);
      if (!res.success) {
        if (res.code === "checker_not_live") {
          setEnabled(false);
          return;
        }
        if (res.code === "invalid_wallet") {
          setResult({ kind: "invalid" });
          return;
        }
        setResult({
          kind: "error",
          msg: "Something went wrong. Please try again.",
        });
        return;
      }
      if (!res.found) {
        setResult({ kind: "none" });
        return;
      }
      const status = res.status as ApplicationStatus;
      const reviewedAt = (res.reviewed_at as string | null) ?? null;
      if (status === "approved") {
        setResult({ kind: "approved", reviewedAt, wallet: trimmed });
      } else if (status === "rejected") {
        setResult({ kind: "rejected", reviewedAt });
      } else {
        setResult({ kind: "pending", reviewedAt });
      }
    } catch {
      setResult({
        kind: "error",
        msg: "Network problem. Please try again.",
      });
    } finally {
      setLoading(false);
    }
  }

  const disabled = enabled === false;

  return (
    <section
      id="wallet-checker"
      className="relative scroll-mt-28 py-10 md:py-14"
    >
      <div className="pointer-events-none absolute left-1/2 top-16 h-72 w-72 -translate-x-1/2 rounded-full bg-hood-green/[0.05] blur-[120px]" />

      <div className="container-hood relative">
        <div className="mx-auto max-w-2xl text-center">
          <Reveal>
            <span className="eyebrow">
              <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
              GTD WL Status
            </span>
          </Reveal>
          <RevealHeading
            lines={["CHECK YOUR", "GTD WL STATUS"]}
            as="h2"
            accentLines={[1]}
            className="mt-4 font-display text-4xl font-bold uppercase leading-[0.95] tracking-tightest sm:text-5xl md:text-6xl"
          />
          <Reveal delay={0.12}>
            <p className="mt-5 text-lg leading-relaxed text-muted">
              Enter the EVM wallet used in your application.
            </p>
          </Reveal>
        </div>

        <Reveal delay={0.08}>
          <div className="card-hood mx-auto mt-8 max-w-xl p-6 md:p-8">
            {disabled ? (
              <div className="flex flex-col items-center gap-4 py-8 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-hood-green">
                  <Clock className="h-7 w-7" />
                </span>
                <div>
                  <p className="font-display text-lg font-semibold text-white">
                    GTD WL results are not live yet.
                  </p>
                  <p className="mt-2 text-sm text-muted">
                    Follow{" "}
                    <a
                      href={LINKS.xProfile}
                      {...EXTERNAL_LINK_PROPS}
                      className="inline-flex items-center gap-1 font-semibold text-hood-green transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60"
                    >
                      <Twitter className="h-3.5 w-3.5" />
                      @hoodcitizens
                    </a>{" "}
                    on X for the announcement.
                  </p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCheck} noValidate className="space-y-4">
                <div>
                  <label
                    htmlFor="checker-wallet"
                    className="mb-1.5 block text-xs font-medium uppercase tracking-widest text-muted"
                  >
                    EVM Wallet Address
                  </label>
                  <input
                    id="checker-wallet"
                    value={wallet}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder="0x…"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={80}
                    aria-describedby="checker-result"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 font-mono text-sm text-white placeholder:text-muted/50 outline-none transition-all focus:border-hood-green/50 focus:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-hood-green/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || enabled === null}
                  aria-busy={loading}
                  className="btn-glow group flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 focus-visible:ring-offset-2 focus-visible:ring-offset-base disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Checking…
                    </>
                  ) : (
                    <>
                      <Search className="h-4 w-4" />
                      Check Status
                    </>
                  )}
                </button>
              </form>
            )}

            <div id="checker-result" aria-live="polite">
              <AnimatePresence mode="wait">
                {result && (
                  <motion.div
                    key={result.kind}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="mt-5"
                  >
                    <ResultCard result={result} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Result card                                                               */
/* -------------------------------------------------------------------------- */

function ResultCard({ result }: { result: Result }) {
  if (result.kind === "invalid") {
    return (
      <Banner tone="neutral" icon={<AlertCircle className="h-5 w-5" />}>
        <p className="font-semibold text-white">
          Enter a valid EVM wallet address.
        </p>
      </Banner>
    );
  }

  if (result.kind === "error") {
    return (
      <Banner tone="rejected" icon={<AlertCircle className="h-5 w-5" />}>
        <p className="font-semibold text-white">{result.msg}</p>
      </Banner>
    );
  }

  if (result.kind === "none") {
    return (
      <Banner tone="neutral" icon={<Search className="h-5 w-5" />}>
        <p className="font-display text-base font-semibold text-white">
          NO APPLICATION FOUND
        </p>
        <p className="mt-1 text-sm text-muted">
          We could not find an application for this wallet.
        </p>
      </Banner>
    );
  }

  if (result.kind === "pending") {
    return (
      <Banner tone="pending" icon={<Clock className="h-5 w-5" />}>
        <p className="font-display text-base font-semibold text-amber-200">
          Application Found
        </p>
        <p className="mt-1 text-sm text-muted">
          Your application is still pending manual review.
        </p>
      </Banner>
    );
  }

  if (result.kind === "approved") {
    return (
      <Banner tone="approved" icon={<CheckCircle2 className="h-5 w-5" />}>
        <p className="font-display text-base font-semibold text-hood-green">
          CONGRATULATIONS!
        </p>
        <p className="mt-1 text-sm text-muted">
          This wallet has been approved for Hood Citizens GTD WL.
        </p>
        <p className="mt-3 break-all rounded-lg border border-hood-green/20 bg-hood-green/[0.06] px-3 py-2 font-mono text-xs text-white">
          {result.wallet}
        </p>
        {result.reviewedAt && (
          <p className="mt-2 text-xs text-muted">
            Reviewed {formatDateTime(result.reviewedAt)}
          </p>
        )}
      </Banner>
    );
  }

  // rejected
  return (
    <Banner tone="rejected" icon={<XCircle className="h-5 w-5" />}>
      <p className="font-display text-base font-semibold text-red-300">
        APPLICATION NOT APPROVED
      </p>
      <p className="mt-1 text-sm text-muted">
        This wallet was not selected for GTD WL.
      </p>
    </Banner>
  );
}

function Banner({
  tone,
  icon,
  children,
}: {
  tone: "approved" | "rejected" | "pending" | "neutral";
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const toneClasses: Record<typeof tone, string> = {
    approved: "border-hood-green/40 bg-hood-green/[0.06] text-hood-green",
    rejected: "border-red-500/40 bg-red-500/[0.06] text-red-300",
    pending: "border-amber-400/40 bg-amber-400/[0.06] text-amber-200",
    neutral: "border-white/12 bg-white/[0.03] text-white",
  };
  return (
    <div
      className={`flex items-start gap-3 rounded-2xl border p-4 ${toneClasses[tone]}`}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
