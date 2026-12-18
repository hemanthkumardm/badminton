import type { NextRequest } from "next/server";
import { getStore, handleStoreError } from "@/lib/store";
import type { RotationFormat } from "@/lib/types";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const store = getStore();
    const group = await store.ensureStaticGroup();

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

    if (action === "record") {
      const teamAIds: string[] = Array.isArray(body.teamAIds)
        ? body.teamAIds.map(String)
        : [];
      const teamBIds: string[] = Array.isArray(body.teamBIds)
        ? body.teamBIds.map(String)
        : [];
      const validSizes =
        (teamAIds.length === 1 && teamBIds.length === 1) ||
        (teamAIds.length === 2 && teamBIds.length === 2);
      if (!validSizes) {
        return Response.json(
          { error: "Pick 1 player each for Singles or 2 players each for Doubles." },
          { status: 400 }
        );
      }
      if (teamAIds.some((id) => teamBIds.includes(id))) {
        return Response.json(
          { error: "A player cannot be on both teams." },
          { status: 400 }
        );
      }
      const match = await store.recordDoublesResult({
        groupId: group.id,
        teamAIds,
        teamBIds,
        scoreA: Number(body.scoreA || 0),
        scoreB: Number(body.scoreB || 0),
        matchDate: body.matchDate ? String(body.matchDate) : undefined,
      });
      return Response.json({ match }, { status: 201 });
    }

    if (action === "manual") {
      const teamAIds: string[] = Array.isArray(body.teamAIds)
        ? body.teamAIds.map(String)
        : [];
      const teamBIds: string[] = Array.isArray(body.teamBIds)
        ? body.teamBIds.map(String)
        : [];

      const validSizes =
        (teamAIds.length === 1 && teamBIds.length === 1) ||
        (teamAIds.length === 2 && teamBIds.length === 2);
      if (!validSizes) {
        return Response.json(
          { error: "Pick 1 player each for Singles or 2 players each for Doubles." },
          { status: 400 }
        );
      }
      if (teamAIds.some((id) => teamBIds.includes(id))) {
        return Response.json(
          { error: "A player cannot be on both teams." },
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
        matchDate: body.matchDate ? String(body.matchDate) : undefined,
      });

      return Response.json({ match }, { status: 201 });
    }

    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return handleStoreError(err);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) {
      return Response.json({ error: "Match ID required" }, { status: 400 });
    }
    const store = getStore();
    const group = await store.ensureStaticGroup();
    const result = await store.deleteMatch(group.id, id);
    return Response.json(result);
  } catch (err) {
    return handleStoreError(err);
  }
}
