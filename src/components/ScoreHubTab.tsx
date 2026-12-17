"use client";

import { useMemo, useState } from "react";
import { CalendarDays, Copy, Trash2, Users } from "lucide-react";
import type { DashboardState } from "@/lib/types";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  onOpenAuth: () => void;
  notify: (msg: string) => void;
}

export function ScoreHubTab({ state, onRefresh, onOpenAuth, notify }: Props) {
  const { players, matches, currentPlayer, todayDate, group } = state;
  const [date, setDate] = useState(todayDate);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const dates = useMemo(() => {
    const set = new Set(matches.map((m) => m.match_date));
    set.add(todayDate);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [matches, todayDate]);

  const dayMatches = matches
    .filter((m) => m.match_date === date && m.status === "completed")
    .sort((a, b) => (b.completed_at || b.created_at).localeCompare(a.completed_at || a.created_at));

  function names(ids: string[]) {
    return ids
      .map((id) => {
        const p = playerMap.get(id);
        return p ? `${p.avatar} ${p.name}` : "?";
      })
      .join(" & ");
  }

  async function handleRemovePlayer(id: string, name: string) {
    const res = await fetch(`/api/players/register?id=${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      notify(data.error || "Could not remove player");
      return;
    }
    await onRefresh();
    notify(`Removed ${name}`);
  }

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-emerald-400" />
            Score Hub
          </h2>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(group.invite_code);
              notify(`Copied ${group.invite_code}`);
            }}
            className="px-2.5 py-1 rounded-xl bg-slate-800 text-[11px] font-mono font-bold text-emerald-300 flex items-center gap-1"
          >
            <Copy className="w-3 h-3" />
            {group.invite_code}
          </button>
        </div>

        <label className="block space-y-1.5">
          <span className="text-[11px] font-semibold text-slate-400">Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full rounded-2xl bg-slate-950 border border-slate-800 px-3 py-2.5 text-sm text-white"
          />
        </label>

        {dates.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {dates.slice(0, 10).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDate(d)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                  d === date
                    ? "bg-emerald-500 text-slate-950"
                    : "bg-slate-950 border border-slate-800 text-slate-400"
                }`}
              >
                {d === todayDate ? "Today" : d.slice(5)}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          {dayMatches.map((m) => {
            const redWon = m.winner === "A";
            return (
              <div
                key={m.id}
                className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 text-xs space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-wide text-slate-500">
                    Doubles
                  </span>
                  <span className="font-mono font-black text-white text-sm">
                    {m.score_a}–{m.score_b}
                  </span>
                </div>
                <p className={redWon ? "text-rose-200 font-semibold" : "text-slate-400"}>
                  Red {names(m.team_a_ids)}
                  {redWon ? " · won" : ""}
                </p>
                <p className={!redWon ? "text-sky-200 font-semibold" : "text-slate-400"}>
                  Blue {names(m.team_b_ids)}
                  {!redWon ? " · won" : ""}
                </p>
              </div>
            );
          })}
          {dayMatches.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-6">
              No results on this date.
            </p>
          )}
        </div>
      </section>

      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-400" />
            Players ({players.length})
          </h3>
          <button
            type="button"
            onClick={onOpenAuth}
            className="text-[11px] font-bold text-emerald-300"
          >
            Add / switch
          </button>
        </div>
        <div className="space-y-1.5">
          {players.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-xl bg-slate-950/60 border border-slate-800 px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-lg">{p.avatar}</span>
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">
                    {p.name}
                    {p.id === currentPlayer?.id ? " · you" : ""}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {p.doubles_rating.toFixed(2)}
                  </div>
                </div>
              </div>
              {players.length > 2 && p.id !== currentPlayer?.id && (
                <button
                  type="button"
                  onClick={() => handleRemovePlayer(p.id, p.name)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
