"use client";

/**
 * HC Store tab — the first real HC Points spending sink. Server-authoritative:
 * every price/eligibility/stock check is re-verified in the purchase RPC. This
 * UI only renders state and asks for a confirmation; it never computes the
 * charge. Spending lowers the spendable balance but NEVER the leaderboard score.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Loader2,
  AlertTriangle,
  Check,
  ShoppingBag,
  Sparkles,
  Lock,
  X as XIcon,
  Crown,
  Palette,
  BadgeCheck,
} from "lucide-react";
import { formatWholeHc } from "@/lib/points";
import { storeButtonState, type StoreButtonState } from "@/lib/storeRules";
import { fetchStore, purchaseStoreItem, HubError, type StoreView, type StoreItem } from "@/lib/hubClient";

const RATE_LIMITED = "Too many requests. Please wait a moment and try again.";

const PURCHASE_ERRORS: Record<string, string> = {
  insufficient_balance: "Not enough HC Points for this unlock.",
  sold_out: "This item just sold out.",
  limit_reached: "You already own this item.",
  genesis_only: "This item is Genesis-only.",
  not_started: "This item isn't available yet.",
  ended: "This item's sale has ended.",
  item_inactive: "This item is no longer available.",
  item_not_found: "This item is no longer available.",
};

function hc(micro: string | bigint): string {
  return formatWholeHc(typeof micro === "bigint" ? micro : BigInt(micro));
}

export default function Store({ onPurchased }: { onPurchased?: () => void }) {
  const [view, setView] = useState<StoreView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<StoreItem | null>(null);
  const [buying, setBuying] = useState(false);
  // Stable "now" for sale-window checks — computed once, not on every render.
  const [nowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setView(await fetchStore());
      setError(null);
    } catch (e) {
      setError(e instanceof HubError && e.status === 429 ? RATE_LIMITED : "Could not load the Store.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const spendable = view ? BigInt(view.spendableMicro) : 0n;
  const genesisActive = view?.genesisActive ?? false;

  // Partition into Featured (exclusive/limited) / Cosmetics / Badges — no dupes.
  const groups = useMemo(() => {
    const items = view?.items ?? [];
    const featured = items.filter((i) => i.genesisOnly || i.stock != null);
    const rest = items.filter((i) => !i.genesisOnly && i.stock == null);
    return {
      featured,
      cosmetics: rest.filter((i) => i.itemType !== "badge"),
      badges: rest.filter((i) => i.itemType === "badge"),
    };
  }, [view]);

  const doPurchase = useCallback(async () => {
    if (!confirm) return;
    setBuying(true);
    setError(null);
    setNotice(null);
    try {
      const res = await purchaseStoreItem(confirm.key);
      setView(res.store);
      setNotice(`Unlocked ${confirm.name}.`);
      setConfirm(null);
      onPurchased?.();
    } catch (e) {
      if (e instanceof HubError && e.status === 429) setError(RATE_LIMITED);
      else if (e instanceof HubError) setError(PURCHASE_ERRORS[e.message] ?? "Purchase failed. Please try again.");
      else setError("Purchase failed. Please try again.");
      setConfirm(null);
      void load();
    } finally {
      setBuying(false);
    }
  }, [confirm, load, onPurchased]);

  return (
    <div>
      {/* header + balance */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-3xl font-bold uppercase tracking-tight sm:text-4xl">Store</h2>
          <p className="mt-1 text-sm text-muted">
            Spend HC Points on profile titles, frames and limited badges. Spending never lowers your leaderboard rank.
          </p>
        </div>
        <div className="rounded-xl border border-hood-green/40 bg-hood-green/[0.06] px-4 py-2.5 text-right">
          <div className="text-[10px] uppercase tracking-[0.24em] text-muted">Spendable HC</div>
          <div className="font-display text-xl font-bold tabular-nums text-hood-green">{hc(spendable)}</div>
        </div>
      </div>

      {error && (
        <p className="mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}
      {notice && (
        <p className="mt-5 flex items-center gap-2 rounded-xl border border-hood-green/30 bg-hood-green/[0.06] px-4 py-3 text-sm text-hood-green">
          <Check className="h-4 w-4" /> {notice}
        </p>
      )}

      {loading && !view ? (
        <div className="mt-10 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-hood-green" />
        </div>
      ) : (
        <div className="mt-8 space-y-10">
          <StoreSection title="Featured" icon={<Sparkles className="h-4 w-4" />} items={groups.featured} spendable={spendable} genesisActive={genesisActive} nowMs={nowMs} onBuy={setConfirm} />
          <StoreSection title="Cosmetics" icon={<Palette className="h-4 w-4" />} items={groups.cosmetics} spendable={spendable} genesisActive={genesisActive} nowMs={nowMs} onBuy={setConfirm} />
          <StoreSection title="Badges" icon={<BadgeCheck className="h-4 w-4" />} items={groups.badges} spendable={spendable} genesisActive={genesisActive} nowMs={nowMs} onBuy={setConfirm} />
        </div>
      )}

      {confirm && (
        <ConfirmDialog
          item={confirm}
          balance={spendable}
          buying={buying}
          onCancel={() => setConfirm(null)}
          onConfirm={doPurchase}
        />
      )}
    </div>
  );
}

function StoreSection({
  title,
  icon,
  items,
  spendable,
  genesisActive,
  nowMs,
  onBuy,
}: {
  title: string;
  icon: React.ReactNode;
  items: StoreItem[];
  spendable: bigint;
  genesisActive: boolean;
  nowMs: number;
  onBuy: (i: StoreItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section>
      <h3 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-muted">
        <span className="text-hood-green">{icon}</span>
        {title}
      </h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <StoreCard
            key={item.key}
            item={item}
            state={storeButtonState(item, { spendableMicro: spendable, genesisActive, nowMs })}
            onBuy={() => onBuy(item)}
          />
        ))}
      </div>
    </section>
  );
}

const ITEM_ICON: Record<StoreItem["itemType"], React.ReactNode> = {
  title: <Crown className="h-5 w-5" />,
  frame: <Palette className="h-5 w-5" />,
  badge: <BadgeCheck className="h-5 w-5" />,
};

function StoreCard({ item, state, onBuy }: { item: StoreItem; state: StoreButtonState; onBuy: () => void }) {
  const owned = state === "owned";
  return (
    <div className={`card-hood flex flex-col p-5 transition-colors ${owned ? "border-hood-green/40" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl border ${owned ? "border-hood-green/40 bg-hood-green/[0.08] text-hood-green" : "border-white/12 text-muted"}`}>
          {ITEM_ICON[item.itemType]}
        </span>
        <div className="flex flex-col items-end gap-1">
          {item.genesisOnly && (
            <span className="rounded-full border border-amber-300/40 bg-amber-300/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-amber-300">
              Genesis
            </span>
          )}
          {item.stock != null && (
            <>
              <span className="rounded-full border border-hood-green/40 bg-hood-green/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-hood-green">
                Limited
              </span>
              <span className="rounded-full border border-white/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-muted">
                {item.stock} left
              </span>
            </>
          )}
        </div>
      </div>

      <h4 className="mt-4 font-display text-base font-bold uppercase tracking-tight text-white">{item.name}</h4>
      <p className="mt-1 text-xs leading-relaxed text-muted">{item.description}</p>

      <div className="mt-4 flex-1" />
      <StoreButton item={item} state={state} onBuy={onBuy} />
    </div>
  );
}

function StoreButton({ item, state, onBuy }: { item: StoreItem; state: StoreButtonState; onBuy: () => void }) {
  const price = hc(item.priceMicro);
  const base = "mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] transition-all";
  switch (state) {
    case "buy":
      return (
        <button onClick={onBuy} className={`${base} bg-hood-green text-black hover:bg-[#d6ff33]`}>
          Unlock — {price} HC
        </button>
      );
    case "owned":
      return (
        <div className={`${base} border border-hood-green/30 bg-hood-green/[0.06] text-hood-green`}>
          <Check className="h-3.5 w-3.5" /> Owned
        </div>
      );
    case "sold_out":
      return <div className={`${base} border border-white/12 text-muted`}>Sold Out</div>;
    case "genesis_only":
      return (
        <div className={`${base} border border-amber-300/30 text-amber-300/90`}>
          <Lock className="h-3.5 w-3.5" /> Genesis Only
        </div>
      );
    case "insufficient":
      return (
        <div className={`${base} border border-white/12 text-muted`}>
          Need {price} HC
        </div>
      );
    default:
      return <div className={`${base} border border-white/12 text-muted`}>Unavailable</div>;
  }
}

function ConfirmDialog({
  item,
  balance,
  buying,
  onCancel,
  onConfirm,
}: {
  item: StoreItem;
  balance: bigint;
  buying: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const price = BigInt(item.priceMicro);
  const after = balance - price;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <button aria-label="Close" onClick={onCancel} className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div className="relative w-full max-w-sm rounded-2xl border border-white/12 bg-base p-6 shadow-2xl">
        <button onClick={onCancel} aria-label="Close" className="absolute right-4 top-4 text-muted hover:text-white">
          <XIcon className="h-4 w-4" />
        </button>
        <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-hood-green/40 bg-hood-green/[0.06] text-hood-green">
          <ShoppingBag className="h-5 w-5" />
        </span>
        <h3 className="mt-4 font-display text-lg font-bold uppercase tracking-tight text-white">
          Unlock {item.name}?
        </h3>
        <div className="mt-4 space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 text-sm">
          <Line label="Spendable HC" value={`${hc(balance)} HC`} />
          <Line label="Cost" value={`− ${hc(price)} HC`} accent="text-red-300" />
          <div className="my-1 border-t border-white/[0.06]" />
          <Line label="Spendable after" value={`${hc(after < 0n ? 0n : after)} HC`} accent="text-hood-green" bold />
        </div>
        <div className="mt-5 flex gap-3">
          <button
            onClick={onCancel}
            disabled={buying}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white hover:border-white/30 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={buying || after < 0n}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-hood-green px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
          >
            {buying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            {buying ? "Unlocking…" : "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value, accent, bold }: { label: string; value: string; accent?: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted">{label}</span>
      <span className={`tabular-nums ${accent ?? "text-white"} ${bold ? "font-bold" : ""}`}>{value}</span>
    </div>
  );
}
