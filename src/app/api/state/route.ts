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

    const store = getStore();

    // Visitor with no active group cookie and no invite code -> return Lobby + Standalone My Hub state
    if (!inviteCode && !groupId) {
      const hubState = await store.getHubOnlyState(playerId);
      return Response.json(hubState);
    }

    const state = await store.getDashboardState({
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
      // Stale group cookie pointing to a deleted group -> keep standalone player cookie intact
      cookieStore.delete(GROUP_COOKIE);
      const hubState = await store.getHubOnlyState(playerId);
      return Response.json(hubState);
    }

    if (inviteCode && playerId) {
      // Auto-link signed-in standalone player into invited group on visit
      try {
        const joined = await store.joinGroupWithExistingPlayer({
          groupId: state.group.id,
          existingPlayerId: playerId,
        });
        if (joined.id !== state.currentPlayer?.id) {
          cookieStore.set(PLAYER_COOKIE, joined.id, {
            path: "/",
            maxAge: 60 * 60 * 24 * 365,
          });
          const refreshed = await store.getDashboardState({
            groupId: state.group.id,
            playerId: joined.id,
          });
          if (refreshed) {
            cookieStore.set(GROUP_COOKIE, refreshed.group.id, {
              path: "/",
              maxAge: 60 * 60 * 24 * 365,
            });
            return Response.json(refreshed);
          }
        }
      } catch {
        // Standalone profile may not exist yet for legacy cookie
      }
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
