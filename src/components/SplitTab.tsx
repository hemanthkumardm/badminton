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
  const [paidBy, setPaidBy] = useState(currentPlayer?.id || players[0]?.id || "");
  const [splitIds, setSplitIds] = useState<string[]>(players.map((p) => p.id));

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(amount);
    if (!title.trim() || value <= 0 || splitIds.length === 0) {
      notify("Enter a name, amount, and at least one person on the split.");
      return;
    }
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        amount: value,
        paidByPlayerId: paidBy,
        splitPlayerIds: splitIds,
      }),
    });
    if (res.ok) {
      setTitle("");
      setAmount("");
      await onRefresh();
      notify("Split saved.");
    }
  }

  async function togglePaid(expenseId: string, paidPlayerIds: string[], playerId: string) {
    const next = paidPlayerIds.includes(playerId)
      ? paidPlayerIds.filter((id) => id !== playerId)
      : [...paidPlayerIds, playerId];
    await fetch("/api/expenses", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: expenseId, paidPlayerIds: next }),
    });
    await onRefresh();
  }

  async function handleDelete(id: string) {
    await fetch(`/api/expenses?id=${id}`, { method: "DELETE" });
    await onRefresh();
  }

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h2 className="text-base font-extrabold text-white flex items-center gap-2">
          <Receipt className="w-4 h-4 text-lime-400" />
          Split
        </h2>
        <p className="text-[11px] text-slate-400">
          Share court or shuttle money. Tap people on the list, then mark who has paid.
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
              value={paidBy}
              onChange={(e) => setPaidBy(e.target.value)}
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

          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-slate-400">Split with</p>
            <div className="space-y-1">
              {players.map((p) => {
                const on = splitIds.includes(p.id);
                return (
                  <button
                    type="button"
                    key={p.id}
                    onClick={() =>
                      setSplitIds((prev) =>
                        prev.includes(p.id)
                          ? prev.filter((x) => x !== p.id)
                          : [...prev, p.id]
                      )
                    }
                    className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                      on
                        ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-100"
                        : "bg-slate-950 border-slate-800 text-slate-500"
                    }`}
                  >
                    <span>
                      {p.avatar} {p.name}
                    </span>
                    <span className="font-bold">{on ? "In" : "Out"}</span>
                  </button>
                );
              })}
            </div>
          </div>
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
            className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">{exp.title}</h3>
                <p className="text-[11px] text-slate-400">
                  {exp.amount} · paid by {payer ? `${payer.avatar} ${payer.name}` : "?"} · {share} each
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
            <div className="space-y-1">
              {exp.split_player_ids.map((id) => {
                const p = playerMap.get(id);
                const paid = exp.paid_player_ids.includes(id);
                const isPayer = id === exp.paid_by_player_id;
                return (
                  <button
                    key={id}
                    type="button"
                    disabled={isPayer}
                    onClick={() => togglePaid(exp.id, exp.paid_player_ids, id)}
                    className={`w-full flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                      paid
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                        : "bg-slate-950 border-slate-800 text-amber-200"
                    } ${isPayer ? "opacity-90" : ""}`}
                  >
                    <span>
                      {p?.avatar} {p?.name ?? "?"}
                    </span>
                    <span className="font-bold">
                      {isPayer ? "Payer" : paid ? "Paid" : "Due"}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
