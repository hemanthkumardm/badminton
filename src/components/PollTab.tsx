"use client";

import { useState } from "react";
import {
  Bell,
  CalendarPlus,
  Check,
  Clock,
  Copy,
  Feather,
  MapPin,
  MessageCircle,
  Plus,
  Send,
  Sparkles,
  UserPlus,
} from "lucide-react";
import type { DashboardState, PollStatus } from "@/lib/types";
import {
  AnimatedCourtNumberSelector,
  AnimatedToggle,
  AnimatedVenueSelector,
  venueIcon,
} from "./AnimatedControls";

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${suffix}`;
}

interface Props {
  state: DashboardState;
  onRefresh: () => Promise<void>;
  onNeedAuth: () => void;
  onGoToCourt: () => void;
  notify: (msg: string) => void;
}

export function PollTab({
  state,
  onRefresh,
  onNeedAuth,
  onGoToCourt,
  notify,
}: Props) {
  const { group, players, currentPlayer, poll, votes } = state;
  const myVote = currentPlayer
    ? votes.find((v) => v.player_id === currentPlayer.id)
    : undefined;

  const [selectedTime, setSelectedTime] = useState<string>(
    myVote?.preferred_time || poll.target_time
  );
  const [bringingShuttles, setBringingShuttles] = useState<boolean>(
    myVote?.bringing_shuttles || false
  );
  const [note, setNote] = useState<string>(myVote?.note || "");
  const [submitting, setSubmitting] = useState(false);

  const [customSlot, setCustomSlot] = useState("");
  const [guestName, setGuestName] = useState("");
  const [showGuestForm, setShowGuestForm] = useState(false);
  const [showVenuePicker, setShowVenuePicker] = useState(false);
  const [invitedIds, setInvitedIds] = useState<Record<string, boolean>>({});

  const voteByPlayer = new Map(votes.map((v) => [v.player_id, v]));
  const inPlayers = players.filter((p) => voteByPlayer.get(p.id)?.status === "in");
  const maybePlayers = players.filter((p) => voteByPlayer.get(p.id)?.status === "maybe");
  const outPlayers = players.filter((p) => voteByPlayer.get(p.id)?.status === "out");
  const pendingPlayers = players.filter(
    (p) => !p.is_guest && !voteByPlayer.has(p.id)
  );

  // Tally votes per time slot among 'in' and 'maybe'
  const slotCounts = new Map<string, number>();
  for (const slot of poll.time_options) slotCounts.set(slot, 0);
  for (const v of votes) {
    if ((v.status === "in" || v.status === "maybe") && v.preferred_time) {
      slotCounts.set(v.preferred_time, (slotCounts.get(v.preferred_time) || 0) + 1);
    }
  }

  const shuttleBringers = players.filter(
    (p) => voteByPlayer.get(p.id)?.bringing_shuttles
  );

  async function castVote(
    status: PollStatus,
    overrides?: {
      preferredTime?: string;
      bringingShuttles?: boolean;
      note?: string;
    }
  ) {
    if (!currentPlayer) {
      onNeedAuth();
      return;
    }
    const nextTime = overrides?.preferredTime ?? selectedTime ?? poll.target_time;
    const nextShuttles = overrides?.bringingShuttles ?? bringingShuttles;
    const nextNote = overrides?.note ?? note;
    setSubmitting(true);
    try {
      const res = await fetch("/api/poll/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId: currentPlayer.id,
          status,
          preferredTime: nextTime,
          bringingShuttles: nextShuttles,
          note: nextNote,
        }),
      });
      if (!res.ok) {
        const d = await res.json();
        notify(d.error || "Could not save vote");
        return;
      }
      await onRefresh();
      if (overrides?.bringingShuttles !== undefined) {
        notify(
          nextShuttles
            ? "Marked: You're bringing shuttles 🪶"
            : "Removed shuttles tag"
        );
      } else {
        notify(
          status === "in"
            ? `You're IN for ${formatTime12h(nextTime)}!`
            : status === "maybe"
            ? "Marked as Maybe"
            : "Marked as Out today"
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddTimeSlot(e: React.FormEvent) {
    e.preventDefault();
    if (!customSlot) return;
    await fetch("/api/poll/vote", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ addTimeOption: customSlot }),
    });
    setSelectedTime(customSlot);
    setCustomSlot("");
    await onRefresh();
    notify(`Added ${formatTime12h(customSlot)} time slot`);
  }

  async function handleCourtsChange(courts: number) {
    await fetch("/api/poll/vote", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ courtsAvailable: courts }),
    });
    await onRefresh();
  }

  async function handleVenueUpdate(patch: {
    venue?: string;
    addVenueOption?: string;
    courtNumber?: number;
  }) {
    await fetch("/api/poll/vote", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    await onRefresh();
    notify("Updated venue & court details!");
  }

  async function handleAddGuest(e: React.FormEvent) {
    e.preventDefault();
    if (!guestName.trim()) return;
    setSubmitting(true);
    try {
      const regRes = await fetch("/api/players/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: `${guestName.trim()} (Guest)`,
          avatar: "🎟️",
          skillTier: 2,
          isGuest: true,
          setCookie: false,
        }),
      });
      const regData = await regRes.json();
      if (!regRes.ok) {
        notify(regData.error || "Could not add guest");
        return;
      }
      await fetch("/api/poll/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId: regData.player.id,
          status: "in",
          preferredTime: poll.target_time,
        }),
      });
      setGuestName("");
      setShowGuestForm(false);
      await onRefresh();
      notify(`${regData.player.name} added to today's roster!`);
    } finally {
      setSubmitting(false);
    }
  }

  function buildWhatsAppPollText(): string {
    const appUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}/join/${group.invite_code}`
        : "";
    const inNames = inPlayers.map((p) => p.name).join(", ") || "None yet";
    const maybeNames = maybePlayers.map((p) => p.name).join(", ");
    const pendingNames = pendingPlayers.map((p) => p.name).join(", ");

    const lines = [
      `🏸 *${group.name} — Badminton Today @ ${formatTime12h(poll.target_time)}*`,
      `📍 *Venue:* ${poll.venue || group.default_venue} (Court #${poll.court_number || 1})`,
      `✅ *In (${inPlayers.length}):* ${inNames}`,
      maybeNames ? `🤔 *Maybe (${maybePlayers.length}):* ${maybeNames}` : null,
      pendingNames ? `⏳ *Waiting on:* ${pendingNames}` : null,
      shuttleBringers.length > 0
        ? `🪶 Shuttles: ${shuttleBringers.map((p) => p.name).join(", ")}`
        : "🪶 *Need someone to bring shuttles!*",
      inPlayers.length >= 4
        ? `🎉 Ready for Doubles! (${inPlayers.length} players)`
        : `Need ${Math.max(0, 4 - inPlayers.length)} more for Doubles!`,
      `👉 Tap to vote or pick time: ${appUrl}`,
    ];
    return lines.filter(Boolean).join("\n");
  }

  function handleShareWhatsApp() {
    const text = encodeURIComponent(buildWhatsAppPollText());
    window.open(`https://wa.me/?text=${text}`, "_blank");
  }

  async function handleCopyPoll() {
    await navigator.clipboard.writeText(buildWhatsAppPollText());
    notify("Copied WhatsApp poll message!");
  }

  async function handleEnableReminder() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      notify("Browser notifications not supported here — use Add to Calendar (.ics)!");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      notify("Notification permission blocked — try Add to Calendar (.ics)!");
      return;
    }
    const msg = `🏸 ${group.name}: ${inPlayers.length} players confirmed for ${formatTime12h(
      poll.target_time
    )}!`;
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification("Badminton Matchday Reminder", {
          body: msg,
          icon: "/icon.svg",
        });
        notify("Reminder notification enabled & tested!");
        return;
      }
    }
    new Notification("Badminton Matchday Reminder", { body: msg });
    notify("Reminder notification enabled!");
  }

  const headcountStatus =
    inPlayers.length >= 8
      ? "2-Court / Full Rotation Night!"
      : inPlayers.length >= 4
      ? "Doubles Game Ready!"
      : inPlayers.length >= 2
      ? `Singles ready · ${4 - inPlayers.length} more for Doubles`
      : `Need ${4 - inPlayers.length} more for Doubles`;

  return (
    <div className="space-y-4">
      {/* Matchday Hero Card */}
      <div className="rounded-3xl bg-gradient-to-br from-emerald-950/90 via-slate-900 to-slate-900 border border-emerald-500/30 p-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
              <Sparkles className="w-3 h-3" />
              {poll.poll_date} · Daily Roll Call
            </span>
            <h2 className="mt-2 text-xl font-extrabold text-white">
              {inPlayers.length} Playing @ {formatTime12h(poll.target_time)}
            </h2>
            <p className="text-xs text-emerald-200/80 mt-0.5">{headcountStatus}</p>
            <button
              type="button"
              onClick={() => setShowVenuePicker((v) => !v)}
              className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-slate-950/60 hover:bg-slate-950 border border-emerald-500/30 px-2.5 py-1 text-xs font-semibold text-lime-200 transition active:scale-95"
            >
              <span>{venueIcon(poll.venue || group.default_venue)}</span>
              <span>{poll.venue || group.default_venue}</span>
              <span className="text-emerald-400">· Court #{poll.court_number || 1}</span>
              <MapPin className="w-3 h-3 text-emerald-400 ml-0.5" />
            </button>
          </div>
          <div className="text-right shrink-0">
            <div className="text-xs text-slate-400 mb-1">Courts</div>
            <div className="inline-flex rounded-xl bg-slate-950/80 p-1 border border-slate-700/80">
              {[1, 2, 3].map((c) => (
                <button
                  key={c}
                  onClick={() => handleCourtsChange(c)}
                  className={`px-2 py-1 rounded-lg text-xs font-bold transition-all duration-200 active:scale-90 ${
                    poll.courts_available === c
                      ? "bg-emerald-500 text-slate-950 shadow-sm"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {c}C
                </button>
              ))}
            </div>
          </div>
        </div>

        {showVenuePicker && (
          <div className="mt-3 pt-3 border-t border-emerald-500/20 space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              Choose Today&apos;s Venue &amp; Court #
            </div>
            <AnimatedVenueSelector
              value={poll.venue || group.default_venue}
              options={group.venue_options || ["Vision Arena", "Vanasiri", "BBMP", "JP"]}
              onChange={(venue) => handleVenueUpdate({ venue })}
              onAddVenue={(addVenueOption) =>
                handleVenueUpdate({ venue: addVenueOption, addVenueOption })
              }
            />
            <AnimatedCourtNumberSelector
              label="Booked Court"
              value={poll.court_number || 1}
              onChange={(courtNumber) => handleVenueUpdate({ courtNumber })}
            />
          </div>
        )}

        {/* Gear & Quick Action Strip */}
        <div className="mt-4 pt-3.5 border-t border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-300 flex items-center gap-1.5">
            <Feather className="w-3.5 h-3.5 text-lime-400" />
            {shuttleBringers.length > 0 ? (
              <span>
                Shuttles:{" "}
                <strong className="text-lime-300">
                  {shuttleBringers.map((p) => p.name).join(", ")}
                </strong>
              </span>
            ) : (
              <span className="text-amber-300">Nobody marked shuttles yet</span>
            )}
          </div>
          {inPlayers.length >= 2 && (
            <button
              onClick={onGoToCourt}
              className="px-3.5 py-1.5 rounded-xl bg-lime-400 hover:bg-lime-300 text-slate-950 text-xs font-extrabold transition"
            >
              Set Up Match →
            </button>
          )}
        </div>
      </div>

      {/* Your RSVP Card */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">
            {currentPlayer
              ? `${currentPlayer.avatar} ${currentPlayer.name}, are you playing?`
              : "Tap a button to RSVP"}
          </h3>
          {myVote && (
            <span className="text-[11px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-slate-800 text-emerald-300">
              Voted: {myVote.status}
            </span>
          )}
        </div>

        {/* In / Maybe / Out Big Buttons */}
        <div className="grid grid-cols-3 gap-2.5">
          {(
            [
              {
                status: "in" as PollStatus,
                label: "I'm In",
                emoji: "✅",
                active: "bg-emerald-500 text-slate-950 border-emerald-400 shadow-lg shadow-emerald-500/20",
              },
              {
                status: "maybe" as PollStatus,
                label: "Maybe",
                emoji: "🤔",
                active: "bg-amber-400 text-slate-950 border-amber-300",
              },
              {
                status: "out" as PollStatus,
                label: "Out",
                emoji: "❌",
                active: "bg-rose-500 text-white border-rose-400",
              },
            ] as const
          ).map((btn) => {
            const isSelected = myVote?.status === btn.status;
            return (
              <button
                key={btn.status}
                disabled={submitting}
                onClick={() => castVote(btn.status)}
                className={`py-3 px-2 rounded-2xl border font-bold text-sm flex flex-col items-center gap-1 transition active:scale-95 ${
                  isSelected
                    ? btn.active
                    : "bg-slate-800/70 border-slate-700/80 text-slate-200 hover:border-slate-500"
                }`}
              >
                <span className="text-lg">{btn.emoji}</span>
                <span>{btn.label}</span>
              </button>
            );
          })}
        </div>

        {/* Time Slot Voting */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1 font-semibold text-slate-300">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              Preferred Time (Most votes wins)
            </span>
            <span>Winning: {formatTime12h(poll.target_time)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {poll.time_options.map((slot) => {
              const count = slotCounts.get(slot) || 0;
              const isPicked = selectedTime === slot;
              const isWinning = poll.target_time === slot && count > 0;
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => {
                    setSelectedTime(slot);
                    if (myVote?.status === "in" || myVote?.status === "maybe") {
                      castVote(myVote.status, { preferredTime: slot });
                    }
                  }}
                  className={`relative px-2.5 py-2 rounded-xl border text-xs font-semibold transition flex items-center justify-between ${
                    isPicked
                      ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                      : "bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <span>{formatTime12h(slot)}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                      isWinning
                        ? "bg-lime-400 text-slate-950"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleAddTimeSlot} className="flex gap-2 pt-1">
            <input
              type="time"
              value={customSlot}
              onChange={(e) => setCustomSlot(e.target.value)}
              className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={!customSlot}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 disabled:opacity-40 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Time
            </button>
          </form>
        </div>

        {/* Bringing Shuttles + Note */}
        <div className="space-y-2">
          <AnimatedToggle
            checked={bringingShuttles}
            label="🪶 I'm Bringing Shuttles"
            hint="Turn on so the family knows shuttles are covered today"
            onChange={(next) => {
              if (!currentPlayer) {
                onNeedAuth();
                return;
              }
              setBringingShuttles(next);
              castVote(myVote?.status || "in", { bringingShuttles: next });
            }}
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => {
              if (myVote && note !== myVote.note) {
                castVote(myVote.status, { note });
              }
            }}
            placeholder="Quick note (e.g. joining 10m late)"
            className="w-full rounded-2xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 transition"
          />
        </div>
      </div>

      {/* Reminders & WhatsApp Bridge */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-2.5">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Remind & Rally the Family
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={handleShareWhatsApp}
            className="py-2.5 px-3 rounded-2xl bg-[#25D366]/15 hover:bg-[#25D366]/25 border border-[#25D366]/40 text-[#4ade80] text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <MessageCircle className="w-4 h-4" />
            WhatsApp Poll
          </button>
          <button
            onClick={handleCopyPoll}
            className="py-2.5 px-3 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <Copy className="w-4 h-4" />
            Copy Poll Text
          </button>
          <button
            onClick={handleEnableReminder}
            className="py-2.5 px-3 rounded-2xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <Bell className="w-4 h-4" />
            Push Reminder
          </button>
          <a
            href="/api/poll/calendar"
            className="py-2.5 px-3 rounded-2xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
          >
            <CalendarPlus className="w-4 h-4" />
            Calendar Alarm
          </a>
        </div>

        {currentPlayer && state.friends.length > 0 && (
          <div className="pt-2.5 border-t border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold text-slate-400">
              In-App Friend Invites (tap to notify)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {state.friends.map((f) => {
                const alreadyIn = voteByPlayer.get(f.player_id)?.status === "in";
                const sent = Boolean(invitedIds[f.player_id]);
                return (
                  <button
                    key={f.player_id}
                    type="button"
                    disabled={alreadyIn || sent}
                    onClick={async () => {
                      const res = await fetch("/api/invites", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ toPlayerId: f.player_id }),
                      });
                      if (res.ok) {
                        setInvitedIds((p) => ({ ...p, [f.player_id]: true }));
                        notify(`Invited ${f.avatar} ${f.name} to play!`);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                      alreadyIn
                        ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300 opacity-75"
                        : sent
                        ? "bg-sky-500/15 border-sky-500/30 text-sky-200"
                        : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-white"
                    }`}
                  >
                    <span>{f.avatar}</span>
                    <span>{f.name}</span>
                    {alreadyIn ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : sent ? (
                      <span className="text-[10px] text-sky-300">Sent</span>
                    ) : (
                      <Send className="w-3 h-3 text-emerald-400" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Live Roster Breakdown */}
      <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Today&apos;s Roll Call</h3>
          <button
            onClick={() => setShowGuestForm((v) => !v)}
            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
          >
            <UserPlus className="w-3.5 h-3.5" />+ One-Day Guest
          </button>
        </div>

        {showGuestForm && (
          <form onSubmit={handleAddGuest} className="flex gap-2">
            <input
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Guest name (e.g. Rahul)"
              className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={submitting || !guestName.trim()}
              className="px-3.5 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold"
            >
              Add In
            </button>
          </form>
        )}

        <RosterGroup
          title={`✅ Confirmed (${inPlayers.length})`}
          players={inPlayers}
          voteByPlayer={voteByPlayer}
          pillClass="bg-emerald-500/15 border-emerald-500/30 text-emerald-100"
        />
        {maybePlayers.length > 0 && (
          <RosterGroup
            title={`🤔 Maybe (${maybePlayers.length})`}
            players={maybePlayers}
            voteByPlayer={voteByPlayer}
            pillClass="bg-amber-500/15 border-amber-500/30 text-amber-100"
          />
        )}
        {outPlayers.length > 0 && (
          <RosterGroup
            title={`❌ Out (${outPlayers.length})`}
            players={outPlayers}
            voteByPlayer={voteByPlayer}
            pillClass="bg-rose-500/10 border-rose-500/20 text-rose-200/80"
          />
        )}
        {pendingPlayers.length > 0 && (
          <RosterGroup
            title={`⏳ Haven't Voted Yet (${pendingPlayers.length})`}
            players={pendingPlayers}
            voteByPlayer={voteByPlayer}
            pillClass="bg-slate-800/70 border-slate-700 text-slate-300"
          />
        )}
      </div>
    </div>
  );
}

function RosterGroup({
  title,
  players,
  voteByPlayer,
  pillClass,
}: {
  title: string;
  players: DashboardState["players"];
  voteByPlayer: Map<string, DashboardState["votes"][number]>;
  pillClass: string;
}) {
  if (players.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold text-slate-400">{title}</div>
      <div className="flex flex-wrap gap-2">
        {players.map((p) => {
          const v = voteByPlayer.get(p.id);
          return (
            <div
              key={p.id}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs ${pillClass}`}
            >
              <span>{p.avatar}</span>
              <span className="font-semibold">{p.name}</span>
              {v?.preferred_time && (
                <span className="opacity-75 text-[10px]">
                  {formatTime12h(v.preferred_time)}
                </span>
              )}
              {v?.bringing_shuttles && <span title="Bringing shuttles">🪶</span>}
              {v?.note && (
                <span className="text-[10px] opacity-80 italic">· {v.note}</span>
              )}
              {v?.status === "in" && <Check className="w-3 h-3 opacity-80" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
