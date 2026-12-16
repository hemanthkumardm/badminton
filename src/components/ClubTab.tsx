"use client";

import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  Copy,
  QrCode,
  Receipt,
  Settings,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import type { DashboardState } from "@/lib/types";
import {
  AnimatedStepper,
  AnimatedTimeSelector,
  AnimatedVenueSelector,
} from "./AnimatedControls";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  onOpenAuth: () => void;
  onOpenGameLobby: () => void;
  notify: (msg: string) => void;
}

export function ClubTab({
  state,
  onRefresh,
  onOpenAuth,
  onOpenGameLobby,
  notify,
}: Props) {
  const { group, players, currentPlayer, expenses } = state;

  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [inviteUrl, setInviteUrl] = useState<string>("");

  // Expense form
  const [expTitle, setExpTitle] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expPaidBy, setExpPaidBy] = useState(
    currentPlayer?.id || players[0]?.id || ""
  );
  const [expSplitIds, setExpSplitIds] = useState<string[]>(
    players.filter((p) => !p.is_guest).map((p) => p.id)
  );

  // Settings form
  const [gName, setGName] = useState(group.name);
  const [gTime, setGTime] = useState(group.default_time);
  const [gVenue, setGVenue] = useState(group.default_venue || "Vision Arena");
  const [gVenues, setGVenues] = useState<string[]>(
    group.venue_options?.length
      ? group.venue_options
      : ["Vision Arena", "Vanasiri", "BBMP", "JP"]
  );
  const [gCourts, setGCourts] = useState(group.default_courts);
  const [gTarget, setGTarget] = useState(group.default_target_points);
  const [gWinPts, setGWinPts] = useState(group.win_points);
  const [gClosePts, setGClosePts] = useState(group.close_loss_points);
  const [gAttPts, setGAttPts] = useState(group.attendance_points);
  const [gUpsetPts, setGUpsetPts] = useState(group.upset_bonus);
  const [gKFactor, setGKFactor] = useState(group.rating_k_factor);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    const url = `${window.location.origin}/join/${group.invite_code}`;
    QRCode.toDataURL(url, {
      width: 200,
      margin: 2,
      color: { dark: "#059669", light: "#ffffff" },
    })
      .then((qr) => {
        setInviteUrl(url);
        setQrDataUrl(qr);
      })
      .catch(() => {});
  }, [group.invite_code]);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  // Net Kitty balance per player
  const balances = useMemo(() => {
    const net = new Map<string, number>();
    for (const p of players) net.set(p.id, 0);
    for (const exp of expenses) {
      if (exp.split_player_ids.length === 0) continue;
      const share = exp.amount / exp.split_player_ids.length;
      net.set(exp.paid_by_player_id, (net.get(exp.paid_by_player_id) || 0) + exp.amount);
      for (const sid of exp.split_player_ids) {
        net.set(sid, (net.get(sid) || 0) - share);
      }
    }
    return players
      .map((p) => ({
        player: p,
        balance: Math.round((net.get(p.id) || 0) * 100) / 100,
      }))
      .filter((b) => Math.abs(b.balance) >= 0.5);
  }, [expenses, players]);

  async function handleCopyInvite() {
    await navigator.clipboard.writeText(inviteUrl);
    notify("Invite link copied!");
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(expAmount);
    if (!expTitle.trim() || amount <= 0 || expSplitIds.length === 0) {
      notify("Enter item, amount, and at least 1 player to split.");
      return;
    }
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: expTitle.trim(),
        amount,
        paidByPlayerId: expPaidBy,
        splitPlayerIds: expSplitIds,
      }),
    });
    if (res.ok) {
      setExpTitle("");
      setExpAmount("");
      await onRefresh();
      notify("Added to Shuttle & Court Kitty!");
    }
  }

  async function handleDeleteExpense(id: string) {
    await fetch(`/api/expenses?id=${id}`, { method: "DELETE" });
    await onRefresh();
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

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetch("/api/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_settings",
          name: gName,
          defaultTime: gTime,
          defaultVenue: gVenue,
          defaultCourts: gCourts,
          defaultTargetPoints: gTarget,
          winPoints: gWinPts,
          closeLossPoints: gClosePts,
          attendancePoints: gAttPts,
          upsetBonus: gUpsetPts,
          ratingKFactor: gKFactor,
        }),
      });
      if (res.ok) {
        await onRefresh();
        notify("Club rules & rating protocol saved!");
      }
    } finally {
      setSavingSettings(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Invite QR & Code */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <QrCode className="w-4 h-4 text-emerald-400" />
              Family Invite Link & QR
            </h2>
            <p className="text-[11px] text-slate-400">
              Share this link or scan courtside so family members join in 5 seconds
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/30 font-mono text-xs font-extrabold text-emerald-300">
            {group.invite_code}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4 bg-slate-950/70 rounded-2xl p-3 border border-slate-800">
          {qrDataUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt="Family Invite QR Code"
              className="w-28 h-28 rounded-xl bg-white p-1 shrink-0"
            />
          )}
          <div className="flex-1 min-w-0 space-y-2 w-full">
            <div className="text-xs font-mono text-slate-300 break-all bg-slate-900 px-3 py-2 rounded-xl border border-slate-800">
              {inviteUrl}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleCopyInvite}
                className="flex-1 py-2 px-3 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Invite Link
              </button>
              <button
                onClick={onOpenAuth}
                className="py-2 px-3 rounded-xl bg-slate-800 text-slate-200 text-xs font-bold flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" /> Switch/Add
              </button>
              <button
                onClick={onOpenGameLobby}
                className="w-full py-2 px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-lime-300 text-xs font-bold"
              >
                🔑 Join Another Game ID or Host New Game
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Shuttle & Court Expense Splitter ("Badminton Kitty") */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
          <Receipt className="w-4 h-4 text-lime-400" />
          Shuttle & Court Kitty Splitter
        </h3>

        <form onSubmit={handleAddExpense} className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="e.g. Yonex Shuttles"
              className="col-span-2 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              min="1"
              step="0.01"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              placeholder="Amount"
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400 shrink-0">Paid by:</span>
            <select
              value={expPaidBy}
              onChange={(e) => setExpPaidBy(e.target.value)}
              className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-white"
            >
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.avatar} {p.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-xl bg-lime-400 text-slate-950 font-bold text-xs"
            >
              Split
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {players.map((p) => {
              const active = expSplitIds.includes(p.id);
              return (
                <button
                  type="button"
                  key={p.id}
                  onClick={() =>
                    setExpSplitIds((prev) =>
                      prev.includes(p.id)
                        ? prev.filter((x) => x !== p.id)
                        : [...prev, p.id]
                    )
                  }
                  className={`px-2 py-1 rounded-lg text-[11px] border ${
                    active
                      ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                      : "bg-slate-950 border-slate-800 text-slate-500"
                  }`}
                >
                  {p.avatar} {p.name}
                </button>
              );
            })}
          </div>
        </form>

        {balances.length > 0 && (
          <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-1.5">
            <div className="text-[11px] font-bold uppercase text-slate-400">
              Net Kitty Balances
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {balances.map((b) => (
                <div
                  key={b.player.id}
                  className="flex items-center justify-between text-xs px-2 py-1 rounded-lg bg-slate-900"
                >
                  <span>
                    {b.player.avatar} {b.player.name}
                  </span>
                  <span
                    className={`font-mono font-bold ${
                      b.balance >= 0 ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {b.balance >= 0 ? `+${b.balance}` : b.balance}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {expenses.length > 0 && (
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {expenses.map((exp) => (
              <div
                key={exp.id}
                className="flex items-center justify-between text-xs bg-slate-950/60 px-3 py-2 rounded-xl border border-slate-800/80"
              >
                <div>
                  <span className="font-semibold text-white">{exp.title}</span>{" "}
                  <span className="text-slate-400">
                    ({exp.amount} by {playerMap.get(exp.paid_by_player_id)?.name ?? "?"} ÷{" "}
                    {exp.split_player_ids.length})
                  </span>
                </div>
                <button
                  onClick={() => handleDeleteExpense(exp.id)}
                  className="text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Roster */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
          <Users className="w-4 h-4 text-emerald-400" />
          Family Roster ({players.length})
        </h3>
        <div className="space-y-1.5">
          {players.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-xl bg-slate-950/60 border border-slate-800 px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="text-lg">{p.avatar}</span>
                <div>
                  <div className="font-semibold text-white">
                    {p.name}{" "}
                    {p.is_guest && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        Guest
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Doubles {p.doubles_rating.toFixed(2)} · Singles{" "}
                    {p.singles_rating.toFixed(2)}
                  </div>
                </div>
              </div>
              {players.length > 2 && p.id !== currentPlayer?.id && (
                <button
                  onClick={() => handleRemovePlayer(p.id, p.name)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400"
                  title="Remove player"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Club Rules & Protocol Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-4"
      >
        <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
          <Settings className="w-4 h-4 text-sky-400" />
          Club Venue, Time &amp; Scoring Settings
        </h3>

        <div className="space-y-4 text-xs">
          <div>
            <label className="text-slate-400 font-semibold block mb-1.5">
              Group Name
            </label>
            <input
              type="text"
              value={gName}
              onChange={(e) => setGName(e.target.value)}
              className="w-full rounded-2xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm font-semibold text-white focus:outline-none focus:border-emerald-400 transition"
            />
          </div>

          <div>
            <label className="text-slate-400 font-semibold block mb-1.5">
              Default Match Time
            </label>
            <AnimatedTimeSelector
              value={gTime}
              options={group.time_options}
              onChange={setGTime}
              onAddCustom={(slot) => setGTime(slot)}
            />
          </div>

          <div>
            <label className="text-slate-400 font-semibold block mb-1.5">
              Default Court Venue
            </label>
            <AnimatedVenueSelector
              value={gVenue}
              options={gVenues}
              onChange={setGVenue}
              onAddVenue={(v) =>
                setGVenues((prev) => (prev.includes(v) ? prev : [...prev, v]))
              }
            />
          </div>

          <AnimatedStepper
            label="Default Courts Available"
            value={gCourts}
            min={1}
            max={6}
            onChange={setGCourts}
          />

          <div>
            <label className="text-slate-400 font-semibold block mb-1.5">
              Default Match Target
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { pts: 21, label: "21 pts", sub: "Cap 30" },
                { pts: 15, label: "15 pts", sub: "Cap 21" },
                { pts: 11, label: "11 pts", sub: "Cap 15" },
              ].map((opt) => (
                <button
                  key={opt.pts}
                  type="button"
                  onClick={() => setGTarget(opt.pts)}
                  className={`py-2 px-2 rounded-2xl border text-center transition-all duration-200 active:scale-95 ${
                    gTarget === opt.pts
                      ? "bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/20 scale-[1.02]"
                      : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <div className="font-extrabold text-xs">{opt.label}</div>
                  <div
                    className={`text-[10px] ${
                      gTarget === opt.pts ? "text-slate-900 font-bold" : "text-slate-500"
                    }`}
                  >
                    {opt.sub}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-slate-400 font-semibold block mb-1.5">
              Rating Movement Speed
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { k: 0.25, label: "Steady", sub: "0.25" },
                { k: 0.3, label: "Balanced", sub: "0.30 (Default)" },
                { k: 0.35, label: "Fast", sub: "0.35" },
              ].map((opt) => (
                <button
                  key={opt.k}
                  type="button"
                  onClick={() => setGKFactor(opt.k)}
                  className={`py-2 px-2 rounded-2xl border text-center transition-all duration-200 active:scale-95 ${
                    Math.abs(gKFactor - opt.k) < 0.01
                      ? "bg-sky-400 text-slate-950 border-sky-300 shadow-md shadow-sky-400/20 scale-[1.02]"
                      : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <div className="font-extrabold text-xs">{opt.label}</div>
                  <div
                    className={`text-[10px] font-mono ${
                      Math.abs(gKFactor - opt.k) < 0.01
                        ? "text-slate-900 font-bold"
                        : "text-slate-500"
                    }`}
                  >
                    {opt.sub}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <AnimatedStepper
              label="Win Points"
              value={gWinPts}
              min={1}
              max={10}
              unit="pts"
              onChange={setGWinPts}
            />
            <AnimatedStepper
              label="Close Loss Bonus"
              value={gClosePts}
              min={0}
              max={5}
              unit="pts"
              onChange={setGClosePts}
            />
            <AnimatedStepper
              label="Attendance Bonus"
              value={gAttPts}
              min={0}
              max={5}
              unit="pts"
              onChange={setGAttPts}
            />
            <AnimatedStepper
              label="Upset Bonus"
              value={gUpsetPts}
              min={0}
              max={5}
              unit="pts"
              onChange={setGUpsetPts}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={savingSettings}
          className="w-full py-3 rounded-2xl bg-gradient-to-r from-sky-400 to-emerald-400 hover:brightness-105 text-slate-950 font-extrabold text-xs shadow-lg shadow-sky-500/15 transition-all duration-200 active:scale-[0.99]"
        >
          {savingSettings ? "Saving..." : "Save Club Settings"}
        </button>
      </form>
    </div>
  );
}
