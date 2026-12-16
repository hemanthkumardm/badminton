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

    // First-time visitor with no group cookie and no invite code -> show Host/Join Game Lobby
    if (!inviteCode && !groupId) {
      return Response.json({ needsGroup: true });
    }

    const state = await getStore().getDashboardState({
      groupId,
      playerId,
      inviteCode,
    });

    if (!state) {
      if (inviteCode) {
        return Response.json(
          { error: `No game found for ID "${inviteCode.toUpperCase()}". Check the 6-character code.` },
          { status: 404 }
        );
      }
      // Stale cookie pointing to a deleted group
      cookieStore.delete(GROUP_COOKIE);
      cookieStore.delete(PLAYER_COOKIE);
      return Response.json({ needsGroup: true });
    }

    if (inviteCode) {
      cookieStore.set(GROUP_COOKIE, state.group.id, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }

    return Response.json(state);
  } catch (err) {
    return handleStoreError(err);
  }
}
