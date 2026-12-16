import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();
    const action = String(body.action || "");

    if (action === "create") {
      const name = String(body.name || "").trim();
      const avatar = String(body.avatar || "🏸").trim();
      const skillTier = Math.max(1, Math.min(3, Number(body.skillTier || 2)));
      const pin = String(body.pin || "").trim();

      if (!name || name.length > 24) {
        return Response.json(
          { error: "Please enter a name (1–24 characters)." },
          { status: 400 }
        );
      }
      if (!/^\d{4}$/.test(pin)) {
        return Response.json(
          { error: "Please create a 4-digit passcode (e.g. 1234)." },
          { status: 400 }
        );
      }

      const player = await store.createStandalonePlayer({
        name,
        avatar,
        skillTier,
        pin,
      });
      cookieStore.set(PLAYER_COOKIE, player.id, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
      return Response.json({ player }, { status: 201 });
    }

    if (action === "signin") {
      const playerCode = String(body.playerCode || "").trim().toUpperCase();
      const pin = String(body.pin || "").trim();

      if (playerCode.length !== 6) {
        return Response.json(
          { error: "Enter your 6-character Player ID." },
          { status: 400 }
        );
      }
      if (!/^\d{4}$/.test(pin)) {
        return Response.json(
          { error: "Enter your 4-digit passcode." },
          { status: 400 }
        );
      }

      const { player } = await store.signInStandalonePlayer({
        playerCode,
        pin,
      });
      cookieStore.set(PLAYER_COOKIE, player.id, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
      return Response.json({ player });
    }

    if (action === "signout") {
      cookieStore.delete(PLAYER_COOKIE);
      cookieStore.delete(GROUP_COOKIE);
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return handleStoreError(err);
  }
}
