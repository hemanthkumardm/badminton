"use client";

import { useCallback, useRef, useState } from "react";
import { Watch } from "lucide-react";
import type { DashboardState, Player } from "@/lib/types";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  onExit?: () => void;
}

function TeamHalf({
  color,
  label,
  players,
  score,
  onPoint,
}: {
  color: "red" | "blue";
  label: string;
  players: Player[];
  score: number;
  onPoint: (delta: 1 | -1) => void;
}) {
  const timer = useRef<number | null>(null);

  const handleTap = () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
      onPoint(-1);
      return;
    }
    timer.current = window.setTimeout(() => {
      timer.current = null;
      onPoint(1);
    }, 280);
  };

  const isRed = color === "red";
  return (
    <button
      type="button"
      onClick={handleTap}
      className={`flex-1 min-h-0 flex flex-col items-center justify-center select-none ${
        isRed ? "bg-rose-600 active:bg-rose-500" : "bg-sky-600 active:bg-sky-500"
      }`}
    >
      <p className="text-white/80 text-xs font-bold uppercase tracking-[0.3em] mb-1">
        {label}
      </p>
      <p className="text-white/90 text-sm font-semibold px-4 text-center leading-tight mb-4">
        {players.length ? players.map((p) => p.name).join(" · ") : "Tap this side"}
      </p>
      <div className="text-white font-black leading-none tabular-nums" style={{ fontSize: "22vw" }}>
        {score}
      </div>
      <p className="mt-6 text-white/70 text-[11px] font-semibold">
        Tap +1 · Double tap −1
      </p>
    </button>
  );
}

export function WatchTab({ state, onRefresh, notify, onExit }: Props) {
  const { players, todayDate } = state;
  const [live, setLive] = useState(false);
  const [redIds, setRedIds] = useState<string[]>([]);
  const [blueIds, setBlueIds] = useState<string[]>([]);
  const [scoreA, setScoreA] = useState(0);
  const [scoreB, setScoreB] = useState(0);
  const [saving, setSaving] = useState(false);

  const toggle = useCallback((id: string, side: "red" | "blue") => {
    if (side === "red") {
      setRedIds((prev) => {
        if (prev.includes(id)) return prev.filter((x) => x !== id);
        if (prev.length >= 2) return prev;
        setBlueIds((b) => b.filter((x) => x !== id));
        return [...prev, id];
      });
      return;
    }
    setBlueIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 2) return prev;
      setRedIds((r) => r.filter((x) => x !== id));
      return [...prev, id];
    });
  }, []);

  async function saveToRanks() {
    if (redIds.length !== 2 || blueIds.length !== 2) {
      notify("Pick 2 Red and 2 Blue before saving.");
      return;
    }
    if (scoreA === scoreB) {
      notify("Need a winner to save.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record",
          teamAIds: redIds,
          teamBIds: blueIds,
          scoreA,
          scoreB,
          matchDate: todayDate,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not save.");
        return;
      }
      await onRefresh();
      notify("Saved to ranks.");
      setLive(false);
    } finally {
      setSaving(false);
    }
  }

  if (live) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-black">
        <div className="flex items-center justify-between px-3 py-2 bg-black text-white text-[11px] font-bold">
          <button type="button" onClick={() => setLive(false)} className="px-2 py-1">
            Back
          </button>
          <span>Watch score</span>
          <button
            type="button"
            onClick={saveToRanks}
            disabled={saving}
            className="px-2 py-1 text-lime-300"
          >
            {saving ? "…" : "Save"}
          </button>
        </div>
        <div className="flex-1 flex min-h-0">
          <TeamHalf
            color="red"
            label="Red"
            players={players.filter((p) => redIds.includes(p.id))}
            score={scoreA}
            onPoint={(d) => setScoreA((s) => Math.max(0, s + d))}
          />
          <TeamHalf
            color="blue"
            label="Blue"
            players={players.filter((p) => blueIds.includes(p.id))}
            score={scoreB}
            onPoint={(d) => setScoreB((s) => Math.max(0, s + d))}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h2 className="text-base font-extrabold text-white flex items-center gap-2">
          <Watch className="w-4 h-4 text-rose-400" />
          Watch
        </h2>
        <p className="text-[11px] text-slate-400">
          Optional live board for a phone or smartwatch browser. Each half only scores
          its own side. The phone app does not count points — tap Save when the game ends.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-2">
            <p className="text-xs font-bold text-rose-200">Red (2)</p>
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
            <p className="text-xs font-bold text-sky-200">Blue (2)</p>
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
          onClick={() => {
            setScoreA(0);
            setScoreB(0);
            setLive(true);
          }}
          className="w-full py-3 rounded-2xl bg-gradient-to-r from-rose-500 to-sky-500 text-white font-extrabold"
        >
          Open split screen
        </button>
        {onExit && (
          <button type="button" onClick={onExit} className="w-full text-[11px] text-slate-500">
            Back to ranks
          </button>
        )}
      </section>
    </div>
  );
}
