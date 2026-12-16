import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const cookieStore = await cookies();
    const fromGroupId = body.groupId || cookieStore.get(GROUP_COOKIE)?.value;
    const fromPlayerId = body.playerId || cookieStore.get(PLAYER_COOKIE)?.value;

    if (!fromGroupId || !fromPlayerId) {
      return Response.json(
        { error: "Please sign in with your player profile first." },
        { status: 401 }
      );
    }

    const toPlayerId = String(body.toPlayerId || "").trim();
    if (!toPlayerId) {
      return Response.json({ error: "toPlayerId is required" }, { status: 400 });
    }

    const store = getStore();
    const notification = await store.sendGameInvite({
      fromGroupId: String(fromGroupId),
      fromPlayerId: String(fromPlayerId),
      toPlayerId,
      customNote: body.customNote ? String(body.customNote) : undefined,
    });

    return Response.json({ notification });
  } catch (error) {
    return handleStoreError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const cookieStore = await cookies();
    const currentGroupId = cookieStore.get(GROUP_COOKIE)?.value || null;
    const playerId = body.playerId || cookieStore.get(PLAYER_COOKIE)?.value;

    if (!playerId) {
      return Response.json(
        { error: "Please sign in with your player profile first." },
        { status: 401 }
      );
    }

    const notificationId = String(body.notificationId || "").trim();
    const action = String(body.action || "read");
    if (!notificationId || !["accept", "decline", "read"].includes(action)) {
      return Response.json({ error: "Invalid notification action" }, { status: 400 });
    }

    const store = getStore();
    const result = await store.respondNotification({
      playerId: String(playerId),
      currentGroupId,
      notificationId,
      action: action as "accept" | "decline" | "read",
    });

    if (action === "accept" && result.groupId && result.joinedPlayerId) {
      cookieStore.set(GROUP_COOKIE, result.groupId, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
      cookieStore.set(PLAYER_COOKIE, result.joinedPlayerId, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }

    return Response.json({ ok: true, ...result });
  } catch (error) {
    return handleStoreError(error);
  }
}
