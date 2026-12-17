"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { DashboardState } from "@/lib/types";
import { WatchTab, type WatchTeamMode } from "@/components/WatchTab";

function parseTeamParam(): WatchTeamMode {
  if (typeof window === "undefined") return "all";
  const raw = new URLSearchParams(window.location.search).get("team");
  if (raw === "red" || raw === "blue") return raw;
  return "all";
}

export default function WatchRemotePage() {
  const [state, setState] = useState<DashboardState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [teamMode, setTeamMode] = useState<WatchTeamMode>("all");

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2800);
  }, []);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) {
      setState((await res.json()) as DashboardState);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setTeamMode(parseTeamParam());
      void refresh();
    }, 0);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 1200);
    return () => {
      window.clearTimeout(t);
      clearInterval(id);
    };
  }, [refresh]);

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090f1a] text-emerald-300 text-xs font-bold">
        🏸 Syncing Watch…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090f1a] p-3 max-w-md mx-auto space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span className="font-bold text-white">
          🏸 {state.group.name} ·{" "}
          {teamMode === "red"
            ? "Red Watch"
            : teamMode === "blue"
              ? "Blue Watch"
              : "Watch"}
        </span>
        <Link href="/" className="text-emerald-300 underline">
          Full App
        </Link>
      </div>
      <WatchTab
        key={teamMode}
        state={state}
        onRefresh={refresh}
        notify={notify}
        autoOpenLive
        initialTeamMode={teamMode}
      />
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-3 py-2 rounded-xl bg-emerald-500 text-slate-950 font-bold text-xs shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
