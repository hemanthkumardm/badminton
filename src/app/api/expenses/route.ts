import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { getDb, getTodayDate, mapExpense, newId, queryOne } from "@/lib/db";
import { GROUP_COOKIE, resolveGroup } from "@/lib/state";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const db = await getDb();
  const cookieStore = await cookies();
  const group = await resolveGroup(cookieStore.get(GROUP_COOKIE)?.value ?? null, null);
  if (!group) {
    return Response.json({ error: "Family group not found" }, { status: 404 });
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

  const id = newId("exp");
  const now = new Date().toISOString();
  const today = getTodayDate();

  await db.execute({
    sql: `INSERT INTO expenses (
      id, group_id, expense_date, title, amount, paid_by_player_id, split_player_ids, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      id,
      group.id,
      today,
      title,
      Math.round(amount * 100) / 100,
      paidByPlayerId,
      JSON.stringify(splitPlayerIds),
      now,
    ],
  });

  const row = await queryOne(db, "SELECT * FROM expenses WHERE id = ?", [id]);
  return Response.json({ expense: mapExpense(row!) }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return Response.json({ error: "Expense ID required" }, { status: 400 });
  }
  const db = await getDb();
  const cookieStore = await cookies();
  const group = await resolveGroup(cookieStore.get(GROUP_COOKIE)?.value ?? null, null);
  if (!group) {
    return Response.json({ error: "Group not found" }, { status: 404 });
  }
  await db.execute({
    sql: "DELETE FROM expenses WHERE id = ? AND group_id = ?",
    args: [id, group.id],
  });
  return Response.json({ ok: true });
}
