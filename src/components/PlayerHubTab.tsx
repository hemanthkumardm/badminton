"use client";

import { useMemo, useState } from "react";
import {
  Bell,
  Check,
  Copy,
  Download,
  Flame,
  History,
  KeyRound,
  LogOut,
  PlusCircle,
  Send,
  Share2,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  buildPlayerHubAnalytics,
  exportPlayerHistoryCsv,
  type RatingTimelinePoint,
} from "@/lib/player-analytics";
import type {
  FriendSummary,
  Group,
  Match,
  Player,
  PlayerNotification,
  PlayerStats,
} from "@/lib/types";

const AVATARS = ["⚡", "🔥", "🦁", "🌟", "🦊", "🐼", "🦋", "🦅", "🐯", "🎯", "🏸", "👑"];

interface PlayerHubTabProps {
  group: Group | null;
  currentPlayer: Player | null;
  players: Player[];
  matches: Match[];
  leaderboard: PlayerStats[];
  friends: FriendSummary[];
  notifications: PlayerNotification[];
  standaloneSummary?: FriendSummary | null;
  onOpenAuth?: () => void;
  onOpenGameLobby?: () => void;
  onRefresh: () => Promise<void>;
  onSwitchGroupByCode: (inviteCode: string) => Promise<void>;
  showToast: (msg: string) => void;
}

function RatingSparklineChart({
  points,
  accent,
  emptyLabel,
}: {
  points: RatingTimelinePoint[];
  accent: "emerald" | "sky";
  emptyLabel: string;
}) {
  if (points.length === 0) {
    return (
      <div className="h-32 rounded-xl border border-dashed border-slate-800 bg-slate-950/60 flex items-center justify-center text-xs text-slate-500 px-4 text-center">
        {emptyLabel}
      </div>
    );
  }

  const series = [
    {
      matchId: "start",
      label: "Start",
      date: "",
      rating: Math.max(0, points[0].rating - points[0].delta),
      delta: 0,
      won: true,
      scoreLabel: "0-0",
    },
    ...points,
  ];

  const width = 340;
  const height = 128;
  const padX = 16;
  const padY = 18;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const ratings = series.map((p) => p.rating);
  const minR = Math.max(0, Math.floor((Math.min(...ratings) - 0.15) * 10) / 10);
  const maxR = Math.min(5, Math.ceil((Math.max(...ratings) + 0.15) * 10) / 10);
  const span = Math.max(0.4, maxR - minR);

  const coords = series.map((p, i) => {
    const x =
      series.length === 1
        ? padX + plotW / 2
        : padX + (i / (series.length - 1)) * plotW;
    const y = padY + plotH - ((p.rating - minR) / span) * plotH;
    return { x, y, point: p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(
    padY + plotH
  ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padY + plotH).toFixed(1)} Z`;

  const strokeColor = accent === "emerald" ? "#34d399" : "#38bdf8";
  const fillColor =
    accent === "emerald" ? "rgba(16, 185, 129, 0.18)" : "rgba(56, 189, 248, 0.18)";

  return (
    <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3">
      <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
        <span>0.00–5.00 Scale Progression ({points.length} rated matches)</span>
        <span
          className={
            accent === "emerald"
              ? "text-emerald-300 font-semibold"
              : "text-sky-300 font-semibold"
          }
        >
          Latest: {points[points.length - 1].rating.toFixed(2)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-32 overflow-visible"
        role="img"
        aria-label="Player rating trend chart"
      >
        {[0, 0.5, 1].map((frac) => {
          const y = padY + plotH * frac;
          const val = (maxR - span * frac).toFixed(2);
          return (
            <g key={frac}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="rgba(148,163,184,0.14)"
                strokeDasharray="3 3"
              />
              <text x={2} y={y + 3} fontSize="9" fill="rgba(148,163,184,0.65)">
                {val}
              </text>
            </g>
          );
        })}
        <path d={areaPath} fill={fillColor} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.slice(1).map((c) => (
          <circle
            key={c.point.matchId}
            cx={c.x}
            cy={c.y}
            r={4}
            fill={c.point.won ? "#10b981" : "#f59e0b"}
            stroke="#0f172a"
            strokeWidth="1.5"
          />
        ))}
      </svg>
    </div>
  );
}

export function PlayerHubTab({
  group,
  currentPlayer,
  players,
  matches,
  leaderboard,
  friends,
  notifications,
  standaloneSummary,
  onOpenAuth,
  onOpenGameLobby,
  onRefresh,
  onSwitchGroupByCode,
  showToast,
}: PlayerHubTabProps) {
  const [authTab, setAuthTab] = useState<"create" | "signin">("create");
  const [regName, setRegName] = useState("");
  const [regAvatar, setRegAvatar] = useState("⚡");
  const [regSkillTier, setRegSkillTier] = useState(2);
  const [regPin, setRegPin] = useState("");
  const [signInCode, setSignInCode] = useState("");
  const [signInPin, setSignInPin] = useState("");
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [friendCodeInput, setFriendCodeInput] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  const [chartMode, setChartMode] = useState<"doubles" | "singles">("doubles");
  const [detailTab, setDetailTab] = useState<"history" | "partners" | "opponents">(
    "history"
  );
  const [historyFilter, setHistoryFilter] = useState<"all" | "doubles" | "singles">(
    "all"
  );
  const [expandedFriendId, setExpandedFriendId] = useState<string | null>(null);
  const [invitedFriendIds, setInvitedFriendIds] = useState<Record<string, boolean>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const analytics = useMemo(() => {
    if (!currentPlayer || !group) return null;
    return buildPlayerHubAnalytics(currentPlayer.id, matches, players);
  }, [currentPlayer, group, matches, players]);

  const myStats = useMemo(() => {
    if (!currentPlayer) return null;
    const idx = leaderboard.findIndex((s) => s.player.id === currentPlayer.id);
    return idx >= 0 ? { rank: idx + 1, stats: leaderboard[idx] } : null;
  }, [currentPlayer, leaderboard]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => n.status === "unread").length,
    [notifications]
  );

  const friendIdSet = useMemo(
    () => new Set(friends.map((f) => f.player_id)),
    [friends]
  );

  const groupMatesNotFriends = useMemo(() => {
    if (!currentPlayer || !group) return [];
    return players.filter(
      (p) =>
        p.id !== currentPlayer.id &&
        !p.is_guest &&
        Boolean(p.player_code) &&
        !friendIdSet.has(p.id)
    );
  }, [currentPlayer, group, players, friendIdSet]);

  async function handleStandaloneCreate(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthErr(null);
    try {
      const res = await fetch("/api/players/standalone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: regName,
          avatar: regAvatar,
          skillTier: regSkillTier,
          pin: regPin,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setAuthErr(d.error || "Could not create player profile.");
        return;
      }
      await onRefresh();
      showToast(`Welcome ${d.player.avatar} ${d.player.name}! ID: ${d.player.player_code}`);
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleStandaloneSignin(e: React.FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthErr(null);
    try {
      const res = await fetch("/api/players/standalone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "signin",
          playerCode: signInCode,
          pin: signInPin,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setAuthErr(d.error || "Sign in failed.");
        return;
      }
      await onRefresh();
      showToast(`Signed in as ${d.player.avatar} ${d.player.name}!`);
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSignOut() {
    await fetch("/api/players/standalone", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "signout" }),
    });
    await onRefresh();
    showToast("Signed out of player profile.");
  }

  if (!currentPlayer) {
    return (
      <div className="space-y-4">
        <section className="rounded-3xl bg-slate-900/95 border border-slate-800 p-5 space-y-4 shadow-xl">
          <div className="text-center space-y-1.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto text-2xl">
              🪪
            </div>
            <h2 className="text-lg font-bold text-white">Personal Player Dashboard</h2>
            <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
              Access your personal stats, unique 6-character{" "}
              <span className="text-emerald-300 font-semibold">Player ID</span>, friends list, and
              game invites—even before joining any match group!
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-slate-950 border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setAuthTab("create");
                setAuthErr(null);
              }}
              className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                authTab === "create"
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              <PlusCircle className="w-3.5 h-3.5" />
              Create Profile
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab("signin");
                setAuthErr(null);
              }}
              className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                authTab === "signin"
                  ? "bg-sky-400 text-slate-950"
                  : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Sign In with ID
            </button>
          </div>

          {authErr && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
              {authErr}
            </div>
          )}

          {authTab === "create" ? (
            <form onSubmit={handleStandaloneCreate} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Your Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="e.g. Hemanth"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Avatar
                  </label>
                  <select
                    value={regAvatar}
                    onChange={(e) => setRegAvatar(e.target.value)}
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-base text-white"
                  >
                    {AVATARS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    4-Digit Passcode
                  </label>
                  <input
                    type="password"
                    required
                    inputMode="numeric"
                    minLength={4}
                    maxLength={4}
                    value={regPin}
                    onChange={(e) => setRegPin(e.target.value.replace(/\D/g, ""))}
                    placeholder="1234"
                    className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-sm font-mono tracking-[0.35em] text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Skill Level
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { tier: 1, label: "Casual" },
                    { tier: 2, label: "Regular" },
                    { tier: 3, label: "Smash Pro" },
                  ].map((item) => (
                    <button
                      key={item.tier}
                      type="button"
                      onClick={() => setRegSkillTier(item.tier)}
                      className={`py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                        regSkillTier === item.tier
                          ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                          : "bg-slate-950 border-slate-800 text-slate-400"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={authLoading || !regName.trim() || regPin.length !== 4}
                className="w-full py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm transition cursor-pointer"
              >
                {authLoading ? "Creating Profile..." : "Create Profile & Get Player ID"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleStandaloneSignin} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Your 6-Character Player ID
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={signInCode}
                  onChange={(e) =>
                    setSignInCode(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")
                    )
                  }
                  placeholder="K9M4P2"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-center text-lg font-mono font-black tracking-[0.35em] text-sky-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  4-Digit Passcode
                </label>
                <input
                  type="password"
                  required
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  value={signInPin}
                  onChange={(e) => setSignInPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="1234"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-center text-sm font-mono tracking-[0.4em] text-white"
                />
              </div>
              <button
                type="submit"
                disabled={
                  authLoading || signInCode.length !== 6 || signInPin.length !== 4
                }
                className="w-full py-3 rounded-2xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-extrabold text-sm transition cursor-pointer"
              >
                {authLoading ? "Signing In..." : "Unlock My Dashboard"}
              </button>
            </form>
          )}

          {group && onOpenAuth && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="w-full py-2 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
            >
              Or pick an existing player inside {group.name} →
            </button>
          )}
        </section>
      </div>
    );
  }

  const copyPlayerCode = async () => {
    await navigator.clipboard.writeText(currentPlayer.player_code);
    showToast(`Copied Player ID ${currentPlayer.player_code}!`);
  };

  const sharePlayerIdWhatsApp = () => {
    const appUrl = typeof window !== "undefined" ? window.location.origin : "";
    const text = `Add me on SmashClub Badminton!\nPlayer: ${currentPlayer.avatar} ${currentPlayer.name}\nMy Player ID: *${currentPlayer.player_code}*\nDoubles: ${currentPlayer.doubles_rating.toFixed(2)} | Singles: ${currentPlayer.singles_rating.toFixed(2)}\nOpen app: ${appUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };

  const handleDownloadCsv = () => {
    if (!analytics) return;
    const csv = exportPlayerHistoryCsv(currentPlayer, analytics.matchRows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `smashclub-${currentPlayer.name.toLowerCase().replace(/\s+/g, "-")}-${currentPlayer.player_code}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Downloaded your stats CSV!");
  };

  const handleAddFriend = async (codeToAdd?: string) => {
    const cleanCode = (codeToAdd ?? friendCodeInput).trim().toUpperCase();
    if (cleanCode.length !== 6) {
      showToast("Enter a 6-character Player ID (e.g. K9M4P2)");
      return;
    }
    setBusyAction(`add:${cleanCode}`);
    try {
      const res = await fetch("/api/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ friendCode: cleanCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Could not add friend");
        return;
      }
      if (!codeToAdd) setFriendCodeInput("");
      await onRefresh();
      showToast(`Added ${data.friend.avatar} ${data.friend.name} to your friends!`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveFriend = async (friend: FriendSummary) => {
    setBusyAction(`rm:${friend.player_id}`);
    try {
      const res = await fetch(
        `/api/friends?friendPlayerId=${encodeURIComponent(friend.player_id)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        await onRefresh();
        showToast(`Removed ${friend.name}`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleInviteFriend = async (friend: FriendSummary) => {
    if (!group) {
      if (onOpenGameLobby) onOpenGameLobby();
      showToast("Host or join a game first to send a game invite!");
      return;
    }
    setBusyAction(`inv:${friend.player_id}`);
    try {
      const res = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toPlayerId: friend.player_id,
          customNote: inviteNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Could not send invite");
        return;
      }
      setInvitedFriendIds((prev) => ({ ...prev, [friend.player_id]: true }));
      showToast(`Invited ${friend.avatar} ${friend.name} to ${group.name}!`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRespondNotification = async (
    notif: PlayerNotification,
    action: "accept" | "decline" | "read"
  ) => {
    setBusyAction(`ntf:${notif.id}`);
    try {
      const res = await fetch("/api/invites", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationId: notif.id, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Could not update notification");
        return;
      }

      if (action === "accept" && data.inviteCode) {
        if (!group || (data.groupId && data.groupId !== group.id)) {
          showToast(`Joined ${notif.group_name} & voted IN!`);
          await onSwitchGroupByCode(String(data.inviteCode));
          return;
        }
        showToast(`You're IN for ${notif.group_name}!`);
      }
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const wins = group ? myStats?.stats.wins ?? 0 : standaloneSummary?.wins ?? 0;
  const losses = group ? myStats?.stats.losses ?? 0 : standaloneSummary?.losses ?? 0;
  const winRate = group ? myStats?.stats.winRate ?? 0 : standaloneSummary?.win_rate ?? 0;
  const currentStreak = group
    ? myStats?.stats.currentStreak ?? 0
    : standaloneSummary?.current_streak ?? 0;
  const bestStreak = group
    ? myStats?.stats.bestStreak ?? 0
    : standaloneSummary?.best_streak ?? 0;

  const filteredMatches = (analytics?.matchRows ?? []).filter(
    (r) => historyFilter === "all" || r.match.mode === historyFilter
  );

  return (
    <div className="space-y-4">
      {/* Player Identity & Shareable Player ID Card */}
      <section className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30 border border-emerald-500/25 p-4 shadow-lg">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center text-2xl shadow-inner">
              {currentPlayer.avatar}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-white">{currentPlayer.name}</h2>
                {group && myStats ? (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    Rank #{myStats.rank} in {group.name}
                  </span>
                ) : (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    Open Player Profile
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 mt-1 text-xs text-slate-400">
                <span>
                  Doubles{" "}
                  <strong className="text-emerald-300 font-mono">
                    {currentPlayer.doubles_rating.toFixed(2)}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  Singles{" "}
                  <strong className="text-sky-300 font-mono">
                    {currentPlayer.singles_rating.toFixed(2)}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={sharePlayerIdWhatsApp}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition cursor-pointer"
              title="Share your Player ID on WhatsApp"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share ID
            </button>
            {analytics && (
              <button
                onClick={handleDownloadCsv}
                disabled={analytics.matchRows.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-xs font-semibold transition cursor-pointer"
                title="Download CSV match history"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
            )}
            <button
              onClick={handleSignOut}
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-400 hover:text-rose-300 transition cursor-pointer"
              title="Sign out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="mt-3.5 rounded-xl bg-slate-950/75 border border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
              Your Unique Player ID (share with friends)
            </div>
            <div className="text-base font-black tracking-[0.2em] text-emerald-300 font-mono mt-0.5">
              {currentPlayer.player_code || "------"}
            </div>
          </div>
          <button
            onClick={copyPlayerCode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold border border-slate-700 transition cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-emerald-400" />
            Copy ID
          </button>
        </div>

        {!group && onOpenGameLobby && (
          <button
            type="button"
            onClick={onOpenGameLobby}
            className="mt-3 w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 text-slate-950 font-extrabold text-xs transition cursor-pointer"
          >
            Not in a match yet? Join with Game ID or Host New Game →
          </button>
        )}
      </section>

      {/* Notifications Inbox */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 shadow-lg">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Notifications &amp; Invites</h3>
            {unreadCount > 0 && (
              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-500 text-white">
                {unreadCount} new
              </span>
            )}
          </div>
        </div>

        {notifications.length === 0 ? (
          <div className="text-xs text-slate-500 py-3 text-center rounded-xl bg-slate-950/50 border border-slate-800/70">
            No notifications yet. Share your Player ID above so friends can add and invite you!
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
            {notifications.map((n) => {
              const isUnread = n.status === "unread";
              const isInvite = n.type === "game_invite";
              const alreadyFriend = friendIdSet.has(n.from_player_id);
              return (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3 transition ${
                    isUnread
                      ? "bg-amber-500/10 border-amber-500/35"
                      : "bg-slate-950/60 border-slate-800/80 opacity-80"
                  }`}
                >
                  <div className="text-xs font-bold text-white">{n.title}</div>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                    {n.message}
                  </p>
                  <div className="text-[10px] text-slate-500 mt-1">
                    {new Date(n.created_at).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                    {n.status !== "unread" && (
                      <span className="ml-2 uppercase font-semibold text-slate-400">
                        • {n.status}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-2.5">
                    {isInvite && n.status !== "accepted" && (
                      <>
                        <button
                          onClick={() => handleRespondNotification(n, "accept")}
                          disabled={busyAction === `ntf:${n.id}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Join &amp; Vote In
                        </button>
                        {n.status !== "declined" && (
                          <button
                            onClick={() => handleRespondNotification(n, "decline")}
                            disabled={busyAction === `ntf:${n.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Decline
                          </button>
                        )}
                      </>
                    )}

                    {!isInvite && !alreadyFriend && n.from_player_code && (
                      <button
                        onClick={() => handleAddFriend(n.from_player_code)}
                        disabled={busyAction === `add:${n.from_player_code}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 text-sky-300 text-xs font-semibold transition cursor-pointer"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Add {n.from_name} Back ({n.from_player_code})
                      </button>
                    )}

                    {isUnread && (
                      <button
                        onClick={() => handleRespondNotification(n, "read")}
                        className="text-[11px] text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Personal Progress Stats */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 shadow-lg space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">My Progress &amp; Form</h3>
          </div>
          {analytics && (
            <div className="inline-flex rounded-xl bg-slate-950 p-0.5 border border-slate-800">
              <button
                onClick={() => setChartMode("doubles")}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  chartMode === "doubles"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Doubles
              </button>
              <button
                onClick={() => setChartMode("singles")}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  chartMode === "singles"
                    ? "bg-sky-500 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Singles
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">
              {group ? "Club Points" : "Doubles Rating"}
            </div>
            <div className="text-lg font-extrabold text-emerald-300">
              {group
                ? `${myStats?.stats.points ?? 0} pts`
                : currentPlayer.doubles_rating.toFixed(2)}
            </div>
            <div className="text-[10px] text-slate-500">
              {group
                ? `+${myStats?.stats.todayPoints ?? 0} today`
                : `Singles ${currentPlayer.singles_rating.toFixed(2)}`}
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">Win Rate</div>
            <div className="text-lg font-extrabold text-white">{winRate}%</div>
            <div className="text-[10px] text-slate-500">
              {wins}W – {losses}L
            </div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">Streak</div>
            <div className="text-lg font-extrabold text-amber-300 flex items-center gap-1">
              <Flame className="w-4 h-4" />
              {currentStreak}
            </div>
            <div className="text-[10px] text-slate-500">Best: {bestStreak} wins</div>
          </div>
          <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5">
            <div className="text-[10px] text-slate-400 uppercase">
              {analytics ? "Avg Margin" : "Matches"}
            </div>
            <div
              className={`text-lg font-extrabold ${
                analytics
                  ? analytics.avgMargin >= 0
                    ? "text-emerald-300"
                    : "text-rose-300"
                  : "text-sky-300"
              }`}
            >
              {analytics
                ? `${analytics.avgMargin >= 0 ? "+" : ""}${analytics.avgMargin}`
                : standaloneSummary?.matches_played ?? 0}
            </div>
            <div className="text-[10px] text-slate-500">
              {analytics
                ? `${analytics.totalPointsScored}:${analytics.totalPointsConceded} pts`
                : standaloneSummary?.group_name || "All sessions"}
            </div>
          </div>
        </div>

        {analytics && (
          <>
            <RatingSparklineChart
              points={
                chartMode === "doubles"
                  ? analytics.doublesCurve
                  : analytics.singlesCurve
              }
              accent={chartMode === "doubles" ? "emerald" : "sky"}
              emptyLabel={`Play a completed ${chartMode} match to plot your 0.00–5.00 rating progress curve.`}
            />

            {analytics.closestWin && (
              <div className="text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800/80 rounded-xl px-3 py-2">
                🔥 <span className="text-slate-200 font-semibold">Clutch win:</span>{" "}
                {analytics.closestWin}
              </div>
            )}

            {myStats && myStats.stats.badges.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {myStats.stats.badges.map((b) => (
                  <span
                    key={b.id}
                    title={b.detail}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-800/80 border border-slate-700 text-[11px] text-slate-200"
                  >
                    <span>{b.icon}</span>
                    <span>{b.label}</span>
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      {/* Friends & In-App Invites */}
      <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 shadow-lg space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-bold text-white">
              Friends &amp; Progress ({friends.length})
            </h3>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAddFriend();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            maxLength={6}
            value={friendCodeInput}
            onChange={(e) =>
              setFriendCodeInput(
                e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")
              )
            }
            placeholder="Enter Friend's 6-char Player ID"
            className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white font-mono tracking-widest uppercase placeholder:normal-case placeholder:tracking-normal placeholder:font-sans focus:outline-none focus:border-sky-400"
          />
          <button
            type="submit"
            disabled={friendCodeInput.length !== 6 || busyAction !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-bold text-xs transition cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add
          </button>
        </form>

        {group && groupMatesNotFriends.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-400">
              Quick-add players from {group.name}:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {groupMatesNotFriends.slice(0, 8).map((m) => (
                <button
                  key={m.id}
                  onClick={() => handleAddFriend(m.player_code)}
                  disabled={busyAction === `add:${m.player_code}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 transition cursor-pointer"
                >
                  <span>{m.avatar}</span>
                  <span>{m.name}</span>
                  <span className="text-[10px] font-mono text-sky-300">
                    +{m.player_code}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {group && friends.length > 0 && (
          <input
            type="text"
            maxLength={80}
            value={inviteNote}
            onChange={(e) => setInviteNote(e.target.value)}
            placeholder="Optional invite note (e.g. Need 1 more for doubles!)"
            className="w-full rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/50"
          />
        )}

        {friends.length === 0 ? (
          <div className="text-xs text-slate-500 py-3 text-center rounded-xl bg-slate-950/50 border border-slate-800/70">
            No friends added yet. Enter a friend&apos;s 6-character Player ID above to
            compare ratings and invite them in-app!
          </div>
        ) : (
          <div className="space-y-2">
            {friends.map((f) => {
              const isExpanded = expandedFriendId === f.player_id;
              const isInvited = Boolean(invitedFriendIds[f.player_id]);
              return (
                <div
                  key={f.player_id}
                  className="rounded-xl bg-slate-950/75 border border-slate-800 p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedFriendId(isExpanded ? null : f.player_id)
                      }
                      className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <span className="text-xl">{f.avatar}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-white truncate">
                            {f.name}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">
                            {f.player_code}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {f.group_name} • {f.wins}W-{f.losses}L • D{" "}
                          <span className="text-emerald-300 font-semibold">
                            {f.doubles_rating.toFixed(2)}
                          </span>{" "}
                          / S{" "}
                          <span className="text-sky-300 font-semibold">
                            {f.singles_rating.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {group && (
                        <button
                          type="button"
                          onClick={() => handleInviteFriend(f)}
                          disabled={busyAction === `inv:${f.player_id}`}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                            isInvited
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                              : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
                          }`}
                        >
                          {isInvited ? (
                            <>
                              <UserCheck className="w-3.5 h-3.5" />
                              Invited
                            </>
                          ) : (
                            <>
                              <Send className="w-3.5 h-3.5" />
                              Invite
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveFriend(f)}
                        disabled={busyAction === `rm:${f.player_id}`}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                        title="Remove friend"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="pt-2 border-t border-slate-800/80 space-y-2">
                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-lg bg-slate-900 p-2">
                          <div className="text-[10px] text-slate-500">Win Rate</div>
                          <div className="text-xs font-bold text-white">
                            {f.win_rate}% ({f.matches_played}m)
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-900 p-2">
                          <div className="text-[10px] text-slate-500">Streak</div>
                          <div className="text-xs font-bold text-amber-300">
                            🔥 {f.current_streak} (Best {f.best_streak})
                          </div>
                        </div>
                        <div className="rounded-lg bg-slate-900 p-2">
                          <div className="text-[10px] text-slate-500">
                            Doubles / Singles
                          </div>
                          <div className="text-xs font-bold text-emerald-300">
                            {f.doubles_rating.toFixed(2)} / {f.singles_rating.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      {f.recent_matches.length > 0 ? (
                        <div className="space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                            Recent Matches
                          </div>
                          {f.recent_matches.slice(0, 4).map((rm) => (
                            <div
                              key={rm.id}
                              className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-900/90"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`font-bold px-1.5 py-0.5 rounded text-[10px] ${
                                    rm.won
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : "bg-rose-500/15 text-rose-300"
                                  }`}
                                >
                                  {rm.won ? "W" : "L"}
                                </span>
                                <span className="text-slate-300 truncate">
                                  {rm.score_a}-{rm.score_b} vs {rm.opponent_summary}
                                </span>
                              </div>
                              <span
                                className={`font-mono font-semibold ${
                                  rm.rating_delta >= 0
                                    ? "text-emerald-300"
                                    : "text-rose-300"
                                }`}
                              >
                                {rm.rating_delta >= 0 ? "+" : ""}
                                {rm.rating_delta.toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-500 text-center py-1">
                          No completed matches recorded yet for {f.name}.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Match History / Recent Standalone Matches */}
      {analytics ? (
        <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 shadow-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-bold text-white">My Matches &amp; Rivalries</h3>
            </div>
            <div className="inline-flex rounded-xl bg-slate-950 p-0.5 border border-slate-800 text-xs">
              {(
                [
                  { id: "history", label: "Matches" },
                  { id: "partners", label: "Partners" },
                  { id: "opponents", label: "Head-to-Head" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDetailTab(t.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                    detailTab === t.id
                      ? "bg-slate-800 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {detailTab === "history" && (
            <>
              <div className="flex gap-1.5">
                {(["all", "doubles", "singles"] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setHistoryFilter(mode)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize transition cursor-pointer ${
                      historyFilter === mode
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                        : "bg-slate-950 text-slate-400 border border-slate-800"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              {filteredMatches.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  No completed matches in this view yet.
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                  {filteredMatches.slice(0, 20).map((r) => (
                    <div
                      key={r.match.id}
                      className="rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                              r.won
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-rose-500/20 text-rose-300"
                            }`}
                          >
                            {r.won ? "WIN" : "LOSS"} {r.myScore}-{r.oppScore}
                          </span>
                          <span className="text-[11px] uppercase text-slate-500 font-semibold">
                            {r.match.mode} • Ct {r.match.court_number}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {r.match.match_date}
                          </span>
                        </div>
                        <div className="text-xs text-slate-200 mt-1 truncate">
                          {r.partnerNames.length > 0 && (
                            <span className="text-slate-400">
                              with {r.partnerNames.join(", ")}{" "}
                            </span>
                          )}
                          vs {r.opponentNames.join(" & ")}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-xs font-mono font-bold ${
                            r.ratingDelta >= 0 ? "text-emerald-300" : "text-rose-300"
                          }`}
                        >
                          {r.ratingDelta >= 0 ? "+" : ""}
                          {r.ratingDelta.toFixed(2)}
                        </div>
                        {r.ratingAfter !== null && (
                          <div className="text-[10px] text-slate-500 font-mono">
                            → {r.ratingAfter.toFixed(2)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {detailTab === "partners" && (
            <div className="space-y-1.5">
              {analytics.partners.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  Play doubles matches to discover your highest win-rate partners!
                </div>
              ) : (
                analytics.partners.map((p) => (
                  <div
                    key={p.playerId}
                    className="flex items-center justify-between rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-lg">{p.avatar}</span>
                      <div>
                        <div className="font-bold text-white">{p.name}</div>
                        <div className="text-[11px] text-slate-400">
                          {p.wins}W – {p.losses}L ({p.games} games)
                        </div>
                      </div>
                    </div>
                    <span className="font-mono font-bold text-emerald-300">
                      {p.winRate}% Win
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {detailTab === "opponents" && (
            <div className="space-y-1.5">
              {analytics.opponents.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  Complete matches to unlock your head-to-head rivalry record.
                </div>
              ) : (
                analytics.opponents.map((o) => (
                  <div
                    key={o.playerId}
                    className="flex items-center justify-between rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-lg">{o.avatar}</span>
                      <div>
                        <div className="font-bold text-white">{o.name}</div>
                        <div className="text-[11px] text-slate-400">
                          Record: {o.wins}W – {o.losses}L
                        </div>
                      </div>
                    </div>
                    <span
                      className={`font-mono font-bold ${
                        o.winRate >= 50 ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      {o.winRate}%
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      ) : (
        standaloneSummary &&
        standaloneSummary.recent_matches.length > 0 && (
          <section className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 shadow-lg space-y-2.5">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-bold text-white">My Recent Matches</h3>
            </div>
            <div className="space-y-1.5">
              {standaloneSummary.recent_matches.map((rm) => (
                <div
                  key={rm.id}
                  className="flex items-center justify-between text-xs rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-bold px-2 py-0.5 rounded-full text-[10px] ${
                        rm.won
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      {rm.won ? "WIN" : "LOSS"} {rm.score_a}-{rm.score_b}
                    </span>
                    <span className="text-slate-300 truncate">
                      vs {rm.opponent_summary}
                    </span>
                  </div>
                  <span
                    className={`font-mono font-bold ${
                      rm.rating_delta >= 0 ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {rm.rating_delta >= 0 ? "+" : ""}
                    {rm.rating_delta.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )
      )}
    </div>
  );
}
