import { getStore } from "@/lib/store";

export async function GET() {
  try {
    const status = await getStore().getHealth();
    return Response.json({
      ...status,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "DB error" },
      { status: 500 }
    );
  }
}
