"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarDays,
  Download,
  Receipt,
  RefreshCw,
  Trophy,
  UserCheck,
  Watch,
  X,
} from "lucide-react";
import type { DashboardState } from "@/lib/types";
import { PlayerAuthModal } from "./PlayerAuthModal";
import { ProfilePanel } from "./ProfilePanel";
import { RanksTab } from "./RanksTab";
import { ScoreHubTab } from "./ScoreHubTab";
import { SplitTab } from "./SplitTab";
import { WatchTab } from "./WatchTab";

type TabId = "ranks" | "hub" | "split" | "watch";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function BadmintonApp() {
  const [state, setState] = useState<DashboardState | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("ranks");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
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
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || "Could not load DBS OJIs.");
        return;
      }
      const data = (await res.json()) as DashboardState;
      setState(data);
      setErrorMsg(null);
      if (!data.currentPlayer) {
        setAuthModalOpen(true);
      }
    } catch {
      setErrorMsg("Unable to reach server.");
    } finally {
      setLoading(false);
    }
  }, []);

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

    const isCapacitorNative = Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    );
    const isStandalone =
      isCapacitorNative ||
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
    if (isIos && !isStandalone && !localStorage.getItem("smashfam_pwa_dismissed")) {
      setTimeout(() => setShowIosHint(true), 0);
    }
    if (isStandalone || localStorage.getItem("smashfam_pwa_dismissed")) {
      setTimeout(() => setInstallDismissed(true), 0);
    }

    return () => {
      window.clearTimeout(initialFetch);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, [fetchState]);

  const hasLiveMatch = Boolean(state?.matches.some((m) => m.status === "live"));
  useEffect(() => {
    const syncNow = () => {
      if (document.visibilityState === "visible") {
        void fetchState();
      }
    };
    const interval = setInterval(syncNow, hasLiveMatch ? 1200 : 3500);
    window.addEventListener("focus", syncNow);
    document.addEventListener("visibilitychange", syncNow);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", syncNow);
      document.removeEventListener("visibilitychange", syncNow);
    };
  }, [fetchState, hasLiveMatch]);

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

  if (errorMsg || !state) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 court-grid">
        <div className="max-w-sm w-full rounded-3xl bg-slate-900 border border-slate-800 p-6 text-center space-y-3">
          <div className="text-3xl">🏸</div>
          <h1 className="text-lg font-bold text-white">DBS OJIs</h1>
          <p className="text-xs text-slate-400">{errorMsg || "Could not load."}</p>
          <button
            onClick={() => void fetchState()}
            className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs"
          >
            Try again
          </button>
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
              <h1 className="text-sm font-extrabold text-white truncate">DBS OJIs</h1>
              <p className="text-[11px] text-slate-400">Doubles · ranks & money</p>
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
              onClick={() => {
                if (state.currentPlayer) {
                  void fetchState();
                  setProfileOpen(true);
                } else {
                  setAuthModalOpen(true);
                }
              }}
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
                  <span>Profile</span>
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
            onOpenAuth={() => {
              if (hasLiveMatch && state.currentPlayer) {
                notify("Finish the live match before switching profiles.");
                return;
              }
              setAuthModalOpen(true);
            }}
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
                className={`relative py-2 rounded-2xl flex flex-col items-center gap-0.5 text-[11px] font-bold ${
                  active ? "bg-emerald-500/15 text-emerald-300" : "text-slate-400"
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
                {item.id === "watch" && hasLiveMatch && (
                  <span className="absolute top-1.5 right-1/4 w-2 h-2 rounded-full bg-lime-400 animate-ping" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {authModalOpen && (
        <PlayerAuthModal
          players={state.players}
          currentPlayer={state.currentPlayer}
          hasLiveMatch={hasLiveMatch}
          canClose={true}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={fetchState}
        />
      )}

      {profileOpen && (
        <ProfilePanel
          key={state.currentPlayer?.id || "anon"}
          state={state}
          hasLiveMatch={hasLiveMatch}
          onClose={() => setProfileOpen(false)}
          onOpenAuth={() => {
            if (hasLiveMatch && state.currentPlayer) {
              notify("Finish the live match before switching profiles.");
              return;
            }
            setProfileOpen(false);
            setAuthModalOpen(true);
          }}
          onRefresh={fetchState}
          notify={notify}
        />
      )}
    </div>
  );
}
