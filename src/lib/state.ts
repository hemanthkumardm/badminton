import {
  ensureTodayPoll,
  getDb,
  getTodayDate,
  mapExpense,
  mapGroup,
  mapLedger,
  mapMatch,
  mapPlayer,
  mapVote,
  queryAll,
  queryOne,
} from "./db";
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
    if (row) return mapGroup(row);
  }

  const fallback = await queryOne(
    db,
    "SELECT * FROM groups ORDER BY created_at ASC LIMIT 1"
  );
  return fallback ? mapGroup(fallback) : null;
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

  const [playerRows, voteRows, matchRows, ledgerRows, shuttleRows, expenseRows] =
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
        "SELECT * FROM expenses WHERE group_id = ? ORDER BY created_at DESC LIMIT 30",
        [group.id]
      ),
    ]);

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

  const expenses = expenseRows.map(mapExpense);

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
  };
}
