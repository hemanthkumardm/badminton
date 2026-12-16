import type { FriendRecentMatch, Match, Player } from "./types";

export interface RatingTimelinePoint {
  matchId: string;
  label: string;
  date: string;
  rating: number;
  delta: number;
  won: boolean;
  scoreLabel: string;
}

export interface RelationStats {
  playerId: string;
  name: string;
  avatar: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
}

export interface PersonalMatchRow {
  match: Match;
  won: boolean;
  myTeam: "A" | "B";
  myScore: number;
  oppScore: number;
  partnerNames: string[];
  opponentNames: string[];
  ratingBefore: number | null;
  ratingAfter: number | null;
  ratingDelta: number;
}

export interface PlayerHubAnalytics {
  matchRows: PersonalMatchRow[];
  doublesCurve: RatingTimelinePoint[];
  singlesCurve: RatingTimelinePoint[];
  partners: RelationStats[];
  opponents: RelationStats[];
  totalPointsScored: number;
  totalPointsConceded: number;
  avgMargin: number;
  closestWin: string | null;
}

function getParticipantSides(match: Match, playerId: string): {
  onA: boolean;
  onB: boolean;
  partnerIds: string[];
  opponentIds: string[];
  won: boolean;
  myScore: number;
  oppScore: number;
} | null {
  const onA = match.team_a_ids.includes(playerId);
  const onB = match.team_b_ids.includes(playerId);
  if (!onA && !onB) return null;

  const myIds = onA ? match.team_a_ids : match.team_b_ids;
  const oppIds = onA ? match.team_b_ids : match.team_a_ids;
  const mySide = onA ? "A" : "B";
  return {
    onA,
    onB,
    partnerIds: myIds.filter((id) => id !== playerId),
    opponentIds: oppIds,
    won: match.winner === mySide,
    myScore: onA ? match.score_a : match.score_b,
    oppScore: onA ? match.score_b : match.score_a,
  };
}

/**
 * Computes personal match history, rating progression timelines, partner chemistry,
 * and head-to-head opponent records from completed matches.
 */
export function buildPlayerHubAnalytics(
  playerId: string,
  matches: Match[],
  players: Player[]
): PlayerHubAnalytics {
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const completed = matches
    .filter((m) => m.status === "completed" && m.winner)
    .sort((a, b) =>
      (a.completed_at || a.created_at).localeCompare(b.completed_at || b.created_at)
    );

  const matchRows: PersonalMatchRow[] = [];
  const doublesCurve: RatingTimelinePoint[] = [];
  const singlesCurve: RatingTimelinePoint[] = [];
  const partnerMap = new Map<string, { games: number; wins: number }>();
  const oppMap = new Map<string, { games: number; wins: number }>();

  let totalPointsScored = 0;
  let totalPointsConceded = 0;
  let bestCloseWinDiff = Number.POSITIVE_INFINITY;
  let closestWin: string | null = null;

  for (const m of completed) {
    const side = getParticipantSides(m, playerId);
    if (!side) continue;

    const rc = m.rating_changes.find((r) => r.playerId === playerId);
    const partnerNames = side.partnerIds.map(
      (id) => playerMap.get(id)?.name ?? "Player"
    );
    const opponentNames = side.opponentIds.map(
      (id) => playerMap.get(id)?.name ?? "Player"
    );

    const row: PersonalMatchRow = {
      match: m,
      won: side.won,
      myTeam: side.onA ? "A" : "B",
      myScore: side.myScore,
      oppScore: side.oppScore,
      partnerNames,
      opponentNames,
      ratingBefore: rc ? rc.before : null,
      ratingAfter: rc ? rc.after : null,
      ratingDelta: rc ? rc.delta : 0,
    };
    matchRows.push(row);

    totalPointsScored += side.myScore;
    totalPointsConceded += side.oppScore;

    if (side.won) {
      const margin = Math.max(0, side.myScore - side.oppScore);
      if (margin < bestCloseWinDiff) {
        bestCloseWinDiff = margin;
        closestWin = `${side.myScore}-${side.oppScore} vs ${opponentNames.join(" & ")}`;
      }
    }

    if (rc) {
      const point: RatingTimelinePoint = {
        matchId: m.id,
        label: `vs ${opponentNames.join(" & ")}`,
        date: m.match_date,
        rating: rc.after,
        delta: rc.delta,
        won: side.won,
        scoreLabel: `${side.myScore}-${side.oppScore}`,
      };
      if (m.mode === "doubles") doublesCurve.push(point);
      else singlesCurve.push(point);
    }

    for (const pid of side.partnerIds) {
      const entry = partnerMap.get(pid) ?? { games: 0, wins: 0 };
      entry.games += 1;
      if (side.won) entry.wins += 1;
      partnerMap.set(pid, entry);
    }

    for (const oid of side.opponentIds) {
      const entry = oppMap.get(oid) ?? { games: 0, wins: 0 };
      entry.games += 1;
      if (side.won) entry.wins += 1;
      oppMap.set(oid, entry);
    }
  }

  const toRelationList = (source: Map<string, { games: number; wins: number }>): RelationStats[] =>
    Array.from(source.entries())
      .map(([id, stat]) => {
        const p = playerMap.get(id);
        return {
          playerId: id,
          name: p?.name ?? "Former Player",
          avatar: p?.avatar ?? "🏸",
          games: stat.games,
          wins: stat.wins,
          losses: stat.games - stat.wins,
          winRate: stat.games > 0 ? Math.round((stat.wins / stat.games) * 100) : 0,
        };
      })
      .sort((a, b) => b.wins - a.wins || b.games - a.games);

  const count = matchRows.length;
  return {
    matchRows: matchRows.slice().reverse(),
    doublesCurve,
    singlesCurve,
    partners: toRelationList(partnerMap),
    opponents: toRelationList(oppMap),
    totalPointsScored,
    totalPointsConceded,
    avgMargin: count > 0 ? Math.round(((totalPointsScored - totalPointsConceded) / count) * 10) / 10 : 0,
    closestWin,
  };
}

/**
 * Builds up to 8 recent match summaries stored in a player's directory profile
 * so added friends in any group can inspect their recent match form.
 */
export function buildFriendRecentMatches(
  playerId: string,
  matches: Match[],
  players: Player[]
): FriendRecentMatch[] {
  const playerMap = new Map(players.map((p) => [p.id, p]));
  return matches
    .filter((m) => m.status === "completed" && m.winner)
    .sort((a, b) =>
      (b.completed_at || b.created_at).localeCompare(a.completed_at || a.created_at)
    )
    .map((m) => {
      const side = getParticipantSides(m, playerId);
      if (!side) return null;
      const rc = m.rating_changes.find((r) => r.playerId === playerId);
      const opponentNames = side.opponentIds.map(
        (id) => playerMap.get(id)?.name ?? "Player"
      );
      return {
        id: m.id,
        match_date: m.match_date,
        mode: m.mode,
        score_a: side.myScore,
        score_b: side.oppScore,
        won: side.won,
        rating_delta: rc ? rc.delta : 0,
        opponent_summary: opponentNames.join(" & "),
        completed_at: m.completed_at,
      } satisfies FriendRecentMatch;
    })
    .filter((x): x is FriendRecentMatch => x !== null)
    .slice(0, 8);
}

/**
 * Formats a player's completed match history as CSV for personal backup/sharing.
 */
export function exportPlayerHistoryCsv(
  player: Player,
  rows: PersonalMatchRow[]
): string {
  const esc = (v: string) => `"${v.replaceAll('"', '""')}"`;
  const header = [
    "Date",
    "Mode",
    "Result",
    "Score",
    "Partner",
    "Opponents",
    "Rating Before",
    "Rating After",
    "Rating Delta",
  ].join(",");

  const lines = rows.map((r) =>
    [
      r.match.match_date,
      r.match.mode,
      r.won ? "WIN" : "LOSS",
      `${r.myScore}-${r.oppScore}`,
      esc(r.partnerNames.join(" & ") || "-"),
      esc(r.opponentNames.join(" & ")),
      r.ratingBefore !== null ? r.ratingBefore.toFixed(2) : "-",
      r.ratingAfter !== null ? r.ratingAfter.toFixed(2) : "-",
      (r.ratingDelta >= 0 ? "+" : "") + r.ratingDelta.toFixed(2),
    ].join(",")
  );

  return [`# SmashClub Stats Export for ${player.name} (${player.player_code})`, header, ...lines].join("\n");
}
