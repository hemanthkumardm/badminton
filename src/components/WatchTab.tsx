"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bluetooth, Copy, Lock, QrCode, Radio, Trash2, Watch } from "lucide-react";
import QRCode from "qrcode";
import { getCapForTarget } from "@/lib/rules";
import type { DashboardState, Match, Player } from "@/lib/types";

export type WatchTeamMode = "all" | "red" | "blue";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  autoOpenLive?: boolean;
  initialTeamMode?: WatchTeamMode;
  onExit?: () => void;
}

function createSilentWavDataUrl(): string {
  // 1-second silent 8kHz mono PCM WAV so Android/Bluetooth watches stay active in Media Controls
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

function TeamHalf({
  color,
  label,
  players,
  score,
  locked,
  onPoint,
}: {
  color: "red" | "blue";
  label: string;
  players: Player[];
  score: number;
  locked?: boolean;
  onPoint: (delta: 1 | -1) => void;
}) {
  const timer = useRef<number | null>(null);

  const handleTap = () => {
    if (locked) return;
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
      onPoint(-1);
      return;
    }
    timer.current = window.setTimeout(() => {
      timer.current = null;
      onPoint(1);
    }, 260);
  };

  const isRed = color === "red";
  return (
    <button
      type="button"
      onClick={handleTap}
      aria-disabled={locked}
      className={`flex-1 min-h-0 flex flex-col items-center justify-center select-none transition ${
        isRed
          ? locked
            ? "bg-rose-900/90 cursor-not-allowed"
            : "bg-rose-600 active:bg-rose-500"
          : locked
            ? "bg-sky-900/90 cursor-not-allowed"
            : "bg-sky-600 active:bg-sky-500"
      }`}
    >
      <p className="text-white/85 text-xs font-bold uppercase tracking-[0.28em] mb-1 flex items-center gap-1.5">
        {locked && <Lock className="w-3.5 h-3.5" />}
        {label}
      </p>
      <p className="text-white/90 text-xs sm:text-sm font-semibold px-4 text-center leading-tight mb-2">
        {players.length ? players.map((p) => p.name).join(" · ") : label}
      </p>
      <div
        className="text-white font-black leading-none tabular-nums"
        style={{ fontSize: "clamp(54px, 18vw, 130px)" }}
      >
        {score}
      </div>
      <p className="mt-3 text-white/75 text-[11px] font-semibold">
        {locked ? `🔒 ${label} Watch only (view only)` : "Tap +1 · Double tap −1"}
      </p>
    </button>
  );
}

export function WatchTab({
  state,
  onRefresh,
  notify,
  autoOpenLive,
  initialTeamMode = "all",
  onExit,
}: Props) {
  const { players, matches, todayDate } = state;
  const activeLive = useMemo(
    () => matches.find((m) => m.status === "live") || null,
    [matches]
  );

  const [teamMode, setTeamMode] = useState<WatchTeamMode>(initialTeamMode);
  const [matchMode, setMatchMode] = useState<"doubles" | "singles">("doubles");
  const [liveOpen, setLiveOpen] = useState(Boolean(autoOpenLive && activeLive));
  const [dismissedAutoOpen, setDismissedAutoOpen] = useState(false);
  const [redIds, setRedIds] = useState<string[]>([]);
  const [blueIds, setBlueIds] = useState<string[]>([]);
  const teamSize = matchMode === "singles" ? 1 : 2;
  const [targetPoints, setTargetPoints] = useState<number>(21);
  const [optimisticScores, setOptimisticScores] = useState<{
    matchId: string;
    a: number;
    b: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrTab, setQrTab] = useState<WatchTeamMode>("red");
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [wristSyncOn, setWristSyncOn] = useState(false);
  const [gameTransitionMsg, setGameTransitionMsg] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const prevLiveIdRef = useRef<string | null>(activeLive?.id ?? null);

  const qrWatchUrl = useMemo(() => {
    const suffix = qrTab === "all" ? "/watch" : `/watch?team=${qrTab}`;
    return typeof window !== "undefined" ? `${window.location.origin}${suffix}` : suffix;
  }, [qrTab]);

  useEffect(() => {
    if (!showQr) return;
    QRCode.toDataURL(qrWatchUrl, { width: 180, margin: 1 })
      .then(setQrUrl)
      .catch(() => {});
  }, [showQr, qrWatchUrl]);

  // Detect automatic transition to next game when the opposing watch caps a match
  useEffect(() => {
    const prevId = prevLiveIdRef.current;
    const currId = activeLive?.id ?? null;
    if (prevId && currId && prevId !== currId) {
      const prevMatch = matches.find((m) => m.id === prevId);
      if (prevMatch && prevMatch.status === "completed") {
        const wLabel = prevMatch.winner === "A" ? "Red" : "Blue";
        const msg = `🏆 ${wLabel} won ${prevMatch.score_a}–${prevMatch.score_b}! Saved to Ranks · Next game live (0–0)!`;
        const showTimer = window.setTimeout(() => {
          setGameTransitionMsg(msg);
          setOptimisticScores({ matchId: currId, a: 0, b: 0 });
        }, 0);
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate([80, 40, 80]);
        }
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
          winByTwo: true,
          matchDate: todayDate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not start live sync match.");
        return;
      }
      setOptimisticScores({ matchId: data.match.id, a: 0, b: 0 });
      await onRefresh();
      setLiveOpen(true);
      notify("Live match synced across Red & Blue Watches!");
    } finally {
      setSaving(false);
    }
  }

  const sendScoreDelta = useCallback(
    async (side: "A" | "B", delta: 1 | -1) => {
      if (!activeLive) return;
      if (teamMode === "red" && side === "B") return;
      if (teamMode === "blue" && side === "A") return;

      const baseA =
        optimisticScores?.matchId === activeLive.id
          ? optimisticScores.a
          : activeLive.score_a;
      const baseB =
        optimisticScores?.matchId === activeLive.id
          ? optimisticScores.b
          : activeLive.score_b;

      const nextA = side === "A" ? Math.max(0, baseA + delta) : baseA;
      const nextB = side === "B" ? Math.max(0, baseB + delta) : baseB;
      setOptimisticScores({ matchId: activeLive.id, a: nextA, b: nextB });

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
        body: JSON.stringify({ action, autoNext: delta === 1 }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        match?: Match;
        nextMatch?: Match;
      };
      if (!res.ok) return;

      if (data.match?.status === "completed" && data.nextMatch) {
        const wLabel = data.match.winner === "A" ? "Red" : "Blue";
        const msg = `🏆 ${wLabel} won ${data.match.score_a}–${data.match.score_b}! Saved to Ranks · Next game started (0–0)!`;
        setGameTransitionMsg(msg);
        setOptimisticScores({ matchId: data.nextMatch.id, a: 0, b: 0 });
        prevLiveIdRef.current = data.nextMatch.id;
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate([80, 40, 80]);
        }
        window.setTimeout(() => setGameTransitionMsg(null), 4000);
        await onRefresh();
        return;
      }

      if (data.match) {
        setOptimisticScores({
          matchId: data.match.id,
          a: data.match.score_a,
          b: data.match.score_b,
        });
      }
    },
    [activeLive, onRefresh, optimisticScores, teamMode]
  );

  // Sync live score to Bluetooth smartwatch Music Controls (Nothing CMF / Fire-Boltt / boAt)
  const liveScoreA = activeLive
    ? optimisticScores?.matchId === activeLive.id
      ? optimisticScores.a
      : activeLive.score_a
    : 0;
  const liveScoreB = activeLive
    ? optimisticScores?.matchId === activeLive.id
      ? optimisticScores.b
      : activeLive.score_b
    : 0;

  const toggleWristSync = useCallback(async () => {
    if (wristSyncOn) {
      audioRef.current?.pause();
      setWristSyncOn(false);
      notify("Wrist Music Sync paused.");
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
      notify("Wrist Music Sync ON — check Music screen on your watch!");
    } catch {
      notify("Tap again to allow Bluetooth watch media sync.");
    }
  }, [notify, wristSyncOn]);

  useEffect(() => {
    if (!wristSyncOn || typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    if (!activeLive) return;
    const ms = navigator.mediaSession;
    const teamTag =
      teamMode === "red"
        ? "Red Watch (⏭ +1 Red)"
        : teamMode === "blue"
          ? "Blue Watch (⏭ +1 Blue)"
          : "⏭ +1 Red · ⏮ +1 Blue";
    try {
      ms.metadata = new MediaMetadata({
        title: `Red ${liveScoreA} - ${liveScoreB} Blue`,
        artist: `${teamTag} · To ${activeLive.target_points}`,
        album: "DBS OJIs Live",
      });
      ms.playbackState = "playing";
    } catch {
      // Ignore on browsers without MediaMetadata constructor support
    }

    const onNext = () => {
      if (teamMode === "blue") void sendScoreDelta("B", 1);
      else void sendScoreDelta("A", 1);
    };
    const onPrev = () => {
      if (teamMode === "red") void sendScoreDelta("A", -1);
      else if (teamMode === "blue") void sendScoreDelta("B", -1);
      else void sendScoreDelta("B", 1);
    };
    ms.setActionHandler("nexttrack", onNext);
    ms.setActionHandler("previoustrack", onPrev);
    return () => {
      ms.setActionHandler("nexttrack", null);
      ms.setActionHandler("previoustrack", null);
    };
  }, [activeLive, liveScoreA, liveScoreB, sendScoreDelta, teamMode, wristSyncOn]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  async function finishLiveMatch() {
    if (!activeLive) return;
    if (liveScoreA === liveScoreB) {
      notify("Need a winner before ending, or tap Cancel.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/matches/${activeLive.id}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "finish_now",
          scoreA: liveScoreA,
          scoreB: liveScoreB,
          autoNext: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not finish match.");
        return;
      }
      setOptimisticScores(null);
      await onRefresh();
      setLiveOpen(false);
      notify("Match saved & session ended!");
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
      setOptimisticScores(null);
      await onRefresh();
      setLiveOpen(false);
      notify("Stopped live session.");
    } finally {
      setSaving(false);
    }
  }

  const showLiveScreen =
    Boolean(activeLive) && (liveOpen || (Boolean(autoOpenLive) && !dismissedAutoOpen));

  if (showLiveScreen && activeLive) {
    const cap = getCapForTarget(activeLive.target_points);
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-black">
        <div className="flex items-center justify-between px-3 py-2 bg-black text-white text-[11px] font-bold gap-2">
          <button
            type="button"
            onClick={() => {
              setLiveOpen(false);
              setDismissedAutoOpen(true);
            }}
            className="px-2 py-1 text-slate-300"
          >
            Back
          </button>
          <span className="flex items-center gap-1.5 text-emerald-300 truncate">
            <span className="w-2 h-2 rounded-full bg-lime-400 animate-ping shrink-0" />
            {teamMode === "red"
              ? "RED WATCH"
              : teamMode === "blue"
                ? "BLUE WATCH"
                : "LIVE"}{" "}
            · {activeLive.target_points} (cap {cap})
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void toggleWristSync()}
              title="Sync with Nothing/Fire-Boltt/boAt Music controls"
              className={`p-1.5 rounded-lg border ${
                wristSyncOn
                  ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                  : "border-slate-700 text-slate-400"
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={cancelLiveMatch}
              disabled={saving}
              title="End session / cancel current game"
              className="p-1.5 text-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={finishLiveMatch}
              disabled={saving}
              className="px-2 py-1 text-lime-300"
            >
              {saving ? "…" : "End"}
            </button>
          </div>
        </div>

        {gameTransitionMsg && (
          <div className="bg-emerald-500 text-slate-950 text-center text-xs font-extrabold py-2 px-3 animate-pulse">
            {gameTransitionMsg}
          </div>
        )}

        <div className="flex-1 flex flex-col sm:flex-row min-h-0">
          <TeamHalf
            color="red"
            label="Red"
            players={players.filter((p) => activeLive.team_a_ids.includes(p.id))}
            score={liveScoreA}
            locked={teamMode === "blue"}
            onPoint={(d) => void sendScoreDelta("A", d)}
          />
          <TeamHalf
            color="blue"
            label="Blue"
            players={players.filter((p) => activeLive.team_b_ids.includes(p.id))}
            score={liveScoreB}
            locked={teamMode === "red"}
            onPoint={(d) => void sendScoreDelta("B", d)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {activeLive && (
        <section className="rounded-3xl bg-emerald-950/60 border border-emerald-500/40 p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-extrabold text-emerald-300">
              <Radio className="w-4 h-4 animate-pulse" />
              Live Match Syncing (Auto-Next ON)
            </span>
            <span className="font-mono font-black text-white text-sm">
              {activeLive.score_a} - {activeLive.score_b}
            </span>
          </div>
          <p className="text-xs text-slate-200">
            Red:{" "}
            {activeLive.team_a_ids
              .map((id) => players.find((p) => p.id === id)?.name ?? "?")
              .join(" & ")}{" "}
            vs Blue:{" "}
            {activeLive.team_b_ids
              .map((id) => players.find((p) => p.id === id)?.name ?? "?")
              .join(" & ")}
          </p>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] font-bold">
            {(
              [
                { id: "red", label: "🔴 Red Watch" },
                { id: "blue", label: "🔵 Blue Watch" },
                { id: "all", label: "⚖️ Both Sides" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTeamMode(opt.id)}
                className={`py-2 rounded-xl border transition ${
                  teamMode === opt.id
                    ? "bg-white text-slate-950 border-white"
                    : "bg-slate-950/70 text-slate-300 border-slate-800"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setLiveOpen(true)}
            className="w-full py-2.5 rounded-2xl bg-emerald-500 text-slate-950 font-extrabold text-xs"
          >
            Open{" "}
            {teamMode === "red"
              ? "Red Watch"
              : teamMode === "blue"
                ? "Blue Watch"
                : "Split Screen"}{" "}
            Scoreboard
          </button>
        </section>
      )}

      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Watch className="w-4 h-4 text-rose-400" />
              Red &amp; Blue Watch Sync
            </h2>
            <p className="text-[11px] text-slate-400">
              Each team opens their own Watch URL: Red only scores Red, Blue only scores Blue, and capping auto-saves &amp; starts the next game.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowQr((v) => !v)}
            className="p-2 rounded-xl bg-slate-800 text-slate-200 shrink-0"
            title="Red & Blue Watch Links"
          >
            <QrCode className="w-4 h-4" />
          </button>
        </div>

        {showQr && (
          <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3 space-y-3">
            <div className="grid grid-cols-3 gap-1.5 text-[11px] font-bold">
              {(
                [
                  { id: "red", label: "🔴 Red Watch" },
                  { id: "blue", label: "🔵 Blue Watch" },
                  { id: "all", label: "⚖️ Shared" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setQrTab(t.id)}
                  className={`py-1.5 rounded-xl border ${
                    qrTab === t.id
                      ? "bg-emerald-500 text-slate-950 border-emerald-400"
                      : "bg-slate-900 text-slate-300 border-slate-800"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row items-center gap-3">
              {qrUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qrUrl} alt="Watch URL QR" className="w-24 h-24 rounded-xl bg-white p-1" />
              )}
              <div className="flex-1 min-w-0 space-y-2 w-full">
                <div className="text-[11px] text-slate-400">
                  {qrTab === "red"
                    ? "Red team opens this link (Red taps +1, Blue is locked view-only):"
                    : qrTab === "blue"
                      ? "Blue team opens this link (Blue taps +1, Red is locked view-only):"
                      : "Shared referee view (both halves clickable):"}
                </div>
                <div className="text-xs font-mono text-emerald-300 break-all bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-800">
                  {qrWatchUrl}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(qrWatchUrl);
                    notify(`Copied ${qrTab.toUpperCase()} Watch URL!`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-xs font-bold text-white"
                >
                  <Copy className="w-3.5 h-3.5 text-emerald-400" />
                  Copy Link
                </button>
              </div>
            </div>
            <p className="text-[10px] text-slate-400 leading-relaxed border-t border-slate-800 pt-2">
              <strong className="text-slate-300">Nothing / Fire-Boltt / boAt:</strong> these watches don&apos;t have a web browser, so open each team&apos;s Watch link on a phone paired to their watch and tap the <Bluetooth className="w-3 h-3 inline text-emerald-300" /> Bluetooth icon on the scoreboard to see scores on the watch&apos;s Music screen and tap Next (⏭) to add points for your team only.
            </p>
          </div>
        )}

        <div className="flex items-center justify-between text-xs bg-slate-950/70 rounded-xl px-3 py-2 border border-slate-800">
          <span className="text-slate-400 font-semibold">Match Target</span>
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

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-2">
            <p className="text-xs font-bold text-rose-200">
              Red ({redIds.length}/{teamSize})
            </p>
            {players.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id, "red")}
                className={`w-full text-left px-2 py-1.5 rounded-lg text-[11px] border ${
                  redIds.includes(p.id)
                    ? "bg-rose-500/30 border-rose-300 text-white"
                    : "bg-slate-950 border-slate-800 text-slate-400"
                }`}
              >
                {p.avatar} {p.name}
              </button>
            ))}
          </div>
          <div className="rounded-2xl bg-sky-950/40 border border-sky-500/30 p-3 space-y-2">
            <p className="text-xs font-bold text-sky-200">
              Blue ({blueIds.length}/{teamSize})
            </p>
            {players.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => toggle(p.id, "blue")}
                className={`w-full text-left px-2 py-1.5 rounded-lg text-[11px] border ${
                  blueIds.includes(p.id)
                    ? "bg-sky-500/30 border-sky-300 text-white"
                    : "bg-slate-950 border-slate-800 text-slate-400"
                }`}
              >
                {p.avatar} {p.name}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={startSyncedMatch}
          className="w-full py-3 rounded-2xl bg-gradient-to-r from-rose-500 to-sky-500 text-white font-extrabold disabled:opacity-50"
        >
          {saving ? "Starting…" : "Start Live Watch Sync"}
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
