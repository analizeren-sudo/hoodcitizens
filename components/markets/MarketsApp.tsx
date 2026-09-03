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
import { Wallet, LogOut, Loader2, ShieldCheck, AlertTriangle, X } from "lucide-react";
import { buildWalletOptions, type WalletOption } from "@/lib/wagmi";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_ADD_CHAIN_PARAMS, shortAddress } from "@/lib/chain";
import { requestNonce, verifySignature, logout as apiLogout, fetchState, HubError } from "@/lib/hubClient";
import { fetchMarketState, type MarketState } from "@/lib/marketsClient";
import { formatUtcStamp } from "@/lib/marketsConfig";
import type { CompetitionView } from "@/lib/marketsTypes";
import MarketsTeaser from "./MarketsTeaser";
import HowItWorks from "./HowItWorks";
import PortfolioBuilder from "./PortfolioBuilder";
import WaitingLobby from "./WaitingLobby";
import MarketsLeaderboard from "./MarketsLeaderboard";
import AdminBadge from "./AdminBadge";
import MarketsCountdown from "./MarketsCountdown";

const REFRESH_MS = 30_000;

function isUserRejection(e: unknown): boolean {
  const err = e as { code?: number; name?: string; message?: string } | null;
  if (!err) return false;
  return err.code === 4001 || err.name === "UserRejectedRequestError" || /reject|denied|cancel/i.test(err.message ?? "");
}

export default function MarketsApp() {
  const { address, isConnected, chainId, connector } = useAccount();
  const { connect } = useConnect();
  const allConnectors = useConnectors();
  const { disconnect } = useDisconnect();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();

  const connectors = allConnectors as readonly Connector[];
  const walletOptions = useMemo(() => buildWalletOptions(connectors), [connectors]);
  const connectorById = useMemo(() => {
    const m = new Map<string, Connector>();
    for (const c of connectors) m.set(c.id, c);
    return m;
  }, [connectors]);

  const [state, setState] = useState<MarketState | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [balanceMicro, setBalanceMicro] = useState<string | null>(null);
  const [signedInWallet, setSignedInWallet] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [showConnect, setShowConnect] = useState(false);
  const [pendingWalletId, setPendingWalletId] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const accountLc = address?.toLowerCase() ?? null;
  const wrongChain = isConnected && chainId !== ROBINHOOD_CHAIN_ID;
  const isSignedIn = !!signedInWallet && signedInWallet === accountLc;

  const loadState = useCallback(async () => {
    try {
      const s = await fetchMarketState();
      setServerOffsetMs(s.access.serverNowMs - Date.now());
      setState(s);
    } catch {
      /* keep last good */
    }
  }, []);

  const loadBalance = useCallback(async () => {
    try {
      const st = await fetchState();
      setSignedInWallet(st.wallet);
      setBalanceMicro(st.spendableMicro);
    } catch (e) {
      if (e instanceof HubError && e.status === 401) {
        setSignedInWallet(null);
        setBalanceMicro(null);
      }
    }
  }, []);

  const refreshAll = useCallback(() => {
    void loadState();
    void loadBalance();
    setRefreshKey((k) => k + 1);
  }, [loadState, loadBalance]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  // Once connected on the right chain, learn whether a session exists.
  useEffect(() => {
    if (isConnected && !wrongChain && address) void loadBalance();
    else {
      setSignedInWallet(null);
      setBalanceMicro(null);
    }
  }, [isConnected, wrongChain, address, loadBalance]);

  // Periodic + focus refresh (drives the live pool/board without a manual reload).
  useEffect(() => {
    const onFocus = () => refreshAll();
    window.addEventListener("focus", onFocus);
    const id = window.setInterval(refreshAll, REFRESH_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(id);
    };
  }, [refreshAll]);

  const onConnect = useCallback(
    (walletId: string) => {
      setAuthError(null);
      const chosen = connectorById.get(walletId);
      if (!chosen) return;
      setPendingWalletId(walletId);
      connect(
        { connector: chosen as Parameters<typeof connect>[0]["connector"] },
        {
          onError: (e) => {
            if (!isUserRejection(e)) setAuthError("Could not connect. Please try again.");
          },
          onSettled: () => setPendingWalletId(null),
        }
      );
    },
    [connect, connectorById]
  );

  const onSwitchChain = useCallback(async () => {
    setAuthError(null);
    try {
      await switchChainAsync({ chainId: ROBINHOOD_CHAIN_ID });
    } catch {
      try {
        const provider = (await connector?.getProvider?.()) as { request: (a: unknown) => Promise<unknown> } | undefined;
        if (provider?.request) {
          await provider.request({ method: "wallet_addEthereumChain", params: [ROBINHOOD_ADD_CHAIN_PARAMS] });
          await switchChainAsync({ chainId: ROBINHOOD_CHAIN_ID });
        } else setAuthError("Switch your wallet to Robinhood Chain to continue.");
      } catch {
        setAuthError("Could not switch to Robinhood Chain. Please switch manually.");
      }
    }
  }, [switchChainAsync, connector]);

  const onSignIn = useCallback(async () => {
    if (!address) return;
    setSigning(true);
    setAuthError(null);
    try {
      const message = await requestNonce(address);
      const signature = await signMessageAsync({ account: address, message });
      await verifySignature(address, message, signature);
      await loadBalance();
      await loadState();
      setShowConnect(false);
    } catch (e) {
      if (isUserRejection(e)) setAuthError("Signature request cancelled.");
      else setAuthError("Could not sign in. Please try again.");
    } finally {
      setSigning(false);
    }
  }, [address, signMessageAsync, loadBalance, loadState]);

  const onDisconnect = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      /* ignore */
    }
    setSignedInWallet(null);
    setBalanceMicro(null);
    disconnect();
  }, [disconnect]);

  const openConnect = useCallback(() => setShowConnect(true), []);

  /* -------- render -------- */
  if (!state) {
    return (
      <Shell>
        <div className="flex items-center justify-center py-20 text-muted">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading Hood Markets…
        </div>
      </Shell>
    );
  }

  const { access } = state;
  const isAdminPreview = access.isAdminPreview;

  // Teaser: not launched and not the admin. Server also enforces this.
  if (!access.isLaunched && !isAdminPreview) {
    return (
      <Shell isAdminPreview={false}>
        <MarketsTeaser launchAtMs={access.launchAtMs} serverOffsetMs={serverOffsetMs} onLaunch={refreshAll} />
      </Shell>
    );
  }

  if (!state.competition) {
    return (
      <Shell isAdminPreview={isAdminPreview} wallet={isSignedIn ? accountLc : undefined} onConnect={openConnect}>
        <div className="py-20 text-center text-muted">No active competition right now. Check back soon.</div>
      </Shell>
    );
  }

  const comp = state.competition;
  const boundary = nextBoundary(comp);
  const mine = state.myPortfolio ?? null;
  const hasEnteredReal = !!mine && mine.status === "locked" && !mine.isAdminTest;

  return (
    <Shell
      isAdminPreview={isAdminPreview}
      wallet={isSignedIn ? accountLc : undefined}
      onDisconnect={isConnected ? onDisconnect : undefined}
      onConnect={openConnect}
    >
      {isAdminPreview && !access.isLaunched && (
        <div className="mb-6 flex items-center gap-3 rounded-2xl border border-amber-300/30 bg-amber-300/[0.05] px-5 py-3">
          <AdminBadge />
          <span className="text-sm text-amber-200/90">
            This product is still private. You are viewing the admin preview before public launch on{" "}
            {formatUtcStamp(access.launchAtMs)}.
          </span>
        </div>
      )}

      {/* header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="eyebrow text-hood-green">
            <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
            {statusLabel(comp.phase)}
          </span>
          <h1 className="mt-3 font-display text-4xl font-bold uppercase tracking-tightest sm:text-5xl md:text-6xl">
            {comp.name}
          </h1>
          <p className="mt-3 max-w-lg text-base leading-relaxed text-muted">
            Pick 3 RWAs. Choose your conviction. Beat the market.
          </p>
        </div>
        {boundary && (
          <div className="text-right">
            <div className="text-[10px] font-semibold uppercase tracking-[0.24em] text-muted">{boundary.label}</div>
            <div className="mt-2">
              <MarketsCountdown targetMs={boundary.ms} serverOffsetMs={serverOffsetMs} onComplete={refreshAll} size="sm" />
            </div>
          </div>
        )}
      </div>

      {comp.phase === "cancelled" || comp.phase === "refunded" ? (
        <div className="card-hood mt-10 p-8 text-center">
          <p className="font-display text-2xl font-bold uppercase tracking-tight text-white">
            Competition Cancelled — Entries Refunded
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm text-muted">
            This competition was cancelled by an administrator. Every entry of{" "}
            {Number(BigInt(comp.entryFeeMicro) / 1_000_000n).toLocaleString("en-US")} HC Points was
            fully refunded and zero points were burned. Competitions are never cancelled for low
            turnout — a lobby waits until it fills.
          </p>
        </div>
      ) : (
        <>
          {(comp.phase === "registration" || comp.phase === "starting") && (
            <WaitingLobby pool={comp.pool} hasEntered={hasEnteredReal} starting={comp.phase === "starting"} />
          )}
          <PortfolioBuilder
            competition={comp}
            myPortfolio={state.myPortfolio ?? null}
            spendableMicro={isSignedIn ? balanceMicro : null}
            isSignedIn={isSignedIn}
            isAdminPreview={isAdminPreview}
            onEntered={refreshAll}
            onNeedsAuth={openConnect}
          />
        </>
      )}

      <HowItWorks />
      <MarketsLeaderboard refreshKey={refreshKey} live={comp.phase === "live"} />

      {showConnect && (
        <ConnectModal
          wallets={walletOptions}
          onConnect={onConnect}
          pendingWalletId={pendingWalletId}
          isConnected={isConnected}
          wrongChain={wrongChain}
          onSwitch={onSwitchChain}
          switching={switching}
          onSignIn={onSignIn}
          signing={signing}
          isSignedIn={isSignedIn}
          error={authError}
          onClose={() => setShowConnect(false)}
        />
      )}
    </Shell>
  );
}

/* -------------------------------------------------------------------------- */
/*  Boundary + labels                                                          */
/* -------------------------------------------------------------------------- */
function nextBoundary(comp: CompetitionView): { label: string; ms: number } | null {
  switch (comp.phase) {
    case "pre_registration":
      return { label: "Registration Opens In", ms: comp.registrationOpensAtMs };
    // No time-based close during the waiting lobby — it starts on fill, not a clock.
    case "live":
      return { label: "Competition Ends In", ms: comp.endsAtMs };
    default:
      return null;
  }
}

function statusLabel(phase: string): string {
  switch (phase) {
    case "pre_registration":
      return "Opens Soon";
    case "registration":
      return "Waiting for Players";
    case "starting":
      return "Starting";
    case "live":
      return "Live Now";
    case "finalized":
      return "Finalized";
    case "cancelled":
    case "refunded":
      return "Cancelled";
    default:
      return "Hood Markets";
  }
}

/* -------------------------------------------------------------------------- */
/*  Shell                                                                       */
/* -------------------------------------------------------------------------- */
function Shell({
  children,
  wallet,
  onDisconnect,
  onConnect,
  isAdminPreview,
}: {
  children: React.ReactNode;
  wallet?: string | null;
  onDisconnect?: () => void;
  onConnect?: () => void;
  isAdminPreview?: boolean;
}) {
  return (
    <div className="min-h-screen bg-base text-white">
      <div className="pointer-events-none fixed inset-0 z-[1] grain opacity-[0.03] mix-blend-overlay" />
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-base/80 backdrop-blur-xl">
        <div className="container-hood flex h-16 items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/citizens" className="flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60">
              <Image src="/images/logo.png" alt="Hood Citizens" width={40} height={40} className="h-9 w-9 rounded-full border border-hood-green/60 object-cover" />
              <span className="hidden text-sm font-bold uppercase tracking-[0.2em] sm:inline">Hood Markets</span>
            </Link>
            {isAdminPreview && <AdminBadge />}
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/citizens"
              className="hidden rounded-full border border-white/12 bg-white/[0.03] px-3 py-1.5 text-xs font-semibold uppercase tracking-widest text-muted transition-colors hover:border-hood-green/50 hover:text-hood-green sm:inline-flex"
            >
              Citizens Hub
            </Link>
            {wallet ? (
              <>
                <span className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.03] px-3 py-1.5 font-mono text-xs text-white/80">
                  <span className="h-1.5 w-1.5 rounded-full bg-hood-green" />
                  {shortAddress(wallet)}
                </span>
                {onDisconnect && (
                  <button
                    onClick={onDisconnect}
                    aria-label="Disconnect wallet"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/12 text-muted transition-colors hover:border-red-500/50 hover:text-red-300"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                )}
              </>
            ) : (
              onConnect && (
                <button
                  onClick={onConnect}
                  className="inline-flex items-center gap-2 rounded-full bg-hood-green px-4 py-1.5 text-xs font-semibold uppercase tracking-widest text-black transition-colors hover:bg-[#d6ff33]"
                >
                  <Wallet className="h-4 w-4" /> Connect
                </button>
              )
            )}
          </div>
        </div>
      </header>
      <main className="container-hood relative z-10 py-10 md:py-14">{children}</main>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Connect modal (reuses the Hub's EIP-6963 + SIWE flow)                       */
/* -------------------------------------------------------------------------- */
function ConnectModal({
  wallets,
  onConnect,
  pendingWalletId,
  isConnected,
  wrongChain,
  onSwitch,
  switching,
  onSignIn,
  signing,
  isSignedIn,
  error,
  onClose,
}: {
  wallets: WalletOption[];
  onConnect: (id: string) => void;
  pendingWalletId: string | null;
  isConnected: boolean;
  wrongChain: boolean;
  onSwitch: () => void;
  switching: boolean;
  onSignIn: () => void;
  signing: boolean;
  isSignedIn: boolean;
  error: string | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (isSignedIn) onClose();
  }, [isSignedIn, onClose]);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="card-hood w-full max-w-md p-6 md:p-8">
        <div className="flex items-center justify-between">
          <span className="font-display text-lg font-bold uppercase tracking-tight">Connect to Enter</span>
          <button onClick={onClose} aria-label="Close" className="text-muted hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isConnected ? (
          <div className="mt-6 space-y-2.5">
            {wallets.length === 0 && (
              <p className="rounded-xl border border-white/12 bg-white/[0.03] px-4 py-3 text-center text-sm text-muted">
                No EVM wallet detected. Install one and refresh.
              </p>
            )}
            {wallets.map((w) => {
              const pending = pendingWalletId === w.id;
              return (
                <button
                  key={w.id}
                  onClick={() => onConnect(w.id)}
                  disabled={pendingWalletId !== null}
                  className="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-white/12 bg-white/[0.03] px-4 py-3 text-left transition-all hover:border-hood-green/50 disabled:opacity-50"
                >
                  {w.icon ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={w.icon} alt="" aria-hidden className="h-8 w-8 rounded-lg object-contain" />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 text-muted">
                      <Wallet className="h-4 w-4" />
                    </span>
                  )}
                  <span className="flex-1 text-sm font-semibold">{w.name}</span>
                  {pending && <Loader2 className="h-4 w-4 animate-spin text-hood-green" />}
                </button>
              );
            })}
          </div>
        ) : wrongChain ? (
          <div className="mt-6 text-center">
            <p className="text-sm text-muted">Switch your wallet to Robinhood Chain to continue.</p>
            <button
              onClick={onSwitch}
              disabled={switching}
              className="btn-glow mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black hover:bg-[#d6ff33] disabled:opacity-50"
            >
              {switching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {switching ? "Switching…" : "Switch to Robinhood Chain"}
            </button>
          </div>
        ) : (
          <div className="mt-6 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-hood-green/40 bg-hood-green/[0.06] text-hood-green">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <p className="mt-4 text-sm text-muted">
              Sign a message to prove you control this wallet. Free — no gas, no transaction.
            </p>
            <button
              onClick={onSignIn}
              disabled={signing}
              className="btn-glow mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-hood-green px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.14em] text-black hover:bg-[#d6ff33] disabled:opacity-50"
            >
              {signing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              {signing ? "Waiting for signature…" : "Sign In"}
            </button>
          </div>
        )}

        {error && (
          <p className="mt-4 flex items-center justify-center gap-2 text-sm text-red-300">
            <AlertTriangle className="h-4 w-4" /> {error}
          </p>
        )}
      </div>
    </div>
  );
}
