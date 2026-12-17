"use client";

import { useMemo, useState } from "react";
import {
  Calculator,
  CalendarDays,
  CheckCircle2,
  Clock,
  Lock,
  MessageCircle,
  Receipt,
  Trash2,
} from "lucide-react";
import {
  computeAllPairBalances,
  computeExpenseCalculationSummary,
} from "@/lib/balances";
import { shiftIsoDate } from "@/lib/date";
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
  const { players, expenses, settlements, currentPlayer, todayDate } = state;
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [dateFilter, setDateFilter] = useState<string>("all");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState("");
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [filter, setFilter] = useState<"all" | "unpaid" | "settled">("all");

  const yesterdayDate = useMemo(() => shiftIsoDate(todayDate, -1), [todayDate]);
  const twoDaysAgoDate = useMemo(() => shiftIsoDate(todayDate, -2), [todayDate]);
  const expenseDates = useMemo(() => {
    const uniq = Array.from(new Set(expenses.map((e) => e.expense_date)));
    uniq.sort((a, b) => b.localeCompare(a));
    return uniq;
  }, [expenses]);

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
        expenseDate: selectedDate,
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
    if (dateFilter !== "all" && exp.expense_date !== dateFilter) return false;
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
              View-only tracker · players mark their own payments in Profile
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 shrink-0">
            <Lock className="w-3 h-3 text-emerald-400" />
            Profile only
          </span>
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
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add New Split */}
      <section className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-lime-400" />
              Add Split
            </h2>
            <p className="text-[11px] text-slate-400">
              Pick date, then share court or shuttle money.
            </p>
          </div>
          {selectedDate !== todayDate && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
              Backdating {selectedDate.slice(5)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { date: todayDate, label: "Today" },
            { date: yesterdayDate, label: "Yesterday" },
            { date: twoDaysAgoDate, label: "2 days ago" },
          ].map((opt) => (
            <button
              key={opt.date}
              type="button"
              onClick={() => setSelectedDate(opt.date)}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition ${
                selectedDate === opt.date
                  ? "bg-emerald-500 border-emerald-400 text-slate-950"
                  : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <div className="flex-1 min-w-[140px] flex items-center gap-1.5 rounded-xl bg-slate-950 border border-slate-800 px-2.5 py-1">
            <CalendarDays className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <input
              type="date"
              max={todayDate}
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value || todayDate)}
              aria-label="Split date"
              className="w-full bg-transparent text-xs text-white focus:outline-none"
            />
          </div>
        </div>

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
        <div className="space-y-2">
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

          {expenseDates.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setDateFilter("all")}
                className={`px-2.5 py-1 rounded-xl border shrink-0 transition ${
                  dateFilter === "all"
                    ? "bg-sky-500/20 border-sky-400 text-sky-200"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                All dates
              </button>
              {expenseDates.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDateFilter(d)}
                  className={`px-2.5 py-1 rounded-xl border shrink-0 transition ${
                    dateFilter === d
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-slate-900 border-slate-800 text-slate-400 hover:text-white"
                  }`}
                >
                  {d === todayDate ? "Today" : d === yesterdayDate ? "Yesterday" : d.slice(5)}
                </button>
              ))}
            </div>
          )}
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
                <span className="text-[10px] font-semibold text-slate-400">
                  Pay in My Profile
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              {exp.split_player_ids.map((pid) => {
                const member = playerMap.get(pid);
                const isPayer = pid === exp.paid_by_player_id;
                const isPaid = isPayer || exp.paid_player_ids.includes(pid);
                const detail = exp.paid_details?.[pid];

                return (
                  <div
                    key={pid}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                      isPaid
                        ? "bg-emerald-500/10 border-emerald-400/35 text-emerald-100"
                        : "bg-amber-500/10 border-amber-400/35 text-amber-100"
                    }`}
                  >
                    <div className="flex-1 flex items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          {member ? `${member.avatar} ${member.name}` : "?"} · ₹
                          {share.toFixed(2)}
                        </div>
                        {!isPayer && isPaid && detail && (
                          <div className="text-[10px] text-emerald-300/80">
                            {detail.method === "Offset" ? "Waived off (equal tie)" : detail.method} ·{" "}
                            {formatShortDate(detail.paid_at)}
                          </div>
                        )}
                        {!isPaid && (
                          <div className="text-[10px] text-amber-300/80">
                            Updates from {member?.name ?? "player"}&apos;s Profile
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
                    </div>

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

          {/* Player Totals Table */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-300">
              Player Summary
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 px-3 font-bold">Player</th>
                    <th className="py-2 px-2.5 text-right font-bold">Paid</th>
                    <th className="py-2 px-2.5 text-right font-bold">Share</th>
                    <th className="py-2 px-3 text-right font-bold">Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {calc.memberSummaries.map((row) => (
                    <tr key={row.player.id} className="hover:bg-slate-900/40">
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-semibold text-white whitespace-nowrap">
                          {row.player.avatar} {row.player.name}
                        </div>
                        {row.paidEntries.length > 0 && (
                          <div className="text-[10px] text-slate-400 mt-0.5 space-y-0.5">
                            {row.paidEntries.map((entry) => (
                              <div key={entry.expenseId} className="whitespace-nowrap">
                                {entry.date} · {entry.title} (₹{entry.amount.toFixed(0)})
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-slate-200 whitespace-nowrap align-top">
                        ₹{row.paidOut.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-slate-400 whitespace-nowrap align-top">
                        ₹{row.totalShare.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap align-top">
                        <span
                          className={`inline-block font-mono text-[11px] font-bold px-2 py-0.5 rounded-lg ${
                            row.netBalance > 0.01
                              ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                              : row.netBalance < -0.01
                                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                                : "bg-slate-800/80 text-slate-300"
                          }`}
                        >
                          {row.netBalance > 0.01
                            ? `Owes ₹${row.netBalance.toFixed(2)}`
                            : row.netBalance < -0.01
                              ? `Gets ₹${Math.abs(row.netBalance).toFixed(2)}`
                              : "Owes ₹0 ✓"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pairwise Date & Reason Table */}
          {calc.pairExplanations.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-sky-300">
                Pair Settlement Summary (Date &amp; Reason)
              </div>
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 px-3 font-bold whitespace-nowrap">Pair</th>
                      <th className="py-2 px-2.5 font-bold whitespace-nowrap">Status</th>
                      <th className="py-2 px-3 font-bold">Date &amp; Reason Breakdown</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {calc.pairExplanations.map((pair) => {
                      const isBalanced = pair.status !== "owes";
                      return (
                        <tr key={pair.pairKey} className="hover:bg-slate-900/40">
                          <td className="py-2.5 px-3 font-semibold text-white whitespace-nowrap align-top">
                            {pair.playerA.avatar} {pair.playerA.name} ↔{" "}
                            {pair.playerB.avatar} {pair.playerB.name}
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap align-top">
                            <span
                              className={`inline-block text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                pair.status === "balanced_offset"
                                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                  : isBalanced
                                    ? "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                                    : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                              }`}
                            >
                              {pair.status === "balanced_offset"
                                ? "Equal ✓"
                                : pair.status === "balanced_upi"
                                  ? "UPI Paid ✓"
                                  : `${pair.debtorName} owes ₹${pair.netAmount.toFixed(2)}`}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-300 min-w-[240px] align-top space-y-1">
                            <p className="leading-relaxed text-slate-200">{pair.reason}</p>
                            <div className="flex flex-wrap gap-1">
                              {pair.entries.map((ent, idx) => (
                                <span
                                  key={`${pair.pairKey}-${idx}`}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400"
                                >
                                  {ent.date} · {ent.payerName} ₹{ent.paidAmount.toFixed(0)} (
                                  {ent.title}) → ₹{ent.share.toFixed(2)}{" "}
                                  <span
                                    className={
                                      ent.settledHow === "Pending"
                                        ? "text-amber-300 font-bold"
                                        : "text-emerald-300 font-bold"
                                    }
                                  >
                                    [{ent.settledHow === "Offset" ? "Waived off" : ent.settledHow}]
                                  </span>
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Split Log by Date & Reason Table */}
          {calc.timelineRows.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-300">
                Split Log (By Date &amp; Reason)
              </div>
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 px-3 font-bold">Date</th>
                      <th className="py-2 px-2.5 font-bold">Reason</th>
                      <th className="py-2 px-2.5 font-bold">Paid By</th>
                      <th className="py-2 px-2.5 text-right font-bold">Total</th>
                      <th className="py-2 px-2.5 text-right font-bold">Each</th>
                      <th className="py-2 px-3 font-bold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-[11px]">
                    {calc.timelineRows.map((row) => (
                      <tr key={row.expenseId} className="hover:bg-slate-900/40">
                        <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="py-2 px-2.5 font-semibold text-white whitespace-nowrap">
                          {row.title}
                        </td>
                        <td className="py-2 px-2.5 text-slate-200 whitespace-nowrap">
                          {row.payerAvatar} {row.payerName}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono font-bold text-emerald-300 whitespace-nowrap">
                          ₹{row.amount.toFixed(0)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono text-slate-300 whitespace-nowrap">
                          ₹{row.share.toFixed(2)} × {row.splitCount}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {row.unpaidNames.length === 0 ? (
                            <span className="text-emerald-300 font-bold">All settled ✓</span>
                          ) : (
                            <span className="text-amber-300 font-semibold">
                              Pending: {row.unpaidNames.join(", ")}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Unpaid Shares Table */}
          {calc.pendingLines.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-amber-300">
                Unpaid Line-by-Line
              </div>
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 px-3 font-bold">Date</th>
                      <th className="py-2 px-2.5 font-bold">Reason</th>
                      <th className="py-2 px-2.5 font-bold">Who → To</th>
                      <th className="py-2 px-2.5 font-bold">Split</th>
                      <th className="py-2 px-3 text-right font-bold">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-slate-300">
                    {calc.pendingLines.map((line, idx) => (
                      <tr key={`${line.expenseId}-${idx}`} className="hover:bg-slate-900/40">
                        <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                          {line.date}
                        </td>
                        <td className="py-2 px-2.5 font-semibold text-white whitespace-nowrap">
                          {line.title}
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          {line.debtorName} → {line.creditorName}
                        </td>
                        <td className="py-2 px-2.5 font-mono text-slate-400 whitespace-nowrap">
                          {line.formula}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-amber-300 whitespace-nowrap">
                          ₹{line.amount.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
