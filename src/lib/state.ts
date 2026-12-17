import {
  ensureTodayPoll,
  generateSixCharCode,
  getDb,
  getTodayDate,
  mapExpense,
  mapGroup,
  mapLedger,
  mapMatch,
  mapPlayer,
  mapSettlement,
  mapVote,
  queryAll,
  queryOne,
} from "./db";
import { reconcileEqualMutualOffsets } from "./balances";
import { buildLeaderboardAndDuos } from "./points";
import type { DashboardState, Group } from "./types";

export const GROUP_COOKIE = "badminton_group_id";
export const PLAYER_COOKIE = "badminton_player_id";

export async function resolveGroup(
  groupId?: string | null,
  inviteCode?: string | null
): Promise<Group | null> {
  const db = await getDb();

  if (inviteCode) {
    const row = await queryOne(
      db,
      "SELECT * FROM groups WHERE UPPER(invite_code) = UPPER(?)",
      [inviteCode.trim()]
    );
    return row ? mapGroup(row) : null;
  }

  if (groupId) {
    const row = await queryOne(db, "SELECT * FROM groups WHERE id = ?", [
      groupId,
    ]);
    return row ? mapGroup(row) : null;
  }

  return null;
}

export async function getDashboardState(params: {
  groupId?: string | null;
  playerId?: string | null;
  inviteCode?: string | null;
}): Promise<DashboardState | null> {
  const db = await getDb();
  const group = await resolveGroup(params.groupId, params.inviteCode);
  if (!group) return null;

  const todayDate = getTodayDate();
  const poll = await ensureTodayPoll(db, group);

  const [playerRows, voteRows, matchRows, ledgerRows, shuttleRows, expenseRows, settlementRows] =
    await Promise.all([
      queryAll(
        db,
        "SELECT * FROM players WHERE group_id = ? ORDER BY is_guest ASC, created_at ASC",
        [group.id]
      ),
      queryAll(
        db,
        "SELECT * FROM poll_votes WHERE poll_id = ? ORDER BY updated_at DESC",
        [poll.id]
      ),
      queryAll(
        db,
        "SELECT * FROM matches WHERE group_id = ? ORDER BY created_at DESC",
        [group.id]
      ),
      queryAll(
        db,
        "SELECT * FROM points_ledger WHERE group_id = ? ORDER BY created_at DESC",
        [group.id]
      ),
      queryAll(
        db,
        `SELECT DISTINCT pv.player_id
         FROM poll_votes pv
         JOIN polls p ON p.id = pv.poll_id
         WHERE p.group_id = ? AND pv.bringing_shuttles = 1`,
        [group.id]
      ),
      queryAll(
        db,
        "SELECT * FROM expenses WHERE group_id = ? ORDER BY created_at DESC",
        [group.id]
      ),
      queryAll(
        db,
        "SELECT * FROM settlements WHERE group_id = ? ORDER BY settled_at DESC",
        [group.id]
      ),
    ]);

  for (const r of playerRows) {
    if (!r.player_code) {
      let code = generateSixCharCode();
      while (
        await queryOne(db, "SELECT 1 FROM players WHERE player_code = ?", [code])
      ) {
        code = generateSixCharCode();
      }
      r.player_code = code;
      await db.execute({
        sql: "UPDATE players SET player_code = ? WHERE id = ?",
        args: [code, String(r.id)],
      });
    }
  }

  const players = playerRows.map(mapPlayer);
  const currentPlayer = params.playerId
    ? players.find((p) => p.id === params.playerId) || null
    : null;
  const votes = voteRows.map(mapVote);
  const allMatches = matchRows.map(mapMatch);
  const ledger = ledgerRows.map(mapLedger);
  const shuttleBringers = new Set(shuttleRows.map((r) => String(r.player_id)));

  const { leaderboard, topDuos } = buildLeaderboardAndDuos({
    players,
    matches: allMatches,
    ledger,
    shuttleBringers,
  });

  const playerMap = new Map(players.map((p) => [p.id, p]));
  const recentLedger = ledger.slice(0, 20).map((l) => {
    const p = playerMap.get(l.player_id);
    return {
      ...l,
      player_name: p?.name ?? "Unknown",
      player_avatar: p?.avatar ?? "🏸",
    };
  });

  const rawExpenses = expenseRows.map(mapExpense);
  const { expenses, updated: autoWaivedExpenses } = reconcileEqualMutualOffsets(
    rawExpenses,
    new Date().toISOString()
  );
  if (autoWaivedExpenses.length > 0) {
    for (const exp of autoWaivedExpenses) {
      await db.execute({
        sql: "UPDATE expenses SET paid_player_ids = ?, paid_details = ? WHERE id = ? AND group_id = ?",
        args: [
          JSON.stringify(exp.paid_player_ids),
          JSON.stringify(exp.paid_details),
          exp.id,
          group.id,
        ],
      });
    }
  }
  const settlements = settlementRows.map(mapSettlement);

  return {
    group,
    players,
    currentPlayer,
    todayDate,
    poll,
    votes,
    matches: allMatches,
    leaderboard,
    topDuos,
    recentLedger,
    expenses,
    settlements,
    friends: [],
    notifications: [],
  };
}
