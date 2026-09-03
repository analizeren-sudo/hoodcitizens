"use client";

import { useMemo, useState } from "react";
import { Loader2, Check, Lock, Zap, AlertTriangle, Flame } from "lucide-react";
import { enterPortfolio, MarketsError } from "@/lib/marketsClient";
import { formatHcFromMicro, formatUtcClock } from "@/lib/marketsConfig";
import type { CompetitionView, MyPortfolio, MarketAssetCard, PortfolioAssetQuote, AssetQuote } from "@/lib/marketsTypes";

const ENTRY_HC_LABEL = "250,000";

function pct(n: number | null): string {
  if (n == null) return "—";
  const s = n >= 0 ? "+" : "";
  return `${s}${n.toFixed(2)}%`;
}

/** Colored % change, or a muted "—" when unavailable/insufficient history. */
function ChangePill({ value, available }: { value: number | null; available: boolean }) {
  if (value == null) return <span className="text-muted">{available ? "—" : "—"}</span>;
  return <span className={value >= 0 ? "text-hood-green" : "text-red-300"}>{pct(value)}</span>;
}

/** LIVE / STALE / UNAVAILABLE badge with the last-updated UTC time. */
function QuoteStatusBadge({ asset }: { asset: AssetQuote }) {
  const tone =
    asset.status === "LIVE"
      ? "border-hood-green/40 text-hood-green"
      : asset.status === "STALE"
        ? "border-amber-300/40 text-amber-300"
        : "border-white/15 text-muted";
  return (
    <div className="flex flex-col items-end gap-1">
      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest ${tone}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${asset.status === "LIVE" ? "bg-hood-green animate-pulse" : asset.status === "STALE" ? "bg-amber-300" : "bg-muted/60"}`} />
        {asset.status}
      </span>
      {asset.updatedAtMs != null && (
        <span className="text-[9px] tabular-nums text-muted">{formatUtcClock(asset.updatedAtMs)}</span>
      )}
    </div>
  );
}

/**
 * Start-price + performance-since-start row. Before the competition begins there
 * is no official start snapshot, so it reads "Start: — until competition begins".
 */
function StartRow({ asset }: { asset: AssetQuote }) {
  if (asset.startPriceDisplay == null) {
    return (
      <div className="mt-2 text-[11px] text-muted">
        Start: <span className="text-muted">— until competition begins</span>
      </div>
    );
  }
  return (
    <div className="mt-2 flex items-center gap-2 text-[11px] tabular-nums">
      <span className="text-muted">Start: ${asset.startPriceDisplay}</span>
      {asset.sinceStartPct != null && (
        <span className={asset.sinceStartPct >= 0 ? "text-hood-green" : "text-red-300"}>{pct(asset.sinceStartPct)}</span>
      )}
    </div>
  );
}

/** Compact "LIVE PRICES · UPDATED HH:MM UTC" status line (UTC only). */
function PricesStatusLine({ updatedAtMs }: { updatedAtMs: number | null }) {
  return (
    <div className="mt-6 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
      <span className="h-1.5 w-1.5 rounded-full bg-hood-green animate-pulse" />
      Live Prices
      {updatedAtMs != null && (
        <>
          <span className="text-white/20">·</span>
          Updated {formatUtcClock(updatedAtMs)}
        </>
      )}
    </div>
  );
}

/**
 * The focused portfolio-building experience: live prize pool, minimum-participant
 * progress, projected rewards, the asset grid with a single 2X Conviction Pick,
 * and an atomic Lock. The server re-validates everything and performs the 250,000
 * HC debit exactly once; this component only prevents obvious mistakes + double
 * clicks and reflects server results.
 */
export default function PortfolioBuilder({
  competition,
  myPortfolio,
  spendableMicro,
  isSignedIn,
  isAdminPreview,
  onEntered,
  onNeedsAuth,
}: {
  competition: CompetitionView;
  myPortfolio: MyPortfolio | null;
  spendableMicro: string | null;
  isSignedIn: boolean;
  isAdminPreview: boolean;
  onEntered: () => void;
  onNeedsAuth: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [conviction, setConviction] = useState<string | null>(null);
  const [locking, setLocking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fee = BigInt(competition.entryFeeMicro);
  const balance = spendableMicro != null ? BigInt(spendableMicro) : null;
  const hasFunds = balance != null && balance >= fee;

  const entryOpen =
    competition.phase === "registration" ||
    (isAdminPreview && competition.phase === "pre_registration");

  const alreadyLocked = myPortfolio != null && myPortfolio.status === "locked";

  const toggle = (ticker: string, available: boolean) => {
    if (!available) return;
    setError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(ticker)) {
        next.delete(ticker);
        if (conviction === ticker) setConviction(null);
      } else if (next.size < competition.assetsPerPortfolio) {
        next.add(ticker);
      }
      return next;
    });
  };

  const makeConviction = (ticker: string) => {
    if (!selected.has(ticker)) return;
    setConviction((c) => (c === ticker ? null : ticker));
  };

  const ready = selected.size === competition.assetsPerPortfolio && conviction != null;
  const canLock = ready && hasFunds && entryOpen && isSignedIn && !alreadyLocked && !locking;

  const lock = async () => {
    if (!isSignedIn) {
      onNeedsAuth();
      return;
    }
    if (!canLock || conviction == null) return;
    setLocking(true);
    setError(null);
    try {
      await enterPortfolio(Array.from(selected), conviction);
      setSelected(new Set());
      setConviction(null);
      onEntered();
    } catch (e) {
      const code = e instanceof MarketsError ? e.message : "enter_failed";
      setError(errorMessage(code));
      onEntered(); // refresh state either way
    } finally {
      setLocking(false);
    }
  };

  const selectedCount = selected.size;

  if (alreadyLocked && myPortfolio) {
    return <LockedPortfolio competition={competition} myPortfolio={myPortfolio} />;
  }

  return (
    <div className="mt-10">
      <PoolCard competition={competition} spendableMicro={spendableMicro} />

      {/* selection status */}
      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-bold uppercase tracking-tight sm:text-3xl">
          Build Your Portfolio
        </h2>
        <span className="rounded-full border border-hood-green/40 bg-hood-green/[0.06] px-4 py-1.5 text-xs font-semibold uppercase tracking-widest text-hood-green">
          {selectedCount}/{competition.assetsPerPortfolio} Assets Selected
        </span>
      </div>

      <PricesStatusLine updatedAtMs={competition.pricesUpdatedAtMs} />

      {!entryOpen && (
        <p className="mt-4 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-sm text-muted">
          <Lock className="h-4 w-4 shrink-0" />
          {competition.phase === "pre_registration"
            ? "Registration opens at launch."
            : competition.phase === "starting"
              ? "The lobby is full. The competition is starting — no new entries."
              : "Registration is closed. The competition is live — no new entries."}
        </p>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {competition.assets.map((a) => (
          <AssetGridCard
            key={a.ticker}
            asset={a}
            selected={selected.has(a.ticker)}
            isConviction={conviction === a.ticker}
            disabled={!entryOpen || (!selected.has(a.ticker) && selectedCount >= competition.assetsPerPortfolio)}
            onToggle={() => toggle(a.ticker, a.available)}
            onConviction={() => makeConviction(a.ticker)}
          />
        ))}
      </div>

      {/* lock */}
      <div className="mt-8 card-hood p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.24em] text-muted">Entry Fee</div>
            <div className="mt-1 font-display text-2xl font-bold text-white">{ENTRY_HC_LABEL} HC</div>
            {isAdminPreview && competition.phase === "pre_registration" && (
              <div className="mt-1 text-[11px] font-semibold uppercase tracking-widest text-amber-300">
                Admin test entry — no HC deducted, excluded from the pool
              </div>
            )}
          </div>
          <div className="flex flex-col items-stretch gap-1.5">
            <button
              onClick={lock}
              disabled={!isSignedIn ? false : !canLock}
              className="btn-glow inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {locking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
              {!isSignedIn
                ? "Connect Wallet to Enter"
                : locking
                  ? "Locking…"
                  : isSignedIn && !hasFunds
                    ? "Insufficient HC Points"
                    : `Lock Portfolio · ${ENTRY_HC_LABEL} HC`}
            </button>
            {isSignedIn && !hasFunds && balance != null && (
              <span className="text-center text-[11px] font-semibold uppercase tracking-widest text-red-300">
                Balance: {formatHcFromMicro(balance.toString())} HC
              </span>
            )}
          </div>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Your portfolio cannot be changed after it is locked.
        </p>
        {error && (
          <p className="mt-3 flex items-center gap-2 text-sm text-red-300">
            <AlertTriangle className="h-4 w-4" /> {error}
          </p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Pool card                                                                  */
/* -------------------------------------------------------------------------- */
function PoolCard({ competition, spendableMicro }: { competition: CompetitionView; spendableMicro: string | null }) {
  const { pool } = competition;
  const burnLabel = competition.rewardsFinal ? "20% BURNED" : "20% RESERVED FOR BURN";
  return (
    <div className="card-hood overflow-hidden p-6 md:p-8">
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:gap-10">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.28em] text-muted">Current Prize Pool</div>
          <div className="mt-2 font-display text-5xl font-bold tracking-tight text-hood-green tabular-nums sm:text-6xl">
            {formatHcFromMicro(pool.prizePoolMicro)} <span className="text-2xl text-hood-green/70">HC</span>
          </div>
          <p className="mt-2 text-sm text-muted">The prize pool grows with every entry.</p>
          <p className="mt-1 text-xs font-semibold uppercase tracking-widest text-muted">
            80% TO TOP 10 · {burnLabel}
          </p>

          {/* minimum participation progress */}
          {!pool.minReached && (
            <div className="mt-5">
              <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest">
                <span className="text-hood-green">Waiting for {pool.minParticipants} Players to Start</span>
                <span className="text-muted">
                  {pool.participants} / {pool.minParticipants}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full bg-hood-green" style={{ width: `${pool.minProgress * 100}%` }} />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Competition starts automatically when {pool.minParticipants} Citizens join. Entries are
                never refunded for low turnout.
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 self-start">
          <PoolStat label="Participants" value={pool.participants.toLocaleString("en-US")} />
          <PoolStat label="Entry" value={`${formatHcFromMicro(pool.entryFeeMicro)} HC`} />
          <PoolStat label="Total Entry Pool" value={`${formatHcFromMicro(pool.totalEntryPoolMicro)} HC`} />
          <PoolStat label="80% to Top 10" value={`${formatHcFromMicro(pool.prizePoolMicro)} HC`} accent />
          <PoolStat label={competition.rewardsFinal ? "20% Burned" : "Reserved for Burn"} value={`${formatHcFromMicro(pool.burnMicro)} HC`} />
          {spendableMicro != null && (
            <PoolStat label="Your HC Points" value={`${formatHcFromMicro(spendableMicro)} HC`} />
          )}
        </div>
      </div>

      <ProjectedRewards competition={competition} />
    </div>
  );
}

function PoolStat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">{label}</div>
      <div className={`mt-1 font-display text-base font-bold tabular-nums ${accent ? "text-hood-green" : "text-white"}`}>
        {value}
      </div>
    </div>
  );
}

function ProjectedRewards({ competition }: { competition: CompetitionView }) {
  const [open, setOpen] = useState(false);
  const rewards = competition.projectedRewardsMicro;
  if (rewards.length === 0) return null;
  return (
    <div className="mt-6 border-t border-white/[0.06] pt-5">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-[0.2em] text-muted hover:text-white"
      >
        <span>{competition.rewardsFinal ? "Final Prize Distribution" : "Projected Rewards"}</span>
        <span className="text-hood-green">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {rewards.map((r, i) => (
              <div key={i} className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-center">
                <div className="text-[10px] font-semibold uppercase tracking-widest text-muted">#{i + 1}</div>
                <div className="mt-0.5 font-display text-sm font-bold text-hood-green tabular-nums">
                  {formatHcFromMicro(r)}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            {competition.rewardsFinal
              ? "Final rewards are fixed. HC Points are a participation record with no monetary value."
              : "Projected rewards based on the current pool. Final rewards may increase as more users enter."}
          </p>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Asset card                                                                 */
/* -------------------------------------------------------------------------- */
function AssetGridCard({
  asset,
  selected,
  isConviction,
  disabled,
  onToggle,
  onConviction,
}: {
  asset: MarketAssetCard;
  selected: boolean;
  isConviction: boolean;
  disabled: boolean;
  onToggle: () => void;
  onConviction: () => void;
}) {
  return (
    <div
      className={`card-hood group relative flex flex-col p-4 transition-colors ${
        isConviction ? "border-hood-green shadow-[0_0_26px_-8px_rgba(200,255,0,0.6)]" : selected ? "border-hood-green/60" : ""
      } ${!asset.available ? "opacity-60" : ""}`}
    >
      {isConviction && (
        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-hood-green/50 bg-hood-green/[0.1] px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest text-hood-green">
          <Zap className="h-3 w-3" /> 2X Conviction
        </span>
      )}
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/[0.03] font-display text-sm font-bold text-white">
          {asset.ticker.slice(0, 3)}
        </span>
        <div className="min-w-0">
          <div className="truncate font-display text-sm font-bold text-white">{asset.ticker}</div>
          <div className="truncate text-[11px] text-muted">{asset.name}</div>
        </div>
      </div>

      <div className="mt-4 flex items-end justify-between">
        <div>
          <div className="font-display text-lg font-bold tabular-nums text-white">
            {asset.priceDisplay ? `$${asset.priceDisplay}` : "—"}
          </div>
          <div className="text-[11px] font-semibold tabular-nums">
            <span className="text-muted">24h </span>
            <ChangePill value={asset.change24hPct} available={asset.available} />
          </div>
        </div>
        <QuoteStatusBadge asset={asset} />
      </div>

      <StartRow asset={asset} />

      <div className="mt-4 flex flex-col gap-1.5">
        <button
          onClick={onToggle}
          disabled={disabled && !selected}
          aria-pressed={selected}
          className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold uppercase tracking-widest transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            selected ? "bg-hood-green text-black" : "border border-white/15 text-white hover:border-hood-green/60"
          }`}
        >
          {selected ? <Check className="h-3.5 w-3.5" /> : null}
          {selected ? "Selected" : "Select"}
        </button>
        {selected && (
          <button
            onClick={onConviction}
            className={`inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-colors ${
              isConviction
                ? "border border-hood-green bg-hood-green/[0.12] text-hood-green"
                : "border border-white/15 text-muted hover:border-hood-green/60 hover:text-hood-green"
            }`}
          >
            <Flame className="h-3 w-3" /> {isConviction ? "Conviction Pick" : "Make Conviction Pick"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * One asset inside the locked portfolio, in the required format:
 *   GOOGL
 *   $XXX.XX
 *   +X.XX%
 *   Start: — until competition begins
 * The conviction pick is labelled "· CONVICTION 2X".
 */
function LockedAssetCard({ asset }: { asset: PortfolioAssetQuote }) {
  return (
    <div
      className={`rounded-xl border px-4 py-3 ${
        asset.isConviction ? "border-hood-green bg-hood-green/[0.06]" : "border-white/[0.08] bg-white/[0.02]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-base font-bold text-white">
          {asset.ticker}
          {asset.isConviction && (
            <span className="ml-1.5 text-[9px] font-bold uppercase tracking-widest text-hood-green">· Conviction 2X</span>
          )}
        </span>
        <QuoteStatusBadge asset={asset} />
      </div>
      <div className="mt-2 font-display text-lg font-bold tabular-nums text-white">
        {asset.priceDisplay ? `$${asset.priceDisplay}` : "—"}
      </div>
      <div className="text-[11px] font-semibold tabular-nums">
        <span className="text-muted">24h </span>
        <ChangePill value={asset.change24hPct} available={asset.available} />
      </div>
      <StartRow asset={asset} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Locked portfolio state                                                     */
/* -------------------------------------------------------------------------- */
function LockedPortfolio({ competition, myPortfolio }: { competition: CompetitionView; myPortfolio: MyPortfolio }) {
  return (
    <div className="mt-10">
      <PoolCard competition={competition} spendableMicro={null} />
      <div className="card-hood mt-8 p-6 md:p-8">
        <div className="flex items-center gap-2 text-hood-green">
          <Check className="h-5 w-5" />
          <span className="font-display text-lg font-bold uppercase tracking-tight">Portfolio Locked</span>
        </div>
        {myPortfolio.isAdminTest && (
          <span className="mt-2 inline-block rounded-full border border-amber-300/40 bg-amber-300/[0.06] px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-amber-300">
            Admin Test — excluded from pool
          </span>
        )}
        <div className="mt-3">
          <PricesStatusLine updatedAtMs={myPortfolio.pricesUpdatedAtMs} />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {myPortfolio.assets.map((a) => (
            <LockedAssetCard key={a.ticker} asset={a} />
          ))}
        </div>
        {myPortfolio.rank != null && (
          <div className="mt-5 flex flex-wrap items-center gap-4 text-sm">
            <span className="rounded-full border border-hood-green/40 bg-hood-green/[0.06] px-4 py-1.5 font-semibold uppercase tracking-widest text-hood-green">
              Your Rank: #{myPortfolio.rank}
            </span>
            {myPortfolio.scorePct != null && (
              <span className="text-muted">
                Score <span className="font-semibold text-white tabular-nums">{pct(myPortfolio.scorePct)}</span>
              </span>
            )}
            {BigInt(myPortfolio.rewardMicro || "0") > 0n && (
              <span className="text-muted">
                Won <span className="font-semibold text-hood-green tabular-nums">{formatHcFromMicro(myPortfolio.rewardMicro)} HC</span>
              </span>
            )}
          </div>
        )}
        <p className="mt-5 text-xs leading-relaxed text-muted">Your portfolio cannot be changed after it is locked.</p>
      </div>
    </div>
  );
}

function errorMessage(code: string): string {
  switch (code) {
    case "insufficient_balance":
      return "You do not have enough HC Points to enter.";
    case "already_entered":
      return "You already have a portfolio in this competition.";
    case "registration_closed":
      return "Registration is closed for this competition.";
    case "registration_not_open":
      return "Registration has not opened yet.";
    case "invalid_selection":
    case "invalid_asset_count":
    case "duplicate_assets":
    case "ineligible_asset":
    case "invalid_conviction":
      return "Please select exactly three eligible assets and one Conviction Pick.";
    case "unauthenticated":
      return "Connect your wallet and sign in to enter.";
    case "market_not_open":
      return "Hood Markets is not open yet.";
    default:
      return "Could not lock your portfolio. No HC Points were deducted.";
  }
}
