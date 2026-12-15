import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { GROUP_COOKIE } from "@/lib/state";
import { getStore, handleStoreError } from "@/lib/store";
import type { RotationFormat } from "@/lib/types";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const cookieStore = await cookies();

    const groupId = cookieStore.get(GROUP_COOKIE)?.value;
    const group = await store.resolveGroup(groupId, null);
    if (!group) {
      return Response.json({ error: "Family group not found" }, { status: 404 });
    }

    const action = String(body.action || "manual");

    if (action === "generate") {
      const presentPlayerIds: string[] = Array.isArray(body.presentPlayerIds)
        ? body.presentPlayerIds.map(String)
        : [];
      if (presentPlayerIds.length < 2) {
        return Response.json(
          { error: "Select at least 2 players present at the court." },
          { status: 400 }
        );
      }

      const result = await store.createGeneratedMatches({
        groupId: group.id,
        presentPlayerIds,
        courtsAvailable: body.courtsAvailable ? Number(body.courtsAvailable) : undefined,
        format: (body.format || "Balanced") as RotationFormat,
        targetPoints: body.targetPoints ? Number(body.targetPoints) : undefined,
        winByTwo: body.winByTwo !== false,
        startImmediately: body.startImmediately !== false,
      });

      return Response.json(result, { status: 201 });
    }

    if (action === "manual") {
      const teamAIds: string[] = Array.isArray(body.teamAIds)
        ? body.teamAIds.map(String)
        : [];
      const teamBIds: string[] = Array.isArray(body.teamBIds)
        ? body.teamBIds.map(String)
        : [];

      if (
        teamAIds.length === 0 ||
        teamBIds.length === 0 ||
        teamAIds.length !== teamBIds.length ||
        teamAIds.length > 2
      ) {
        return Response.json(
          { error: "Pick 1v1 (Singles) or 2v2 (Doubles) with equal team sizes." },
          { status: 400 }
        );
      }
      if (teamAIds.some((id) => teamBIds.includes(id))) {
        return Response.json(
          { error: "A player cannot be on both Team A and Team B." },
          { status: 400 }
        );
      }

      const match = await store.createManualMatch({
        groupId: group.id,
        teamAIds,
        teamBIds,
        courtNumber: Number(body.courtNumber || 1),
        targetPoints: body.targetPoints ? Number(body.targetPoints) : undefined,
        winByTwo: body.winByTwo !== false,
      });

      return Response.json({ match }, { status: 201 });
    }

    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return handleStoreError(err);
  }
}
