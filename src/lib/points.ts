import { getTodayDate, newId, queryOne, type DbExecutor } from "./db";
import { clampRating, hadComeback, round2 } from "./rules";
import type {
  DuoStats,
  Group,
  LedgerEntry,
  Match,
  MatchRatingChange,
  Player,
  PlayerStats,
} from "./types";

export { checkMatchWinner, clampRating, getCapForTarget, hadComeback, round2 } from "./rules";

/**
 * Protocol 0.00–5.00 Rating Adjustment Formula:
 *   E_A = 1 / (1 + 10^((R_B - R_A) / 1.5))
 *   R_A' = clamp(0, 5, R_A + K * (S_A - E_A)) rounded to 2 decimals
 * Singles updates singles_rating; Doubles updates doubles_rating separately.
 */
export async function awardPointsForMatch(
  db: DbExecutor,
  group: Group,
  match: Match,
  playersMap: Map<string, Player>
): Promise<MatchRatingChange[]> {
  if (!match.winner) return [];

  // Idempotency: prevent double-awarding for the same completed match
  const existing = await queryOne(
    db,
    "SELECT COUNT(*) as cnt FROM points_ledger WHERE match_id = ?",
    [match.id]
  );
  if (Number(existing?.cnt ?? 0) > 0) return match.rating_changes || [];

  const now = new Date().toISOString();
  const isSingles = match.mode === "singles";
  const winnerIds =
    match.winner === "A" ? match.team_a_ids : match.team_b_ids;
  const loserIds =
    match.winner === "A" ? match.team_b_ids : match.team_a_ids;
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

  const insertLedgerSql = `INSERT INTO points_ledger (
    id, group_id, player_id, match_id, ledger_date, reason, points, description, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

  // 1. Attendance bonus (once per matchday per player)
  for (const pid of allParticipants) {
    const att = await queryOne(
      db,
      `SELECT COUNT(*) as cnt FROM points_ledger
       WHERE group_id = ? AND player_id = ? AND ledger_date = ? AND reason = 'attendance'`,
      [group.id, pid, match.match_date]
    );
    if (Number(att?.cnt ?? 0) === 0 && group.attendance_points > 0) {
      await db.execute({
        sql: insertLedgerSql,
        args: [
          newId("led"),
          group.id,
          pid,
          match.id,
          match.match_date,
          "attendance",
          group.attendance_points,
          "Showed up & played today!",
          now,
        ],
      });
    }
  }

  // 2. Win points + Upset bonus
  for (const pid of winnerIds) {
    await db.execute({
      sql: insertLedgerSql,
      args: [
        newId("led"),
        group.id,
        pid,
        match.id,
        match.match_date,
        "win",
        group.win_points,
        `Won Court ${match.court_number} (${match.score_a}-${match.score_b})`,
        now,
      ],
    });

    if (isUpset && group.upset_bonus > 0) {
      await db.execute({
        sql: insertLedgerSql,
        args: [
          newId("led"),
          group.id,
          pid,
          match.id,
          match.match_date,
          "upset_bonus",
          group.upset_bonus,
          "Giant Killer upset bonus!",
          now,
        ],
      });
    }
  }

  // 3. Close loss points
  if (isCloseLoss && group.close_loss_points > 0) {
    for (const pid of loserIds) {
      await db.execute({
        sql: insertLedgerSql,
        args: [
          newId("led"),
          group.id,
          pid,
          match.id,
          match.match_date,
          "close_loss",
          group.close_loss_points,
          `Close match fight (${match.score_a}-${match.score_b})`,
          now,
        ],
      });
    }
  }

  // 4. Update 0.00–5.00 protocol ratings (singles & doubles kept strictly separate)
  const ratingChanges: MatchRatingChange[] = [];
  const updateCol = isSingles ? "singles_rating" : "doubles_rating";
  const updateSql = `UPDATE players SET ${updateCol} = ? WHERE id = ?`;

  const applyForSide = async (ids: string[], scoreS: number, expected: number) => {
    const rawShift = kFactor * (scoreS - expected);
    for (const pid of ids) {
      const before = round2(getPlayerRating(pid));
      const after = clampRating(before + rawShift);
      const delta = round2(after - before);
      await db.execute({ sql: updateSql, args: [after, pid] });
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

  await applyForSide(match.team_a_ids, sA, expectedA);
  await applyForSide(match.team_b_ids, sB, expectedB);

  await db.execute({
    sql: "UPDATE matches SET rating_changes = ? WHERE id = ?",
    args: [JSON.stringify(ratingChanges), match.id],
  });

  return ratingChanges;
}

export function buildLeaderboardAndDuos(params: {
  players: Player[];
  matches: Match[];
  ledger: LedgerEntry[];
  shuttleBringers: Set<string>;
}): { leaderboard: PlayerStats[]; topDuos: DuoStats[] } {
  const { players, matches, ledger, shuttleBringers } = params;
  const today = getTodayDate();

  const completed = [...matches]
    .filter((m) => m.status === "completed" && m.winner)
    .sort((a, b) =>
      (a.completed_at || a.created_at).localeCompare(
        b.completed_at || b.created_at
      )
    );

  const playerMap = new Map(players.map((p) => [p.id, p]));

  const pointsByPlayer = new Map<string, number>();
  const todayPointsByPlayer = new Map<string, number>();
  for (const entry of ledger) {
    pointsByPlayer.set(
      entry.player_id,
      (pointsByPlayer.get(entry.player_id) || 0) + entry.points
    );
    if (entry.ledger_date === today) {
      todayPointsByPlayer.set(
        entry.player_id,
        (todayPointsByPlayer.get(entry.player_id) || 0) + entry.points
      );
    }
  }

  const statsMap = new Map<
    string,
    {
      wins: number;
      losses: number;
      singlesWins: number;
      singlesLosses: number;
      doublesWins: number;
      doublesLosses: number;
      pointDiff: number;
      currentStreak: number;
      bestStreak: number;
      comebacks: number;
    }
  >();

  for (const p of players) {
    statsMap.set(p.id, {
      wins: 0,
      losses: 0,
      singlesWins: 0,
      singlesLosses: 0,
      doublesWins: 0,
      doublesLosses: 0,
      pointDiff: 0,
      currentStreak: 0,
      bestStreak: 0,
      comebacks: 0,
    });
  }

  const duoMap = new Map<
    string,
    { p1: string; p2: string; games: number; wins: number }
  >();

  for (const m of completed) {
    const teamAWon = m.winner === "A";
    const diffA = m.score_a - m.score_b;
    const winnerHadComeback = hadComeback(m.score_history, m.winner!, 5);
    const isSingles = m.mode === "singles";

    for (const pid of m.team_a_ids) {
      const s = statsMap.get(pid);
      if (!s) continue;
      s.pointDiff += diffA;
      if (teamAWon) {
        s.wins += 1;
        if (isSingles) s.singlesWins += 1;
        else s.doublesWins += 1;
        s.currentStreak += 1;
        if (s.currentStreak > s.bestStreak) s.bestStreak = s.currentStreak;
        if (winnerHadComeback) s.comebacks += 1;
      } else {
        s.losses += 1;
        if (isSingles) s.singlesLosses += 1;
        else s.doublesLosses += 1;
        s.currentStreak = 0;
      }
    }

    for (const pid of m.team_b_ids) {
      const s = statsMap.get(pid);
      if (!s) continue;
      s.pointDiff -= diffA;
      if (!teamAWon) {
        s.wins += 1;
        if (isSingles) s.singlesWins += 1;
        else s.doublesWins += 1;
        s.currentStreak += 1;
        if (s.currentStreak > s.bestStreak) s.bestStreak = s.currentStreak;
        if (winnerHadComeback) s.comebacks += 1;
      } else {
        s.losses += 1;
        if (isSingles) s.singlesLosses += 1;
        else s.doublesLosses += 1;
        s.currentStreak = 0;
      }
    }

    const recordDuo = (ids: string[], won: boolean) => {
      if (ids.length !== 2) return;
      const [a, b] = ids[0] < ids[1] ? [ids[0], ids[1]] : [ids[1], ids[0]];
      const key = `${a}|${b}`;
      const existing = duoMap.get(key) || { p1: a, p2: b, games: 0, wins: 0 };
      existing.games += 1;
      if (won) existing.wins += 1;
      duoMap.set(key, existing);
    };

    recordDuo(m.team_a_ids, teamAWon);
    recordDuo(m.team_b_ids, !teamAWon);
  }

  const maxGames = Math.max(
    0,
    ...Array.from(statsMap.values()).map((s) => s.wins + s.losses)
  );

  const leaderboard: PlayerStats[] = players
    .map((player) => {
      const s = statsMap.get(player.id)!;
      const matchesPlayed = s.wins + s.losses;
      const winRate =
        matchesPlayed > 0 ? Math.round((s.wins / matchesPlayed) * 100) : 0;

      const badges: PlayerStats["badges"] = [];
      if (s.currentStreak >= 3) {
        badges.push({
          id: "on_fire",
          icon: "🔥",
          label: "On Fire",
          detail: `${s.currentStreak} wins in a row`,
        });
      }
      if (s.comebacks > 0) {
        badges.push({
          id: "comeback",
          icon: "🛡️",
          label: "Comeback Kid",
          detail: "Won after trailing by 5+ pts",
        });
      }
      if (shuttleBringers.has(player.id)) {
        badges.push({
          id: "shuttle_hero",
          icon: "🪶",
          label: "Shuttle Hero",
          detail: "Brought shuttles for the session",
        });
      }
      if (maxGames >= 3 && matchesPlayed === maxGames) {
        badges.push({
          id: "iron_lungs",
          icon: "🧱",
          label: "Iron Lungs",
          detail: `Most games played (${matchesPlayed})`,
        });
      }

      return {
        player,
        points: pointsByPlayer.get(player.id) || 0,
        todayPoints: todayPointsByPlayer.get(player.id) || 0,
        matchesPlayed,
        wins: s.wins,
        losses: s.losses,
        singlesWins: s.singlesWins,
        singlesLosses: s.singlesLosses,
        doublesWins: s.doublesWins,
        doublesLosses: s.doublesLosses,
        winRate,
        pointDiff: s.pointDiff,
        currentStreak: s.currentStreak,
        bestStreak: s.bestStreak,
        badges,
      };
    })
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.doublesWins + b.singlesWins !== a.doublesWins + a.singlesWins)
        return b.wins - a.wins;
      const maxRatingB = Math.max(b.player.singles_rating, b.player.doubles_rating);
      const maxRatingA = Math.max(a.player.singles_rating, a.player.doubles_rating);
      if (maxRatingB !== maxRatingA) return maxRatingB - maxRatingA;
      return b.pointDiff - a.pointDiff;
    });

  const topDuos: DuoStats[] = Array.from(duoMap.values())
    .map((d) => {
      const p1 = playerMap.get(d.p1);
      const p2 = playerMap.get(d.p2);
      if (!p1 || !p2) return null;
      return {
        playerIds: [p1.id, p2.id] as [string, string],
        names: [p1.name, p2.name] as [string, string],
        avatars: [p1.avatar, p2.avatar] as [string, string],
        games: d.games,
        wins: d.wins,
        winRate: Math.round((d.wins / d.games) * 100),
      };
    })
    .filter((d): d is DuoStats => Boolean(d))
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      return b.games - a.games;
    })
    .slice(0, 6);

  return { leaderboard, topDuos };
}
