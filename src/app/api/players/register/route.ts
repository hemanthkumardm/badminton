import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    const groupIdFromCookie = cookieStore.get(GROUP_COOKIE)?.value;
    const group = await store.resolveGroup(
      body.groupId || groupIdFromCookie,
      body.inviteCode || null
    );
    if (!group) {
      return Response.json({ error: "Club / group not found" }, { status: 404 });
    }

    const action = String(body.action || "create");

    if (action === "claim" || action === "switch") {
      const player = await store.claimOrSwitchPlayer({
        groupId: group.id,
        playerId: String(body.playerId || ""),
        action,
        pin: body.pin ? String(body.pin) : undefined,
      });
      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      cookieStore.set(PLAYER_COOKIE, player.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      return Response.json({ player });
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
      if (!isGuest && !/^\d{4}$/.test(pin)) {
        return Response.json(
          { error: "Please create a 4-digit passcode (e.g. 1234)." },
          { status: 400 }
        );
      }
      if (pin && !/^\d{4}$/.test(pin)) {
        return Response.json(
          { error: "Passcode must be 4 digits (e.g. 1234)." },
          { status: 400 }
        );
      }

      const player = await store.createPlayer({
        groupId: group.id,
        name,
        avatar,
        skillTier,
        isGuest,
        pin: pin || undefined,
      });

      if (!isGuest && body.setCookie !== false) {
        cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
        cookieStore.set(PLAYER_COOKIE, player.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      }

      return Response.json({ player }, { status: 201 });
    }

    if (action === "join_existing") {
      const existingPlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
      if (!existingPlayerId) {
        return Response.json({ error: "No signed-in player profile found." }, { status: 401 });
      }
      const player = await store.joinGroupWithExistingPlayer({
        groupId: group.id,
        existingPlayerId,
      });
      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      cookieStore.set(PLAYER_COOKIE, player.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      return Response.json({ player });
    }

    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return handleStoreError(err);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const playerId = request.nextUrl.searchParams.get("id");
    if (!playerId) {
      return Response.json({ error: "Player ID required" }, { status: 400 });
    }

    const store = getStore();
    const cookieStore = await cookies();
    const groupId = cookieStore.get(GROUP_COOKIE)?.value;
    const requesterId = cookieStore.get(PLAYER_COOKIE)?.value;
    const group = await store.resolveGroup(groupId, null);
    if (!group) {
      return Response.json({ error: "Group not found" }, { status: 404 });
    }

    await store.deletePlayer({
      groupId: group.id,
      playerId,
      requesterId,
    });

    if (requesterId === playerId) {
      cookieStore.delete(PLAYER_COOKIE);
    }

    return Response.json({ ok: true });
  } catch (err) {
    return handleStoreError(err);
  }
}
