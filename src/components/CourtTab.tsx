"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Crown,
  Play,
  RotateCcw,
  Shuffle,
  Sun,
  Swords,
  Timer,
  Trash2,
  Users,
} from "lucide-react";
import { getCapForTarget } from "@/lib/rules";
import { buildRotationQueue } from "@/lib/rotation";
import type { DashboardState, Match, Player } from "@/lib/types";
import { AnimatedCourtNumberSelector, AnimatedToggle } from "./AnimatedControls";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function CourtTab({ state, onRefresh, notify }: Props) {
  const { group, players, votes, matches, todayDate } = state;

  const inPlayerIds = useMemo(() => {
    const map = new Map(votes.map((v) => [v.player_id, v.status]));
    return players.filter((p) => map.get(p.id) === "in").map((p) => p.id);
  }, [players, votes]);

  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const presentIds = useMemo(() => {
    const set = new Set(inPlayerIds);
    for (const id of addedIds) set.add(id);
    for (const id of excludedIds) set.delete(id);
    return players.filter((p) => set.has(p.id)).map((p) => p.id);
  }, [inPlayerIds, addedIds, excludedIds, players]);

  const [selectedCourt, setSelectedCourt] = useState<number>(
    state.poll.court_number || 1
  );
  const [targetPoints, setTargetPoints] = useState<number>(group.default_target_points || 21);
  const [winByTwo, setWinByTwo] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);

  // Manual team pick state
  const [manualA, setManualA] = useState<string[]>([]);
  const [manualB, setManualB] = useState<string[]>([]);

  // Screen wake lock for courtside phones
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  // Courtside break / warm-up timer
  const [timerSecondsLeft, setTimerSecondsLeft] = useState<number>(0);
  const [timerRunning, setTimerRunning] = useState(false);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => {
      setTimerSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          notify("⏱️ Warm-up / break timer finished — ready on court!");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning, notify]);

  useEffect(() => {
    return () => {
      wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  async function toggleWakeLock() {
    if (wakeLockActive) {
      await wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> };
      };
      if (!nav.wakeLock) {
        notify("Screen Wake Lock is not supported on this browser.");
        return;
      }
      wakeLockRef.current = await nav.wakeLock.request("screen");
      setWakeLockActive(true);
      notify("Courtside mode: Screen will stay awake!");
    } catch {
      notify("Could not lock screen awake.");
    }
  }

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const todayMatches = useMemo(
    () => matches.filter((m) => m.match_date === todayDate),
    [matches, todayDate]
  );
  const liveMatches = todayMatches.filter((m) => m.status === "live");
  const queuedMatches = todayMatches.filter((m) => m.status === "queued");
  const completedToday = todayMatches.filter((m) => m.status === "completed");

  const presentPlayers = players.filter((p) => presentIds.includes(p.id));
  const rotationQueue = useMemo(
    () => buildRotationQueue(presentPlayers, todayMatches),
    [presentPlayers, todayMatches]
  );

  const livePlayerIds = useMemo(() => {
    const s = new Set<string>();
    for (const m of liveMatches) {
      m.team_a_ids.forEach((id) => s.add(id));
      m.team_b_ids.forEach((id) => s.add(id));
    }
    return s;
  }, [liveMatches]);

  function togglePresent(id: string) {
    if (presentIds.includes(id)) {
      setAddedIds((prev) => prev.filter((x) => x !== id));
      setExcludedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    } else {
      setExcludedIds((prev) => prev.filter((x) => x !== id));
      setAddedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
  }

  async function handleManualStart() {
    setBusy(true);
    try {
      const res = await fetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "manual",
          teamAIds: manualA,
          teamBIds: manualB,
          courtNumber: selectedCourt,
          targetPoints,
          winByTwo,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Invalid manual teams");
        return;
      }
      setManualA([]);
      setManualB([]);
      await onRefresh();
      notify(`Court ${selectedCourt} match is live!`);
    } finally {
      setBusy(false);
    }
  }

  async function handleScoreAction(
    matchId: string,
    action: "point_a" | "point_b" | "undo" | "delete" | "start"
  ) {
    const res = await fetch(`/api/matches/${matchId}/score`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || "Score update failed");
      return;
    }
    await onRefresh();
    if (data.match?.status === "completed") {
      const winTeam = data.match.winner === "A" ? "Team A" : "Team B";
      notify(`🏆 ${winTeam} wins ${data.match.score_a}-${data.match.score_b}! Ratings updated.`);
    }
  }

  function assignManual(playerId: string, team: "A" | "B") {
    if (team === "A") {
      setManualB((prev) => prev.filter((id) => id !== playerId));
      setManualA((prev) =>
        prev.includes(playerId)
          ? prev.filter((id) => id !== playerId)
          : prev.length < 2
          ? [...prev, playerId]
          : prev
      );
    } else {
      setManualA((prev) => prev.filter((id) => id !== playerId));
      setManualB((prev) =>
        prev.includes(playerId)
          ? prev.filter((id) => id !== playerId)
          : prev.length < 2
          ? [...prev, playerId]
          : prev
      );
    }
  }

  return (
    <div className="space-y-4">
      {/* Live Scoreboards */}
      {liveMatches.map((match) => (
        <LiveMatchCard
          key={match.id}
          match={match}
          playerMap={playerMap}
          wakeLockActive={wakeLockActive}
          onToggleWakeLock={toggleWakeLock}
          onAction={(action) => handleScoreAction(match.id, action)}
        />
      ))}

      {/* Queued Matches */}
      {queuedMatches.length > 0 && (
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
            Up Next in Queue
          </div>
          {queuedMatches.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-2 rounded-2xl bg-slate-950/70 border border-slate-800 p-3"
            >
              <div className="text-xs text-slate-200">
                <span className="font-bold text-emerald-300">
                  Court {m.court_number}:
                </span>{" "}
                {m.team_a_ids.map((id) => playerMap.get(id)?.name).join(" & ")}{" "}
                <span className="text-slate-500">vs</span>{" "}
                {m.team_b_ids.map((id) => playerMap.get(id)?.name).join(" & ")}
              </div>
              <button
                onClick={() => handleScoreAction(m.id, "start")}
                className="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold flex items-center gap-1"
              >
                <Play className="w-3 h-3" /> Start
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Manual Match Builder */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Swords className="w-4 h-4 text-emerald-400" />
            Set Up Match (Manual)
          </h3>
          <p className="text-[11px] text-slate-400">
            {presentIds.length} checked in · Tap A or B for 1v1 Singles or 2v2 Doubles
          </p>
        </div>

        <AnimatedCourtNumberSelector
          label="Court #"
          value={selectedCourt}
          onChange={setSelectedCourt}
        />

        {/* Present Players Chips */}
        <div>
          <div className="text-xs font-semibold text-slate-400 mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> Who is at the court right now?
            </span>
            <span className="text-emerald-300">{presentIds.length} selected</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {players.map((p) => {
              const selected = presentIds.includes(p.id);
              const onCourt = livePlayerIds.has(p.id);
              return (
                <button
                  key={p.id}
                  onClick={() => togglePresent(p.id)}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition ${
                    selected
                      ? "bg-emerald-500/20 border-emerald-400 text-emerald-100"
                      : "bg-slate-950/60 border-slate-800 text-slate-400"
                  }`}
                >
                  <span>{p.avatar}</span>
                  <span>{p.name}</span>
                  {onCourt && (
                    <span className="w-1.5 h-1.5 rounded-full bg-lime-400 animate-pulse" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Target Score */}
        <div className="space-y-2.5">
          <div className="text-[11px] font-semibold text-slate-400">
            Match Target
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { pts: 21, label: "21 pts", sub: "Cap 30" },
              { pts: 15, label: "15 pts", sub: "Cap 21" },
              { pts: 11, label: "11 pts", sub: "Cap 15" },
            ].map((opt) => (
              <button
                key={opt.pts}
                type="button"
                onClick={() => setTargetPoints(opt.pts)}
                className={`py-2 px-2 rounded-2xl border text-center transition-all duration-200 active:scale-95 ${
                  targetPoints === opt.pts
                    ? "bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/20 scale-[1.02]"
                    : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600"
                }`}
              >
                <div className="text-xs font-extrabold">{opt.label}</div>
                <div
                  className={`text-[10px] ${
                    targetPoints === opt.pts ? "text-slate-900 font-bold" : "text-slate-500"
                  }`}
                >
                  {opt.sub}
                </div>
              </button>
            ))}
          </div>
          <AnimatedToggle
            checked={winByTwo}
            label="Win by 2 at Deuce"
            hint={winByTwo ? "Requires 2-point lead up to the cap" : "Sudden death — first to target wins"}
            onChange={setWinByTwo}
          />
        </div>

        {/* Manual Team Picker */}
        <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-300">
              {manualA.length === 1 && manualB.length === 1
                ? "Mode: Singles (1v1)"
                : "Mode: Doubles (2v2)"}
            </span>
            {(manualA.length > 0 || manualB.length > 0) && (
              <button
                onClick={() => {
                  setManualA([]);
                  setManualB([]);
                }}
                className="text-[11px] font-semibold text-slate-400 hover:text-white"
              >
                Clear Picks
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="font-bold text-emerald-300 mb-1">
                Team A ({manualA.length}/2)
              </div>
              <div className="min-h-[34px] rounded-xl bg-slate-900 border border-slate-800 p-2 text-slate-200">
                {manualA.length
                  ? manualA.map((id) => playerMap.get(id)?.name).join(" & ")
                  : "Tap A below"}
              </div>
            </div>
            <div>
              <div className="font-bold text-sky-300 mb-1">
                Team B ({manualB.length}/2)
              </div>
              <div className="min-h-[34px] rounded-xl bg-slate-900 border border-slate-800 p-2 text-slate-200">
                {manualB.length
                  ? manualB.map((id) => playerMap.get(id)?.name).join(" & ")
                  : "Tap B below"}
              </div>
            </div>
          </div>

          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            {rotationQueue.map(({ player: p, gamesPlayed }) => {
              const isLive = livePlayerIds.has(p.id);
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between text-xs bg-slate-900/70 rounded-xl px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span>{p.avatar}</span>
                    <span className="font-medium text-white truncate">{p.name}</span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        isLive
                          ? "bg-lime-400/20 text-lime-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {isLive ? "LIVE" : `${gamesPlayed}G`}
                    </span>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      onClick={() => assignManual(p.id, "A")}
                      className={`px-3 py-1 rounded-lg font-bold ${
                        manualA.includes(p.id)
                          ? "bg-emerald-500 text-slate-950"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      A
                    </button>
                    <button
                      onClick={() => assignManual(p.id, "B")}
                      className={`px-3 py-1 rounded-lg font-bold ${
                        manualB.includes(p.id)
                          ? "bg-sky-400 text-slate-950"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      B
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            disabled={busy || manualA.length === 0 || manualA.length !== manualB.length}
            onClick={handleManualStart}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-lime-400 hover:brightness-105 text-slate-950 font-extrabold text-sm shadow-lg shadow-emerald-500/20 disabled:opacity-40"
          >
            {busy
              ? "Starting Match..."
              : `Start ${
                  manualA.length === 1 && manualB.length === 1 ? "Singles" : "Doubles"
                } on Court ${selectedCourt}`}
          </button>
        </div>
      </div>

      {/* Completed Matches Today */}
      {/* Courtside Warm-up / Break Timer */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Timer className="w-4 h-4 text-sky-400" />
          <span className="text-xs font-bold text-white">Courtside Timer</span>
          {timerSecondsLeft > 0 && (
            <span
              className={`font-mono font-extrabold text-sm px-2 py-0.5 rounded-lg ${
                timerSecondsLeft <= 15
                  ? "bg-amber-500/20 text-amber-300 animate-pulse"
                  : "bg-sky-500/15 text-sky-300"
              }`}
            >
              {Math.floor(timerSecondsLeft / 60)}:
              {String(timerSecondsLeft % 60).padStart(2, "0")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {[120, 180, 300].map((secs) => (
            <button
              key={secs}
              type="button"
              onClick={() => {
                setTimerSecondsLeft(secs);
                setTimerRunning(true);
              }}
              className="px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 transition cursor-pointer"
            >
              {secs / 60}m
            </button>
          ))}
          {timerSecondsLeft > 0 && (
            <button
              type="button"
              onClick={() => {
                setTimerRunning(false);
                setTimerSecondsLeft(0);
              }}
              className="px-2 py-1 rounded-xl bg-rose-500/15 text-rose-300 text-[11px] font-semibold cursor-pointer"
            >
              Stop
            </button>
          )}
        </div>
      </div>

      {completedToday.length > 0 && (
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            Completed Today ({completedToday.length})
          </h3>
          <div className="space-y-2.5">
            {completedToday.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-2"
              >
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-400">
                    Court {m.court_number} · {m.mode === "singles" ? "Singles" : "Doubles"} ·{" "}
                    {m.format_label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await fetch("/api/matches", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              mode: "manual",
                              teamAIds: m.team_a_ids,
                              teamBIds: m.team_b_ids,
                              courtNumber: m.court_number,
                              targetPoints: m.target_points,
                              winByTwo: m.win_by_two,
                            }),
                          });
                          if (res.ok) {
                            await onRefresh();
                            notify("Rematch started!");
                          }
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                      title="Start immediate rematch with same teams"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Rematch
                    </button>
                    {m.mode === "doubles" && m.team_a_ids.length === 2 && m.team_b_ids.length === 2 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const res = await fetch("/api/matches", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                mode: "manual",
                                teamAIds: [m.team_a_ids[0], m.team_b_ids[0]],
                                teamBIds: [m.team_b_ids[1], m.team_a_ids[1]],
                                courtNumber: m.court_number,
                                targetPoints: m.target_points,
                                winByTwo: m.win_by_two,
                              }),
                            });
                            if (res.ok) {
                              await onRefresh();
                              notify("Swapped partners for next game!");
                            }
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2 py-0.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        title="Swap partners between teams"
                      >
                        <Shuffle className="w-3 h-3" />
                        Mix
                      </button>
                    )}
                    <span className="font-mono font-extrabold text-sm text-white ml-1">
                      {m.score_a} - {m.score_b}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs gap-2">
                  <div
                    className={`flex-1 font-semibold ${
                      m.winner === "A" ? "text-emerald-300" : "text-slate-400"
                    }`}
                  >
                    {m.winner === "A" && "🏆 "}
                    {m.team_a_ids
                      .map((id) => `${playerMap.get(id)?.avatar ?? ""} ${playerMap.get(id)?.name ?? ""}`)
                      .join(" & ")}
                  </div>
                  <span className="text-slate-600 text-[10px]">vs</span>
                  <div
                    className={`flex-1 text-right font-semibold ${
                      m.winner === "B" ? "text-sky-300" : "text-slate-400"
                    }`}
                  >
                    {m.winner === "B" && "🏆 "}
                    {m.team_b_ids
                      .map((id) => `${playerMap.get(id)?.avatar ?? ""} ${playerMap.get(id)?.name ?? ""}`)
                      .join(" & ")}
                  </div>
                </div>
                {m.rating_changes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/80">
                    {m.rating_changes.map((rc) => {
                      const p = playerMap.get(rc.playerId);
                      const sign = rc.delta >= 0 ? "+" : "";
                      return (
                        <span
                          key={rc.playerId}
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-lg border ${
                            rc.delta > 0
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                              : rc.delta < 0
                              ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                              : "bg-slate-800 border-slate-700 text-slate-400"
                          }`}
                        >
                          {p?.name}: {rc.before.toFixed(2)}→{rc.after.toFixed(2)} ({sign}
                          {rc.delta.toFixed(2)})
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function LiveMatchCard({
  match,
  playerMap,
  wakeLockActive,
  onToggleWakeLock,
  onAction,
}: {
  match: Match;
  playerMap: Map<string, Player>;
  wakeLockActive: boolean;
  onToggleWakeLock: () => void;
  onAction: (action: "point_a" | "point_b" | "undo" | "delete") => void;
}) {
  const cap = getCapForTarget(match.target_points);
  const lastScorer = match.score_history[match.score_history.length - 1];
  const isGamePointA =
    match.score_a >= match.target_points - 1 && match.score_a > match.score_b;
  const isGamePointB =
    match.score_b >= match.target_points - 1 && match.score_b > match.score_a;
  const isDeuce =
    match.win_by_two &&
    match.score_a >= match.target_points - 1 &&
    match.score_a === match.score_b;

  const teamRating = (ids: string[]) => {
    if (ids.length === 0) return "0.00";
    const avg =
      ids.reduce((acc, id) => {
        const p = playerMap.get(id);
        return acc + (p ? (match.mode === "singles" ? p.singles_rating : p.doubles_rating) : 0);
      }, 0) / ids.length;
    return avg.toFixed(2);
  };

  return (
    <div className="rounded-3xl bg-gradient-to-b from-slate-900 to-slate-950 border-2 border-emerald-500/50 p-4 shadow-2xl space-y-3">
      {/* Top Status Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-lime-400 animate-ping" />
            LIVE · Court {match.court_number}
          </span>
          <span className="text-[11px] text-slate-400">
            Target {match.target_points} (Cap {cap})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onToggleWakeLock}
            title="Keep screen awake"
            className={`p-1.5 rounded-lg border text-xs ${
              wakeLockActive
                ? "bg-amber-400/20 border-amber-400 text-amber-300"
                : "bg-slate-800 border-slate-700 text-slate-400"
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onAction("undo")}
            disabled={match.score_history.length === 0}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 disabled:opacity-40 flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Undo
          </button>
          <button
            onClick={() => onAction("delete")}
            title="Cancel unfinished match (ratings unaffected)"
            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Deuce / Game Point Pill */}
      {(isDeuce || isGamePointA || isGamePointB) && (
        <div className="text-center">
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 border border-amber-400/40 px-3 py-0.5 text-xs font-extrabold text-amber-300">
            <Crown className="w-3.5 h-3.5" />
            {isDeuce
              ? "DEUCE! Win by 2"
              : isGamePointA
              ? "GAME POINT — Team A"
              : "GAME POINT — Team B"}
          </span>
        </div>
      )}

      {/* Giant Tap Pads */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onAction("point_a")}
          className={`relative rounded-3xl p-4 border-2 text-left transition active:scale-[0.97] select-none flex flex-col justify-between min-h-[168px] ${
            lastScorer === "A"
              ? "bg-emerald-500/20 border-emerald-400 shadow-lg shadow-emerald-500/15"
              : "bg-slate-900 border-slate-700 hover:border-emerald-500/50"
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              <span>Team A · {teamRating(match.team_a_ids)}</span>
              {lastScorer === "A" && (
                <span className="px-1.5 py-0.5 rounded bg-lime-400 text-slate-950 text-[10px]">
                  SERVE {match.score_a % 2 === 0 ? "R" : "L"}
                </span>
              )}
            </div>
            <div className="text-sm font-bold text-white leading-tight">
              {match.team_a_ids.map((id) => {
                const p = playerMap.get(id);
                return (
                  <div key={id} className="truncate">
                    {p?.avatar} {p?.name}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex items-end justify-between mt-3">
            <span className="text-5xl font-black font-mono text-white">
              {match.score_a}
            </span>
            <span className="px-3 py-1.5 rounded-2xl bg-emerald-500 text-slate-950 font-black text-sm">
              +1
            </span>
          </div>
        </button>

        <button
          onClick={() => onAction("point_b")}
          className={`relative rounded-3xl p-4 border-2 text-left transition active:scale-[0.97] select-none flex flex-col justify-between min-h-[168px] ${
            lastScorer === "B"
              ? "bg-sky-500/20 border-sky-400 shadow-lg shadow-sky-500/15"
              : "bg-slate-900 border-slate-700 hover:border-sky-500/50"
          }`}
        >
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-sky-300">
              <span>Team B · {teamRating(match.team_b_ids)}</span>
              {lastScorer === "B" && (
                <span className="px-1.5 py-0.5 rounded bg-sky-400 text-slate-950 text-[10px]">
                  SERVE {match.score_b % 2 === 0 ? "R" : "L"}
                </span>
              )}
            </div>
            <div className="text-sm font-bold text-white leading-tight">
              {match.team_b_ids.map((id) => {
                const p = playerMap.get(id);
                return (
                  <div key={id} className="truncate">
                    {p?.avatar} {p?.name}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex items-end justify-between mt-3">
            <span className="text-5xl font-black font-mono text-white">
              {match.score_b}
            </span>
            <span className="px-3 py-1.5 rounded-2xl bg-sky-400 text-slate-950 font-black text-sm">
              +1
            </span>
          </div>
        </button>
      </div>
    </div>
  );
}
