import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getDb, getTodayDate, mapMatch, mapPlayer, newId, queryAll, queryOne } from "@/lib/db";
import { generateNextMatches } from "@/lib/rotation";
import { GROUP_COOKIE, resolveGroup } from "@/lib/state";
import type { RotationFormat } from "@/lib/types";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();

  const groupId = cookieStore.get(GROUP_COOKIE)?.value;
  const group = await resolveGroup(groupId, null);
  if (!group) {
    return Response.json({ error: "Family group not found" }, { status: 404 });
  }

  const today = getTodayDate();
  const action = String(body.action || "manual");
  const now = new Date().toISOString();

  if (action === "generate") {
    const presentIds: string[] = Array.isArray(body.presentPlayerIds)
      ? body.presentPlayerIds.map(String)
      : [];

    if (presentIds.length < 2) {
      return Response.json(
        { error: "Select at least 2 players present at the court." },
        { status: 400 }
      );
    }

    const [allPlayerRows, todayRows] = await Promise.all([
      queryAll(db, "SELECT * FROM players WHERE group_id = ?", [group.id]),
      queryAll(
        db,
        "SELECT * FROM matches WHERE group_id = ? AND match_date = ?",
        [group.id, today]
      ),
    ]);

    const players = allPlayerRows.map(mapPlayer);
    const presentPlayers = players.filter((p) => presentIds.includes(p.id));
    const todayMatches = todayRows.map(mapMatch);

    const busyIds = new Set<string>();
    const busyCourts = new Set<number>();
    for (const m of todayMatches) {
      if (m.status === "live") {
        busyCourts.add(m.court_number);
        m.team_a_ids.forEach((id) => busyIds.add(id));
        m.team_b_ids.forEach((id) => busyIds.add(id));
      }
    }

    const courtsAvailable = Math.max(
      1,
      Math.min(2, Number(body.courtsAvailable ?? group.default_courts))
    );
    const format = (body.format || "Balanced") as RotationFormat;
    const targetPoints = [11, 15, 21].includes(Number(body.targetPoints))
      ? Number(body.targetPoints)
      : group.default_target_points;
    const winByTwo = body.winByTwo !== false ? 1 : 0;

    const plan = generateNextMatches({
      presentPlayers,
      todayMatches,
      courtsAvailable,
      format,
      busyPlayerIds: busyIds,
    });

    const createdMatches = [];
    const insertSql = `INSERT INTO matches (
      id, group_id, match_date, court_number, mode, format_label, target_points,
      win_by_two, team_a_ids, team_b_ids, score_a, score_b, score_history,
      rating_changes, status, winner, started_at, completed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '[]', '[]', ?, NULL, ?, NULL, ?)`;

    for (const c of plan.courts) {
      if (busyCourts.has(c.courtNumber)) continue;
      const id = newId("m");
      const status = body.startImmediately === false ? "queued" : "live";
      const startedAt = status === "live" ? now : null;

      await db.execute({
        sql: insertSql,
        args: [
          id,
          group.id,
          today,
          c.courtNumber,
          c.mode,
          format,
          targetPoints,
          winByTwo,
          JSON.stringify(c.teamAIds),
          JSON.stringify(c.teamBIds),
          status,
          startedAt,
          now,
        ],
      });

      const row = await queryOne(db, "SELECT * FROM matches WHERE id = ?", [id]);
      createdMatches.push(mapMatch(row!));
    }

    if (createdMatches.length === 0) {
      return Response.json(
        {
          error:
            "All selected courts already have a live match or not enough idle players are on the bench.",
        },
        { status: 400 }
      );
    }

    return Response.json(
      { matches: createdMatches, benchPlayerIds: plan.benchPlayerIds },
      { status: 201 }
    );
  }

  if (action === "manual") {
    const teamAIds: string[] = Array.isArray(body.teamAIds)
      ? body.teamAIds.map(String)
      : [];
    const teamBIds: string[] = Array.isArray(body.teamBIds)
      ? body.teamBIds.map(String)
      : [];

    if (
      teamAIds.length === 0 ||
      teamBIds.length === 0 ||
      teamAIds.length !== teamBIds.length ||
      teamAIds.length > 2
    ) {
      return Response.json(
        { error: "Pick 1v1 (Singles) or 2v2 (Doubles) with equal team sizes." },
        { status: 400 }
      );
    }

    const overlap = teamAIds.some((id) => teamBIds.includes(id));
    if (overlap) {
      return Response.json(
        { error: "A player cannot be on both Team A and Team B." },
        { status: 400 }
      );
    }

    const mode = teamAIds.length === 1 ? "singles" : "doubles";
    const courtNumber = Math.max(1, Math.min(2, Number(body.courtNumber || 1)));
    const targetPoints = [11, 15, 21].includes(Number(body.targetPoints))
      ? Number(body.targetPoints)
      : group.default_target_points;
    const winByTwo = body.winByTwo !== false ? 1 : 0;
    const id = newId("m");

    await db.execute({
      sql: `INSERT INTO matches (
        id, group_id, match_date, court_number, mode, format_label, target_points,
        win_by_two, team_a_ids, team_b_ids, score_a, score_b, score_history,
        rating_changes, status, winner, started_at, completed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, 'Manual', ?, ?, ?, ?, 0, 0, '[]', '[]', 'live', NULL, ?, NULL, ?)`,
      args: [
        id,
        group.id,
        today,
        courtNumber,
        mode,
        targetPoints,
        winByTwo,
        JSON.stringify(teamAIds),
        JSON.stringify(teamBIds),
        now,
        now,
      ],
    });

    const row = await queryOne(db, "SELECT * FROM matches WHERE id = ?", [id]);
    return Response.json({ match: mapMatch(row!) }, { status: 201 });
  }

  return Response.json({ error: "Unsupported action" }, { status: 400 });
}
