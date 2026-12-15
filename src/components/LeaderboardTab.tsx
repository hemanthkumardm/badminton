"use client";

import { useState } from "react";
import { Award, Copy, Flame, Info, MessageCircle, Trophy, Users } from "lucide-react";
import type { DashboardState } from "@/lib/types";

interface Props {
  state: DashboardState;
  notify: (msg: string) => void;
}

export function LeaderboardTab({ state, notify }: Props) {
  const { group, leaderboard, topDuos, recentLedger, matches, todayDate } = state;
  const [view, setView] = useState<"points" | "doubles" | "singles">("points");

  const sorted = [...leaderboard].sort((a, b) => {
    if (view === "doubles") {
      if (b.player.doubles_rating !== a.player.doubles_rating) {
        return b.player.doubles_rating - a.player.doubles_rating;
      }
      return b.doublesWins - a.doublesWins;
    }
    if (view === "singles") {
      if (b.player.singles_rating !== a.player.singles_rating) {
        return b.player.singles_rating - a.player.singles_rating;
      }
      return b.singlesWins - a.singlesWins;
    }
    return b.points - a.points || b.wins - a.wins || b.pointDiff - a.pointDiff;
  });

  const todayCompleted = matches.filter(
    (m) => m.match_date === todayDate && m.status === "completed"
  );

  function buildRecapText(): string {
    const mvp = [...leaderboard].sort((a, b) => b.todayPoints - a.todayPoints)[0];
    const topFive = sorted.slice(0, 5);
    const bestDuo = topDuos[0];

    const lines = [
      `🏆 *${group.name} — Matchday Summary (${todayDate})*`,
      `🏸 Matches played today: ${todayCompleted.length}`,
      mvp && mvp.todayPoints > 0
        ? `⭐ *Today's MVP:* ${mvp.player.avatar} ${mvp.player.name} (+${mvp.todayPoints} pts)`
        : null,
      bestDuo
        ? `🤝 *Best Duo:* ${bestDuo.avatars[0]}${bestDuo.names[0]} & ${bestDuo.avatars[1]}${bestDuo.names[1]} (${bestDuo.wins}W-${bestDuo.games - bestDuo.wins}L, ${bestDuo.winRate}%)`
        : null,
      "",
      "*📊 Family Leaderboard:*",
      ...topFive.map(
        (s, idx) =>
          `${idx + 1}. ${s.player.avatar} ${s.player.name} — ${s.points} pts | D: ${s.player.doubles_rating.toFixed(
            2
          )} | S: ${s.player.singles_rating.toFixed(2)}`
      ),
    ];
    return lines.filter((x) => x !== null).join("\n");
  }

  async function handleCopyRecap() {
    await navigator.clipboard.writeText(buildRecapText());
    notify("Matchday recap copied for WhatsApp!");
  }

  function handleShareRecap() {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(buildRecapText())}`,
      "_blank"
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & View Switcher */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-400" />
              Family Standings & Ratings
            </h2>
            <p className="text-[11px] text-slate-400">
              Singles & Doubles rated separately on the 0.00–5.00 scale
            </p>
          </div>
          <div className="flex gap-1.5">
            <button
              onClick={handleCopyRecap}
              title="Copy Recap"
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              <Copy className="w-4 h-4" />
            </button>
            <button
              onClick={handleShareRecap}
              className="px-3 py-2 rounded-xl bg-[#25D366]/15 border border-[#25D366]/40 text-[#4ade80] text-xs font-bold flex items-center gap-1"
            >
              <MessageCircle className="w-3.5 h-3.5" /> Recap
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
          {(
            [
              { id: "points", label: "🏆 Points" },
              { id: "doubles", label: "👥 Doubles (0–5)" },
              { id: "singles", label: "🧍 Singles (0–5)" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setView(tab.id)}
              className={`py-2 px-2 rounded-xl text-xs font-bold transition ${
                view === tab.id
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Standings List */}
        <div className="space-y-2">
          {sorted.map((entry, idx) => {
            const rankMedal =
              idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;

            const mainStat =
              view === "doubles"
                ? entry.player.doubles_rating.toFixed(2)
                : view === "singles"
                ? entry.player.singles_rating.toFixed(2)
                : `${entry.points} pts`;

            const wl =
              view === "doubles"
                ? `${entry.doublesWins}W-${entry.doublesLosses}L`
                : view === "singles"
                ? `${entry.singlesWins}W-${entry.singlesLosses}L`
                : `${entry.wins}W-${entry.losses}L`;

            return (
              <div
                key={entry.player.id}
                className={`rounded-2xl border p-3 flex items-center justify-between gap-3 ${
                  idx === 0
                    ? "bg-amber-500/10 border-amber-400/35"
                    : "bg-slate-950/60 border-slate-800/90"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-7 text-center font-extrabold text-sm text-slate-300 shrink-0">
                    {rankMedal}
                  </span>
                  <span className="text-2xl shrink-0">{entry.player.avatar}</span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-sm text-white truncate">
                        {entry.player.name}
                      </span>
                      {entry.currentStreak >= 2 && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-orange-500/20 text-orange-300">
                          <Flame className="w-3 h-3" /> {entry.currentStreak}
                        </span>
                      )}
                      {entry.badges.map((b) => (
                        <span
                          key={b.id}
                          title={`${b.label}: ${b.detail}`}
                          className="text-xs cursor-help"
                        >
                          {b.icon}
                        </span>
                      ))}
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                      <span>{wl}</span>
                      <span>·</span>
                      <span>
                        +/- {entry.pointDiff >= 0 ? `+${entry.pointDiff}` : entry.pointDiff}
                      </span>
                      <span>·</span>
                      <span className="font-mono">
                        D {entry.player.doubles_rating.toFixed(2)} / S{" "}
                        {entry.player.singles_rating.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-base font-black font-mono text-emerald-300">
                    {mainStat}
                  </div>
                  {entry.todayPoints > 0 && (
                    <div className="text-[10px] font-bold text-lime-300">
                      +{entry.todayPoints} today
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Best Family Duos */}
      {topDuos.length > 0 && (
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Users className="w-4 h-4 text-sky-400" />
            Best Family Partner Duos
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {topDuos.map((d) => (
              <div
                key={d.playerIds.join("-")}
                className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 flex items-center justify-between text-xs"
              >
                <div className="font-semibold text-white">
                  {d.avatars[0]} {d.names[0]} + {d.avatars[1]} {d.names[1]}
                </div>
                <div className="font-mono text-emerald-300 font-bold">
                  {d.wins}W-{d.games - d.wins}L ({d.winRate}%)
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Points Ledger */}
      {recentLedger.length > 0 && (
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Award className="w-4 h-4 text-lime-400" />
            Recent Points Activity
          </h3>
          <div className="space-y-1.5 max-h-60 overflow-y-auto">
            {recentLedger.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between text-xs rounded-xl bg-slate-950/60 px-3 py-2 border border-slate-800/70"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-white">
                    {item.player_avatar} {item.player_name}
                  </span>{" "}
                  <span className="text-slate-400">— {item.description}</span>
                </div>
                <span className="font-mono font-bold text-emerald-300 shrink-0 ml-2">
                  +{item.points}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rating Protocol Explainer */}
      <div className="rounded-3xl bg-slate-900/70 border border-slate-800 p-4 space-y-2 text-xs text-slate-300">
        <div className="font-bold text-emerald-300 flex items-center gap-1.5">
          <Info className="w-4 h-4" />
          0.00–5.00 Rating Protocol Active (K = {group.rating_k_factor.toFixed(2)})
        </div>
        <ul className="space-y-1 text-[11px] text-slate-400 list-disc pl-4">
          <li>
            Every player starts at <strong className="text-slate-200">0.00</strong> and
            stays clamped between <strong className="text-slate-200">0.00 and 5.00</strong>.
          </li>
          <li>
            <strong className="text-slate-200">Singles</strong> and{" "}
            <strong className="text-slate-200">Doubles</strong> ratings are tracked separately.
          </li>
          <li>
            After each completed match: R&apos; = clamp(0, 5, R + {group.rating_k_factor.toFixed(2)} × (S − E)), where E = 1 / (1 + 10^((R_opp − R)/1.5)).
          </li>
          <li>
            Even match win: <strong className="text-emerald-300">+0.15</strong> · Max single-match swing:{" "}
            <strong className="text-emerald-300">±0.30</strong>. Unfinished/cancelled matches never change ratings.
          </li>
        </ul>
      </div>
    </div>
  );
}
