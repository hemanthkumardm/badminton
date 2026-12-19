import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();
    const group = await store.ensureStaticGroup();

    const action = String(body.action || "create");

    if (action === "claim" || action === "switch") {
      const targetPlayerId = String(body.playerId || "");
      const activePlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
      if (activePlayerId && activePlayerId !== targetPlayerId) {
        const isLive = await store.hasLiveMatch(group.id);
        if (isLive) {
          return Response.json(
            { error: "Match is live! Finish the current game before switching profiles." },
            { status: 409 }
          );
        }
      }
      const player = await store.claimOrSwitchPlayer({
        groupId: group.id,
        playerId: targetPlayerId,
        action,
        pin: body.pin ? String(body.pin) : undefined,
      });
      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      cookieStore.set(PLAYER_COOKIE, player.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      return Response.json({ player });
    }

    if (action === "set_pin") {
      const targetPlayerId = String(body.playerId || cookieStore.get(PLAYER_COOKIE)?.value || "");
      if (!targetPlayerId) {
        return Response.json({ error: "Sign in first to set a passcode." }, { status: 400 });
      }
      const player = await store.setPlayerPin({
        groupId: group.id,
        playerId: targetPlayerId,
        currentPin: body.currentPin ? String(body.currentPin) : undefined,
        newPin: String(body.newPin || ""),
      });
      return Response.json({ player });
    }

    if (action === "create") {
      const name = String(body.name || "").trim();
      const avatar = String(body.avatar || "🏸").trim();
      const skillTier = Math.max(1, Math.min(3, Number(body.skillTier || 2)));
      const pin = body.pin ? String(body.pin).trim() : "";

      if (!name || name.length > 24) {
        return Response.json(
          { error: "Please enter a name (1–24 characters)." },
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
        isGuest: false,
        pin: pin || undefined,
      });

      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      cookieStore.set(PLAYER_COOKIE, player.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });

      return Response.json({ player }, { status: 201 });
    }

    if (action === "update_upi") {
      const targetPlayerId = String(body.playerId || cookieStore.get(PLAYER_COOKIE)?.value || "");
      if (!targetPlayerId) {
        return Response.json({ error: "Player ID required" }, { status: 400 });
      }
      const player = await store.updatePlayerUpi({
        groupId: group.id,
        playerId: targetPlayerId,
        upiId: String(body.upiId || ""),
      });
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
    const requesterId = cookieStore.get(PLAYER_COOKIE)?.value;
    const group = await store.ensureStaticGroup();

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
