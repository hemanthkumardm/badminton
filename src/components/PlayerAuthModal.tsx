"use client";

import { useState } from "react";
import { KeyRound, ShieldCheck, UserPlus, Users, X } from "lucide-react";
import type { Group, Player } from "@/lib/types";

const AVATARS = ["⚡", "🔥", "🦁", "🌟", "🦊", "🐼", "🦋", "🦅", "🐯", "🎯", "🏸", "👑"];

interface Props {
  group: Group;
  players: Player[];
  currentPlayer: Player | null;
  canClose: boolean;
  onClose: () => void;
  onSuccess: () => Promise<void>;
  onHosted?: (group: Group) => void;
}

export function PlayerAuthModal({
  group,
  players,
  currentPlayer,
  canClose,
  onClose,
  onSuccess,
  onHosted,
}: Props) {
  const regularPlayers = players.filter((p) => !p.is_guest);
  const [tab, setTab] = useState<"claim" | "register" | "group">(
    regularPlayers.length === 0 ? "register" : "claim"
  );
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [pin, setPin] = useState("");
  const [newName, setNewName] = useState("");
  const [newAvatar, setNewAvatar] = useState("⚡");
  const [newPin, setNewPin] = useState("");
  const [skillTier, setSkillTier] = useState(2);

  // Create or Join group state
  const [groupMode, setGroupMode] = useState<"join" | "create">("join");
  const [joinCode, setJoinCode] = useState("");
  const [groupName, setGroupName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminAvatar, setAdminAvatar] = useState("👑");
  const [adminPin, setAdminPin] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClaim(player: Player, pinValue: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/players/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "claim",
          groupId: group.id,
          playerId: player.id,
          pin: pinValue || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.needsPin) {
          setSelectedPlayer(player);
        }
        setError(data.error || "Could not select player");
        return;
      }
      await onSuccess();
      onClose();
    } catch {
      setError("Network error while signing in.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/players/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          groupId: group.id,
          name: newName.trim(),
          avatar: newAvatar,
          skillTier,
          pin: newPin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Registration failed");
        return;
      }
      await onSuccess();
      onClose();
    } catch {
      setError("Network error while registering.");
    } finally {
      setLoading(false);
    }
  }

  async function handleGroupAction(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          groupMode === "join"
            ? { action: "join_code", inviteCode: joinCode }
            : {
                action: "create",
                name: groupName,
                adminName,
                adminAvatar,
                adminPin,
              }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not switch group");
        return;
      }
      await onSuccess();
      if (groupMode === "create") {
        onHosted?.(data.group);
        onClose();
      } else {
        setTab("claim");
        setSelectedPlayer(null);
      }
    } catch {
      setError("Network error.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              {group.name} · Code {group.invite_code}
            </p>
            <h2 className="text-lg font-bold text-white">
              {currentPlayer ? "Switch or Register Player" : "Welcome! Who's Playing?"}
            </h2>
          </div>
          {canClose && (
            <button
              onClick={onClose}
              className="p-2 rounded-full text-slate-400 hover:text-white hover:bg-slate-800"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-3 gap-1 p-2 bg-slate-950/60 border-b border-slate-800">
          <button
            onClick={() => {
              setTab("claim");
              setError(null);
            }}
            className={`py-2 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              tab === "claim"
                ? "bg-emerald-500 text-slate-950"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Tap Name
          </button>
          <button
            onClick={() => {
              setTab("register");
              setError(null);
            }}
            className={`py-2 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              tab === "register"
                ? "bg-emerald-500 text-slate-950"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            New Player
          </button>
          <button
            onClick={() => {
              setTab("group");
              setError(null);
            }}
            className={`py-2 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              tab === "group"
                ? "bg-emerald-500 text-slate-950"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Family Club
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {tab === "claim" && !selectedPlayer && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                {regularPlayers.length === 0
                  ? "No players registered yet. Add yourself under New Player with a 4-digit passcode!"
                  : "Tap your name and enter your 4-digit passcode. New players start at 0.00 rating."}
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {regularPlayers.map((p) => (
                  <button
                    key={p.id}
                    disabled={loading}
                    onClick={() => {
                      if (p.has_pin) {
                        setSelectedPlayer(p);
                        setPin("");
                        setError(null);
                      } else {
                        handleClaim(p, "");
                      }
                    }}
                    className={`flex items-center gap-2.5 p-3 rounded-2xl border text-left transition active:scale-[0.98] ${
                      currentPlayer?.id === p.id
                        ? "bg-emerald-500/15 border-emerald-400"
                        : "bg-slate-800/70 border-slate-700/80 hover:border-emerald-500/50"
                    }`}
                  >
                    <span className="text-2xl">{p.avatar}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-white truncate flex items-center gap-1">
                        {p.name}
                        {p.has_pin && <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        S {p.singles_rating.toFixed(2)} · D {p.doubles_rating.toFixed(2)}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
              <button
                onClick={() => setTab("register")}
                className="w-full py-2.5 rounded-xl border border-dashed border-slate-700 text-xs font-semibold text-emerald-300 hover:bg-slate-800/60"
              >
                + Not on the list? Register as a new family member
              </button>
            </div>
          )}

          {tab === "claim" && selectedPlayer && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleClaim(selectedPlayer, pin);
              }}
              className="space-y-4"
            >
              <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-800/80 border border-slate-700">
                <span className="text-3xl">{selectedPlayer.avatar}</span>
                <div>
                  <div className="font-bold text-white">{selectedPlayer.name}</div>
                  <div className="text-xs text-amber-300">Protected with a 4-digit PIN</div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Enter 4-Digit PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="••••"
                  autoFocus
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-4 py-3 text-center text-2xl tracking-[0.6em] font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlayer(null);
                    setError(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-sm font-semibold"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading || pin.length !== 4}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-sm font-bold disabled:opacity-50"
                >
                  {loading ? "Checking..." : "Unlock Profile"}
                </button>
              </div>
            </form>
          )}

          {tab === "register" && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Your Name (or Nickname)
                </label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Uncle Raj, Meera"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Pick an Avatar
                </label>
                <div className="grid grid-cols-6 gap-2">
                  {AVATARS.map((av) => (
                    <button
                      type="button"
                      key={av}
                      onClick={() => setNewAvatar(av)}
                      className={`py-2 rounded-xl text-xl border transition ${
                        newAvatar === av
                          ? "bg-emerald-500/20 border-emerald-400 scale-105"
                          : "bg-slate-800/60 border-slate-700/70"
                      }`}
                    >
                      {av}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Comfort Level (All start at 0.00 rating)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { tier: 1, label: "Casual" },
                    { tier: 2, label: "Regular" },
                    { tier: 3, label: "Competitive" },
                  ].map((opt) => (
                    <button
                      type="button"
                      key={opt.tier}
                      onClick={() => setSkillTier(opt.tier)}
                      className={`py-2 rounded-xl text-xs font-semibold border ${
                        skillTier === opt.tier
                          ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                          : "bg-slate-800/60 border-slate-700 text-slate-300"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  4-Digit Passcode (Required)
                </label>
                <input
                  type="password"
                  required
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="Enter 4 digits (e.g. 1234)"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm font-mono tracking-[0.35em] text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !newName.trim() || newPin.length !== 4}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm transition disabled:opacity-50"
              >
                {loading ? "Joining..." : "Register & Join (Start at 0.00)"}
              </button>
            </form>
          )}

          {tab === "group" && (
            <form onSubmit={handleGroupAction} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setGroupMode("join")}
                  className={`py-2 rounded-xl text-xs font-semibold border ${
                    groupMode === "join"
                      ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                      : "bg-slate-800/60 border-slate-700 text-slate-300"
                  }`}
                >
                  Join by Code
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMode("create")}
                  className={`py-2 rounded-xl text-xs font-semibold border ${
                    groupMode === "create"
                      ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                      : "bg-slate-800/60 border-slate-700 text-slate-300"
                  }`}
                >
                  Create New Family Group
                </button>
              </div>

              {groupMode === "join" ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    6-Character Game ID
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={joinCode}
                    onChange={(e) =>
                      setJoinCode(e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase())
                    }
                    placeholder="e.g. K7M9P2"
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm font-mono uppercase tracking-[0.3em] text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Game / Group Name
                    </label>
                    <input
                      type="text"
                      required
                      value={groupName}
                      onChange={(e) => setGroupName(e.target.value)}
                      placeholder="e.g. Weekend Smashers"
                      className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="col-span-2">
                      <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                        Your Name (Host)
                      </label>
                      <input
                        type="text"
                        required
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Your name"
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                        Avatar
                      </label>
                      <select
                        value={adminAvatar}
                        onChange={(e) => setAdminAvatar(e.target.value)}
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-base text-white"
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
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Host 4-Digit Passcode (Required)
                    </label>
                    <input
                      type="password"
                      required
                      inputMode="numeric"
                      minLength={4}
                      maxLength={4}
                      value={adminPin}
                      onChange={(e) => setAdminPin(e.target.value.replace(/\D/g, ""))}
                      placeholder="Enter 4 digits"
                      className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm font-mono tracking-[0.35em] text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={
                  loading ||
                  (groupMode === "create" &&
                    (!groupName.trim() || !adminName.trim() || adminPin.length !== 4))
                }
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm transition disabled:opacity-50"
              >
                {loading
                  ? "Working..."
                  : groupMode === "join"
                  ? "Join with ID"
                  : "Create Game & Generate 6-Char ID"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
