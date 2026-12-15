import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getDb, mapMatch, mapPlayer, queryAll, queryOne } from "@/lib/db";
import { awardPointsForMatch, checkMatchWinner } from "@/lib/points";
import { GROUP_COOKIE, resolveGroup } from "@/lib/state";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();

  const groupId = cookieStore.get(GROUP_COOKIE)?.value;
  const group = await resolveGroup(groupId, null);
  if (!group) {
    return Response.json({ error: "Family group not found" }, { status: 404 });
  }

  const row = await queryOne(
    db,
    "SELECT * FROM matches WHERE id = ? AND group_id = ?",
    [id, group.id]
  );

  if (!row) {
    return Response.json({ error: "Match not found" }, { status: 404 });
  }

  const match = mapMatch(row);
  const action = String(body.action || "");

  if (action === "delete") {
    if (match.status === "completed") {
      return Response.json(
        { error: "Completed matches are locked in the rating history." },
        { status: 400 }
      );
    }
    await db.execute({ sql: "DELETE FROM matches WHERE id = ?", args: [match.id] });
    return Response.json({ deleted: true });
  }

  if (action === "start") {
    const now = new Date().toISOString();
    await db.execute({
      sql: "UPDATE matches SET status = 'live', started_at = COALESCE(started_at, ?) WHERE id = ?",
      args: [now, match.id],
    });
    const updated = await queryOne(db, "SELECT * FROM matches WHERE id = ?", [
      match.id,
    ]);
    return Response.json({ match: mapMatch(updated!) });
  }

  if (match.status === "completed") {
    return Response.json(
      { error: "Match is already completed." },
      { status: 400 }
    );
  }

  let scoreA = match.score_a;
  let scoreB = match.score_b;
  const history = [...match.score_history];

  if (action === "point_a") {
    scoreA += 1;
    history.push("A");
  } else if (action === "point_b") {
    scoreB += 1;
    history.push("B");
  } else if (action === "undo") {
    const last = history.pop();
    if (last === "A" && scoreA > 0) scoreA -= 1;
    if (last === "B" && scoreB > 0) scoreB -= 1;
  } else if (action === "set_final") {
    scoreA = Math.max(0, Number(body.scoreA ?? scoreA));
    scoreB = Math.max(0, Number(body.scoreB ?? scoreB));
  } else {
    return Response.json({ error: "Unknown score action" }, { status: 400 });
  }

  const winner = checkMatchWinner(
    scoreA,
    scoreB,
    match.target_points,
    match.win_by_two
  );

  if (action === "set_final" && !winner) {
    return Response.json(
      {
        error: `Score (${scoreA}-${scoreB}) has not reached the agreed target of ${match.target_points}. Unfinished games cannot affect ratings.`,
      },
      { status: 400 }
    );
  }

  const now = new Date().toISOString();
  const nextStatus = winner ? "completed" : "live";
  const completedAt = winner ? now : null;

  const tx = await db.transaction("write");
  let updatedMatch;
  try {
    await tx.execute({
      sql: `UPDATE matches SET
        score_a = ?,
        score_b = ?,
        score_history = ?,
        status = ?,
        winner = ?,
        started_at = COALESCE(started_at, ?),
        completed_at = ?
       WHERE id = ?`,
      args: [
        scoreA,
        scoreB,
        JSON.stringify(history),
        nextStatus,
        winner,
        now,
        completedAt,
        match.id,
      ],
    });

    const updatedRow = await queryOne(
      tx,
      "SELECT * FROM matches WHERE id = ?",
      [match.id]
    );
    updatedMatch = mapMatch(updatedRow!);

    if (updatedMatch.status === "completed" && updatedMatch.winner) {
      const playerRows = await queryAll(
        tx,
        "SELECT * FROM players WHERE group_id = ?",
        [group.id]
      );
      const playersMap = new Map(
        playerRows.map((r) => {
          const p = mapPlayer(r);
          return [p.id, p];
        })
      );

      const ratingChanges = await awardPointsForMatch(
        tx,
        group,
        updatedMatch,
        playersMap
      );
      updatedMatch.rating_changes = ratingChanges;
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  } finally {
    tx.close();
  }

  return Response.json({ match: updatedMatch });
}
