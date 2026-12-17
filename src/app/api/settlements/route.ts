import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const cookieStore = await cookies();
    const cookiePlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
    if (!cookiePlayerId) {
      return Response.json(
        { error: "Open your Profile first to mark your payment." },
        { status: 401 }
      );
    }

    const fromPlayerId = String(body.fromPlayerId || "");
    const toPlayerId = String(body.toPlayerId || "");
    if (cookiePlayerId !== fromPlayerId) {
      return Response.json(
        { error: "You can only mark your own payments as paid from your Profile." },
        { status: 403 }
      );
    }

    if (body.method === "Cash") {
      return Response.json(
        { error: "Only UPI payments are supported." },
        { status: 400 }
      );
    }

    const store = getStore();
    const group = await store.ensureStaticGroup();

    const settlement = await store.createSettlement({
      groupId: group.id,
      fromPlayerId,
      toPlayerId,
      amount: Number(body.amount || 0),
      method: "UPI",
      syncOnly: body.action === "sync_offset" || Boolean(body.syncOnly),
    });

    return Response.json({ settlement }, { status: 201 });
  } catch (err) {
    return handleStoreError(err);
  }
}
