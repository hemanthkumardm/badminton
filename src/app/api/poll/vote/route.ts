import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";
import type { PollStatus } from "@/lib/types";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    const groupId = cookieStore.get(GROUP_COOKIE)?.value;
    const group = await store.resolveGroup(groupId, null);
    if (!group) {
      return Response.json({ error: "Family group not found" }, { status: 404 });
    }

    const cookiePlayerId = cookieStore.get(PLAYER_COOKIE)?.value ?? null;
    const playerId = String(body.playerId || cookiePlayerId || "");
    if (!playerId) {
      return Response.json(
        { error: "Please select or register your player profile first." },
        { status: 400 }
      );
    }

    const status = String(body.status || "in");
    if (!["in", "maybe", "out"].includes(status)) {
      return Response.json({ error: "Invalid RSVP status" }, { status: 400 });
    }

    const vote = await store.castVote({
      groupId: group.id,
      playerId,
      cookiePlayerId,
      status: status as PollStatus,
      preferredTime: body.preferredTime ? String(body.preferredTime) : null,
      bringingShuttles: Boolean(body.bringingShuttles),
      note: String(body.note || ""),
    });

    return Response.json({ vote });
  } catch (err) {
    return handleStoreError(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    const groupId = cookieStore.get(GROUP_COOKIE)?.value;
    const group = await store.resolveGroup(groupId, null);
    if (!group) {
      return Response.json({ error: "Family group not found" }, { status: 404 });
    }

    await store.updatePoll(group.id, body);
    return Response.json({ ok: true });
  } catch (err) {
    return handleStoreError(err);
  }
}
