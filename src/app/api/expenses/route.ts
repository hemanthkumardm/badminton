import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { PLAYER_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const group = await store.ensureStaticGroup();

    const title = String(body.title || "").trim();
    const amount = Number(body.amount || 0);
    const paidByPlayerId = String(body.paidByPlayerId || "");
    const splitPlayerIds: string[] = Array.isArray(body.splitPlayerIds)
      ? body.splitPlayerIds.map(String)
      : [];
    const expenseDate =
      typeof body.expenseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.expenseDate)
        ? body.expenseDate
        : undefined;

    if (!title || amount <= 0 || !paidByPlayerId || splitPlayerIds.length === 0) {
      return Response.json(
        { error: "Title, positive amount, payer, and at least 1 split player are required." },
        { status: 400 }
      );
    }

    const expense = await store.createExpense({
      groupId: group.id,
      title,
      amount,
      paidByPlayerId,
      splitPlayerIds,
      expenseDate,
    });

    return Response.json({ expense }, { status: 201 });
  } catch (err) {
    return handleStoreError(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const cookieStore = await cookies();
    const cookiePlayerId = cookieStore.get(PLAYER_COOKIE)?.value;
    if (!cookiePlayerId) {
      return Response.json(
        { error: "Pick your profile first to update your payment." },
        { status: 401 }
      );
    }
    const store = getStore();
    const group = await store.ensureStaticGroup();
    const expenseId = String(body.id || "");
    const paidPlayerIds: string[] = Array.isArray(body.paidPlayerIds)
      ? body.paidPlayerIds.map(String)
      : [];
    if (body.method === "Cash") {
      return Response.json(
        { error: "Only UPI payments are supported." },
        { status: 400 }
      );
    }
    if (!expenseId) {
      return Response.json({ error: "Expense ID required" }, { status: 400 });
    }
    const expense = await store.updateExpensePayments({
      groupId: group.id,
      expenseId,
      paidPlayerIds,
      method: "UPI",
      actorPlayerId: cookiePlayerId,
    });
    return Response.json({ expense });
  } catch (err) {
    return handleStoreError(err);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) {
      return Response.json({ error: "Expense ID required" }, { status: 400 });
    }
    const store = getStore();
    const group = await store.ensureStaticGroup();
    await store.deleteExpense(group.id, id);
    return Response.json({ ok: true });
  } catch (err) {
    return handleStoreError(err);
  }
}
