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

export { round2 };
