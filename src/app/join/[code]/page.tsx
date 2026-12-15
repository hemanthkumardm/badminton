import { Suspense } from "react";
import { BadmintonApp } from "@/components/BadmintonApp";

async function JoinGroupLoader({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <BadmintonApp inviteCode={code} />;
}

export default function JoinGroupPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center court-grid text-emerald-300 text-sm font-semibold">
          🏸 Opening Family Invite...
        </div>
      }
    >
      <JoinGroupLoader params={params} />
    </Suspense>
  );
}
