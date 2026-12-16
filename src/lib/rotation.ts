import type { Match, MatchMode, Player, RotationFormat } from "./types";

export interface RotationQueueEntry {
  player: Player;
  gamesPlayed: number;
  consecutiveRests: number;
  lastMatchIndex: number;
}

export interface GeneratedCourtMatch {
  courtNumber: number;
  mode: MatchMode;
  teamAIds: string[];
  teamBIds: string[];
  reason: string;
}

export interface RotationPlan {
  courts: GeneratedCourtMatch[];
  benchPlayerIds: string[];
  queue: RotationQueueEntry[];
}

export function buildRotationQueue(
  presentPlayers: Player[],
  todayMatches: Match[]
): RotationQueueEntry[] {
  const ordered = [...todayMatches].sort((a, b) =>
    a.created_at.localeCompare(b.created_at)
  );

  return presentPlayers
    .map((player) => {
      let gamesPlayed = 0;
      let lastMatchIndex = -1;

      ordered.forEach((m, idx) => {
        const played =
          m.team_a_ids.includes(player.id) || m.team_b_ids.includes(player.id);
        if (played) {
          gamesPlayed += 1;
          lastMatchIndex = idx;
        }
      });

      const consecutiveRests =
        ordered.length === 0
          ? 0
          : lastMatchIndex === -1
          ? ordered.length
          : ordered.length - 1 - lastMatchIndex;

      return {
        player,
        gamesPlayed,
        consecutiveRests,
        lastMatchIndex,
      };
    })
    .sort((a, b) => {
      if (a.gamesPlayed !== b.gamesPlayed) return a.gamesPlayed - b.gamesPlayed;
      if (a.consecutiveRests !== b.consecutiveRests)
        return b.consecutiveRests - a.consecutiveRests;
      return a.lastMatchIndex - b.lastMatchIndex;
    });
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function countPartnerHistory(todayMatches: Match[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of todayMatches) {
    if (m.team_a_ids.length === 2) {
      const k = pairKey(m.team_a_ids[0], m.team_a_ids[1]);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    if (m.team_b_ids.length === 2) {
      const k = pairKey(m.team_b_ids[0], m.team_b_ids[1]);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
  }
  return counts;
}

function splitFourPlayers(
  four: Player[],
  format: RotationFormat,
  partnerHistory: Map<string, number>
): { teamA: [Player, Player]; teamB: [Player, Player]; reason: string } {
  const [p0, p1, p2, p3] = four;
  const options: [[Player, Player], [Player, Player]][] = [
    [
      [p0, p1],
      [p2, p3],
    ],
    [
      [p0, p2],
      [p1, p3],
    ],
    [
      [p0, p3],
      [p1, p2],
    ],
  ];

  if (format === "Random") {
    const pick = options[Math.floor(Math.random() * options.length)];
    return { teamA: pick[0], teamB: pick[1], reason: "Random balanced shuffle" };
  }

  let best = options[0];
  let bestPenalty = Number.POSITIVE_INFINITY;

  for (const [a, b] of options) {
    const avgA = (a[0].doubles_rating + a[1].doubles_rating) / 2;
    const avgB = (b[0].doubles_rating + b[1].doubles_rating) / 2;
    const ratingDiff = Math.abs(avgA - avgB);
    const repeatA = partnerHistory.get(pairKey(a[0].id, a[1].id)) || 0;
    const repeatB = partnerHistory.get(pairKey(b[0].id, b[1].id)) || 0;
    const repeatScore = repeatA + repeatB;

    const penalty =
      format === "Americano"
        ? repeatScore * 5 + ratingDiff
        : ratingDiff + repeatScore * 0.25;

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      best = [a, b];
    }
  }

  const avgA = (best[0][0].doubles_rating + best[0][1].doubles_rating) / 2;
  const avgB = (best[1][0].doubles_rating + best[1][1].doubles_rating) / 2;
  const diff = Math.abs(avgA - avgB).toFixed(2);
  return {
    teamA: best[0],
    teamB: best[1],
    reason:
      format === "Americano"
        ? "Fresh partner rotation"
        : `Balanced teams (avg gap ${diff})`,
  };
}

export function generateNextMatches(params: {
  presentPlayers: Player[];
  todayMatches: Match[];
  courtsAvailable: number;
  format: RotationFormat;
  busyPlayerIds?: Set<string>;
}): RotationPlan {
  const {
    presentPlayers,
    todayMatches,
    courtsAvailable,
    format,
    busyPlayerIds = new Set<string>(),
  } = params;

  const available = presentPlayers.filter((p) => !busyPlayerIds.has(p.id));
  const queue = buildRotationQueue(available, todayMatches);
  const partnerHistory = countPartnerHistory(todayMatches);
  const courts: GeneratedCourtMatch[] = [];
  const assignedIds = new Set<string>();

  const maxCourts = Math.max(1, Math.min(2, courtsAvailable));

  if (format === "King of Court" && available.length >= 4) {
    const lastCompleted = [...todayMatches]
      .filter((m) => m.status === "completed" && m.winner && m.mode === "doubles")
      .sort((a, b) =>
        (b.completed_at || b.created_at).localeCompare(
          a.completed_at || a.created_at
        )
      )[0];

    if (lastCompleted) {
      const winnerIds =
        lastCompleted.winner === "A"
          ? lastCompleted.team_a_ids
          : lastCompleted.team_b_ids;
      const kings = winnerIds
        .map((id) => available.find((p) => p.id === id))
        .filter((p): p is Player => Boolean(p));

      if (kings.length === 2) {
        const challengers = queue
          .filter((q) => !winnerIds.includes(q.player.id))
          .slice(0, 2)
          .map((q) => q.player);

        if (challengers.length === 2) {
          kings.forEach((p) => assignedIds.add(p.id));
          challengers.forEach((p) => assignedIds.add(p.id));
          courts.push({
            courtNumber: 1,
            mode: "doubles",
            teamAIds: kings.map((k) => k.id),
            teamBIds: challengers.map((c) => c.id),
            reason: "👑 Kings stay on vs. next challengers",
          });
        }
      }
    }
  }

  for (let courtNum = 1; courtNum <= maxCourts; courtNum++) {
    if (courts.some((c) => c.courtNumber === courtNum)) continue;

    const remainingQueue = queue.filter((q) => !assignedIds.has(q.player.id));

    if (remainingQueue.length >= 4) {
      const topFour = remainingQueue.slice(0, 4).map((q) => q.player);
      topFour.forEach((p) => assignedIds.add(p.id));
      const split = splitFourPlayers(
        topFour,
        format === "King of Court" ? "Balanced" : format,
        partnerHistory
      );
      courts.push({
        courtNumber: courtNum,
        mode: "doubles",
        teamAIds: split.teamA.map((p) => p.id),
        teamBIds: split.teamB.map((p) => p.id),
        reason: split.reason,
      });
    } else if (remainingQueue.length >= 2 && (courts.length === 0 || maxCourts === 2)) {
      const two = remainingQueue.slice(0, 2).map((q) => q.player);
      two.forEach((p) => assignedIds.add(p.id));
      courts.push({
        courtNumber: courtNum,
        mode: "singles",
        teamAIds: [two[0].id],
        teamBIds: [two[1].id],
        reason: `Singles match (1v1, gap ${Math.abs(
          two[0].singles_rating - two[1].singles_rating
        ).toFixed(2)})`,
      });
    }
  }

  const benchPlayerIds = queue
    .filter((q) => !assignedIds.has(q.player.id))
    .map((q) => q.player.id);

  return { courts, benchPlayerIds, queue };
}
