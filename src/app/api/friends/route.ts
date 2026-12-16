import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const cookieStore = await cookies();
    const groupId = body.groupId || cookieStore.get(GROUP_COOKIE)?.value || null;
    const playerId = body.playerId || cookieStore.get(PLAYER_COOKIE)?.value;

    if (!playerId) {
      return Response.json(
        { error: "Please create or sign in with your Player Profile first." },
        { status: 401 }
      );
    }

    const friendCode = String(body.friendCode || "").trim().toUpperCase();
    const store = getStore();
    const friend = await store.addFriend({
      ownerGroupId: groupId ? String(groupId) : null,
      ownerPlayerId: String(playerId),
      friendCode,
    });

    return Response.json({ friend });
  } catch (error) {
    return handleStoreError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const playerId = cookieStore.get(PLAYER_COOKIE)?.value;
    const { searchParams } = new URL(request.url);
    const friendPlayerId = searchParams.get("friendPlayerId");

    if (!playerId) {
      return Response.json(
        { error: "Please sign in with your player profile first." },
        { status: 401 }
      );
    }
    if (!friendPlayerId) {
      return Response.json({ error: "friendPlayerId is required" }, { status: 400 });
    }

    const store = getStore();
    await store.removeFriend({
      ownerPlayerId: playerId,
      friendPlayerId,
    });

    return Response.json({ ok: true });
  } catch (error) {
    return handleStoreError(error);
  }
}
