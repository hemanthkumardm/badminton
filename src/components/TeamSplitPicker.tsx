"use client";

import type { Player } from "@/lib/types";

interface Props {
  players: Player[];
  redIds: string[];
  blueIds: string[];
  teamSize: 1 | 2;
  onToggle: (id: string, side: "red" | "blue") => void;
}

export function TeamSplitPicker({
  players,
  redIds,
  blueIds,
  teamSize,
  onToggle,
}: Props) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-2xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-2">
        <p className="text-xs font-bold text-rose-200">
          Red ({redIds.length}/{teamSize})
        </p>
        {players.map((p) => {
          const onRed = redIds.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onToggle(p.id, "red")}
              className={`w-full text-left px-2.5 py-1.5 rounded-xl text-[11px] border transition truncate ${
                onRed
                  ? "bg-rose-500/30 border-rose-300 text-white font-semibold"
                  : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
              }`}
            >
              {p.avatar} {p.name}
            </button>
          );
        })}
      </div>
      <div className="rounded-2xl bg-sky-950/40 border border-sky-500/30 p-3 space-y-2">
        <p className="text-xs font-bold text-sky-200">
          Blue ({blueIds.length}/{teamSize})
        </p>
        {players.map((p) => {
          const onBlue = blueIds.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onToggle(p.id, "blue")}
              className={`w-full text-left px-2.5 py-1.5 rounded-xl text-[11px] border transition truncate ${
                onBlue
                  ? "bg-sky-500/30 border-sky-300 text-white font-semibold"
                  : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
              }`}
            >
              {p.avatar} {p.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
