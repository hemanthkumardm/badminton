import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { ensureTodayPoll, getDb, mapGroup, newId, queryOne } from "@/lib/db";
import { GROUP_COOKIE, PLAYER_COOKIE, resolveGroup } from "@/lib/state";

function makeInviteCode(name: string): string {
  const base = name
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 4)
    .padEnd(4, "X");
  const suffix = Math.floor(10 + Math.random() * 90);
  return `${base}${suffix}`;
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();

  if (body.action === "create") {
    const name = String(body.name || "").trim();
    const adminName = String(body.adminName || "").trim();
    const adminAvatar = String(body.adminAvatar || "⚡").trim();
    if (!name || !adminName) {
      return Response.json(
        { error: "Group name and your name are required." },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const groupId = newId("grp");
    let inviteCode = makeInviteCode(name);
    while (
      await queryOne(db, "SELECT 1 FROM groups WHERE invite_code = ?", [
        inviteCode,
      ])
    ) {
      inviteCode = makeInviteCode(name);
    }

    const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30"];
    const defaultTime = String(body.defaultTime || "18:30");
    const defaultCourts = Number(body.defaultCourts || 1);
    const defaultTargetPoints = Number(body.defaultTargetPoints || 21);

    await db.execute({
      sql: `INSERT INTO groups (
        id, name, invite_code, default_time, time_options, default_courts,
        default_target_points, win_points, close_loss_points, close_loss_margin,
        attendance_points, upset_bonus, rating_k_factor, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, 1, 3, 1, 1, 0.30, ?)`,
      args: [
        groupId,
        name,
        inviteCode,
        defaultTime,
        JSON.stringify(timeOptions),
        defaultCourts,
        defaultTargetPoints,
        now,
      ],
    });

    const playerId = newId("plr");
    await db.execute({
      sql: `INSERT INTO players (
        id, group_id, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, is_admin, is_guest, claimed, created_at
      ) VALUES (?, ?, ?, ?, 2, 0.0, 0.0, NULL, 1, 0, 1, ?)`,
      args: [playerId, groupId, adminName, adminAvatar, now],
    });

    const groupRow = await queryOne(db, "SELECT * FROM groups WHERE id = ?", [
      groupId,
    ]);
    const group = mapGroup(groupRow!);
    await ensureTodayPoll(db, group);

    cookieStore.set(GROUP_COOKIE, groupId, { path: "/", maxAge: 60 * 60 * 24 * 365 });
    cookieStore.set(PLAYER_COOKIE, playerId, { path: "/", maxAge: 60 * 60 * 24 * 365 });

    return Response.json({ group, playerId }, { status: 201 });
  }

  if (body.action === "join_code") {
    const code = String(body.inviteCode || "").trim().toUpperCase();
    const group = await resolveGroup(null, code);
    if (!group || group.invite_code.toUpperCase() !== code) {
      return Response.json(
        { error: `No family group found for code "${code}".` },
        { status: 404 }
      );
    }
    cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
    cookieStore.delete(PLAYER_COOKIE);
    return Response.json({ group });
  }

  if (body.action === "update_settings") {
    const groupId = cookieStore.get(GROUP_COOKIE)?.value;
    const group = await resolveGroup(groupId, null);
    if (!group) {
      return Response.json({ error: "Group not found" }, { status: 404 });
    }

    await db.execute({
      sql: `UPDATE groups SET
        name = ?,
        default_time = ?,
        default_courts = ?,
        default_target_points = ?,
        win_points = ?,
        close_loss_points = ?,
        attendance_points = ?,
        upset_bonus = ?,
        rating_k_factor = ?
       WHERE id = ?`,
      args: [
        String(body.name || group.name).trim(),
        String(body.defaultTime || group.default_time),
        Math.max(1, Math.min(2, Number(body.defaultCourts ?? group.default_courts))),
        [11, 15, 21].includes(Number(body.defaultTargetPoints))
          ? Number(body.defaultTargetPoints)
          : group.default_target_points,
        Math.max(1, Number(body.winPoints ?? group.win_points)),
        Math.max(0, Number(body.closeLossPoints ?? group.close_loss_points)),
        Math.max(0, Number(body.attendancePoints ?? group.attendance_points)),
        Math.max(0, Number(body.upsetBonus ?? group.upset_bonus)),
        Math.max(0.1, Math.min(0.6, Number(body.ratingKFactor ?? group.rating_k_factor))),
        group.id,
      ],
    });

    return Response.json({ ok: true });
  }

  return Response.json({ error: "Unsupported action" }, { status: 400 });
}
