"use client";

import { useMemo, useState } from "react";
import { IndianRupee, Save, UserCog, X } from "lucide-react";
import { computePeerBalances, countUnmarkedMutualSplits } from "@/lib/balances";
import type { DashboardState, PaymentMethod } from "@/lib/types";

interface Props {
  state: DashboardState;
  onClose: () => void;
  onOpenAuth: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function ProfilePanel({ state, onClose, onOpenAuth, onRefresh, notify }: Props) {
  const { players, currentPlayer, leaderboard, expenses, settlements } = state;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [upiInput, setUpiInput] = useState(currentPlayer?.upi_id || "");
  const [savingUpi, setSavingUpi] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>("UPI");

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const balances = useMemo(
    () =>
      currentPlayer
        ? computePeerBalances(currentPlayer.id, expenses, settlements)
        : new Map<string, number>(),
    [currentPlayer, expenses, settlements]
  );

  const peers = players.filter((p) => p.id !== currentPlayer?.id);
  const myStats = currentPlayer
    ? leaderboard.find((entry) => entry.player.id === currentPlayer.id)
    : null;
  const myRank = currentPlayer
    ? leaderboard.findIndex((entry) => entry.player.id === currentPlayer.id) + 1
    : 0;

  const toPay = Array.from(balances.values())
    .filter((v) => v > 0)
    .reduce((sum, v) => sum + v, 0);
  const toGet = Array.from(balances.values())
    .filter((v) => v < 0)
    .reduce((sum, v) => sum - v, 0);

  async function markPaid(peerId: string, balance: number) {
    if (!currentPlayer || Math.abs(balance) < 0.005) return;
    const fromPlayerId = balance > 0 ? currentPlayer.id : peerId;
    const toPlayerId = balance > 0 ? peerId : currentPlayer.id;
    setBusyId(peerId);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromPlayerId,
          toPlayerId,
          amount: Math.round(Math.abs(balance) * 100) / 100,
          method,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not mark as paid.");
        return;
      }
      await onRefresh();
      notify(`Marked paid (${method}).`);
    } finally {
      setBusyId(null);
    }
  }

  async function syncOffsetSplits(peerId: string) {
    if (!currentPlayer) return;
    setBusyId(peerId);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync_offset",
          fromPlayerId: currentPlayer.id,
          toPlayerId: peerId,
          amount: 0,
          method,
        }),
      });
      if (!res.ok) {
        notify("Could not sync splits.");
        return;
      }
      await onRefresh();
      notify("Mutual splits marked paid everywhere!");
    } finally {
      setBusyId(null);
    }
  }

  async function saveUpi(e: React.FormEvent) {
    e.preventDefault();
    if (!currentPlayer) return;
    setSavingUpi(true);
    try {
      const res = await fetch("/api/players/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_upi",
          playerId: currentPlayer.id,
          upiId: upiInput,
        }),
      });
      if (!res.ok) {
        notify("Could not save UPI ID.");
        return;
      }
      await onRefresh();
      notify("UPI ID saved!");
    } finally {
      setSavingUpi(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              My profile
            </p>
            <h2 className="text-lg font-bold text-white">
              {currentPlayer ? `${currentPlayer.avatar} ${currentPlayer.name}` : "Pick your name"}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {!currentPlayer ? (
            <button
              type="button"
              onClick={onOpenAuth}
              className="w-full py-3 rounded-2xl bg-emerald-500 text-slate-950 font-extrabold text-sm"
            >
              Choose or add player
            </button>
          ) : (
            <>
              <section className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Gameplay
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-slate-900 p-2">
                    <div className="text-lg font-black text-emerald-300">
                      {myStats?.points ?? 0}
                    </div>
                    <div className="text-[10px] text-slate-400">Points</div>
                  </div>
                  <div className="rounded-xl bg-slate-900 p-2">
                    <div className="text-lg font-black text-white">
                      {myStats ? `${myStats.doublesWins}–${myStats.doublesLosses}` : "0–0"}
                    </div>
                    <div className="text-[10px] text-slate-400">W–L</div>
                  </div>
                  <div className="rounded-xl bg-slate-900 p-2">
                    <div className="text-lg font-black text-amber-300">
                      {myRank > 0 ? `#${myRank}` : "–"}
                    </div>
                    <div className="text-[10px] text-slate-400">Rank</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="w-full py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-200 flex items-center justify-center gap-1.5"
                >
                  <UserCog className="w-3.5 h-3.5" />
                  Switch or add player
                </button>
              </section>

              <section className="rounded-2xl bg-slate-950 border border-slate-800 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <IndianRupee className="w-3.5 h-3.5 text-lime-400" />
                    Money
                  </p>
                  <div className="text-[11px] font-semibold text-slate-400">
                    {toPay > 0 && (
                      <span className="text-rose-300">Pay ₹{toPay.toFixed(2)}</span>
                    )}
                    {toPay > 0 && toGet > 0 && " · "}
                    {toGet > 0 && (
                      <span className="text-emerald-300">Get ₹{toGet.toFixed(2)}</span>
                    )}
                    {toPay === 0 && toGet === 0 && "All settled"}
                  </div>
                </div>

                <form onSubmit={saveUpi} className="flex gap-1.5">
                  <input
                    type="text"
                    maxLength={64}
                    value={upiInput}
                    onChange={(e) => setUpiInput(e.target.value)}
                    placeholder="Your UPI ID (e.g. name@okaxis)"
                    className="flex-1 rounded-xl bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
                  />
                  <button
                    type="submit"
                    disabled={savingUpi}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-emerald-300"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingUpi ? "…" : "Save"}
                  </button>
                </form>

                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Payment method</span>
                  <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800 font-bold">
                    {(["UPI", "Cash"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMethod(m)}
                        className={`px-2 py-0.5 rounded-md ${
                          method === m ? "bg-emerald-500 text-slate-950" : "text-slate-400"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {peers.length === 0 && (
                  <p className="text-xs text-slate-500 text-center py-3">
                    No other players yet.
                  </p>
                )}

                {peers.map((peer) => {
                  const balance = balances.get(peer.id) ?? 0;
                  const owesMe = balance < -0.005;
                  const iOwe = balance > 0.005;
                  const unmarked = countUnmarkedMutualSplits(
                    currentPlayer.id,
                    peer.id,
                    expenses
                  );
                  return (
                    <div
                      key={peer.id}
                      className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {playerMap.get(peer.id)?.avatar ?? "🏸"} {peer.name}
                        </div>
                        <div
                          className={`text-[11px] font-semibold ${
                            iOwe
                              ? "text-rose-300"
                              : owesMe
                                ? "text-emerald-300"
                                : unmarked > 0
                                  ? "text-amber-300"
                                  : "text-slate-500"
                          }`}
                        >
                          {iOwe
                            ? `You owe ₹${balance.toFixed(2)}`
                            : owesMe
                              ? `Owes you ₹${Math.abs(balance).toFixed(2)}`
                              : unmarked > 0
                                ? `Balanced (${unmarked} split${unmarked > 1 ? "s" : ""} unmarked)`
                                : "Settled & Paid ✓"}
                        </div>
                      </div>
                      {iOwe ? (
                        <button
                          type="button"
                          disabled={busyId === peer.id}
                          onClick={() => markPaid(peer.id, balance)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500 text-slate-950 text-[11px] font-extrabold disabled:opacity-60 shrink-0"
                        >
                          {busyId === peer.id ? "Saving…" : "Mark paid"}
                        </button>
                      ) : owesMe ? (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-300 shrink-0">
                          Pending
                        </span>
                      ) : unmarked > 0 ? (
                        <button
                          type="button"
                          disabled={busyId === peer.id}
                          onClick={() => syncOffsetSplits(peer.id)}
                          className="px-3 py-1.5 rounded-xl bg-amber-400 text-slate-950 text-[11px] font-extrabold disabled:opacity-60 shrink-0"
                        >
                          {busyId === peer.id ? "Saving…" : "Mark Paid ✓"}
                        </button>
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 shrink-0">
                          Paid ✓
                        </span>
                      )}
                    </div>
                  );
                })}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
