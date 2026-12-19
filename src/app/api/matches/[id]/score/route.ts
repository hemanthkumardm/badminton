import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const cookieStore = await cookies();
    const cookiePlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
    const store = getStore();
    const group = await store.ensureStaticGroup();

    const result = await store.scoreMatch({
      groupId: group.id,
      matchId: id,
      action: String(body.action || "") as
        | "point_a"
        | "point_b"
        | "sub_a"
        | "sub_b"
        | "undo"
        | "set_final"
        | "finish_now"
        | "reset"
        | "start"
        | "delete",
      scoreA: body.scoreA !== undefined ? Number(body.scoreA) : undefined,
      scoreB: body.scoreB !== undefined ? Number(body.scoreB) : undefined,
      autoNext: Boolean(body.autoNext),
      actorPlayerId: cookiePlayerId || (body.playerId ? String(body.playerId) : undefined),
      sharedMode: Boolean(body.sharedMode),
    });

    return Response.json(result);
  } catch (err) {
    return handleStoreError(err);
  }
}
