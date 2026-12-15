import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function GET(request: NextRequest) {
  try {
    const cookieStore = await cookies();
    const inviteCode = request.nextUrl.searchParams.get("code");
    const groupId = cookieStore.get(GROUP_COOKIE)?.value ?? null;
    const playerId = cookieStore.get(PLAYER_COOKIE)?.value ?? null;

    const state = await getStore().getDashboardState({
      groupId,
      playerId,
      inviteCode,
    });
    if (!state) {
      return Response.json(
        { error: "Family group not found" },
        { status: 404 }
      );
    }

    return Response.json(state);
  } catch (err) {
    return handleStoreError(err);
  }
}
