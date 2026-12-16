"use client";

import { useState } from "react";
import { ArrowRight, KeyRound, PlusCircle, Sparkles, UserCircle2 } from "lucide-react";
import type { Group } from "@/lib/types";
import { AnimatedTimeSelector, AnimatedVenueSelector } from "./AnimatedControls";

const AVATARS = ["⚡", "🔥", "🦁", "🌟", "🦊", "🐼", "🦋", "🦅", "🐯", "🎯", "🏸", "👑"];
const DEFAULT_VENUES = ["Vision Arena", "Vanasiri", "BBMP", "JP"];
const DEFAULT_TIMES = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30", "21:00"];

interface Props {
  onJoined: () => Promise<void>;
  onHosted: (group: Group) => Promise<void>;
  canCancel?: boolean;
  onCancel?: () => void;
  embedded?: boolean;
  defaultHostName?: string;
  defaultHostAvatar?: string;
  onOpenMyHub?: () => void;
}

export function GameLobbyScreen({
  onJoined,
  onHosted,
  canCancel,
  onCancel,
  embedded,
  defaultHostName,
  defaultHostAvatar,
  onOpenMyHub,
}: Props) {
  const [mode, setMode] = useState<"join" | "host">("join");
  const [joinCode, setJoinCode] = useState("");
  const [groupName, setGroupName] = useState("");
  const [hostName, setHostName] = useState(defaultHostName || "");
  const [hostAvatar, setHostAvatar] = useState(defaultHostAvatar || "👑");
  const [hostPin, setHostPin] = useState("");
  const [defaultVenue, setDefaultVenue] = useState("Vision Arena");
  const [defaultTime, setDefaultTime] = useState("18:30");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      setError("Please enter the 6-character Game ID.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join_code", inviteCode: code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Game ID not found.");
        return;
      }
      await onJoined();
    } catch {
      setError("Network error while joining game.");
    } finally {
      setLoading(false);
    }
  }

  async function handleHost(e: React.FormEvent) {
    e.preventDefault();
    if (!groupName.trim() || !hostName.trim() || hostPin.length !== 4) {
      setError("Enter Game Name, Your Name, and a 4-digit passcode.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: groupName.trim(),
          adminName: hostName.trim(),
          adminAvatar: hostAvatar,
          adminPin: hostPin,
          defaultVenue,
          defaultTime,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not create game.");
        return;
      }
      await onHosted(data.group);
    } catch {
      setError("Network error while creating game.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={embedded ? "flex items-center justify-center py-2" : "min-h-screen flex items-center justify-center p-4 court-grid"}>
      <div className="w-full max-w-md rounded-3xl bg-slate-900/95 border border-slate-800 shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-900 px-6 py-5 border-b border-emerald-500/20 text-center space-y-1.5">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-emerald-500 to-lime-400 flex items-center justify-center text-2xl shadow-lg shadow-emerald-500/20">
            🏸
          </div>
          <h1 className="text-xl font-black text-white">SmashClub Badminton</h1>
          <p className="text-xs text-emerald-200/80">
            Join any club or game with its 6-character ID, or host a new public session
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-2 bg-slate-950/70 border-b border-slate-800">
          <button
            type="button"
            onClick={() => {
              setMode("join");
              setError(null);
            }}
            className={`py-2.5 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 ${
              mode === "join"
                ? "bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20"
                : "text-slate-300 hover:bg-slate-800/70"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Join with ID
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("host");
              setError(null);
            }}
            className={`py-2.5 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 ${
              mode === "host"
                ? "bg-lime-400 text-slate-950 shadow-md shadow-lime-400/20"
                : "text-slate-300 hover:bg-slate-800/70"
            }`}
          >
            <PlusCircle className="w-3.5 h-3.5" />
            Host New Game
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="rounded-2xl bg-rose-500/15 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {mode === "join" ? (
            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Enter 6-Character Game ID
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={joinCode}
                  onChange={(e) =>
                    setJoinCode(e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase())
                  }
                  placeholder="K7M9P2"
                  autoFocus
                  className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-4 py-3.5 text-center text-2xl font-mono font-black tracking-[0.4em] uppercase text-emerald-300 placeholder:text-slate-700 focus:outline-none focus:border-emerald-400 transition"
                />
              </div>
              <button
                type="submit"
                disabled={loading || joinCode.trim().length < 4}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-lime-400 hover:brightness-105 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-40"
              >
                {loading ? "Joining..." : "Join Game"}
                <ArrowRight className="w-4 h-4" />
              </button>
              <p className="text-[11px] text-center text-slate-400">
                Ask your host for the 6-character ID (or tap their WhatsApp invite link directly).
              </p>
            </form>
          ) : (
            <form onSubmit={handleHost} className="space-y-3.5 max-h-[65vh] overflow-y-auto pr-0.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Game / Group Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={32}
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Evening Smashers, Sunday Club, Office Crew"
                  className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Your Name (Host)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    placeholder="e.g. Hemanth"
                    className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Avatar
                  </label>
                  <select
                    value={hostAvatar}
                    onChange={(e) => setHostAvatar(e.target.value)}
                    className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-base text-white"
                  >
                    {AVATARS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Host 4-Digit Passcode (Required)
                </label>
                <input
                  type="password"
                  required
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  value={hostPin}
                  onChange={(e) => setHostPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="Enter 4 digits"
                  className="w-full rounded-2xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm font-mono tracking-[0.4em] text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Default Venue
                </label>
                <AnimatedVenueSelector
                  value={defaultVenue}
                  options={DEFAULT_VENUES}
                  onChange={setDefaultVenue}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Default Time
                </label>
                <AnimatedTimeSelector
                  value={defaultTime}
                  options={DEFAULT_TIMES}
                  onChange={setDefaultTime}
                />
              </div>

              <button
                type="submit"
                disabled={loading || !groupName.trim() || !hostName.trim() || hostPin.length !== 4}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-lime-400 to-emerald-500 hover:brightness-105 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-40"
              >
                <Sparkles className="w-4 h-4" />
                {loading ? "Generating 6-Char ID..." : "Create Game & Generate ID"}
              </button>
            </form>
          )}

          {onOpenMyHub && (
            <button
              type="button"
              onClick={onOpenMyHub}
              className="w-full py-2.5 px-3 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-sky-300 flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <UserCircle2 className="w-4 h-4" />
              Open My Personal Hub, Player ID &amp; Friends →
            </button>
          )}

          {canCancel && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="w-full py-2 text-xs font-semibold text-slate-400 hover:text-white"
            >
              ← Back to current game
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
