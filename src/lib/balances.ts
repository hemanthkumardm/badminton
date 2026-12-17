import type { Expense, PaymentMethod, PaymentRecord, Player, Settlement } from "./types";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Returns map of otherPlayerId -> amount from playerId's perspective.
 * Positive means playerId owes that player; negative means that player owes playerId.
 */
export function computePeerBalances(
  playerId: string,
  expenses: Expense[],
  settlements: Settlement[]
): Map<string, number> {
  const balances = new Map<string, number>();

  function add(otherId: string, delta: number) {
    if (!otherId || otherId === playerId) return;
    balances.set(otherId, (balances.get(otherId) ?? 0) + delta);
  }

  for (const exp of expenses) {
    const participants = Array.from(new Set(exp.split_player_ids));
    if (participants.length === 0 || exp.amount <= 0) continue;
    const share = exp.amount / participants.length;
    const paidSet = new Set(exp.paid_player_ids || []);

    if (exp.paid_by_player_id === playerId) {
      for (const q of participants) {
        if (q !== playerId && !paidSet.has(q)) add(q, -share);
      }
    } else if (participants.includes(playerId) && !paidSet.has(playerId)) {
      add(exp.paid_by_player_id, share);
    }
  }

  // Only apply legacy settlements that do not already cover paid_player_ids on expenses
  for (const s of settlements) {
    if (s.covers_expenses) continue;
    if (s.from_player_id === playerId) {
      add(s.to_player_id, -s.amount);
    } else if (s.to_player_id === playerId) {
      add(s.from_player_id, s.amount);
    }
  }

  const clean = new Map<string, number>();
  for (const [id, value] of balances) {
    const rounded = round2(value);
    clean.set(id, Math.abs(rounded) < 0.005 ? 0 : rounded);
  }
  return clean;
}

export interface PairDebt {
  debtor: Player;
  creditor: Player;
  amount: number;
}

/**
 * Returns every unpaid pairwise balance across all club members (debtor -> creditor).
 */
export function computeAllPairBalances(
  players: Player[],
  expenses: Expense[],
  settlements: Settlement[]
): PairDebt[] {
  const debts: PairDebt[] = [];
  for (let i = 0; i < players.length; i++) {
    const a = players[i];
    const map = computePeerBalances(a.id, expenses, settlements);
    for (let j = i + 1; j < players.length; j++) {
      const b = players[j];
      const bal = map.get(b.id) ?? 0;
      if (bal > 0.005) {
        debts.push({ debtor: a, creditor: b, amount: round2(bal) });
      } else if (bal < -0.005) {
        debts.push({ debtor: b, creditor: a, amount: round2(-bal) });
      }
    }
  }
  return debts.sort((x, y) => y.amount - x.amount);
}

/**
 * Computes normalized paid_player_ids and per-person paid_details ({ method, paid_at }).
 */
export function computeUpdatedPaymentState(
  current: Expense,
  nextPaidIdsInput: string[],
  method: PaymentMethod = "UPI",
  nowIso = new Date().toISOString()
): { paidIds: string[]; paidDetails: Record<string, PaymentRecord> } {
  const allowed = new Set(current.split_player_ids);
  const paidIds = Array.from(
    new Set([
      current.paid_by_player_id,
      ...nextPaidIdsInput.filter((id) => allowed.has(id)),
    ])
  );
  const paidDetails: Record<string, PaymentRecord> = {};
  for (const pid of paidIds) {
    if (pid === current.paid_by_player_id) continue;
    paidDetails[pid] = current.paid_details?.[pid] || { method, paid_at: nowIso };
  }
  return { paidIds, paidDetails };
}

/**
 * Counts how many individual expense shares remain unmarked between two players.
 */
export function countUnmarkedMutualSplits(
  playerA: string,
  playerB: string,
  expenses: Expense[]
): number {
  let count = 0;
  for (const exp of expenses) {
    const aOwesB =
      exp.paid_by_player_id === playerB &&
      exp.split_player_ids.includes(playerA) &&
      !exp.paid_player_ids.includes(playerA);
    const bOwesA =
      exp.paid_by_player_id === playerA &&
      exp.split_player_ids.includes(playerB) &&
      !exp.paid_player_ids.includes(playerB);
    if (aOwesB || bOwesA) count += 1;
  }
  return count;
}

/**
 * Automatically waives off any equal opposing unpaid shares across all expenses
 * (e.g., A paid ₹150 split 4 ways = ₹37.50 on date 1, and B paid ₹150 split 4 ways = ₹37.50 on date 2),
 * marking both mutual shares as paid with method "Offset" and paid_at = nowIso.
 * Returns the updated expense list (preserving original order) plus the subset of expenses modified.
 */
export function reconcileEqualMutualOffsets(
  expenses: Expense[],
  nowIso: string
): { expenses: Expense[]; updated: Expense[] } {
  const cloneMap = new Map<string, Expense>(
    expenses.map((exp) => [
      exp.id,
      {
        ...exp,
        paid_player_ids: [...(exp.paid_player_ids || [])],
        paid_details: { ...(exp.paid_details || {}) },
      },
    ])
  );
  const changedIds = new Set<string>();

  const chronological = [...cloneMap.values()].sort(
    (a, b) =>
      a.expense_date.localeCompare(b.expense_date) ||
      a.created_at.localeCompare(b.created_at)
  );

  for (let i = 0; i < chronological.length; i++) {
    const expA = chronological[i];
    const countA = expA.split_player_ids.length;
    if (countA === 0 || expA.amount <= 0) continue;
    const shareA = round2(expA.amount / countA);

    for (const debtorB of expA.split_player_ids) {
      if (debtorB === expA.paid_by_player_id) continue;
      if (expA.paid_player_ids.includes(debtorB)) continue;

      const matchB = chronological.find((expB) => {
        if (expB.id === expA.id) return false;
        if (expB.paid_by_player_id !== debtorB) return false;
        const countB = expB.split_player_ids.length;
        if (countB === 0 || expB.amount <= 0) return false;
        if (!expB.split_player_ids.includes(expA.paid_by_player_id)) return false;
        if (expB.paid_player_ids.includes(expA.paid_by_player_id)) return false;
        const shareB = round2(expB.amount / countB);
        return Math.abs(shareA - shareB) < 0.01;
      });

      if (matchB) {
        const upA = computeUpdatedPaymentState(
          expA,
          [...expA.paid_player_ids, debtorB],
          "Offset",
          nowIso
        );
        expA.paid_player_ids = upA.paidIds;
        expA.paid_details = upA.paidDetails;
        changedIds.add(expA.id);

        const upB = computeUpdatedPaymentState(
          matchB,
          [...matchB.paid_player_ids, expA.paid_by_player_id],
          "Offset",
          nowIso
        );
        matchB.paid_player_ids = upB.paidIds;
        matchB.paid_details = upB.paidDetails;
        changedIds.add(matchB.id);
      }
    }
  }

  const nextExpenses = expenses.map((e) => cloneMap.get(e.id) || e);
  const updated = nextExpenses.filter((e) => changedIds.has(e.id));
  return { expenses: nextExpenses, updated };
}

/**
 * Automatically matches equal opposing unpaid shares when creating a new expense.
 */
export function computeAutoTieUpdates(
  newExpense: Expense,
  existingExpenses: Expense[],
  nowIso: string
): {
  updatedNewExpense: Expense;
  matchedExistingUpdates: { expense: Expense; paidIds: string[]; paidDetails: Record<string, PaymentRecord> }[];
} {
  const { expenses, updated } = reconcileEqualMutualOffsets(
    [...existingExpenses, newExpense],
    nowIso
  );
  const updatedNewExpense = expenses.find((e) => e.id === newExpense.id) || newExpense;
  const matchedExistingUpdates = updated
    .filter((e) => e.id !== newExpense.id)
    .map((e) => ({
      expense: e,
      paidIds: e.paid_player_ids,
      paidDetails: e.paid_details,
    }));
  return { updatedNewExpense, matchedExistingUpdates };
}

export interface MemberContributionLine {
  expenseId: string;
  date: string;
  title: string;
  amount: number;
  splitCount: number;
  share: number;
}

export interface MemberCalculationRow {
  player: Player;
  paidOut: number;
  totalShare: number;
  netBalance: number; // > 0 owes, < 0 gets back
  paidEntries: MemberContributionLine[];
}

export interface OffsetEventRow {
  expenseId: string;
  payerName: string;
  otherName: string;
  amount: number;
  date: string;
  title: string;
}

export interface PendingCalculationRow {
  expenseId: string;
  debtorName: string;
  creditorName: string;
  amount: number;
  formula: string;
  title: string;
  date: string;
}

export interface ExpenseTimelineRow {
  expenseId: string;
  date: string;
  title: string;
  amount: number;
  payerName: string;
  payerAvatar: string;
  splitCount: number;
  share: number;
  paidCount: number;
  unpaidNames: string[];
  offsetNames: string[];
}

export interface PairExplanationRow {
  pairKey: string;
  playerA: Player;
  playerB: Player;
  status: "balanced_offset" | "balanced_upi" | "owes";
  debtorName?: string;
  creditorName?: string;
  netAmount: number;
  reason: string;
  entries: {
    date: string;
    title: string;
    payerName: string;
    otherName: string;
    paidAmount: number;
    share: number;
    settledHow: "Offset" | "UPI" | "Pending";
  }[];
}

function fmtAmt(n: number): string {
  const r = round2(n);
  return Number.isInteger(r) ? `₹${r.toFixed(0)}` : `₹${r.toFixed(2)}`;
}

function joinClauses(items: string[]): string {
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * Builds full calculation breakdown shown below the Split cards.
 */
export function computeExpenseCalculationSummary(
  players: Player[],
  expenses: Expense[],
  settlements: Settlement[]
): {
  totalSpent: number;
  memberSummaries: MemberCalculationRow[];
  offsetEvents: OffsetEventRow[];
  pendingLines: PendingCalculationRow[];
  timelineRows: ExpenseTimelineRow[];
  pairExplanations: PairExplanationRow[];
} {
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const totalSpent = round2(expenses.reduce((s, e) => s + e.amount, 0));

  const paidOutMap = new Map<string, number>();
  const shareMap = new Map<string, number>();
  const paidEntriesByPlayer = new Map<string, MemberContributionLine[]>();
  const offsetEvents: OffsetEventRow[] = [];
  const pendingLines: PendingCalculationRow[] = [];
  const timelineRows: ExpenseTimelineRow[] = [];

  const chronologicalExpenses = [...expenses].sort(
    (a, b) =>
      a.expense_date.localeCompare(b.expense_date) ||
      a.created_at.localeCompare(b.created_at)
  );

  for (const exp of chronologicalExpenses) {
    paidOutMap.set(
      exp.paid_by_player_id,
      (paidOutMap.get(exp.paid_by_player_id) ?? 0) + exp.amount
    );
    const count = exp.split_player_ids.length;
    if (count === 0) continue;
    const share = round2(exp.amount / count);
    const payer = playerMap.get(exp.paid_by_player_id);
    const payerName = payer?.name ?? "?";

    const list = paidEntriesByPlayer.get(exp.paid_by_player_id) ?? [];
    list.push({
      expenseId: exp.id,
      date: exp.expense_date,
      title: exp.title,
      amount: exp.amount,
      splitCount: count,
      share,
    });
    paidEntriesByPlayer.set(exp.paid_by_player_id, list);

    const unpaidNames: string[] = [];
    const offsetNames: string[] = [];
    let paidCount = 0;

    for (const pid of exp.split_player_ids) {
      shareMap.set(pid, (shareMap.get(pid) ?? 0) + share);
      const isPayer = pid === exp.paid_by_player_id;
      const isPaid = isPayer || exp.paid_player_ids.includes(pid);
      if (isPaid) paidCount += 1;
      if (isPayer) continue;

      const otherName = playerMap.get(pid)?.name ?? "?";
      const detail = exp.paid_details?.[pid];
      if (exp.paid_player_ids.includes(pid)) {
        if (detail?.method === "Offset") {
          offsetNames.push(otherName);
          offsetEvents.push({
            expenseId: exp.id,
            payerName,
            otherName,
            amount: share,
            date: detail.paid_at.slice(0, 10) || exp.expense_date,
            title: exp.title,
          });
        }
      } else {
        unpaidNames.push(otherName);
        pendingLines.push({
          expenseId: exp.id,
          debtorName: otherName,
          creditorName: payerName,
          amount: share,
          formula: `₹${exp.amount} ÷ ${count}`,
          title: exp.title,
          date: exp.expense_date,
        });
      }
    }

    timelineRows.push({
      expenseId: exp.id,
      date: exp.expense_date,
      title: exp.title,
      amount: exp.amount,
      payerName,
      payerAvatar: payer?.avatar ?? "🏸",
      splitCount: count,
      share,
      paidCount,
      unpaidNames,
      offsetNames,
    });
  }

  const pairExplanations: PairExplanationRow[] = [];
  for (let i = 0; i < players.length; i++) {
    const a = players[i];
    const aPeerMap = computePeerBalances(a.id, expenses, settlements);

    for (let j = i + 1; j < players.length; j++) {
      const b = players[j];
      const aCoveredForB: {
        date: string;
        title: string;
        paidAmount: number;
        share: number;
        settledHow: "Offset" | "UPI" | "Pending";
      }[] = [];
      const bCoveredForA: {
        date: string;
        title: string;
        paidAmount: number;
        share: number;
        settledHow: "Offset" | "UPI" | "Pending";
      }[] = [];

      for (const exp of chronologicalExpenses) {
        const count = exp.split_player_ids.length;
        if (count === 0) continue;
        const share = round2(exp.amount / count);
        if (exp.paid_by_player_id === a.id && exp.split_player_ids.includes(b.id)) {
          const isPaid = exp.paid_player_ids.includes(b.id);
          const method = exp.paid_details?.[b.id]?.method;
          aCoveredForB.push({
            date: exp.expense_date,
            title: exp.title,
            paidAmount: exp.amount,
            share,
            settledHow: !isPaid ? "Pending" : method === "Offset" ? "Offset" : "UPI",
          });
        } else if (exp.paid_by_player_id === b.id && exp.split_player_ids.includes(a.id)) {
          const isPaid = exp.paid_player_ids.includes(a.id);
          const method = exp.paid_details?.[a.id]?.method;
          bCoveredForA.push({
            date: exp.expense_date,
            title: exp.title,
            paidAmount: exp.amount,
            share,
            settledHow: !isPaid ? "Pending" : method === "Offset" ? "Offset" : "UPI",
          });
        }
      }

      if (aCoveredForB.length === 0 && bCoveredForA.length === 0) continue;

      const net = round2(aPeerMap.get(b.id) ?? 0); // >0 => A owes B, <0 => B owes A
      const totalAForB = round2(aCoveredForB.reduce((s, e) => s + e.share, 0));
      const totalBForA = round2(bCoveredForA.reduce((s, e) => s + e.share, 0));

      const formatList = (
        payerName: string,
        list: typeof aCoveredForB
      ): string =>
        joinClauses(
          list.map(
            (e) =>
              `on ${e.date} ${payerName} paid ${fmtAmt(e.paidAmount)} for ${e.title} (${fmtAmt(e.share)} share)`
          )
        );

      let status: PairExplanationRow["status"] = "balanced_upi";
      let debtorName: string | undefined;
      let creditorName: string | undefined;
      let reason = "";

      if (Math.abs(net) < 0.01) {
        if (aCoveredForB.length > 0 && bCoveredForA.length > 0) {
          if (Math.abs(totalAForB - totalBForA) < 0.01) {
            status = "balanced_offset";
            reason = `Since ${formatList(a.name, aCoveredForB)} and ${formatList(b.name, bCoveredForA)}, both shares (${fmtAmt(totalAForB)} each) are equally distributed — both owe nothing.`;
          } else {
            status = "balanced_upi";
            reason = `Since ${formatList(a.name, aCoveredForB)} (${fmtAmt(totalAForB)}) and ${formatList(b.name, bCoveredForA)} (${fmtAmt(totalBForA)}), the balance was settled via UPI — both owe nothing.`;
          }
        } else if (aCoveredForB.length > 0) {
          status = "balanced_upi";
          reason = `Since ${formatList(a.name, aCoveredForB)}, ${b.name} paid their ${fmtAmt(totalAForB)} share via UPI — both owe nothing.`;
        } else {
          status = "balanced_upi";
          reason = `Since ${formatList(b.name, bCoveredForA)}, ${a.name} paid their ${fmtAmt(totalBForA)} share via UPI — both owe nothing.`;
        }
      } else {
        status = "owes";
        const aOwesB = net > 0;
        debtorName = aOwesB ? a.name : b.name;
        creditorName = aOwesB ? b.name : a.name;
        const amt = Math.abs(net);
        if (aCoveredForB.length > 0 && bCoveredForA.length > 0) {
          const debtorEntries = aOwesB ? aCoveredForB : bCoveredForA;
          const creditorEntries = aOwesB ? bCoveredForA : aCoveredForB;
          reason = `Since ${formatList(creditorName, creditorEntries)} and ${formatList(debtorName, debtorEntries)}, mutual shares partially cancel and ${debtorName} still owes ${creditorName} ${fmtAmt(amt)}.`;
        } else {
          const creditorEntries = aOwesB ? bCoveredForA : aCoveredForB;
          reason = `Since ${formatList(creditorName, creditorEntries)}, ${debtorName} owes ${creditorName} ${fmtAmt(amt)}.`;
        }
      }

      const combinedEntries = [
        ...aCoveredForB.map((e) => ({ ...e, payerName: a.name, otherName: b.name })),
        ...bCoveredForA.map((e) => ({ ...e, payerName: b.name, otherName: a.name })),
      ].sort((x, y) => x.date.localeCompare(y.date));

      pairExplanations.push({
        pairKey: `${a.id}_${b.id}`,
        playerA: a,
        playerB: b,
        status,
        debtorName,
        creditorName,
        netAmount: Math.abs(net),
        reason,
        entries: combinedEntries,
      });
    }
  }

  const memberSummaries: MemberCalculationRow[] = players
    .map((p) => {
      const peerMap = computePeerBalances(p.id, expenses, settlements);
      const net = round2(
        Array.from(peerMap.values()).reduce((sum, v) => sum + v, 0)
      );
      return {
        player: p,
        paidOut: round2(paidOutMap.get(p.id) ?? 0),
        totalShare: round2(shareMap.get(p.id) ?? 0),
        netBalance: Math.abs(net) < 0.01 ? 0 : net,
        paidEntries: paidEntriesByPlayer.get(p.id) ?? [],
      };
    })
    .filter((r) => r.paidOut > 0 || r.totalShare > 0 || Math.abs(r.netBalance) > 0);

  return {
    totalSpent,
    memberSummaries,
    offsetEvents,
    pendingLines,
    timelineRows,
    pairExplanations,
  };
}

export { round2 };
