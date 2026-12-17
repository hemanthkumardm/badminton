"use client";

import { useMemo, useState } from "react";
import { Receipt, Trash2 } from "lucide-react";
import type { DashboardState } from "@/lib/types";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

export function SplitTab({ state, onRefresh, notify }: Props) {
  const { players, expenses, currentPlayer } = state;
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const [excludedIds, setExcludedIds] = useState<string[]>([]);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const effectivePaidBy =
    players.find((p) => p.id === paidBy)?.id ||
    currentPlayer?.id ||
    players[0]?.id ||
    "";
  const splitIds = players
    .filter((p) => !excludedIds.includes(p.id))
    .map((p) => p.id);

  function toggleSplit(id: string) {
    setExcludedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(amount);
    if (!title.trim() || value <= 0 || !effectivePaidBy || splitIds.length === 0) {
      notify("Enter a name, amount, paid-by, and at least one person on the split.");
      return;
    }
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        amount: value,
        paidByPlayerId: effectivePaidBy,
        splitPlayerIds: splitIds,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Could not save split.");
      return;
    }
    setTitle("");
    setAmount("");
    await onRefresh();
    notify("Split saved.");
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/expenses?id=${id}`, { method: "DELETE" });
    if (!res.ok) {
      notify("Could not delete split.");
      return;
    }
    await onRefresh();
    notify("Split deleted.");
  }

  async function togglePaymentStatus(
    expenseId: string,
    personId: string,
    currentPaidIds: string[],
    payerId: string
  ) {
    if (personId === payerId) return;
    const isPaid = currentPaidIds.includes(personId);
    const next = isPaid
      ? currentPaidIds.filter((id) => id !== personId)
      : [...currentPaidIds, personId];
    const res = await fetch("/api/expenses", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: expenseId, paidPlayerIds: next }),
    });
    if (!res.ok) {
      notify("Could not update payment status.");
      return;
    }
    await onRefresh();
    notify(isPaid ? "Marked as unpaid" : "Marked as paid");
  }

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h2 className="text-base font-extrabold text-white flex items-center gap-2">
          <Receipt className="w-4 h-4 text-lime-400" />
          Split
        </h2>
        <p className="text-[11px] text-slate-400">
          Share court or shuttle money. Tap people on the list to include or exclude them.
        </p>

        <form onSubmit={handleAdd} className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Shuttles, court…"
              className="col-span-2 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
            <input
              type="number"
              min="1"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Amount"
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400 shrink-0">Paid by</span>
            <select
              value={effectivePaidBy}
              onChange={(e) => setPaidBy(e.target.value)}
              className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-white"
            >
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.avatar} {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-slate-400">
              Split with ({splitIds.length})
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {players.map((p) => {
                const on = splitIds.includes(p.id);
                return (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() => toggleSplit(p.id)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                      on
                        ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-100"
                        : "bg-slate-950 border-slate-800 text-slate-500"
                    }`}
                  >
                    <span className="truncate">
                      {p.avatar} {p.name}
                    </span>
                    <span className="font-bold shrink-0">{on ? "In" : "Out"}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-lime-400 text-slate-950 font-extrabold text-xs"
          >
            Save split
          </button>
        </form>
      </section>

      {expenses.map((exp) => {
        const share =
          exp.split_player_ids.length > 0
            ? Math.round((exp.amount / exp.split_player_ids.length) * 100) / 100
            : 0;
        const payer = playerMap.get(exp.paid_by_player_id);
        return (
          <section
            key={exp.id}
            className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">{exp.title}</h3>
                <p className="text-[11px] text-slate-400">
                  {exp.expense_date} · ₹{exp.amount} paid by{" "}
                  {payer ? `${payer.avatar} ${payer.name}` : "?"} · ₹{share} each
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(exp.id)}
                className="p-1.5 text-slate-500 hover:text-rose-400"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-semibold text-slate-400">
                Payment status ({exp.paid_player_ids.filter((id) => exp.split_player_ids.includes(id)).length}/
                {exp.split_player_ids.length} paid)
              </span>
              {exp.split_player_ids.every((id) => exp.paid_player_ids.includes(id)) && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  All paid
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {exp.split_player_ids.map((pid) => {
                const member = playerMap.get(pid);
                const isPayer = pid === exp.paid_by_player_id;
                const isPaid = isPayer || exp.paid_player_ids.includes(pid);
                return (
                  <button
                    key={pid}
                    type="button"
                    disabled={isPayer}
                    onClick={() =>
                      togglePaymentStatus(
                        exp.id,
                        pid,
                        exp.paid_player_ids,
                        exp.paid_by_player_id
                      )
                    }
                    className={`flex items-center justify-between rounded-xl border px-2.5 py-1.5 text-xs transition ${
                      isPaid
                        ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-100"
                        : "bg-amber-500/10 border-amber-400/35 text-amber-100 hover:bg-amber-500/20"
                    }`}
                  >
                    <span className="truncate">
                      {member ? `${member.avatar} ${member.name}` : "?"}
                    </span>
                    <span
                      className={`text-[10px] font-extrabold shrink-0 ml-1 ${
                        isPaid ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      {isPayer ? "Payer" : isPaid ? "Paid ✓" : "Unpaid"}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      {expenses.length === 0 && (
        <p className="text-xs text-slate-500 text-center py-4">No splits yet.</p>
      )}
    </div>
  );
}
