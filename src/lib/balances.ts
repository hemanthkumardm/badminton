import type { Expense, Settlement } from "./types";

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

  for (const s of settlements) {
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

export { round2 };
