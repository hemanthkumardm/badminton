"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bluetooth, Radio, RotateCcw, Trash2, Watch } from "lucide-react";
import { TeamSplitPicker } from "@/components/TeamSplitPicker";
import type { DashboardState, Match } from "@/lib/types";

export type WatchTeamMode = "all" | "red" | "blue" | "view";
export type WatchControlMode = "profile" | "shared";

interface NativeWatchBridgePlugin {
  startService: (opts: {
    baseUrl: string;
    cookieHeader: string;
    playerId: string;
    playerName: string;
    fallbackRole: string;
    matchId: string;
    scoreA: number;
    scoreB: number;
    targetPoints: number;
    winByTwo: boolean;
    speakScores: boolean;
    notifyEveryPoint: boolean;
  }) => Promise<{ running: boolean; role?: string }>;
  updateConfig: (opts: {
    baseUrl: string;
    cookieHeader: string;
    playerId: string;
    playerName: string;
    fallbackRole: string;
    matchId: string;
    scoreA: number;
    scoreB: number;
    targetPoints: number;
    winByTwo: boolean;
    speakScores: boolean;
    notifyEveryPoint: boolean;
  }) => Promise<{ running: boolean }>;
  stopService: () => Promise<{ running: boolean }>;
  getStatus: () => Promise<{
    running: boolean;
    role?: string;
    matchId?: string;
    scoreA?: number;
    scoreB?: number;
    title?: string;
    lastError?: string;
  }>;
}

function getNativeWatchBridge(): NativeWatchBridgePlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        Plugins?: { WatchBridge?: NativeWatchBridgePlugin };
        nativePromise?: <T>(plugin: string, method: string, opts?: unknown) => Promise<T>;
        isNativePlatform?: () => boolean;
      };
    }
  ).Capacitor;
  if (!cap) return null;
  if (cap.Plugins?.WatchBridge) return cap.Plugins.WatchBridge;
  if (cap.isNativePlatform?.() && typeof cap.nativePromise === "function") {
    return {
      startService: (opts) => cap.nativePromise!("WatchBridge", "startService", opts),
      updateConfig: (opts) => cap.nativePromise!("WatchBridge", "updateConfig", opts),
      stopService: () => cap.nativePromise!("WatchBridge", "stopService"),
      getStatus: () => cap.nativePromise!("WatchBridge", "getStatus"),
    };
  }
  return null;
}

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  autoOpenLive?: boolean;
  initialTeamMode?: WatchTeamMode;
  onExit?: () => void;
}

function createSilentWavDataUrl(): string {
  const sampleRate = 8000;
  const numSamples = sampleRate;
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples, true);
  const bytes = new Uint8Array(buffer);
  bytes.fill(128, 44);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export function WatchTab({
  state,
  onRefresh,
  notify,
  initialTeamMode = "all",
  onExit,
}: Props) {
  const { players, matches, todayDate, currentPlayer } = state;
  const activeLive = useMemo(
    () => matches.find((m) => m.status === "live") || null,
    [matches]
  );

  const [watchControlMode, setWatchControlMode] = useState<WatchControlMode>("profile");
  const [matchMode, setMatchMode] = useState<"doubles" | "singles">("doubles");
  const [redIds, setRedIds] = useState<string[]>([]);
  const [blueIds, setBlueIds] = useState<string[]>([]);
  const teamSize = matchMode === "singles" ? 1 : 2;
  const [targetPoints, setTargetPoints] = useState<number>(21);
  const [winByTwo, setWinByTwo] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [wristSyncOn, setWristSyncOn] = useState(false);
  const [hasNativeBridge, setHasNativeBridge] = useState(false);
  const [nativeStatusText, setNativeStatusText] = useState("");
  const [nativeError, setNativeError] = useState("");
  const [speakScores, setSpeakScores] = useState(true);
  const [notifyEveryPoint, setNotifyEveryPoint] = useState(false);
  const [gameTransitionMsg, setGameTransitionMsg] = useState<string | null>(null);

  const playerId = currentPlayer?.id || "";
  const playerName = currentPlayer?.name || "";

  const assignedTeam: "red" | "blue" | null = useMemo(() => {
    if (!activeLive || !currentPlayer) return null;
    if (activeLive.team_a_ids.includes(currentPlayer.id)) return "red";
    if (activeLive.team_b_ids.includes(currentPlayer.id)) return "blue";
    return null;
  }, [activeLive, currentPlayer]);

  const effectiveTeamMode: WatchTeamMode = useMemo(() => {
    if (watchControlMode === "shared") return "all";
    if (assignedTeam) return assignedTeam;
    if (initialTeamMode === "red" || initialTeamMode === "blue") return initialTeamMode;
    return "view";
  }, [assignedTeam, initialTeamMode, watchControlMode]);

  const canStartWatchBridge = Boolean(
    activeLive &&
      (watchControlMode === "shared" ||
        effectiveTeamMode === "red" ||
        effectiveTeamMode === "blue")
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const prevLiveIdRef = useRef<string | null>(activeLive?.id ?? null);
  const lastBrowserPauseRef = useRef<number>(0);
  const browserSharedNextRef = useRef<number | null>(null);
  const browserSharedPrevRef = useRef<number | null>(null);

  useEffect(() => {
    const syncNativeStatus = () => {
      const bridge = getNativeWatchBridge();
      setHasNativeBridge(Boolean(bridge));
      if (bridge) {
        void bridge
          .getStatus()
          .then((st) => {
            if (st?.running) {
              setWristSyncOn(true);
              setNativeError(st.lastError || "");
              setNativeStatusText(
                `${st.role?.toUpperCase() || "READY"}${st.title ? ` · ${st.title}` : ""}`
              );
              if (
                activeLive &&
                ((typeof st.scoreA === "number" && st.scoreA !== activeLive.score_a) ||
                  (typeof st.scoreB === "number" && st.scoreB !== activeLive.score_b) ||
                  (st.matchId && st.matchId !== activeLive.id))
              ) {
                void onRefresh();
              }
            } else {
              setNativeError("");
              setNativeStatusText("");
            }
          })
          .catch(() => {});
      }
    };
    const t = window.setTimeout(syncNativeStatus, 0);
    const id = window.setInterval(syncNativeStatus, 1000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(id);
    };
  }, [activeLive, onRefresh]);

  useEffect(() => {
    const prevId = prevLiveIdRef.current;
    const currId = activeLive?.id ?? null;
    if (prevId && currId && prevId !== currId) {
      const prevMatch = matches.find((m) => m.id === prevId);
      if (prevMatch && prevMatch.status === "completed") {
        const wLabel = prevMatch.winner === "A" ? "Red" : "Blue";
        const msg = `🏆 ${wLabel} won ${prevMatch.score_a}-${prevMatch.score_b}! Saved · Next game 0-0`;
        const showTimer = window.setTimeout(() => setGameTransitionMsg(msg), 0);
        const hideTimer = window.setTimeout(() => setGameTransitionMsg(null), 4000);
        prevLiveIdRef.current = currId;
        return () => {
          window.clearTimeout(showTimer);
          window.clearTimeout(hideTimer);
        };
      }
    }
    prevLiveIdRef.current = currId;
  }, [activeLive?.id, matches]);

  const toggle = useCallback(
    (id: string, side: "red" | "blue") => {
      if (side === "red") {
        setRedIds((prev) => {
          if (prev.includes(id)) return prev.filter((x) => x !== id);
          if (prev.length >= teamSize) return prev;
          setBlueIds((b) => b.filter((x) => x !== id));
          return [...prev, id];
        });
        return;
      }
      setBlueIds((prev) => {
        if (prev.includes(id)) return prev.filter((x) => x !== id);
        if (prev.length >= teamSize) return prev;
        setRedIds((r) => r.filter((x) => x !== id));
        return [...prev, id];
      });
    },
    [teamSize]
  );

  async function startSyncedMatch() {
    if (redIds.length !== teamSize || blueIds.length !== teamSize) {
      notify(
        matchMode === "singles"
          ? "Pick 1 Red and 1 Blue player."
          : "Pick 2 Red and 2 Blue players."
      );
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "manual",
          teamAIds: redIds,
          teamBIds: blueIds,
          courtNumber: 1,
          targetPoints,
          winByTwo,
          matchDate: todayDate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not start match.");
        return;
      }
      await onRefresh();
      notify("Match started! Choose Watch mode below.");
    } finally {
      setSaving(false);
    }
  }

  const sendScoreDelta = useCallback(
    async (side: "A" | "B", delta: 1 | -1) => {
      if (!activeLive || effectiveTeamMode === "view") return;
      if (effectiveTeamMode === "red" && side === "B") return;
      if (effectiveTeamMode === "blue" && side === "A") return;

      const action =
        side === "A"
          ? delta === 1
            ? "point_a"
            : "sub_a"
          : delta === 1
            ? "point_b"
            : "sub_b";

      const res = await fetch(`/api/matches/${activeLive.id}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          autoNext: delta === 1,
          sharedMode: effectiveTeamMode === "all",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        match?: Match;
        nextMatch?: Match;
        error?: string;
      };
      if (!res.ok) {
        if (data.error) notify(data.error);
        return;
      }
      await onRefresh();
    },
    [activeLive, effectiveTeamMode, notify, onRefresh]
  );

  const activeLiveId = activeLive?.id || "";
  const activeLiveTarget = activeLive?.target_points ?? 21;
  const activeLiveWinByTwo = activeLive?.win_by_two ?? false;

  useEffect(() => {
    const bridge = getNativeWatchBridge();
    if (!bridge || !wristSyncOn || !activeLiveId) return;
    void bridge
      .updateConfig({
        baseUrl: typeof window !== "undefined" ? window.location.origin : "",
        cookieHeader: typeof document !== "undefined" ? document.cookie : "",
        playerId,
        playerName,
        fallbackRole: effectiveTeamMode,
        matchId: activeLiveId,
        scoreA: 0,
        scoreB: 0,
        targetPoints: activeLiveTarget,
        winByTwo: activeLiveWinByTwo,
        speakScores,
        notifyEveryPoint,
      })
      .catch(() => {});
  }, [
    activeLiveId,
    activeLiveTarget,
    activeLiveWinByTwo,
    effectiveTeamMode,
    notifyEveryPoint,
    playerId,
    playerName,
    speakScores,
    wristSyncOn,
  ]);

  const toggleWristSync = useCallback(async () => {
    const bridge = getNativeWatchBridge();
    if (!wristSyncOn && !canStartWatchBridge) {
      notify("Select your team profile or Shared mode first.");
      return;
    }
    if (bridge) {
      if (wristSyncOn) {
        await bridge.stopService().catch(() => {});
        setWristSyncOn(false);
        notify("Watch sync stopped.");
        return;
      }
      await bridge.startService({
        baseUrl: typeof window !== "undefined" ? window.location.origin : "",
        cookieHeader: typeof document !== "undefined" ? document.cookie : "",
        playerId,
        playerName,
        fallbackRole: effectiveTeamMode,
        matchId: activeLive?.id || "",
        scoreA: activeLive?.score_a ?? 0,
        scoreB: activeLive?.score_b ?? 0,
        targetPoints: activeLive?.target_points ?? targetPoints,
        winByTwo: activeLive?.win_by_two ?? winByTwo,
        speakScores,
        notifyEveryPoint,
      });
      setWristSyncOn(true);
      notify("Watch sync ON!");
      return;
    }

    if (wristSyncOn) {
      audioRef.current?.pause();
      setWristSyncOn(false);
      notify("Watch sync stopped.");
      return;
    }
    try {
      if (!audioRef.current) {
        const audio = new Audio(createSilentWavDataUrl());
        audio.loop = true;
        audioRef.current = audio;
      }
      await audioRef.current.play();
      setWristSyncOn(true);
      notify("Watch sync ON!");
    } catch {
      notify("Tap again to allow Watch sync.");
    }
  }, [
    activeLive,
    canStartWatchBridge,
    effectiveTeamMode,
    notify,
    notifyEveryPoint,
    playerId,
    playerName,
    speakScores,
    targetPoints,
    winByTwo,
    wristSyncOn,
  ]);

  useEffect(() => {
    if (
      hasNativeBridge ||
      !wristSyncOn ||
      !activeLive ||
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator)
    ) {
      return;
    }
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: `${activeLive.score_a} - ${activeLive.score_b}`,
        artist: effectiveTeamMode === "all" ? "Shared" : `${effectiveTeamMode.toUpperCase()} Watch`,
        album: "DBS OJIs",
      });
      ms.playbackState = "playing";
    } catch {
      // Ignore if MediaMetadata is unsupported
    }

    const onNext = () => {
      if (effectiveTeamMode === "view") return;
      if (effectiveTeamMode === "all") {
        if (browserSharedNextRef.current) {
          window.clearTimeout(browserSharedNextRef.current);
          browserSharedNextRef.current = null;
          void sendScoreDelta("B", -1);
          return;
        }
        browserSharedNextRef.current = window.setTimeout(() => {
          browserSharedNextRef.current = null;
          void sendScoreDelta("B", 1);
        }, 400);
        return;
      }
      if (effectiveTeamMode === "blue") void sendScoreDelta("B", 1);
      else void sendScoreDelta("A", 1);
    };

    const onPrev = () => {
      if (effectiveTeamMode === "view") return;
      if (effectiveTeamMode === "all") {
        if (browserSharedPrevRef.current) {
          window.clearTimeout(browserSharedPrevRef.current);
          browserSharedPrevRef.current = null;
          void sendScoreDelta("A", -1);
          return;
        }
        browserSharedPrevRef.current = window.setTimeout(() => {
          browserSharedPrevRef.current = null;
          void sendScoreDelta("A", 1);
        }, 400);
        return;
      }
      if (effectiveTeamMode === "red") void sendScoreDelta("A", -1);
      else void sendScoreDelta("B", -1);
    };

    const onPauseOrPlay = () => {
      const now = Date.now();
      const diff = now - lastBrowserPauseRef.current;
      if (lastBrowserPauseRef.current > 0 && diff >= 120 && diff <= 1100) {
        lastBrowserPauseRef.current = 0;
        void fetch(`/api/matches/${activeLive.id}/score`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reset" }),
        }).then(() => onRefresh());
        return;
      }
      if (diff > 150) lastBrowserPauseRef.current = now;
    };

    ms.setActionHandler("nexttrack", onNext);
    ms.setActionHandler("previoustrack", onPrev);
    ms.setActionHandler("play", onPauseOrPlay);
    ms.setActionHandler("pause", onPauseOrPlay);
    return () => {
      ms.setActionHandler("nexttrack", null);
      ms.setActionHandler("previoustrack", null);
      ms.setActionHandler("play", null);
      ms.setActionHandler("pause", null);
    };
  }, [activeLive, effectiveTeamMode, hasNativeBridge, onRefresh, sendScoreDelta, wristSyncOn]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  async function resetLiveMatch() {
    if (!activeLive) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/matches/${activeLive.id}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      if (res.ok) {
        await onRefresh();
        notify("Scores reset to 0 - 0.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function finishLiveMatch() {
    if (!activeLive) return;
    if (activeLive.score_a === activeLive.score_b) {
      notify("Scores are tied — use Trash icon to cancel.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/matches/${activeLive.id}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "finish_now",
          scoreA: activeLive.score_a,
          scoreB: activeLive.score_b,
          autoNext: false,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || "Could not finish match.");
        return;
      }
      if (wristSyncOn) {
        await getNativeWatchBridge()?.stopService().catch(() => {});
        setWristSyncOn(false);
      }
      await onRefresh();
      notify("Match saved!");
    } finally {
      setSaving(false);
    }
  }

  async function cancelLiveMatch() {
    if (!activeLive) return;
    setSaving(true);
    try {
      await fetch(`/api/matches/${activeLive.id}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete" }),
      });
      if (wristSyncOn) {
        await getNativeWatchBridge()?.stopService().catch(() => {});
        setWristSyncOn(false);
      }
      await onRefresh();
      notify("Match cancelled.");
    } finally {
      setSaving(false);
    }
  }

  function teamNames(ids: string[]) {
    return ids.map((id) => players.find((p) => p.id === id)?.name ?? "?").join(" & ");
  }

  if (activeLive) {
    return (
      <div className="space-y-4">
        {gameTransitionMsg && (
          <div className="rounded-2xl bg-emerald-500 text-slate-950 text-center text-xs font-extrabold py-2 px-3">
            {gameTransitionMsg}
          </div>
        )}

        <section className="rounded-3xl bg-slate-900/90 border border-emerald-500/40 p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-300">
              <Radio className="w-4 h-4 animate-pulse" />
              Live · To {activeLive.target_points}
              <span className="text-[10px] font-semibold text-slate-400">
                ({activeLive.win_by_two ? "Deuce" : "Exact"})
              </span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={resetLiveMatch}
                disabled={saving}
                title="Reset 0 - 0"
                className="p-1.5 rounded-lg bg-slate-800 text-slate-300"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={cancelLiveMatch}
                disabled={saving}
                title="Cancel match"
                className="p-1.5 rounded-lg bg-slate-800 text-rose-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={finishLiveMatch}
                disabled={saving}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold"
              >
                End
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 items-center text-center py-2.5 rounded-2xl bg-slate-950 border border-slate-800">
            <div className="px-2">
              <div className="text-[10px] font-bold text-rose-300 uppercase">Red</div>
              <div className="text-xs font-semibold text-white truncate">
                {teamNames(activeLive.team_a_ids)}
              </div>
            </div>
            <div className="text-2xl font-black font-mono text-white">
              {activeLive.score_a} - {activeLive.score_b}
            </div>
            <div className="px-2">
              <div className="text-[10px] font-bold text-sky-300 uppercase">Blue</div>
              <div className="text-xs font-semibold text-white truncate">
                {teamNames(activeLive.team_b_ids)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-950 border border-slate-800 p-1 text-xs font-bold">
            {(
              [
                { id: "profile", label: "👤 My Team Only" },
                { id: "shared", label: "⚖️ Shared" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setWatchControlMode(m.id)}
                className={`py-2 rounded-xl transition ${
                  watchControlMode === m.id
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="text-xs font-semibold text-slate-300 px-1 flex items-center justify-between gap-2">
            <span className="truncate">
              {watchControlMode === "shared"
                ? "⏮ Red (+1 / 2× −1) · ⏭ Blue (+1 / 2× −1)"
                : assignedTeam === "red"
                  ? "🔴 Red Watch · ⏭ +1 · ⏮ −1"
                  : assignedTeam === "blue"
                    ? "🔵 Blue Watch · ⏭ +1 · ⏮ −1"
                    : "Not in Red/Blue — use Shared or sign in as a player."}
            </span>
            <span
              className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                wristSyncOn
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  : "bg-slate-950 text-slate-400 border border-slate-800"
              }`}
            >
              {wristSyncOn ? "Watch ON" : "Watch OFF"}
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => setSpeakScores((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl border font-bold ${
                speakScores
                  ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-200"
                  : "bg-slate-950 border-slate-800 text-slate-400"
              }`}
            >
              {speakScores ? "🔊 Voice ON" : "🔇 Voice OFF"}
            </button>
            <button
              type="button"
              onClick={() => setNotifyEveryPoint((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl border font-bold ${
                notifyEveryPoint
                  ? "bg-sky-500/15 border-sky-400/40 text-sky-200"
                  : "bg-slate-950 border-slate-800 text-slate-400"
              }`}
            >
              {notifyEveryPoint ? "🔔 Point Alerts" : "🔔 Win Alerts"}
            </button>
          </div>

          <button
            type="button"
            disabled={!wristSyncOn && !canStartWatchBridge}
            onClick={() => void toggleWristSync()}
            className={`w-full py-3 rounded-2xl text-xs font-extrabold transition disabled:opacity-40 flex items-center justify-center gap-1.5 ${
              wristSyncOn
                ? "bg-rose-500/20 border border-rose-500/40 text-rose-200"
                : "bg-emerald-500 text-slate-950"
            }`}
          >
            <Bluetooth className="w-4 h-4" />
            {wristSyncOn ? "Stop Watch Sync" : "Start Watch Sync"}
          </button>

          {nativeError && (
            <div className="text-[11px] font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-1.5">
              ⚠ {nativeError}
            </div>
          )}

          {hasNativeBridge ? (
            <div className="text-[11px] font-mono text-emerald-300/90 px-1 flex items-center justify-between">
              <span>APK Watch Bridge Ready ✓</span>
              {wristSyncOn && nativeStatusText && !nativeError && (
                <span>{nativeStatusText}</span>
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200 flex items-center justify-between gap-2">
              <span>Browser shortcut mode — open the installed SmashClub APK app for Bluetooth Watch.</span>
              <a
                href="/SmashFam-debug.apk"
                download="SmashFam-debug.apk"
                className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-extrabold"
              >
                Get APK
              </a>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h2 className="text-base font-extrabold text-white flex items-center gap-2">
          <Watch className="w-4 h-4 text-rose-400" />
          Watch Match
        </h2>

        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-950 border border-slate-800 p-1 text-xs font-bold">
          {(
            [
              { id: "doubles", label: "👥 Doubles (2v2)" },
              { id: "singles", label: "🏸 Singles (1v1)" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setMatchMode(opt.id);
                if (opt.id === "singles") {
                  setRedIds((prev) => prev.slice(0, 1));
                  setBlueIds((prev) => prev.slice(0, 1));
                }
              }}
              className={`py-2 rounded-xl transition ${
                matchMode === opt.id
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs bg-slate-950/70 rounded-xl px-3 py-2 border border-slate-800">
            <span className="text-slate-400 font-semibold">Target</span>
            <div className="flex gap-1.5">
              {[11, 15, 21].map((pts) => (
                <button
                  key={pts}
                  type="button"
                  onClick={() => setTargetPoints(pts)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                    targetPoints === pts
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-slate-800 text-slate-300"
                  }`}
                >
                  {pts} pts
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs bg-slate-950/70 rounded-xl px-3 py-2 border border-slate-800">
            <span className="text-slate-400 font-semibold">End rule</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setWinByTwo(false)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  !winByTwo
                    ? "bg-emerald-500 text-slate-950"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                First to {targetPoints}
              </button>
              <button
                type="button"
                onClick={() => setWinByTwo(true)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  winByTwo
                    ? "bg-emerald-500 text-slate-950"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                Win by 2
              </button>
            </div>
          </div>
        </div>

        <TeamSplitPicker
          players={players}
          redIds={redIds}
          blueIds={blueIds}
          teamSize={teamSize}
          onToggle={toggle}
        />

        <button
          type="button"
          disabled={saving}
          onClick={startSyncedMatch}
          className="w-full py-3 rounded-2xl bg-gradient-to-r from-rose-500 to-sky-500 text-white font-extrabold disabled:opacity-50"
        >
          {saving ? "Starting…" : "Start Match"}
        </button>

        {onExit && (
          <button type="button" onClick={onExit} className="w-full text-[11px] text-slate-500">
            Back
          </button>
        )}
      </section>
    </div>
  );
}
