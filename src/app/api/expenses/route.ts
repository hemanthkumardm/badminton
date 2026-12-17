import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();
    const group = await store.resolveGroup(
      cookieStore.get(GROUP_COOKIE)?.value ?? null,
      null
    );
    if (!group) {
      return Response.json({ error: "Club / group not found" }, { status: 404 });
    }

    const title = String(body.title || "").trim();
    const amount = Number(body.amount || 0);
    const paidByPlayerId = String(body.paidByPlayerId || "");
    const splitPlayerIds: string[] = Array.isArray(body.splitPlayerIds)
      ? body.splitPlayerIds.map(String)
      : [];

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
    });

    return Response.json({ expense }, { status: 201 });
  } catch (err) {
    return handleStoreError(err);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();
    const group = await store.resolveGroup(
      cookieStore.get(GROUP_COOKIE)?.value ?? null,
      null
    );
    if (!group) {
      return Response.json({ error: "Group not found" }, { status: 404 });
    }
    const expenseId = String(body.id || "");
    const paidPlayerIds: string[] = Array.isArray(body.paidPlayerIds)
      ? body.paidPlayerIds.map(String)
      : [];
    if (!expenseId) {
      return Response.json({ error: "Expense ID required" }, { status: 400 });
    }
    const expense = await store.updateExpensePayments({
      groupId: group.id,
      expenseId,
      paidPlayerIds,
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
    const cookieStore = await cookies();
    const group = await store.resolveGroup(
      cookieStore.get(GROUP_COOKIE)?.value ?? null,
      null
    );
    if (!group) {
      return Response.json({ error: "Group not found" }, { status: 404 });
    }
    await store.deleteExpense(group.id, id);
    return Response.json({ ok: true });
  } catch (err) {
    return handleStoreError(err);
  }
}
