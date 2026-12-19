import type { Group, LedgerEntry, Match, MatchRatingChange, Player } from "./types";

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function clampRating(val: number): number {
  return Math.max(0, Math.min(5, round2(val)));
}

export function getCapForTarget(targetPoints: number): number {
  if (targetPoints === 21) return 30;
  if (targetPoints === 15) return 21;
  if (targetPoints === 11) return 15;
  return targetPoints + 6;
}

export function checkMatchWinner(
  scoreA: number,
  scoreB: number,
  targetPoints: number,
  winByTwo: boolean
): "A" | "B" | null {
  const cap = getCapForTarget(targetPoints);
  const maxScore = Math.max(scoreA, scoreB);
  const diff = Math.abs(scoreA - scoreB);

  if (maxScore < targetPoints) return null;

  if (!winByTwo || maxScore >= cap || diff >= 2) {
    return scoreA > scoreB ? "A" : "B";
  }
  return null;
}

export function hadComeback(
  history: ("A" | "B")[],
  winner: "A" | "B",
  minDeficit = 5
): boolean {
  let a = 0;
  let b = 0;
  let maxDeficit = 0;
  for (const point of history) {
    if (point === "A") a += 1;
    else b += 1;
    const deficit = winner === "A" ? b - a : a - b;
    if (deficit > maxDeficit) maxDeficit = deficit;
  }
  return maxDeficit >= minDeficit;
}

export interface ComputedRewards {
  ledgerItems: Omit<LedgerEntry, "id">[];
  ratingChanges: MatchRatingChange[];
}

/**
 * Pure 0.00–5.00 rating protocol + points calculation shared across storage backends.
 */
export function computeMatchRewards(params: {
  group: Group;
  match: Match;
  playersMap: Map<string, Player>;
  attendedTodayIds: Set<string>;
  nowIso: string;
}): ComputedRewards {
  const { group, match, playersMap, attendedTodayIds, nowIso } = params;
  if (!match.winner) return { ledgerItems: [], ratingChanges: [] };

  const isSingles = match.mode === "singles";
  const winnerIds = match.winner === "A" ? match.team_a_ids : match.team_b_ids;
  const loserIds = match.winner === "A" ? match.team_b_ids : match.team_a_ids;
  const allParticipants = [...winnerIds, ...loserIds];

  const getPlayerRating = (pid: string): number => {
    const p = playersMap.get(pid);
    if (!p) return 0;
    return isSingles ? p.singles_rating : p.doubles_rating;
  };

  const avgRating = (ids: string[]) => {
    if (ids.length === 0) return 0;
    const sum = ids.reduce((acc, id) => acc + getPlayerRating(id), 0);
    return sum / ids.length;
  };

  const rA = avgRating(match.team_a_ids);
  const rB = avgRating(match.team_b_ids);
  const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 1.5));
  const expectedB = 1 - expectedA;

  const sA = match.winner === "A" ? 1 : 0;
  const sB = 1 - sA;
  const kFactor = group.rating_k_factor || 0.3;

  const expectedWinner = match.winner === "A" ? expectedA : expectedB;
  const isUpset = expectedWinner <= 0.4;
  const margin = Math.abs(match.score_a - match.score_b);
  const isCloseLoss = margin <= group.close_loss_margin;

  const ledgerItems: Omit<LedgerEntry, "id">[] = [];

  for (const pid of allParticipants) {
    if (!attendedTodayIds.has(pid) && group.attendance_points > 0) {
      ledgerItems.push({
        group_id: group.id,
        player_id: pid,
        match_id: match.id,
        ledger_date: match.match_date,
        reason: "attendance",
        points: group.attendance_points,
        description: "Showed up & played today!",
        created_at: nowIso,
      });
    }
  }

  for (const pid of winnerIds) {
    ledgerItems.push({
      group_id: group.id,
      player_id: pid,
      match_id: match.id,
      ledger_date: match.match_date,
      reason: "win",
      points: group.win_points,
      description: `Won Court ${match.court_number} (${match.score_a}-${match.score_b})`,
      created_at: nowIso,
    });

    if (isUpset && group.upset_bonus > 0) {
      ledgerItems.push({
        group_id: group.id,
        player_id: pid,
        match_id: match.id,
        ledger_date: match.match_date,
        reason: "upset_bonus",
        points: group.upset_bonus,
        description: "Giant Killer upset bonus!",
        created_at: nowIso,
      });
    }
  }

  if (isCloseLoss && group.close_loss_points > 0) {
    for (const pid of loserIds) {
      ledgerItems.push({
        group_id: group.id,
        player_id: pid,
        match_id: match.id,
        ledger_date: match.match_date,
        reason: "close_loss",
        points: group.close_loss_points,
        description: `Close match fight (${match.score_a}-${match.score_b})`,
        created_at: nowIso,
      });
    }
  }

  const ratingChanges: MatchRatingChange[] = [];
  const applyForSide = (ids: string[], scoreS: number, expected: number) => {
    const rawShift = kFactor * (scoreS - expected);
    for (const pid of ids) {
      const before = round2(getPlayerRating(pid));
      const after = clampRating(before + rawShift);
      const delta = round2(after - before);
      ratingChanges.push({
        playerId: pid,
        mode: match.mode,
        before,
        after,
        delta,
        expectedWin: round2(expected),
      });
    }
  };

  applyForSide(match.team_a_ids, sA, expectedA);
  applyForSide(match.team_b_ids, sB, expectedB);

  return { ledgerItems, ratingChanges };
}

/**
 * Replays all remaining completed matches chronologically from 0.00 ratings
 * so deleting a match reverses its points, attendance, and rating shifts accurately.
 */
export function recomputeAllMatchRewards(params: {
  group: Group;
  matches: Match[];
  players: Player[];
}): {
  players: Player[];
  matchRatingUpdates: { matchId: string; ratingChanges: MatchRatingChange[] }[];
  ledgerItems: Omit<LedgerEntry, "id">[];
  attendancePairs: { date: string; playerId: string }[];
} {
  const { group, matches, players } = params;
  const clonedPlayers = players.map((p) => ({
    ...p,
    singles_rating: 0,
    doubles_rating: 0,
  }));
  const playersMap = new Map(clonedPlayers.map((p) => [p.id, p]));

  const completed = [...matches]
    .filter((m) => m.status === "completed" && m.winner)
    .sort((a, b) =>
      (a.completed_at || a.created_at).localeCompare(b.completed_at || b.created_at)
    );

  const attendedByDate = new Map<string, Set<string>>();
  const matchRatingUpdates: { matchId: string; ratingChanges: MatchRatingChange[] }[] = [];
  const ledgerItems: Omit<LedgerEntry, "id">[] = [];
  const attendancePairs: { date: string; playerId: string }[] = [];

  for (const m of completed) {
    const attended = attendedByDate.get(m.match_date) ?? new Set<string>();
    const rewards = computeMatchRewards({
      group,
      match: m,
      playersMap,
      attendedTodayIds: attended,
      nowIso: m.completed_at || m.created_at,
    });

    for (const item of rewards.ledgerItems) {
      ledgerItems.push(item);
      if (item.reason === "attendance" && !attended.has(item.player_id)) {
        attended.add(item.player_id);
        attendancePairs.push({ date: m.match_date, playerId: item.player_id });
      }
    }
    attendedByDate.set(m.match_date, attended);

    for (const rc of rewards.ratingChanges) {
      const target = playersMap.get(rc.playerId);
      if (!target) continue;
      if (rc.mode === "singles") target.singles_rating = rc.after;
      else target.doubles_rating = rc.after;
    }

    matchRatingUpdates.push({
      matchId: m.id,
      ratingChanges: rewards.ratingChanges,
    });
  }

  return {
    players: clonedPlayers,
    matchRatingUpdates,
    ledgerItems,
    attendancePairs,
  };
}

/**
 * Returns an error message if a logged-in match player tries to modify the opposing team's score.
 */
export function getScoreTeamLockError(
  match: Match,
  action: string,
  actorPlayerId?: string,
  sharedMode = false
): string | null {
  if (sharedMode || !actorPlayerId) return null;
  if (action !== "point_a" && action !== "point_b" && action !== "sub_a" && action !== "sub_b") {
    return null;
  }
  const onRed = match.team_a_ids.includes(actorPlayerId);
  const onBlue = match.team_b_ids.includes(actorPlayerId);
  if (onRed && !onBlue && (action === "point_b" || action === "sub_b")) {
    return "Red team watch can only update Red points.";
  }
  if (onBlue && !onRed && (action === "point_a" || action === "sub_a")) {
    return "Blue team watch can only update Blue points.";
  }
  return null;
}
