"use client";

import { useMemo, useState } from "react";
import {
  Calculator,
  CheckCheck,
  CheckCircle2,
  Clock,
  MessageCircle,
  Receipt,
  Trash2,
} from "lucide-react";
import {
  computeAllPairBalances,
  computeExpenseCalculationSummary,
  type PairDebt,
} from "@/lib/balances";
import type { DashboardState } from "@/lib/types";

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  notify: (msg: string) => void;
}

function formatShortDate(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function SplitTab({ state, onRefresh, notify }: Props) {
  const { players, expenses, settlements, currentPlayer } = state;
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [filter, setFilter] = useState<"all" | "unpaid" | "settled">("all");
  const [method, setMethod] = useState<"UPI" | "Cash">("UPI");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const playerMap = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players]
  );

  const pairDebts = useMemo(
    () => computeAllPairBalances(players, expenses, settlements),
    [players, expenses, settlements]
  );

  const calc = useMemo(
    () => computeExpenseCalculationSummary(players, expenses, settlements),
    [players, expenses, settlements]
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
    setBusyKey(`exp:${expenseId}:${personId}`);
    try {
      const res = await fetch("/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: expenseId, paidPlayerIds: next, method }),
      });
      if (!res.ok) {
        notify("Could not update payment status.");
        return;
      }
      await onRefresh();
      notify(isPaid ? "Marked as unpaid" : `Marked paid (${method})`);
    } finally {
      setBusyKey(null);
    }
  }

  async function markAllPaidOnExpense(expenseId: string, allIds: string[]) {
    setBusyKey(`all:${expenseId}`);
    try {
      const res = await fetch("/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: expenseId, paidPlayerIds: allIds, method }),
      });
      if (!res.ok) {
        notify("Could not mark all paid.");
        return;
      }
      await onRefresh();
      notify(`All members marked paid (${method})!`);
    } finally {
      setBusyKey(null);
    }
  }

  async function settlePair(debt: PairDebt) {
    setBusyKey(`settle:${debt.debtor.id}:${debt.creditor.id}`);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromPlayerId: debt.debtor.id,
          toPlayerId: debt.creditor.id,
          amount: debt.amount,
          method,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Could not settle balance.");
        return;
      }
      await onRefresh();
      notify(`Settled ${debt.debtor.name} → ${debt.creditor.name} (${method})!`);
    } finally {
      setBusyKey(null);
    }
  }

  function sendWhatsAppReminder(params: {
    debtorName: string;
    creditorName: string;
    creditorUpi?: string;
    amount: number;
    reason: string;
  }) {
    const upiLine = params.creditorUpi
      ? `\nUPI ID: *${params.creditorUpi}*`
      : "";
    const text = `Hi ${params.debtorName}, friendly badminton reminder: *₹${params.amount.toFixed(
      2
    )}* is pending for ${params.creditorName} (${params.reason}).${upiLine}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }

  const unpaidExpensesCount = expenses.filter(
    (exp) => !exp.split_player_ids.every((id) => exp.paid_player_ids.includes(id))
  ).length;
  const settledExpensesCount = expenses.length - unpaidExpensesCount;

  const visibleExpenses = expenses.filter((exp) => {
    const allPaid = exp.split_player_ids.every((id) =>
      exp.paid_player_ids.includes(id)
    );
    if (filter === "unpaid") return !allPaid;
    if (filter === "settled") return allPaid;
    return true;
  });

  return (
    <div className="space-y-4">
      {/* Who Owes Whom Payment Summary */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Payment Status
            </h2>
            <p className="text-[11px] text-slate-400">
              Live summary across all splits &amp; settlements
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-slate-950 p-0.5 border border-slate-800 text-[11px] font-bold">
            {(["UPI", "Cash"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMethod(m)}
                className={`px-2.5 py-1 rounded-lg transition ${
                  method === m ? "bg-emerald-500 text-slate-950" : "text-slate-400"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {pairDebts.length === 0 ? (
          <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2.5 text-xs font-semibold text-emerald-200 text-center">
            All splits are settled — nobody owes anyone!
          </div>
        ) : (
          <div className="space-y-2">
            {pairDebts.map((debt) => {
              const key = `settle:${debt.debtor.id}:${debt.creditor.id}`;
              return (
                <div
                  key={key}
                  className="rounded-2xl bg-slate-950/80 border border-amber-500/30 p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {debt.debtor.avatar} {debt.debtor.name}{" "}
                      <span className="text-slate-500 font-normal">owes</span>{" "}
                      {debt.creditor.avatar} {debt.creditor.name}
                    </div>
                    <div className="text-[11px] text-amber-300 font-mono font-bold mt-0.5">
                      ₹{debt.amount.toFixed(2)} pending
                      {debt.creditor.upi_id && (
                        <span className="text-slate-400 font-normal ml-1.5">
                          · UPI: {debt.creditor.upi_id}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        sendWhatsAppReminder({
                          debtorName: debt.debtor.name,
                          creditorName: debt.creditor.name,
                          creditorUpi: debt.creditor.upi_id,
                          amount: debt.amount,
                          reason: "badminton splits",
                        })
                      }
                      title="Send WhatsApp reminder"
                      className="p-2 rounded-xl bg-[#25D366]/15 hover:bg-[#25D366]/25 border border-[#25D366]/40 text-[#4ade80]"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === key}
                      onClick={() => settlePair(debt)}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-extrabold disabled:opacity-50"
                    >
                      {busyKey === key ? "…" : `Paid (${method})`}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add New Split */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <h2 className="text-base font-extrabold text-white flex items-center gap-2">
          <Receipt className="w-4 h-4 text-lime-400" />
          Add Split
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
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-400">
                Split with ({splitIds.length})
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setExcludedIds([])}
                  className="text-emerald-300 font-semibold"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setExcludedIds(players.map((p) => p.id))}
                  className="text-slate-400 font-semibold"
                >
                  None
                </button>
              </div>
            </div>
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

      {/* Filter Bar */}
      {expenses.length > 0 && (
        <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-900/90 border border-slate-800 p-1.5 text-xs font-bold">
          {(
            [
              { id: "all", label: `All (${expenses.length})` },
              { id: "unpaid", label: `Unpaid (${unpaidExpensesCount})` },
              { id: "settled", label: `Settled (${settledExpensesCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`py-2 rounded-xl transition ${
                filter === f.id
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {/* Individual Expense Cards with Per-Person Payment Status */}
      {visibleExpenses.map((exp) => {
        const share =
          exp.split_player_ids.length > 0
            ? Math.round((exp.amount / exp.split_player_ids.length) * 100) / 100
            : 0;
        const payer = playerMap.get(exp.paid_by_player_id);
        const paidCount = exp.paid_player_ids.filter((id) =>
          exp.split_player_ids.includes(id)
        ).length;
        const allPaid =
          exp.split_player_ids.length > 0 && paidCount === exp.split_player_ids.length;

        return (
          <section
            key={exp.id}
            className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">{exp.title}</h3>
                <p className="text-[11px] text-slate-400">
                  {exp.expense_date} · ₹{exp.amount} paid by{" "}
                  {payer ? `${payer.avatar} ${payer.name}` : "?"} · ₹{share.toFixed(2)} each
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(exp.id)}
                className="p-1.5 text-slate-500 hover:text-rose-400"
                title="Delete split"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] font-semibold text-slate-400 flex items-center gap-1">
                {allPaid ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                )}
                {paidCount}/{exp.split_player_ids.length} paid
              </span>
              {allPaid ? (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  All paid
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busyKey === `all:${exp.id}`}
                  onClick={() => markAllPaidOnExpense(exp.id, exp.split_player_ids)}
                  className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30"
                >
                  <CheckCheck className="w-3 h-3" />
                  Mark all paid ({method})
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              {exp.split_player_ids.map((pid) => {
                const member = playerMap.get(pid);
                const isPayer = pid === exp.paid_by_player_id;
                const isPaid = isPayer || exp.paid_player_ids.includes(pid);
                const detail = exp.paid_details?.[pid];
                const btnKey = `exp:${exp.id}:${pid}`;

                return (
                  <div
                    key={pid}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                      isPaid
                        ? "bg-emerald-500/10 border-emerald-400/35 text-emerald-100"
                        : "bg-amber-500/10 border-amber-400/35 text-amber-100"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isPayer || busyKey === btnKey}
                      onClick={() =>
                        togglePaymentStatus(
                          exp.id,
                          pid,
                          exp.paid_player_ids,
                          exp.paid_by_player_id
                        )
                      }
                      className="flex-1 flex items-center justify-between gap-2 text-left min-w-0"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          {member ? `${member.avatar} ${member.name}` : "?"} · ₹
                          {share.toFixed(2)}
                        </div>
                        {!isPayer && isPaid && detail && (
                          <div className="text-[10px] text-emerald-300/80">
                            {detail.method} · {formatShortDate(detail.paid_at)} (tap to undo)
                          </div>
                        )}
                        {!isPaid && (
                          <div className="text-[10px] text-amber-300/90">
                            Tap to mark paid ({method})
                          </div>
                        )}
                      </div>
                      <span
                        className={`text-[11px] font-extrabold shrink-0 ${
                          isPaid ? "text-emerald-300" : "text-amber-300"
                        }`}
                      >
                        {isPayer ? "Payer" : isPaid ? "Paid ✓" : "Unpaid"}
                      </span>
                    </button>

                    {!isPaid && member && payer && (
                      <button
                        type="button"
                        onClick={() =>
                          sendWhatsAppReminder({
                            debtorName: member.name,
                            creditorName: payer.name,
                            creditorUpi: payer.upi_id,
                            amount: share,
                            reason: `${exp.title} (${exp.expense_date})`,
                          })
                        }
                        title={`Remind ${member.name} on WhatsApp`}
                        className="p-1.5 rounded-lg bg-[#25D366]/15 hover:bg-[#25D366]/25 border border-[#25D366]/40 text-[#4ade80] shrink-0"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {visibleExpenses.length === 0 && (
        <p className="text-xs text-slate-500 text-center py-4">
          {expenses.length === 0
            ? "No splits yet."
            : `No ${filter} splits found.`}
        </p>
      )}

      {/* Calculation Summary Breakdown */}
      {expenses.length > 0 && (
        <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                <Calculator className="w-4 h-4 text-sky-400" />
                Calculation Summary
              </h3>
              <p className="text-[11px] text-slate-400">
                Who paid out, each person&apos;s share, auto-offset ties &amp; net balance
              </p>
            </div>
            <span className="text-xs font-mono font-extrabold px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-emerald-300">
              Total ₹{calc.totalSpent.toFixed(2)}
            </span>
          </div>

          <div className="space-y-1.5">
            {calc.memberSummaries.map((row) => (
              <div
                key={row.player.id}
                className="flex items-center justify-between rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2 text-xs gap-2"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">
                    {row.player.avatar} {row.player.name}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    Paid ₹{row.paidOut.toFixed(2)} · Share ₹{row.totalShare.toFixed(2)}
                  </div>
                </div>
                <span
                  className={`font-mono font-bold text-xs shrink-0 ${
                    row.netBalance > 0.01
                      ? "text-rose-300"
                      : row.netBalance < -0.01
                        ? "text-emerald-300"
                        : "text-slate-400"
                  }`}
                >
                  {row.netBalance > 0.01
                    ? `Owes ₹${row.netBalance.toFixed(2)}`
                    : row.netBalance < -0.01
                      ? `Gets ₹${Math.abs(row.netBalance).toFixed(2)}`
                      : "Settled ✓"}
                </span>
              </div>
            ))}
          </div>

          {calc.offsetEvents.length > 0 && (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-3 space-y-1">
              <div className="text-[11px] font-bold text-emerald-300">
                Auto-Offset Equal Ties (Marked Paid)
              </div>
              {calc.offsetEvents.map((ev, idx) => (
                <div
                  key={`${ev.expenseId}-${idx}`}
                  className="text-[11px] text-emerald-100/90"
                >
                  🤝 {ev.otherName} ↔ {ev.payerName}:{" "}
                  <span className="font-mono font-bold">₹{ev.amount.toFixed(2)}</span>{" "}
                  <span className="text-emerald-300/75">
                    ({ev.title} · {ev.date})
                  </span>
                </div>
              ))}
            </div>
          )}

          {calc.pendingLines.length > 0 && (
            <div className="rounded-2xl bg-slate-950/70 border border-slate-800 p-3 space-y-1">
              <div className="text-[11px] font-bold text-amber-300">
                Unpaid Line-by-Line Calculation
              </div>
              {calc.pendingLines.map((line, idx) => (
                <div
                  key={`${line.expenseId}-${idx}`}
                  className="flex items-center justify-between text-[11px] text-slate-300 gap-2"
                >
                  <span className="truncate">
                    {line.debtorName} → {line.creditorName} ({line.title} · {line.formula})
                  </span>
                  <span className="font-mono font-bold text-amber-300 shrink-0">
                    ₹{line.amount.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
