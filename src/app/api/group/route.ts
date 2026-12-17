import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    if (body.action === "update_settings") {
      const group = await store.ensureStaticGroup();
      await store.updateGroupSettings(group.id, body);
      return Response.json({ ok: true });
    }

    if (body.action === "leave") {
      cookieStore.delete("badminton_group_id");
      return Response.json({ ok: true });
    }

    return Response.json(
      { error: "Groups are fixed to DBS OJIs." },
      { status: 400 }
    );
  } catch (err) {
    return handleStoreError(err);
  }
}
