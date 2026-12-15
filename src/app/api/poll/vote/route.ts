import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { ensureTodayPoll, getDb, mapVote, newId, queryAll, queryOne } from "@/lib/db";
import { GROUP_COOKIE, PLAYER_COOKIE, resolveGroup } from "@/lib/state";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();

  const groupId = cookieStore.get(GROUP_COOKIE)?.value;
  const group = await resolveGroup(groupId, null);
  if (!group) {
    return Response.json({ error: "Family group not found" }, { status: 404 });
  }

  const poll = await ensureTodayPoll(db, group);
  const playerId = String(
    body.playerId || cookieStore.get(PLAYER_COOKIE)?.value || ""
  );
  if (!playerId) {
    return Response.json(
      { error: "Please select or register your player profile first." },
      { status: 400 }
    );
  }

  const playerRow = await queryOne(
    db,
    "SELECT id, pin_hash FROM players WHERE id = ? AND group_id = ?",
    [playerId, group.id]
  );
  if (!playerRow) {
    return Response.json({ error: "Player not found in group" }, { status: 404 });
  }

  const cookiePlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
  if (playerRow.pin_hash && cookiePlayerId !== playerId) {
    return Response.json(
      { error: "This player is PIN-protected. Switch to their profile with their PIN first." },
      { status: 403 }
    );
  }

  const status = String(body.status || "in");
  if (!["in", "maybe", "out"].includes(status)) {
    return Response.json({ error: "Invalid RSVP status" }, { status: 400 });
  }

  const preferredTime = body.preferredTime
    ? String(body.preferredTime)
    : poll.target_time;
  const bringingShuttles = body.bringingShuttles ? 1 : 0;
  const note = String(body.note || "").slice(0, 120);
  const now = new Date().toISOString();

  const existing = await queryOne(
    db,
    "SELECT id FROM poll_votes WHERE poll_id = ? AND player_id = ?",
    [poll.id, playerId]
  );

  if (existing) {
    await db.execute({
      sql: `UPDATE poll_votes
       SET status = ?, preferred_time = ?, bringing_shuttles = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      args: [
        status,
        preferredTime,
        bringingShuttles,
        note,
        now,
        String(existing.id),
      ],
    });
  } else {
    await db.execute({
      sql: `INSERT INTO poll_votes (
        id, poll_id, player_id, status, preferred_time, bringing_shuttles, note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        newId("vote"),
        poll.id,
        playerId,
        status,
        preferredTime,
        bringingShuttles,
        note,
        now,
      ],
    });
  }

  const inVotes = await queryAll(
    db,
    "SELECT preferred_time FROM poll_votes WHERE poll_id = ? AND status = 'in' AND preferred_time IS NOT NULL",
    [poll.id]
  );

  if (inVotes.length > 0) {
    const tally = new Map<string, number>();
    for (const v of inVotes) {
      const slot = String(v.preferred_time);
      tally.set(slot, (tally.get(slot) || 0) + 1);
    }
    const topSlot = Array.from(tally.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topSlot) {
      await db.execute({
        sql: "UPDATE polls SET target_time = ? WHERE id = ?",
        args: [topSlot, poll.id],
      });
    }
  }

  const voteRow = await queryOne(
    db,
    "SELECT * FROM poll_votes WHERE poll_id = ? AND player_id = ?",
    [poll.id, playerId]
  );

  return Response.json({ vote: mapVote(voteRow!) });
}

export async function PATCH(request: NextRequest) {
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();

  const groupId = cookieStore.get(GROUP_COOKIE)?.value;
  const group = await resolveGroup(groupId, null);
  if (!group) {
    return Response.json({ error: "Family group not found" }, { status: 404 });
  }

  const poll = await ensureTodayPoll(db, group);
  const nextOptions = [...poll.time_options];
  if (body.addTimeOption) {
    const slot = String(body.addTimeOption).trim();
    if (/^\d{2}:\d{2}$/.test(slot) && !nextOptions.includes(slot)) {
      nextOptions.push(slot);
      nextOptions.sort();
    }
  }

  await db.execute({
    sql: `UPDATE polls SET
      title = ?,
      target_time = ?,
      time_options = ?,
      courts_available = ?,
      status = ?,
      reminder_note = ?
     WHERE id = ?`,
    args: [
      String(body.title ?? poll.title).trim(),
      String(body.targetTime ?? poll.target_time),
      JSON.stringify(nextOptions),
      Math.max(1, Math.min(2, Number(body.courtsAvailable ?? poll.courts_available))),
      ["open", "locked", "completed"].includes(String(body.status))
        ? String(body.status)
        : poll.status,
      String(body.reminderNote ?? poll.reminder_note).slice(0, 140),
      poll.id,
    ],
  });

  return Response.json({ ok: true });
}
