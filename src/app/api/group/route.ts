import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE, PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    if (body.action === "create") {
      const name = String(body.name || "").trim();
      const adminName = String(body.adminName || "").trim();
      const adminAvatar = String(body.adminAvatar || "⚡").trim();
      const adminPin = String(body.adminPin || "").trim();
      if (!name || !adminName) {
        return Response.json(
          { error: "Game/Group name and your name are required." },
          { status: 400 }
        );
      }
      if (!/^\d{4}$/.test(adminPin)) {
        return Response.json(
          { error: "Please create a 4-digit passcode for the host." },
          { status: 400 }
        );
      }

      const existingPlayerId = cookieStore.get(PLAYER_COOKIE)?.value ?? null;
      const { group, playerId } = await store.createGroup({
        name,
        adminName,
        adminAvatar,
        adminPin,
        existingPlayerId,
        defaultVenue: body.defaultVenue ? String(body.defaultVenue) : undefined,
        defaultTime: body.defaultTime ? String(body.defaultTime) : undefined,
        defaultCourts: body.defaultCourts ? Number(body.defaultCourts) : undefined,
        defaultTargetPoints: body.defaultTargetPoints
          ? Number(body.defaultTargetPoints)
          : undefined,
      });

      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      cookieStore.set(PLAYER_COOKIE, playerId, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      return Response.json({ group, playerId }, { status: 201 });
    }

    if (body.action === "leave") {
      cookieStore.delete(GROUP_COOKIE);
      return Response.json({ ok: true });
    }

    if (body.action === "join_code") {
      const code = String(body.inviteCode || "").trim().toUpperCase();
      const group = await store.resolveGroup(null, code);
      if (!group || group.invite_code.toUpperCase() !== code) {
        return Response.json(
          { error: `No club or group found for code "${code}".` },
          { status: 404 }
        );
      }
      cookieStore.set(GROUP_COOKIE, group.id, { path: "/", maxAge: 60 * 60 * 24 * 365 });
      const existingPlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
      if (existingPlayerId) {
        try {
          const joined = await store.joinGroupWithExistingPlayer({
            groupId: group.id,
            existingPlayerId,
          });
          cookieStore.set(PLAYER_COOKIE, joined.id, {
            path: "/",
            maxAge: 60 * 60 * 24 * 365,
          });
        } catch {
          // Non-standalone or missing account; keep existing behavior via PlayerAuthModal
        }
      }
      return Response.json({ group });
    }

    if (body.action === "update_settings") {
      const groupId = cookieStore.get(GROUP_COOKIE)?.value;
      const group = await store.resolveGroup(groupId, null);
      if (!group) {
        return Response.json({ error: "Group not found" }, { status: 404 });
      }
      await store.updateGroupSettings(group.id, body);
      return Response.json({ ok: true });
    }

    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return handleStoreError(err);
  }
}
