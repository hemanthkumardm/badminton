"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  Copy,
  Download,
  KeyRound,
  MessageCircle,
  Receipt,
  RefreshCw,
  Trophy,
  UserCheck,
  Watch,
  X,
} from "lucide-react";
import type { DashboardState, Group, StandaloneHubState } from "@/lib/types";
import { GameLobbyScreen } from "./GameLobbyScreen";
import { PlayerAuthModal } from "./PlayerAuthModal";
import { RanksTab } from "./RanksTab";
import { ScoreHubTab } from "./ScoreHubTab";
import { SplitTab } from "./SplitTab";
import { WatchTab } from "./WatchTab";

type TabId = "ranks" | "hub" | "split" | "watch";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function BadmintonApp({ inviteCode }: { inviteCode?: string }) {
  const [state, setState] = useState<DashboardState | null>(null);
  const [hubOnlyState, setHubOnlyState] = useState<StandaloneHubState | null>(null);
  const [needsGroup, setNeedsGroup] = useState(false);
  const [showGameLobby, setShowGameLobby] = useState(false);
  const [createdGroup, setCreatedGroup] = useState<Group | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("ranks");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const fetchState = useCallback(async () => {
    try {
      const url = inviteCode
        ? `/api/state?code=${encodeURIComponent(inviteCode)}`
        : "/api/state";
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || "Could not load game.");
        return;
      }
      const data = (await res.json()) as DashboardState & Partial<StandaloneHubState>;
      if (data.needsGroup) {
        setNeedsGroup(true);
        setHubOnlyState({
          needsGroup: true,
          currentPlayer: data.currentPlayer ?? null,
          summary: data.summary ?? null,
          friends: data.friends ?? [],
          notifications: data.notifications ?? [],
        });
        setState(null);
        setErrorMsg(null);
        return;
      }
      setNeedsGroup(false);
      setHubOnlyState(null);
      setState(data);
      setErrorMsg(null);
      if (!data.currentPlayer && (inviteCode || data.players.length === 0)) {
        setAuthModalOpen(true);
      }
    } catch {
      setErrorMsg("Unable to reach server.");
    } finally {
      setLoading(false);
    }
  }, [inviteCode]);

  useEffect(() => {
    const initialFetch = window.setTimeout(() => void fetchState(), 0);

    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    if (isIos && !isStandalone && !localStorage.getItem("smashfam_pwa_dismissed")) {
      setTimeout(() => setShowIosHint(true), 0);
    }
    if (localStorage.getItem("smashfam_pwa_dismissed")) {
      setTimeout(() => setInstallDismissed(true), 0);
    }

    return () => {
      window.clearTimeout(initialFetch);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, [fetchState]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchState();
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [fetchState]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center court-grid">
        <div className="text-center space-y-2">
          <div className="text-4xl animate-bounce">🏸</div>
          <p className="text-sm font-semibold text-emerald-300">Loading…</p>
        </div>
      </div>
    );
  }

  if (needsGroup || showGameLobby) {
    return (
      <div className="min-h-screen flex flex-col court-grid">
        <header className="sticky top-0 z-30 backdrop-blur-md bg-[#090f1a]/85 border-b border-slate-800/90">
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-emerald-500 to-lime-400 flex items-center justify-center text-lg shrink-0">
                🏸
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-extrabold text-white truncate">SmashClub</h1>
                <p className="text-[11px] text-slate-400 truncate">Join or host a doubles group</p>
              </div>
            </div>
            <button
              onClick={() => void fetchState()}
              title="Refresh"
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </header>
        <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-4">
          <GameLobbyScreen
            embedded
            defaultHostName={hubOnlyState?.currentPlayer?.name ?? state?.currentPlayer?.name}
            defaultHostAvatar={hubOnlyState?.currentPlayer?.avatar ?? state?.currentPlayer?.avatar}
            canCancel={Boolean(state) && showGameLobby}
            onCancel={() => setShowGameLobby(false)}
            onJoined={async () => {
              setShowGameLobby(false);
              setNeedsGroup(false);
              await fetchState();
            }}
            onHosted={async (newGroup) => {
              setShowGameLobby(false);
              setNeedsGroup(false);
              setCreatedGroup(newGroup);
              await fetchState();
            }}
          />
        </main>
      </div>
    );
  }

  if (errorMsg || !state) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 court-grid">
        <div className="max-w-sm w-full rounded-3xl bg-slate-900 border border-slate-800 p-6 text-center space-y-3">
          <div className="text-3xl">🏸</div>
          <h1 className="text-lg font-bold text-white">Game Not Found</h1>
          <p className="text-xs text-slate-400">
            {errorMsg || "Check your 6-character Game ID and try again."}
          </p>
          <div className="flex gap-2 justify-center">
            <button
              onClick={() => {
                setErrorMsg(null);
                setShowGameLobby(true);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
            >
              Join or Host
            </button>
            <Link
              href="/"
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 font-bold text-xs"
            >
              Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col court-grid pb-24">
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#090f1a]/85 border-b border-slate-800/90">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-emerald-500 to-lime-400 flex items-center justify-center text-lg shrink-0">
              🏸
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-extrabold text-white truncate">{state.group.name}</h1>
              <button
                type="button"
                onClick={() => setShowGameLobby(true)}
                className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1"
              >
                <KeyRound className="w-3 h-3 text-emerald-400" />
                ID{" "}
                <span className="font-mono font-bold text-emerald-300">
                  {state.group.invite_code}
                </span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => void fetchState()}
              title="Refresh"
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={() => setAuthModalOpen(true)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 ${
                state.currentPlayer
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                  : "bg-amber-400 text-slate-950 border-amber-300"
              }`}
            >
              {state.currentPlayer ? (
                <>
                  <span>{state.currentPlayer.avatar}</span>
                  <span className="max-w-[90px] truncate">{state.currentPlayer.name}</span>
                </>
              ) : (
                <>
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Pick name</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-4 space-y-4">
        {!installDismissed && (installPrompt || showIosHint) && (
          <div className="rounded-2xl bg-gradient-to-r from-emerald-950 to-slate-900 border border-emerald-500/40 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Download className="w-4 h-4 text-lime-400 shrink-0" />
              <div className="text-xs text-slate-200 truncate">
                {installPrompt ? (
                  <span>
                    <strong className="text-white">Install SmashClub</strong> on your home screen
                  </span>
                ) : (
                  <span>
                    iPhone: Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {installPrompt && (
                <button
                  onClick={async () => {
                    await installPrompt.prompt();
                    const res = await installPrompt.userChoice;
                    if (res.outcome === "accepted") setInstallPrompt(null);
                  }}
                  className="px-3 py-1 rounded-xl bg-lime-400 text-slate-950 font-extrabold text-xs"
                >
                  Install
                </button>
              )}
              <button
                onClick={() => {
                  setInstallDismissed(true);
                  localStorage.setItem("smashfam_pwa_dismissed", "1");
                }}
                className="p-1 text-slate-400"
                aria-label="Dismiss install banner"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
        {activeTab === "ranks" && (
          <RanksTab state={state} onRefresh={fetchState} notify={notify} />
        )}
        {activeTab === "hub" && (
          <ScoreHubTab
            state={state}
            onRefresh={fetchState}
            onOpenAuth={() => setAuthModalOpen(true)}
            notify={notify}
          />
        )}
        {activeTab === "split" && (
          <SplitTab state={state} onRefresh={fetchState} notify={notify} />
        )}
        {activeTab === "watch" && (
          <WatchTab state={state} onRefresh={fetchState} notify={notify} />
        )}
      </main>

      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl bg-emerald-500 text-slate-950 font-bold text-xs shadow-xl whitespace-nowrap">
          {toast}
        </div>
      )}

      <nav className="fixed bottom-0 inset-x-0 z-30 backdrop-blur-md bg-[#090f1a]/95 border-t border-slate-800">
        <div className="max-w-2xl mx-auto grid grid-cols-4 gap-1 px-1.5 py-2">
          {(
            [
              { id: "ranks" as TabId, label: "Ranks", icon: Trophy },
              { id: "hub" as TabId, label: "Score Hub", icon: CalendarDays },
              { id: "split" as TabId, label: "Split", icon: Receipt },
              { id: "watch" as TabId, label: "Watch", icon: Watch },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`py-2 rounded-2xl flex flex-col items-center gap-0.5 text-[11px] font-bold ${
                  active ? "bg-emerald-500/15 text-emerald-300" : "text-slate-400"
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {authModalOpen && (
        <PlayerAuthModal
          group={state.group}
          players={state.players}
          currentPlayer={state.currentPlayer}
          canClose={true}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={fetchState}
          onHosted={(newGroup) => setCreatedGroup(newGroup)}
        />
      )}

      {createdGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-3xl bg-slate-900 border border-emerald-500/40 p-6 text-center space-y-4">
            <div className="text-4xl">🎉</div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Group created
              </p>
              <h2 className="text-lg font-extrabold text-white mt-0.5">{createdGroup.name}</h2>
            </div>
            <div className="rounded-2xl bg-slate-950 border border-emerald-500/40 py-4 px-3">
              <div className="text-3xl font-mono font-black tracking-[0.35em] text-lime-300">
                {createdGroup.invite_code}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(createdGroup.invite_code);
                  notify(`Copied ${createdGroup.invite_code}`);
                }}
                className="py-2.5 px-3 rounded-2xl bg-slate-800 text-xs font-bold text-white flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy ID
              </button>
              <button
                type="button"
                onClick={() => {
                  const link = `${window.location.origin}/join/${createdGroup.invite_code}`;
                  const msg = encodeURIComponent(
                    `🏸 Join *${createdGroup.name}* on SmashClub!\nGame ID: *${createdGroup.invite_code}*\n${link}`
                  );
                  window.open(`https://wa.me/?text=${msg}`, "_blank");
                }}
                className="py-2.5 px-3 rounded-2xl bg-[#25D366]/20 border border-[#25D366]/40 text-xs font-bold text-[#4ade80] flex items-center justify-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </button>
            </div>
            <button
              type="button"
              onClick={() => setCreatedGroup(null)}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-lime-400 text-slate-950 font-extrabold text-sm"
            >
              Continue
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
