import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getDb, hashPin, mapPlayer, newId, queryOne } from "@/lib/db";
import { GROUP_COOKIE, PLAYER_COOKIE, resolveGroup } from "@/lib/state";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();

  const groupIdFromCookie = cookieStore.get(GROUP_COOKIE)?.value;
  const group = await resolveGroup(
    body.groupId || groupIdFromCookie,
    body.inviteCode || null
  );
  if (!group) {
    return Response.json({ error: "Family group not found" }, { status: 404 });
  }

  const action = String(body.action || "create");

  if (action === "claim" || action === "switch") {
    const playerId = String(body.playerId || "");
    const row = await queryOne(
      db,
      "SELECT * FROM players WHERE id = ? AND group_id = ?",
      [playerId, group.id]
    );

    if (!row) {
      return Response.json({ error: "Player not found" }, { status: 404 });
    }

    const providedPin = body.pin ? String(body.pin).trim() : "";
    if (row.pin_hash) {
      if (!providedPin || hashPin(providedPin) !== row.pin_hash) {
        return Response.json(
          { error: "Incorrect 4-digit PIN for this player.", needsPin: true },
          { status: 403 }
        );
      }
    } else if (action === "claim" && providedPin) {
      if (!/^\d{4}$/.test(providedPin)) {
        return Response.json(
          { error: "PIN must be exactly 4 digits." },
          { status: 400 }
        );
      }
      await db.execute({
        sql: "UPDATE players SET pin_hash = ? WHERE id = ?",
        args: [hashPin(providedPin), playerId],
      });
    }

    await db.execute({
      sql: "UPDATE players SET claimed = 1 WHERE id = ?",
      args: [playerId],
    });
    cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
    cookieStore.set(PLAYER_COOKIE, playerId, { path: "/", maxAge: 60 * 60 * 24 * 365 });

    const updated = await queryOne(db, "SELECT * FROM players WHERE id = ?", [
      playerId,
    ]);
    return Response.json({ player: mapPlayer(updated!) });
  }

  if (action === "create") {
    const name = String(body.name || "").trim();
    const avatar = String(body.avatar || "🏸").trim();
    const skillTier = Math.max(1, Math.min(3, Number(body.skillTier || 2)));
    const isGuest = Boolean(body.isGuest);
    const pin = body.pin ? String(body.pin).trim() : "";

    if (!name || name.length > 24) {
      return Response.json(
        { error: "Please enter a name (1–24 characters)." },
        { status: 400 }
      );
    }

    if (pin && !/^\d{4}$/.test(pin)) {
      return Response.json(
        { error: "Optional PIN must be 4 digits (e.g. 1234)." },
        { status: 400 }
      );
    }

    const dup = await queryOne(
      db,
      "SELECT id FROM players WHERE group_id = ? AND LOWER(name) = LOWER(?)",
      [group.id, name]
    );
    if (dup) {
      return Response.json(
        { error: `"${name}" is already in this family group! Tap their name to claim it.` },
        { status: 409 }
      );
    }

    const id = newId("plr");
    const now = new Date().toISOString();

    await db.execute({
      sql: `INSERT INTO players (
        id, group_id, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, is_admin, is_guest, claimed, created_at
      ) VALUES (?, ?, ?, ?, ?, 0.0, 0.0, ?, 0, ?, ?, ?)`,
      args: [
        id,
        group.id,
        name,
        avatar,
        skillTier,
        pin ? hashPin(pin) : null,
        isGuest ? 1 : 0,
        isGuest ? 0 : 1,
        now,
      ],
    });

    if (!isGuest && body.setCookie !== false) {
      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      cookieStore.set(PLAYER_COOKIE, id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
    }

    const created = await queryOne(db, "SELECT * FROM players WHERE id = ?", [id]);
    return Response.json({ player: mapPlayer(created!) }, { status: 201 });
  }

  return Response.json({ error: "Unsupported action" }, { status: 400 });
}

export async function DELETE(request: NextRequest) {
  const playerId = request.nextUrl.searchParams.get("id");
  if (!playerId) {
    return Response.json({ error: "Player ID required" }, { status: 400 });
  }

  const db = await getDb();
  const cookieStore = await cookies();
  const groupId = cookieStore.get(GROUP_COOKIE)?.value;
  const requesterId = cookieStore.get(PLAYER_COOKIE)?.value;
  const group = await resolveGroup(groupId, null);
  if (!group) {
    return Response.json({ error: "Group not found" }, { status: 404 });
  }

  const target = await queryOne(
    db,
    "SELECT id, is_guest, pin_hash FROM players WHERE id = ? AND group_id = ?",
    [playerId, group.id]
  );
  if (!target) {
    return Response.json({ error: "Player not found" }, { status: 404 });
  }

  const requester = requesterId
    ? await queryOne(
        db,
        "SELECT id, is_admin FROM players WHERE id = ? AND group_id = ?",
        [requesterId, group.id]
      )
    : undefined;

  if (!Number(target.is_guest) && requesterId !== playerId && !Number(requester?.is_admin ?? 0)) {
    return Response.json(
      { error: "Only a group admin can remove another family member." },
      { status: 403 }
    );
  }

  const playedMatches = await queryOne(
    db,
    "SELECT COUNT(*) as cnt FROM matches WHERE group_id = ? AND (team_a_ids LIKE ? OR team_b_ids LIKE ?)",
    [group.id, `%${playerId}%`, `%${playerId}%`]
  );

  if (Number(playedMatches?.cnt ?? 0) > 0) {
    return Response.json(
      { error: "Cannot delete a player who already has recorded match history." },
      { status: 409 }
    );
  }

  await db.execute({
    sql: "DELETE FROM players WHERE id = ? AND group_id = ?",
    args: [playerId, group.id],
  });
  if (requesterId === playerId) {
    cookieStore.delete(PLAYER_COOKIE);
  }

  return Response.json({ ok: true });
}
