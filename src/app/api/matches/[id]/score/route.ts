import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    const groupId = cookieStore.get(GROUP_COOKIE)?.value;
    const group = await store.resolveGroup(groupId, null);
    if (!group) {
      return Response.json({ error: "Family group not found" }, { status: 404 });
    }

    const result = await store.scoreMatch({
      groupId: group.id,
      matchId: id,
      action: String(body.action || "") as
        | "point_a"
        | "point_b"
        | "undo"
        | "set_final"
        | "start"
        | "delete",
      scoreA: body.scoreA !== undefined ? Number(body.scoreA) : undefined,
      scoreB: body.scoreB !== undefined ? Number(body.scoreB) : undefined,
    });

    return Response.json(result);
  } catch (err) {
    return handleStoreError(err);
  }
}
