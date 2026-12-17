import type { NextRequest } from "next/server";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const group = await store.ensureStaticGroup();

    const settlement = await store.createSettlement({
      groupId: group.id,
      fromPlayerId: String(body.fromPlayerId || ""),
      toPlayerId: String(body.toPlayerId || ""),
      amount: Number(body.amount || 0),
      method: body.method === "Cash" ? "Cash" : "UPI",
      syncOnly: body.action === "sync_offset" || Boolean(body.syncOnly),
    });

    return Response.json({ settlement }, { status: 201 });
  } catch (err) {
    return handleStoreError(err);
  }
}
