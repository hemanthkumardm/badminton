"use client";

import { useMemo, useState } from "react";
import { Flame, Settings2, Trophy } from "lucide-react";
import type { DashboardState, Player } from "@/lib/types";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

function PlayerChip({
  player,
  selected,
  tone,
  onClick,
}: {
  player: Player;
  selected: boolean;
  tone: "red" | "blue" | "idle";
  onClick: () => void;
}) {
  const cls =
    tone === "red"
      ? "bg-rose-500/20 border-rose-400 text-rose-100"
      : tone === "blue"
        ? "bg-sky-500/20 border-sky-400 text-sky-100"
        : selected
          ? "bg-slate-700 border-slate-500 text-white"
          : "bg-slate-950 border-slate-800 text-slate-400";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border ${cls}`}
    >
      {player.avatar} {player.name}
    </button>
  );
}

export function RanksTab({ state, onRefresh, notify }: Props) {
  const { group, players, leaderboard, matches, todayDate } = state;
  const [teamA, setTeamA] = useState<string[]>([]);
  const [teamB, setTeamB] = useState<string[]>([]);
  const [scoreA, setScoreA] = useState("");
  const [scoreB, setScoreB] = useState("");
  const [saving, setSaving] = useState(false);
  const [showPoints, setShowPoints] = useState(false);
  const [winPts, setWinPts] = useState(group.win_points);
  const [closePts, setClosePts] = useState(group.close_loss_points);
  const [attPts, setAttPts] = useState(group.attendance_points);
  const [upsetPts, setUpsetPts] = useState(group.upset_bonus);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const todayResults = matches.filter(
    (m) => m.match_date === todayDate && m.status === "completed"
  );

  function teamOf(id: string): "A" | "B" | null {
    if (teamA.includes(id)) return "A";
    if (teamB.includes(id)) return "B";
    return null;
  }

  function togglePlayer(id: string) {
    const side = teamOf(id);
    if (side === "A") {
      setTeamA((prev) => prev.filter((x) => x !== id));
      return;
    }
    if (side === "B") {
      setTeamB((prev) => prev.filter((x) => x !== id));
      return;
    }
    if (teamA.length < 2) {
      setTeamA((prev) => [...prev, id]);
      return;
    }
    if (teamB.length < 2) {
      setTeamB((prev) => [...prev, id]);
    }
  }

  async function saveResult(e: React.FormEvent) {
    e.preventDefault();
    if (teamA.length !== 2 || teamB.length !== 2) {
      notify("Pick 2 players for Red and 2 for Blue.");
      return;
    }
    const a = Number(scoreA);
    const b = Number(scoreB);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0 || a === b) {
      notify("Enter both scores. Winner must have the higher score.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record",
          teamAIds: teamA,
          teamBIds: teamB,
          scoreA: a,
          scoreB: b,
          matchDate: todayDate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not save result.");
        return;
      }
      setScoreA("");
      setScoreB("");
      setTeamA([]);
      setTeamB([]);
      await onRefresh();
      notify("Today's result saved.");
    } finally {
      setSaving(false);
    }
  }

  async function saveWinPoints(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/group", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_settings",
        winPoints: winPts,
        closeLossPoints: closePts,
        attendancePoints: attPts,
        upsetBonus: upsetPts,
      }),
    });
    if (res.ok) {
      await onRefresh();
      notify("Win points saved.");
    }
  }

  function names(ids: string[]) {
    return ids
      .map((id) => {
        const p = playerMap.get(id);
        return p ? `${p.avatar} ${p.name}` : "?";
      })
      .join(" & ");
  }

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              Ranks
            </h2>
            <p className="text-[11px] text-slate-400">Doubles only · ranked by win points</p>
          </div>
          <button
            type="button"
            onClick={() => setShowPoints((v) => !v)}
            className="p-2 rounded-xl bg-slate-800 text-slate-300"
            title="Win points"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>

        {showPoints && (
          <form
            onSubmit={saveWinPoints}
            className="rounded-2xl bg-slate-950 border border-slate-800 p-3 grid grid-cols-2 gap-2 text-xs"
          >
            <label className="space-y-1">
              <span className="text-slate-400">Win</span>
              <input
                type="number"
                min={1}
                value={winPts}
                onChange={(e) => setWinPts(Number(e.target.value))}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Close loss</span>
              <input
                type="number"
                min={0}
                value={closePts}
                onChange={(e) => setClosePts(Number(e.target.value))}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Played today</span>
              <input
                type="number"
                min={0}
                value={attPts}
                onChange={(e) => setAttPts(Number(e.target.value))}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Upset bonus</span>
              <input
                type="number"
                min={0}
                value={upsetPts}
                onChange={(e) => setUpsetPts(Number(e.target.value))}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-2 py-1.5 text-white"
              />
            </label>
            <button
              type="submit"
              className="col-span-2 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold"
            >
              Save win points
            </button>
          </form>
        )}

        <div className="space-y-2">
          {leaderboard.map((entry, idx) => (
            <div
              key={entry.player.id}
              className={`rounded-2xl border p-3 flex items-center justify-between gap-3 ${
                idx === 0
                  ? "bg-amber-500/10 border-amber-400/35"
                  : "bg-slate-950/60 border-slate-800"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-7 text-center font-extrabold text-sm text-slate-300">
                  {idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`}
                </span>
                <span className="text-2xl">{entry.player.avatar}</span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm text-white truncate">
                      {entry.player.name}
                    </span>
                    {entry.currentStreak >= 2 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-orange-500/20 text-orange-300">
                        <Flame className="w-3 h-3" /> {entry.currentStreak}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {entry.doublesWins}W · {entry.doublesLosses}L · rating{" "}
                    {entry.player.doubles_rating.toFixed(2)}
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-base font-black font-mono text-emerald-300">
                  {entry.points}
                </div>
                {entry.todayPoints > 0 && (
                  <div className="text-[10px] font-bold text-lime-300">
                    +{entry.todayPoints} today
                  </div>
                )}
              </div>
            </div>
          ))}
          {leaderboard.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-4">No players yet.</p>
          )}
        </div>
      </section>

      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h3 className="text-sm font-bold text-white">Today&apos;s results</h3>
        <p className="text-[11px] text-slate-400">
          Pick 2 Red + 2 Blue, then enter the final score. Ranks update from this.
        </p>

        <form onSubmit={saveResult} className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {players.map((p) => {
              const side = teamOf(p.id);
              return (
                <PlayerChip
                  key={p.id}
                  player={p}
                  selected={Boolean(side)}
                  tone={side === "A" ? "red" : side === "B" ? "blue" : "idle"}
                  onClick={() => togglePlayer(p.id)}
                />
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-2xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-2">
              <div className="font-bold text-rose-200">Red</div>
              <div className="text-slate-300 min-h-8">
                {teamA.length ? names(teamA) : "Tap 2 players"}
              </div>
              <input
                type="number"
                min="0"
                inputMode="numeric"
                value={scoreA}
                onChange={(e) => setScoreA(e.target.value)}
                placeholder="Score"
                className="w-full rounded-xl bg-slate-950 border border-rose-500/30 px-3 py-2 text-white"
              />
            </div>
            <div className="rounded-2xl bg-sky-950/40 border border-sky-500/30 p-3 space-y-2">
              <div className="font-bold text-sky-200">Blue</div>
              <div className="text-slate-300 min-h-8">
                {teamB.length ? names(teamB) : "Tap 2 players"}
              </div>
              <input
                type="number"
                min="0"
                inputMode="numeric"
                value={scoreB}
                onChange={(e) => setScoreB(e.target.value)}
                placeholder="Score"
                className="w-full rounded-xl bg-slate-950 border border-sky-500/30 px-3 py-2 text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 rounded-2xl bg-emerald-500 text-slate-950 font-extrabold text-sm disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save result"}
          </button>
        </form>

        <div className="space-y-1.5">
          {todayResults.map((m) => {
            const redWon = m.winner === "A";
            return (
              <div
                key={m.id}
                className="rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2 text-xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className={redWon ? "text-rose-200 font-semibold" : "text-slate-400"}>
                    {names(m.team_a_ids)}
                  </span>
                  <span className="text-slate-600"> vs </span>
                  <span className={!redWon ? "text-sky-200 font-semibold" : "text-slate-400"}>
                    {names(m.team_b_ids)}
                  </span>
                </div>
                <span className="font-mono font-black text-white shrink-0">
                  {m.score_a}–{m.score_b}
                </span>
              </div>
            );
          })}
          {todayResults.length === 0 && (
            <p className="text-[11px] text-slate-500">No results logged today.</p>
          )}
        </div>
      </section>
    </div>
  );
}
