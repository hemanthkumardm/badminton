import { getDb, queryOne } from "@/lib/db";

export async function GET() {
  try {
    const db = await getDb();
    const row = await queryOne(db, "SELECT COUNT(*) as cnt FROM groups");
    return Response.json({
      ok: true,
      mode: process.env.TURSO_DATABASE_URL ? "turso" : "local-file",
      groups: Number(row?.cnt ?? 0),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "DB error" },
      { status: 500 }
    );
  }
}
