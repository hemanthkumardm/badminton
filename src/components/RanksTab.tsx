"use client";

import { useMemo, useState } from "react";
import { CalendarDays, Flame, Settings2, Trophy } from "lucide-react";
import type { DashboardState, Player } from "@/lib/types";

function shiftIsoDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

function PlayerChip({
  player,
  tone,
  onClick,
}: {
  player: Player;
  tone: "red" | "blue" | "idle";
  onClick: () => void;
}) {
  const cls =
    tone === "red"
      ? "bg-rose-500/20 border-rose-400 text-rose-100"
      : tone === "blue"
        ? "bg-sky-500/20 border-sky-400 text-sky-100"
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
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [teamA, setTeamA] = useState<string[]>([]);
  const [teamB, setTeamB] = useState<string[]>([]);
  const [winner, setWinner] = useState<"A" | "B" | null>(null);
  const [scoreAInput, setScoreAInput] = useState("");
  const [scoreBInput, setScoreBInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [showPoints, setShowPoints] = useState(false);
  const [winPts, setWinPts] = useState(group.win_points);
  const [closePts, setClosePts] = useState(group.close_loss_points);
  const [attPts, setAttPts] = useState(group.attendance_points);
  const [upsetPts, setUpsetPts] = useState(group.upset_bonus);

  const yesterdayDate = useMemo(() => shiftIsoDate(todayDate, -1), [todayDate]);
  const twoDaysAgoDate = useMemo(() => shiftIsoDate(todayDate, -2), [todayDate]);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const liveMatch = matches.find((m) => m.status === "live") || null;
  const selectedResults = matches.filter(
    (m) => m.match_date === selectedDate && m.status === "completed"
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
      if (winner === "A") setWinner(null);
      return;
    }
    if (side === "B") {
      setTeamB((prev) => prev.filter((x) => x !== id));
      if (winner === "B") setWinner(null);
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
      notify("Pick 2 Red and 2 Blue players.");
      return;
    }
    const hasCustomScores = scoreAInput.trim() !== "" || scoreBInput.trim() !== "";
    let finalA = winner === "A" ? 21 : 0;
    let finalB = winner === "B" ? 21 : 0;

    if (hasCustomScores) {
      finalA = Math.max(0, Number(scoreAInput || 0));
      finalB = Math.max(0, Number(scoreBInput || 0));
      if (finalA === finalB) {
        notify("Scores cannot be tied — enter a winner.");
        return;
      }
      if (winner === "A" && finalA < finalB) {
        notify("Red score is lower than Blue score.");
        return;
      }
      if (winner === "B" && finalB < finalA) {
        notify("Blue score is lower than Red score.");
        return;
      }
    } else if (!winner) {
      notify("Select which team won (or enter scores).");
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
          scoreA: finalA,
          scoreB: finalB,
          matchDate: selectedDate || todayDate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not save result.");
        return;
      }
      setTeamA([]);
      setTeamB([]);
      setWinner(null);
      setScoreAInput("");
      setScoreBInput("");
      await onRefresh();
      notify(
        selectedDate === todayDate
          ? "Saved today's result."
          : `Saved result for ${selectedDate}.`
      );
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
      setShowPoints(false);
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
            <p className="text-[11px] text-slate-400">Doubles only · wins update ranks</p>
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
                    {entry.doublesWins}W · {entry.doublesLosses}L · Rating{" "}
                    <span className="text-emerald-300 font-semibold font-mono">
                      {entry.player.doubles_rating.toFixed(2)}
                    </span>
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
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <CalendarDays className="w-4 h-4 text-emerald-400" />
              Log Match Result
            </h3>
            <p className="text-[11px] text-slate-400">
              Pick date, 2 Red + 2 Blue players, then choose who won.
            </p>
          </div>
          {selectedDate !== todayDate && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
              Backdating {selectedDate.slice(5)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { date: todayDate, label: "Today" },
            { date: yesterdayDate, label: "Yesterday" },
            { date: twoDaysAgoDate, label: "2 days ago" },
          ].map((opt) => (
            <button
              key={opt.date}
              type="button"
              onClick={() => setSelectedDate(opt.date)}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition ${
                selectedDate === opt.date
                  ? "bg-emerald-500 border-emerald-400 text-slate-950"
                  : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <input
            type="date"
            max={todayDate}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value || todayDate)}
            aria-label="Match date"
            className="flex-1 min-w-[130px] rounded-xl bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-white"
          />
        </div>

        <form onSubmit={saveResult} className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {players.map((p) => {
              const side = teamOf(p.id);
              return (
                <PlayerChip
                  key={p.id}
                  player={p}
                  tone={side === "A" ? "red" : side === "B" ? "blue" : "idle"}
                  onClick={() => togglePlayer(p.id)}
                />
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-2xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-1.5">
              <div className="font-bold text-rose-200">Red</div>
              <div className="text-slate-300 min-h-8">
                {teamA.length ? names(teamA) : "Tap 2 players"}
              </div>
            </div>
            <div className="rounded-2xl bg-sky-950/40 border border-sky-500/30 p-3 space-y-1.5">
              <div className="font-bold text-sky-200">Blue</div>
              <div className="text-slate-300 min-h-8">
                {teamB.length ? names(teamB) : "Tap 2 players"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={0}
              max={30}
              value={scoreAInput}
              onChange={(e) => {
                const v = e.target.value;
                setScoreAInput(v);
                const b = Number(scoreBInput || 0);
                if (v !== "" && Number(v) > b) setWinner("A");
                else if (scoreBInput !== "" && b > Number(v || 0)) setWinner("B");
              }}
              placeholder="Red score (optional)"
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white placeholder:text-slate-500"
            />
            <input
              type="number"
              min={0}
              max={30}
              value={scoreBInput}
              onChange={(e) => {
                const v = e.target.value;
                setScoreBInput(v);
                const a = Number(scoreAInput || 0);
                if (v !== "" && Number(v) > a) setWinner("B");
                else if (scoreAInput !== "" && a > Number(v || 0)) setWinner("A");
              }}
              placeholder="Blue score (optional)"
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white placeholder:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setWinner("A")}
              disabled={teamA.length !== 2}
              className={`py-2.5 rounded-2xl text-xs font-extrabold border disabled:opacity-40 ${
                winner === "A"
                  ? "bg-rose-500 border-rose-300 text-white"
                  : "bg-rose-950/40 border-rose-500/30 text-rose-200"
              }`}
            >
              Red won
            </button>
            <button
              type="button"
              onClick={() => setWinner("B")}
              disabled={teamB.length !== 2}
              className={`py-2.5 rounded-2xl text-xs font-extrabold border disabled:opacity-40 ${
                winner === "B"
                  ? "bg-sky-500 border-sky-300 text-white"
                  : "bg-sky-950/40 border-sky-500/30 text-sky-200"
              }`}
            >
              Blue won
            </button>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 rounded-2xl bg-emerald-500 text-slate-950 font-extrabold text-sm disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save result"}
          </button>
        </form>

        {liveMatch && (
          <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/35 px-3 py-2 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-emerald-200 font-semibold">
              <span className="w-2 h-2 rounded-full bg-lime-400 animate-ping" />
              Live on Watch: {names(liveMatch.team_a_ids)} vs {names(liveMatch.team_b_ids)}
            </span>
            <span className="font-mono font-black text-white">
              {liveMatch.score_a} - {liveMatch.score_b}
            </span>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-400">
            {selectedDate === todayDate ? "Today's logged matches" : `Matches on ${selectedDate}`} (
            {selectedResults.length})
          </div>
          {selectedResults.map((m) => {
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
                <span className="text-[10px] font-bold uppercase tracking-wide text-lime-300 shrink-0 font-mono">
                  {m.score_a}-{m.score_b} · {redWon ? "Red" : "Blue"}
                </span>
              </div>
            );
          })}
          {selectedResults.length === 0 && (
            <p className="text-[11px] text-slate-500">
              No results logged for {selectedDate === todayDate ? "today" : selectedDate}.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
