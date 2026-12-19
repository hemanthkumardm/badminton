import { cookies } from "next/headers";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function GET() {
  try {
    const cookieStore = await cookies();
    const playerId = cookieStore.get(PLAYER_COOKIE)?.value ?? null;
    const store = getStore();
    const group = await store.ensureStaticGroup();

    cookieStore.set(GROUP_COOKIE, group.id, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });

    const state = await store.getDashboardState({
      groupId: group.id,
      playerId,
    });

    if (!state) {
      return Response.json({ error: "Could not load group." }, { status: 500 });
    }

    return Response.json(state, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (err) {
    return handleStoreError(err);
  }
}
