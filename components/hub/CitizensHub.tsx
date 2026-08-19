"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  useAccount,
  useConnect,
  useConnectors,
  useDisconnect,
  useSwitchChain,
  useSignMessage,
  type Connector,
} from "wagmi";
import { Wallet, LogOut, Loader2, ShieldCheck, AlertTriangle, Check } from "lucide-react";
import {
  buildWalletOptions,
  INSTALL_SUGGESTIONS,
  type WalletOption,
} from "@/lib/wagmi";
import {
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_ADD_CHAIN_PARAMS,
  ROBINHOOD_EXPLORER_URL,
  HC_CONTRACT,
  shortAddress,
} from "@/lib/chain";
import { HC_POINTS_PER_DAY_LABEL } from "@/lib/hoodmap";
import { projectMicro, formatWholeHc } from "@/lib/points";
import {
  requestNonce,
  verifySignature,
  logout as apiLogout,
  fetchState,
  stake as apiStake,
  unstake as apiUnstake,
  fetchMetadata,
  fetchGenesis,
  HubError,
  type WalletState,
  type ActivePosition,
  type NftMetadata,
  type GenesisStatus,
} from "@/lib/hubClient";
import HubNav, { type HubTab } from "./HubNav";
import Missions from "./Missions";
import Store from "./Store";
import Leaderboard from "./Leaderboard";
import Profile from "./Profile";
import GenesisPanel from "./GenesisPanel";
import GenesisBadge from "./GenesisBadge";

const HUB_TABS: HubTab[] = ["citizens", "missions", "store", "leaderboard", "profile"];

const RECONCILE_MS = 60_000;
const BACKEND_UNCONFIGURED_MSG = "Citizens Hub backend is not configured yet.";
const RATE_LIMITED_MSG = "Too many requests. Please wait a moment and try again.";

/** True when a request was rejected by the server-side rate limiter (429). */
function isRateLimited(e: unknown): boolean {
  return e instanceof HubError && e.status === 429;
}

type Snapshot = { state: WalletState; anchorMs: number };

/** Distinguish a user-rejected signature from a genuine unknown failure. */
function isUserRejection(e: unknown): boolean {
  const err = e as { code?: number; name?: string; message?: string } | null;
  if (!err) return false;
  return (
    err.code === 4001 ||
    err.name === "UserRejectedRequestError" ||
    /reject|denied|cancel/i.test(err.message ?? "")
  );
}

/* -------------------------------------------------------------------------- */
/*  Live number hook — projects micro-HC locally between server syncs.        */
/* -------------------------------------------------------------------------- */
function useLiveMicro(baseMicro: bigint, activeCount: number, anchorMs: number) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (activeCount <= 0) {
      setNowMs(Date.now());
      return;
    }
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [activeCount, anchorMs, baseMicro]);
  return projectMicro(baseMicro, activeCount, anchorMs, nowMs);
}

/* -------------------------------------------------------------------------- */
/*  Main hub                                                                  */
/* -------------------------------------------------------------------------- */
export default function CitizensHub() {
  const { address, isConnected, chainId, connector } = useAccount();
  const { connect } = useConnect();
  const allConnectors = useConnectors();
  const { disconnect } = useDisconnect();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();

  // Every installed EIP-6963 wallet becomes its own connector. `useConnectors`
  // is typed from the STATIC config (which declares no connectors), so its
  // element type is `never`; the real, runtime-discovered connectors arrive at
  // runtime. Widen to Connector[] to work with them.
  const connectors = allConnectors as readonly Connector[];
  // Build a clean, de-duplicated, ordered list for the picker, and keep a
  // lookup from wallet id (rdns) back to the real connector to pass to connect().
  const walletOptions = useMemo(
    () => buildWalletOptions(connectors),
    [connectors]
  );
  const connectorById = useMemo(() => {
    const m = new Map<string, Connector>();
    for (const c of connectors) m.set(c.id, c);
    return m;
  }, [connectors]);

  // Which wallet (by id) we're currently awaiting a connect() for — drives the
  // per-button spinner in the picker.
  const [pendingWalletId, setPendingWalletId] = useState<string | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [needsSignin, setNeedsSignin] = useState(false);
  const [signing, setSigning] = useState(false);
  const [loadingState, setLoadingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set());
  const [tab, setTab] = useState<HubTab>("citizens");
  const [genesis, setGenesis] = useState<GenesisStatus | null>(null);
  const [genesisAnchorMs, setGenesisAnchorMs] = useState(() => Date.now());

  // Deep-link the active tab from ?tab= (e.g. the X OAuth callback returns to profile).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && (HUB_TABS as string[]).includes(t)) setTab(t as HubTab);
  }, []);

  const loadGenesis = useCallback(async () => {
    try {
      const g = await fetchGenesis();
      setGenesis(g);
      setGenesisAnchorMs(Date.now());
    } catch {
      /* non-fatal — badge/banner simply won't show */
    }
  }, []);

  const wrongChain = isConnected && chainId !== ROBINHOOD_CHAIN_ID;
  const authedWallet = snap?.state.wallet ?? null;
  const accountLc = address?.toLowerCase() ?? null;
  // A valid session must belong to the currently connected wallet.
  const sessionMatches = !!authedWallet && authedWallet === accountLc;

  const applyState = useCallback((state: WalletState) => {
    setSnap({ state, anchorMs: Date.now() });
    setNeedsSignin(false);
    setError(null);
  }, []);

  const loadState = useCallback(async () => {
    setLoadingState(true);
    try {
      const state = await fetchState();
      if (state.wallet !== address?.toLowerCase()) {
        // session belongs to another wallet — force re-auth for this one
        setSnap(null);
        setNeedsSignin(true);
      } else {
        applyState(state);
      }
    } catch (e) {
      if (e instanceof HubError && e.status === 401) {
        setSnap(null);
        setNeedsSignin(true);
      } else if (e instanceof HubError && e.status === 503) {
        setError(BACKEND_UNCONFIGURED_MSG);
      } else if (isRateLimited(e)) {
        setError(RATE_LIMITED_MSG);
      } else {
        setError("Could not reach the Hood. Please try again.");
      }
    } finally {
      setLoadingState(false);
    }
  }, [address, applyState]);

  // React to connection / account / chain changes.
  useEffect(() => {
    setError(null);
    setSelected(new Set());
    if (!isConnected || !address || wrongChain) {
      setSnap(null);
      setNeedsSignin(false);
      return;
    }
    void loadState();
  }, [isConnected, address, wrongChain, loadState]);

  // Reconcile on focus / visibility / interval while signed in.
  useEffect(() => {
    if (!sessionMatches) return;
    void loadGenesis();
    const refresh = () => {
      void loadState();
      void loadGenesis();
    };
    const onFocus = () => refresh();
    const onVis = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    const id = window.setInterval(refresh, RECONCILE_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      window.clearInterval(id);
    };
  }, [sessionMatches, loadState, loadGenesis]);

  /* ---- actions ---- */

  const onConnect = useCallback(
    (walletId: string) => {
      setError(null);
      const chosen = connectorById.get(walletId);
      if (!chosen) {
        setError("That wallet is no longer available. Please try again.");
        return;
      }
      setPendingWalletId(walletId);
      // Connect to the exact EIP-6963 provider the user picked (never the
      // ambiguous window.ethereum). The config declares no static connectors,
      // so cast to the connect() param type wagmi accepts.
      connect(
        { connector: chosen as Parameters<typeof connect>[0]["connector"] },
        {
          onError: (e) => {
            if (!isUserRejection(e)) setError("Could not connect. Please try again.");
          },
          onSettled: () => setPendingWalletId(null),
        }
      );
    },
    [connect, connectorById]
  );

  const onSwitchChain = useCallback(async () => {
    setError(null);
    try {
      await switchChainAsync({ chainId: ROBINHOOD_CHAIN_ID });
    } catch {
      // Chain likely not added to this wallet — add it via the ACTIVE
      // connector's provider (brand-independent; not window.ethereum, which
      // could be a different extension), then switch.
      try {
        const provider = (await connector?.getProvider?.()) as
          | { request: (a: unknown) => Promise<unknown> }
          | undefined;
        if (provider?.request) {
          await provider.request({
            method: "wallet_addEthereumChain",
            params: [ROBINHOOD_ADD_CHAIN_PARAMS],
          });
          await switchChainAsync({ chainId: ROBINHOOD_CHAIN_ID });
        } else {
          setError("Switch your wallet to Robinhood Chain to continue.");
        }
      } catch {
        setError("Could not switch to Robinhood Chain. Please switch manually.");
      }
    }
  }, [switchChainAsync, connector]);

  const onSignIn = useCallback(async () => {
    if (!address) return;
    setSigning(true);
    setError(null);
    try {
      const message = await requestNonce(address);
      const signature = await signMessageAsync({ account: address, message });
      await verifySignature(address, message, signature);
      await loadState();
    } catch (e) {
      if (isRateLimited(e)) {
        setError(RATE_LIMITED_MSG);
      } else if (e instanceof HubError) {
        setError(e.status === 503 ? BACKEND_UNCONFIGURED_MSG : "Could not sign in. Please try again.");
      } else if (isUserRejection(e)) {
        setError("Signature request cancelled.");
      } else {
        setError("Could not sign in. Please try again.");
      }
    } finally {
      setSigning(false);
    }
  }, [address, signMessageAsync, loadState]);

  const onDisconnect = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      /* ignore */
    }
    setSnap(null);
    setNeedsSignin(false);
    disconnect();
  }, [disconnect]);

  const runStake = useCallback(
    async (ids: number[]) => {
      if (ids.length === 0) return;
      setError(null);
      setPendingIds((p) => new Set([...p, ...ids]));
      try {
        const state = await apiStake(ids);
        applyState(state);
        setSelected(new Set());
      } catch (e) {
        setError(isRateLimited(e) ? RATE_LIMITED_MSG : "Stake failed. Your Citizens were not staked.");
        void loadState();
      } finally {
        setPendingIds((p) => {
          const next = new Set(p);
          ids.forEach((i) => next.delete(i));
          return next;
        });
      }
    },
    [applyState, loadState]
  );

  const runUnstake = useCallback(
    async (ids: number[]) => {
      if (ids.length === 0) return;
      setError(null);
      setPendingIds((p) => new Set([...p, ...ids]));
      try {
        const state = await apiUnstake(ids);
        applyState(state);
      } catch (e) {
        setError(isRateLimited(e) ? RATE_LIMITED_MSG : "Unstake failed. Please try again.");
        void loadState();
      } finally {
        setPendingIds((p) => {
          const next = new Set(p);
          ids.forEach((i) => next.delete(i));
          return next;
        });
      }
    },
    [applyState, loadState]
  );

  /* ---- derived view model ---- */
  const view = useMemo(() => {
    if (!snap) return null;
    const positions = new Map<number, ActivePosition>();
    snap.state.positions.forEach((p) => positions.set(p.tokenId, p));
    const owned = snap.state.ownedTokenIds;
    const available = owned.filter((t) => !positions.has(t));
    const staked = snap.state.positions.map((p) => p.tokenId);
    return { positions, owned, available, staked };
  }, [snap]);

  /* ---- gates ---- */
  if (!isConnected)
    return (
      <Shell>
        <ConnectGate
          wallets={walletOptions}
          onConnect={onConnect}
          pendingWalletId={pendingWalletId}
          error={error}
        />
      </Shell>
    );
  if (wrongChain)
    return (
      <Shell wallet={address}>
        <WrongChainGate onSwitch={onSwitchChain} switching={switching} error={error} onDisconnect={onDisconnect} />
      </Shell>
    );
  if (!sessionMatches)
    return (
      <Shell wallet={address} onDisconnect={onDisconnect}>
        <SignInGate onSignIn={onSignIn} signing={signing} error={error} loading={loadingState} />
      </Shell>
    );

  return (
    <Shell wallet={address} onDisconnect={onDisconnect} genesisActive={genesis?.badgeActive}>
      <HubNav tab={tab} onChange={setTab} />

      {tab === "citizens" && snap && view && (
        <>
          <GenesisPanel status={genesis} anchorMs={genesisAnchorMs} />
          <HubBody
            snap={snap}
            view={view}
            selected={selected}
            setSelected={setSelected}
            pendingIds={pendingIds}
            onStake={runStake}
            onUnstake={runUnstake}
            error={error}
            genesisActive={genesis?.badgeActive ?? false}
          />
        </>
      )}

      {tab === "missions" && (
        <Missions
          onClaimed={() => {
            void loadState();
          }}
        />
      )}
      {tab === "store" && (
        <Store
          onPurchased={() => {
            void loadState();
          }}
        />
      )}
      {tab === "leaderboard" && <Leaderboard wallet={address} />}
      {tab === "profile" && <Profile wallet={address} />}
    </Shell>
  );
}

/* -------------------------------------------------------------------------- */
/*  Shell (header + frame)                                                    */
/* -------------------------------------------------------------------------- */
function Shell({
  children,
  wallet,
  onDisconnect,
  genesisActive,
}: {
  children: React.ReactNode;
  wallet?: string;
  onDisconnect?: () => void;
  genesisActive?: boolean;
}) {
  return (
    <div className="min-h-screen bg-base text-white">
      <div className="pointer-events-none fixed inset-0 z-[1] grain opacity-[0.03] mix-blend-overlay" />
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-base/80 backdrop-blur-xl">
        <div className="container-hood flex h-16 items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60">
            <Image src="/images/logo.png" alt="Hood Citizens" width={40} height={40} className="h-9 w-9 rounded-full border border-hood-green/60 object-cover" />
            <span className="hidden text-sm font-bold uppercase tracking-[0.2em] sm:inline">Citizens Hub</span>
          </Link>
          {wallet && (
            <div className="flex items-center gap-2">
              {genesisActive && <GenesisBadge active size="sm" className="hidden sm:inline-flex" />}
              <a
                href={`${ROBINHOOD_EXPLORER_URL}/address/${wallet}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.03] px-3 py-1.5 font-mono text-xs text-white/80 transition-colors hover:border-hood-green/50 hover:text-hood-green"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
                {shortAddress(wallet)}
              </a>
              {onDisconnect && (
                <button
                  onClick={onDisconnect}
                  aria-label="Disconnect wallet"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/12 text-muted transition-colors hover:border-red-500/50 hover:text-red-300"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </header>
      <main className="container-hood relative z-10 py-10 md:py-14">{children}</main>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Gates                                                                     */
/* -------------------------------------------------------------------------- */
function GateCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto mt-6 max-w-lg">
      <div className="card-hood p-8 text-center md:p-10">{children}</div>
    </div>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="mt-4 flex items-center justify-center gap-2 text-sm text-red-300">
      <AlertTriangle className="h-4 w-4" /> {error}
    </p>
  );
}

function ConnectGate({
  wallets,
  onConnect,
  pendingWalletId,
  error,
}: {
  wallets: WalletOption[];
  onConnect: (walletId: string) => void;
  pendingWalletId: string | null;
  error: string | null;
}) {
  const busy = pendingWalletId !== null;
  const hasWallets = wallets.length > 0;
  return (
    <GateCard>
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-hood-green/40 bg-hood-green/[0.06] text-hood-green">
        <Wallet className="h-6 w-6" />
      </span>
      <h1 className="mt-6 font-display text-3xl font-bold uppercase tracking-tight sm:text-4xl">Citizens Hub</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        Connect your EVM wallet to see the Hood Citizens you hold on Robinhood Chain, stake them, and earn HC Points.
      </p>

      {hasWallets ? (
        <div className="mt-7 space-y-2.5 text-left">
          {wallets.map((w) => {
            const pending = pendingWalletId === w.id;
            return (
              <button
                key={w.id}
                onClick={() => onConnect(w.id)}
                disabled={busy}
                className="group flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-white/12 bg-white/[0.03] px-4 py-3 text-left transition-all hover:border-hood-green/50 hover:bg-hood-green/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <WalletIcon wallet={w} />
                <span className="flex-1 text-sm font-semibold text-white">{w.name}</span>
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin text-hood-green" />
                ) : (
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-hood-green/80">
                    Detected
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mt-7 text-left">
          <div className="flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.03] px-4 py-3 text-center text-sm font-semibold text-white">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" /> No EVM wallet detected
          </div>
          <p className="mt-3 text-center text-xs text-muted">
            Install one of these EVM wallets, then refresh this page:
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {INSTALL_SUGGESTIONS.map((s) => (
              <a
                key={s.label}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.03] px-3 py-2.5 text-xs font-semibold text-white transition-colors hover:border-hood-green/50 hover:text-hood-green"
              >
                {s.label}
              </a>
            ))}
          </div>
        </div>
      )}
      <ErrorLine error={error} />
    </GateCard>
  );
}

/** Wallet's own EIP-6963 icon, or a neutral fallback glyph. */
function WalletIcon({ wallet }: { wallet: WalletOption }) {
  if (wallet.icon) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={wallet.icon}
        alt=""
        aria-hidden="true"
        className="h-8 w-8 shrink-0 rounded-lg object-contain"
      />
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/12 bg-white/[0.03] text-muted">
      <Wallet className="h-4 w-4" />
    </span>
  );
}

function WrongChainGate({ onSwitch, switching, error, onDisconnect }: { onSwitch: () => void; switching: boolean; error: string | null; onDisconnect: () => void }) {
  return (
    <GateCard>
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-amber-400/40 bg-amber-400/[0.06] text-amber-300">
        <AlertTriangle className="h-6 w-6" />
      </span>
      <h1 className="mt-6 font-display text-2xl font-bold uppercase tracking-tight">Wrong Network</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        The Citizens Hub runs on Robinhood Chain. Switch your wallet to continue.
      </p>
      <button
        onClick={onSwitch}
        disabled={switching}
        className="btn-glow mt-7 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
      >
        {switching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {switching ? "Switching…" : "Switch to Robinhood Chain"}
      </button>
      <button onClick={onDisconnect} className="mt-3 text-xs uppercase tracking-widest text-muted hover:text-white">
        Disconnect
      </button>
      <ErrorLine error={error} />
    </GateCard>
  );
}

function SignInGate({ onSignIn, signing, error, loading }: { onSignIn: () => void; signing: boolean; error: string | null; loading: boolean }) {
  return (
    <GateCard>
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-hood-green/40 bg-hood-green/[0.06] text-hood-green">
        <ShieldCheck className="h-6 w-6" />
      </span>
      <h1 className="mt-6 font-display text-2xl font-bold uppercase tracking-tight">Verify Ownership</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        Sign a message to prove you control this wallet. This is free — it never triggers a transaction or costs gas.
      </p>
      <button
        onClick={onSignIn}
        disabled={signing || loading}
        className="btn-glow mt-7 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
      >
        {signing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        {signing ? "Waiting for signature…" : "Sign In"}
      </button>
      <ErrorLine error={error} />
    </GateCard>
  );
}

/* -------------------------------------------------------------------------- */
/*  Hub body                                                                  */
/* -------------------------------------------------------------------------- */
function HubBody({
  snap,
  view,
  selected,
  setSelected,
  pendingIds,
  onStake,
  onUnstake,
  error,
  genesisActive,
}: {
  snap: Snapshot;
  view: { positions: Map<number, ActivePosition>; owned: number[]; available: number[]; staked: number[] };
  selected: Set<number>;
  setSelected: (s: Set<number>) => void;
  pendingIds: Set<number>;
  onStake: (ids: number[]) => void;
  onUnstake: (ids: number[]) => void;
  error: string | null;
  genesisActive: boolean;
}) {
  const { state, anchorMs } = snap;
  // Headline shows TOTAL HC (staking + one-time adjustments). Projection advances
  // the staking portion; adjustments are a constant already baked into totalMicro.
  const liveBalance = useLiveMicro(BigInt(state.totalMicro), state.activeCount, anchorMs);

  const toggle = (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const selectAll = () => setSelected(new Set(view.available));
  const clearSel = () => setSelected(new Set());
  const selectedList = view.available.filter((id) => selected.has(id));

  return (
    <div>
      {/* headline stats */}
      <div className="grid gap-4 md:grid-cols-4">
        <div className="card-hood p-6 md:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium uppercase tracking-[0.24em] text-muted">HC Points Balance</div>
            <GenesisBadge active={genesisActive} size="sm" />
          </div>
          <div className="mt-2 font-display text-5xl font-bold tracking-tight text-hood-green tabular-nums sm:text-6xl">
            {formatWholeHc(liveBalance)}
          </div>
          <div className="mt-1 text-sm text-muted">
            {state.activeCount > 0 ? (
              <span className="inline-flex items-center gap-2">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-hood-green" />
                {state.activeCount} Citizen{state.activeCount === 1 ? "" : "s"} earning
              </span>
            ) : (
              "Stake a Citizen to start earning"
            )}
          </div>
        </div>
        <Stat label="Earning" value={`+${state.ratePerDay.toLocaleString("en-US")}`} sub="HC / DAY" />
        <div className="grid grid-cols-2 gap-4 md:col-span-1 md:grid-cols-1">
          <Stat label="Staked" value={String(state.activeCount)} sub={state.activeCount === 1 ? "Citizen" : "Citizens"} compact />
          <Stat label="Total Owned" value={String(view.owned.length)} sub={view.owned.length === 1 ? "Citizen" : "Citizens"} compact />
        </div>
      </div>

      {error && (
        <p className="mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-3 text-sm text-red-300">
          <AlertTriangle className="h-4 w-4" /> {error}
        </p>
      )}

      {/* auto-unstake notice */}
      <p className="mt-5 flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-xs leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-hood-green/70" />
        <span>Selling or transferring a staked Citizen automatically unstakes it. Points already earned remain yours.</span>
      </p>

      {/* my citizens */}
      <div className="mt-12 flex flex-wrap items-end justify-between gap-4">
        <h2 className="font-display text-3xl font-bold uppercase tracking-tight sm:text-4xl">My Citizens</h2>
        {view.available.length > 0 && (
          <div className="flex items-center gap-3">
            <button onClick={selected.size ? clearSel : selectAll} className="text-xs font-semibold uppercase tracking-widest text-muted hover:text-white">
              {selected.size ? "Clear" : "Select All"}
            </button>
            <button
              onClick={() => onStake(selectedList)}
              disabled={selectedList.length === 0}
              className="inline-flex items-center gap-2 rounded-full bg-hood-green px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-40"
            >
              Stake Selected{selectedList.length ? ` (${selectedList.length})` : ""}
            </button>
          </div>
        )}
      </div>

      {view.owned.length === 0 ? (
        <div className="card-hood mt-6 p-10 text-center">
          <p className="font-display text-lg font-semibold text-white">No Hood Citizens in this wallet</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
            This wallet holds no Citizens on Robinhood Chain yet. Mint or acquire a Citizen, then return to stake it.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {view.owned.map((tokenId) => {
            const pos = view.positions.get(tokenId);
            return (
              <CitizenCard
                key={tokenId}
                tokenId={tokenId}
                position={pos}
                anchorMs={anchorMs}
                selected={selected.has(tokenId)}
                pending={pendingIds.has(tokenId)}
                onToggle={() => toggle(tokenId)}
                onStake={() => onStake([tokenId])}
                onUnstake={() => onUnstake([tokenId])}
              />
            );
          })}
        </div>
      )}

      <p className="mt-10 text-center text-[11px] leading-relaxed text-muted/60">
        HC Points are a participation record and have no monetary value. Contract{" "}
        <a href={`${ROBINHOOD_EXPLORER_URL}/token/${HC_CONTRACT}`} target="_blank" rel="noopener noreferrer" className="text-hood-green/80 hover:underline">
          {shortAddress(HC_CONTRACT)}
        </a>{" "}
        on Robinhood Chain. Your Citizens never leave your wallet.
      </p>
    </div>
  );
}

function Stat({ label, value, sub, compact }: { label: string; value: string; sub: string; compact?: boolean }) {
  return (
    <div className="card-hood p-6">
      <div className="text-xs font-medium uppercase tracking-[0.24em] text-muted">{label}</div>
      <div className={`mt-2 font-display font-bold tracking-tight text-white tabular-nums ${compact ? "text-2xl" : "text-3xl"}`}>{value}</div>
      <div className="mt-0.5 text-[11px] uppercase tracking-widest text-muted">{sub}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  NFT media (image or video)                                                */
/* -------------------------------------------------------------------------- */
// Prereveal media is currently video/*; post-reveal is image/*. Probe the
// endpoint's Content-Type once, then render the matching element. Same
// dimensions/object-fit either way. onError only fires on real media failure.
const NFT_MEDIA_CLASS = "h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]";

function NftMedia({ src, alt, onError }: { src: string; alt: string; onError: () => void }) {
  const [kind, setKind] = useState<"image" | "video" | null>(null);

  useEffect(() => {
    let active = true;
    fetch(src, { method: "HEAD" })
      .then((r) => {
        if (!active) return;
        const ct = r.headers.get("content-type") ?? "";
        setKind(ct.startsWith("video/") ? "video" : "image");
      })
      .catch(() => active && setKind("image"));
    return () => {
      active = false;
    };
  }, [src]);

  // Hold the neutral placeholder background until the probe resolves so a video
  // src is never briefly loaded into an <img> (which would trip onError).
  if (kind === null) return null;

  if (kind === "video") {
    return <video src={src} muted autoPlay loop playsInline onError={onError} className={NFT_MEDIA_CLASS} />;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} loading="lazy" onError={onError} className={NFT_MEDIA_CLASS} />
  );
}

/* -------------------------------------------------------------------------- */
/*  Citizen card                                                              */
/* -------------------------------------------------------------------------- */
function CitizenCard({
  tokenId,
  position,
  anchorMs,
  selected,
  pending,
  onToggle,
  onStake,
  onUnstake,
}: {
  tokenId: number;
  position?: ActivePosition;
  anchorMs: number;
  selected: boolean;
  pending: boolean;
  onToggle: () => void;
  onStake: () => void;
  onUnstake: () => void;
}) {
  const staked = !!position;
  const [meta, setMeta] = useState<NftMetadata | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const earned = useLiveMicro(BigInt(position?.earnedMicro ?? "0"), staked ? 1 : 0, anchorMs);

  useEffect(() => {
    let active = true;
    fetchMetadata(tokenId).then((m) => active && setMeta(m));
    return () => {
      active = false;
    };
  }, [tokenId]);

  return (
    <div className={`card-hood group relative flex flex-col overflow-hidden transition-colors ${selected ? "border-hood-green/60" : ""}`}>
      <div className="relative aspect-square w-full overflow-hidden bg-white/[0.03]">
        {meta?.image && !imgFailed ? (
          <NftMedia
            src={meta.image}
            alt={meta.name ?? `Hood Citizen #${tokenId}`}
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <span className="font-display text-2xl font-bold text-white/20">#{tokenId}</span>
          </div>
        )}
        {staked && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border border-hood-green/40 bg-black/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-hood-green backdrop-blur">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-hood-green" /> Earning
          </span>
        )}
        {!staked && (
          <button
            onClick={onToggle}
            aria-pressed={selected}
            aria-label={selected ? `Deselect Citizen ${tokenId}` : `Select Citizen ${tokenId}`}
            className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
              selected ? "border-hood-green bg-hood-green text-black" : "border-white/30 bg-black/50 text-transparent hover:border-hood-green/60"
            }`}
          >
            <Check className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center justify-between">
          <span className="font-display text-sm font-bold text-white">#{tokenId}</span>
          <span className={`text-[10px] font-semibold uppercase tracking-widest ${staked ? "text-hood-green" : "text-muted"}`}>
            {staked ? "Staked" : "Available"}
          </span>
        </div>

        {staked && position ? (
          <div className="mt-3 space-y-1.5">
            <Row label="Staked for" value={<StakedFor sinceMs={position.stakedAtMs} />} />
            <Row label="Earned" value={<span className="font-semibold text-hood-green tabular-nums">{formatWholeHc(earned)} HC</span>} />
          </div>
        ) : (
          <div className="mt-3 text-[11px] text-muted">Ready to stake · earns {HC_POINTS_PER_DAY_LABEL} HC / day</div>
        )}

        <div className="mt-4 flex-1" />
        {staked ? (
          <button
            onClick={onUnstake}
            disabled={pending}
            className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:border-red-500/50 hover:text-red-300 disabled:opacity-50"
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {pending ? "Working…" : "Unstake"}
          </button>
        ) : (
          <button
            onClick={onStake}
            disabled={pending}
            className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-black transition-all hover:bg-[#d6ff33] disabled:opacity-50"
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {pending ? "Working…" : "Stake"}
          </button>
        )}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between text-[11px]">
      <span className="uppercase tracking-widest text-muted">{label}</span>
      {value}
    </div>
  );
}

function StakedFor({ sinceMs }: { sinceMs: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const s = Math.max(0, Math.floor((now - sinceMs) / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <span className="font-mono text-white/90">
      {pad(d)}D {pad(h)}H {pad(m)}M
    </span>
  );
}
