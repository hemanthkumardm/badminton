"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, QrCode, Radio, Trash2, Watch } from "lucide-react";
import QRCode from "qrcode";
import type { DashboardState, Player } from "@/lib/types";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
  autoOpenLive?: boolean;
  onExit?: () => void;
}

function TeamHalf({
  color,
  label,
  players,
  score,
  disabled,
  onPoint,
}: {
  color: "red" | "blue";
  label: string;
  players: Player[];
  score: number;
  disabled?: boolean;
  onPoint: (delta: 1 | -1) => void;
}) {
  const timer = useRef<number | null>(null);

  const handleTap = () => {
    if (disabled) return;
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
      <div
        className="text-white font-black leading-none tabular-nums"
        style={{ fontSize: "22vw" }}
      >
        {score}
      </div>
      <p className="mt-6 text-white/70 text-[11px] font-semibold">
        Tap +1 · Double tap −1
      </p>
    </button>
  );
}

export function WatchTab({ state, onRefresh, notify, autoOpenLive, onExit }: Props) {
  const { players, matches, todayDate } = state;
  const activeLive = useMemo(
    () => matches.find((m) => m.status === "live") || null,
    [matches]
  );

  const [liveOpen, setLiveOpen] = useState(Boolean(autoOpenLive && activeLive));
  const [dismissedAutoOpen, setDismissedAutoOpen] = useState(false);
  const [redIds, setRedIds] = useState<string[]>([]);
  const [blueIds, setBlueIds] = useState<string[]>([]);
  const [targetPoints, setTargetPoints] = useState<number>(21);
  const [optimisticScores, setOptimisticScores] = useState<{
    matchId: string;
    a: number;
    b: number;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  const watchUrl =
    typeof window !== "undefined" ? `${window.location.origin}/watch` : "/watch";

  useEffect(() => {
    if (!showQr) return;
    QRCode.toDataURL(watchUrl, { width: 180, margin: 1 })
      .then(setQrUrl)
      .catch(() => {});
  }, [showQr, watchUrl]);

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

  async function startSyncedMatch() {
    if (redIds.length !== 2 || blueIds.length !== 2) {
      notify("Pick 2 Red and 2 Blue players.");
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
      notify("Live match synced across Watch & Phones!");
    } finally {
      setSaving(false);
    }
  }

  async function sendScoreDelta(side: "A" | "B", delta: 1 | -1) {
    if (!activeLive) return;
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
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.match) {
      setOptimisticScores({
        matchId: data.match.id,
        a: data.match.score_a,
        b: data.match.score_b,
      });
      if (data.match.status === "completed") {
        await onRefresh();
        setOptimisticScores(null);
        setLiveOpen(false);
        notify("Match completed and saved to Ranks!");
      }
    }
  }

  async function finishLiveMatch() {
    if (!activeLive) return;
    const curA =
      optimisticScores?.matchId === activeLive.id
        ? optimisticScores.a
        : activeLive.score_a;
    const curB =
      optimisticScores?.matchId === activeLive.id
        ? optimisticScores.b
        : activeLive.score_b;

    if (curA === curB) {
      notify("Need a winner before saving.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/matches/${activeLive.id}/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "finish_now",
          scoreA: curA,
          scoreB: curB,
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
      notify("Saved to Ranks & Score Hub!");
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
      notify("Cancelled live match.");
    } finally {
      setSaving(false);
    }
  }

  const showLiveScreen =
    Boolean(activeLive) && (liveOpen || (Boolean(autoOpenLive) && !dismissedAutoOpen));

  if (showLiveScreen && activeLive) {
    const scoreA =
      optimisticScores?.matchId === activeLive.id
        ? optimisticScores.a
        : activeLive.score_a;
    const scoreB =
      optimisticScores?.matchId === activeLive.id
        ? optimisticScores.b
        : activeLive.score_b;
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-black">
        <div className="flex items-center justify-between px-3 py-2 bg-black text-white text-[11px] font-bold">
          <button
            type="button"
            onClick={() => {
              setLiveOpen(false);
              setDismissedAutoOpen(true);
            }}
            className="px-2 py-1"
          >
            Back
          </button>
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-lime-400 animate-ping" />
            LIVE SYNC · {activeLive.target_points}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={cancelLiveMatch}
              disabled={saving}
              title="Cancel live game"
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
              {saving ? "…" : "Save"}
            </button>
          </div>
        </div>
        <div className="flex-1 flex min-h-0">
          <TeamHalf
            color="red"
            label="Red"
            players={players.filter((p) => activeLive.team_a_ids.includes(p.id))}
            score={scoreA}
            onPoint={(d) => void sendScoreDelta("A", d)}
          />
          <TeamHalf
            color="blue"
            label="Blue"
            players={players.filter((p) => activeLive.team_b_ids.includes(p.id))}
            score={scoreB}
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
              Live Match Syncing Now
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
          <button
            type="button"
            onClick={() => setLiveOpen(true)}
            className="w-full py-2.5 rounded-2xl bg-emerald-500 text-slate-950 font-extrabold text-xs"
          >
            Open Live Split Screen Scoreboard
          </button>
        </section>
      )}

      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Watch className="w-4 h-4 text-rose-400" />
              Live Watch Sync
            </h2>
            <p className="text-[11px] text-slate-400">
              Works on any Wear OS / Apple Watch browser. Every tap syncs live with all
              phones and saves straight to Ranks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowQr((v) => !v)}
            className="p-2 rounded-xl bg-slate-800 text-slate-200 shrink-0"
            title="Watch URL & QR"
          >
            <QrCode className="w-4 h-4" />
          </button>
        </div>

        {showQr && (
          <div className="rounded-2xl bg-slate-950 border border-slate-800 p-3 flex flex-col sm:flex-row items-center gap-3">
            {qrUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrUrl} alt="Watch URL QR" className="w-24 h-24 rounded-xl bg-white p-1" />
            )}
            <div className="flex-1 min-w-0 space-y-2 w-full">
              <div className="text-[11px] text-slate-400">
                Open this URL on your smartwatch browser (or send it to your watch):
              </div>
              <div className="text-xs font-mono text-emerald-300 break-all bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-800">
                {watchUrl}
              </div>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(watchUrl);
                  notify("Copied Watch URL!");
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-xs font-bold text-white"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-400" />
                Copy Watch Link
              </button>
            </div>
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

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-rose-950/40 border border-rose-500/30 p-3 space-y-2">
            <p className="text-xs font-bold text-rose-200">Red ({redIds.length}/2)</p>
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
            <p className="text-xs font-bold text-sky-200">Blue ({blueIds.length}/2)</p>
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
