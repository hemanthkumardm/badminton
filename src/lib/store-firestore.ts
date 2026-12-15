import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getTodayDate, hashPin, mapGroup, newId } from "./db";
import { buildLeaderboardAndDuos } from "./points";
import { generateNextMatches } from "./rotation";
import { checkMatchWinner, computeMatchRewards } from "./rules";
import { StoreException, type BadmintonStore } from "./store-types";
import type {
  Expense,
  Group,
  LedgerEntry,
  Match,
  Player,
  Poll,
  PollVote,
} from "./types";

declare global {
  var __firestoreInitPromise: Promise<void> | undefined;
}

export function isFirebaseConfigured(): boolean {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) return true;
  return Boolean(
    process.env.FIREBASE_PROJECT_ID?.trim() &&
      process.env.FIREBASE_CLIENT_EMAIL?.trim() &&
      process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
}

function getFirebaseApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const decoded = rawJson.startsWith("{")
      ? rawJson
      : Buffer.from(rawJson, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    return initializeApp({ credential: cert(parsed) });
  }

  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID!.trim(),
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL!.trim(),
      privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
    }),
  });
}

async function getDb(): Promise<Firestore> {
  const db = getFirestore(getFirebaseApp());
  if (!globalThis.__firestoreInitPromise) {
    globalThis.__firestoreInitPromise = seedDefaultGroupIfEmpty(db).catch(
      (err) => {
        globalThis.__firestoreInitPromise = undefined;
        throw err;
      }
    );
  }
  await globalThis.__firestoreInitPromise;
  return db;
}

async function seedDefaultGroupIfEmpty(db: Firestore): Promise<void> {
  const snap = await db.collection("groups").limit(1).get();
  if (!snap.empty) return;

  const now = new Date().toISOString();
  const today = getTodayDate();
  const groupId = "grp_family_default";
  const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30"];
  const groupRef = db.collection("groups").doc(groupId);

  await groupRef.set({
    id: groupId,
    name: "Family Smashers",
    invite_code: "FAMILY",
    invite_code_upper: "FAMILY",
    default_time: "18:30",
    time_options: timeOptions,
    default_courts: 1,
    default_target_points: 21,
    win_points: 3,
    close_loss_points: 1,
    close_loss_margin: 3,
    attendance_points: 1,
    upset_bonus: 1,
    rating_k_factor: 0.3,
    created_at: now,
  });

  const seedPlayers = [
    { id: "plr_hemanth", name: "Hemanth", avatar: "⚡", tier: 2, admin: true },
    { id: "plr_dad", name: "Dad", avatar: "🦁", tier: 2, admin: true },
    { id: "plr_mom", name: "Mom", avatar: "🌟", tier: 2, admin: false },
    { id: "plr_priya", name: "Priya", avatar: "🔥", tier: 2, admin: false },
    { id: "plr_arjun", name: "Arjun", avatar: "🦊", tier: 2, admin: false },
    { id: "plr_karthik", name: "Karthik", avatar: "🐼", tier: 1, admin: false },
    { id: "plr_sneha", name: "Sneha", avatar: "🦋", tier: 2, admin: false },
  ];

  const batch = db.batch();
  for (const p of seedPlayers) {
    batch.set(groupRef.collection("players").doc(p.id), {
      id: p.id,
      group_id: groupId,
      name: p.name,
      avatar: p.avatar,
      skill_tier: p.tier,
      singles_rating: 0.0,
      doubles_rating: 0.0,
      pin_hash: null,
      is_admin: p.admin,
      is_guest: false,
      claimed: false,
      created_at: now,
    });
  }

  const pollRef = groupRef.collection("polls").doc(today);
  batch.set(pollRef, {
    id: `poll_${today}`,
    group_id: groupId,
    poll_date: today,
    title: "Today's Family Badminton",
    target_time: "18:30",
    time_options: timeOptions,
    courts_available: 1,
    status: "open",
    reminder_note: "Bring water & extra shuttles!",
    created_at: now,
  });

  const seedVotes = [
    { playerId: "plr_hemanth", status: "in", time: "18:30", shuttles: true },
    { playerId: "plr_dad", status: "in", time: "18:30", shuttles: false },
    { playerId: "plr_priya", status: "in", time: "18:30", shuttles: false },
    { playerId: "plr_arjun", status: "in", time: "19:00", shuttles: false },
    { playerId: "plr_sneha", status: "in", time: "18:30", shuttles: false },
    { playerId: "plr_karthik", status: "maybe", time: "19:00", shuttles: false },
  ];

  for (const v of seedVotes) {
    batch.set(pollRef.collection("votes").doc(v.playerId), {
      id: `vote_${v.playerId}`,
      poll_id: `poll_${today}`,
      player_id: v.playerId,
      status: v.status,
      preferred_time: v.time,
      bringing_shuttles: v.shuttles,
      note: "",
      updated_at: now,
    });
  }

  await batch.commit();
}

function docToGroup(data: Record<string, unknown>): Group {
  return {
    id: String(data.id),
    name: String(data.name),
    invite_code: String(data.invite_code),
    default_time: String(data.default_time || "18:30"),
    time_options: Array.isArray(data.time_options)
      ? (data.time_options as string[])
      : JSON.parse(String(data.time_options || "[]")),
    default_courts: Number(data.default_courts ?? 1),
    default_target_points: Number(data.default_target_points ?? 21),
    win_points: Number(data.win_points ?? 3),
    close_loss_points: Number(data.close_loss_points ?? 1),
    close_loss_margin: Number(data.close_loss_margin ?? 3),
    attendance_points: Number(data.attendance_points ?? 1),
    upset_bonus: Number(data.upset_bonus ?? 1),
    rating_k_factor: Number(data.rating_k_factor ?? 0.3),
    created_at: String(data.created_at),
  };
}

function docToPlayer(data: Record<string, unknown>): Player {
  return {
    id: String(data.id),
    group_id: String(data.group_id),
    name: String(data.name),
    avatar: String(data.avatar || "🏸"),
    skill_tier: Number(data.skill_tier ?? 2),
    singles_rating: Number(data.singles_rating ?? 0),
    doubles_rating: Number(data.doubles_rating ?? 0),
    has_pin: Boolean(data.pin_hash),
    is_admin: Boolean(data.is_admin),
    is_guest: Boolean(data.is_guest),
    claimed: Boolean(data.claimed),
    created_at: String(data.created_at),
  };
}

function docToPoll(data: Record<string, unknown>): Poll {
  return {
    id: String(data.id),
    group_id: String(data.group_id),
    poll_date: String(data.poll_date),
    title: String(data.title),
    target_time: String(data.target_time),
    time_options: Array.isArray(data.time_options)
      ? (data.time_options as string[])
      : [],
    courts_available: Number(data.courts_available ?? 1),
    status: (data.status as Poll["status"]) || "open",
    reminder_note: String(data.reminder_note || ""),
    created_at: String(data.created_at),
  };
}

function docToMatch(data: Record<string, unknown>): Match {
  return {
    id: String(data.id),
    group_id: String(data.group_id),
    match_date: String(data.match_date),
    court_number: Number(data.court_number ?? 1),
    mode: (data.mode as Match["mode"]) || "doubles",
    format_label: (data.format_label as Match["format_label"]) || "Manual",
    target_points: Number(data.target_points ?? 21),
    win_by_two: Boolean(data.win_by_two),
    team_a_ids: (data.team_a_ids as string[]) || [],
    team_b_ids: (data.team_b_ids as string[]) || [],
    score_a: Number(data.score_a ?? 0),
    score_b: Number(data.score_b ?? 0),
    score_history: (data.score_history as ("A" | "B")[]) || [],
    rating_changes: (data.rating_changes as Match["rating_changes"]) || [],
    status: (data.status as Match["status"]) || "live",
    winner: data.winner ? (String(data.winner) as "A" | "B") : null,
    started_at: data.started_at ? String(data.started_at) : null,
    completed_at: data.completed_at ? String(data.completed_at) : null,
    created_at: String(data.created_at),
  };
}

async function ensureTodayPollFs(db: Firestore, group: Group): Promise<Poll> {
  const today = getTodayDate();
  const pollRef = db
    .collection("groups")
    .doc(group.id)
    .collection("polls")
    .doc(today);
  const snap = await pollRef.get();
  if (snap.exists) {
    return docToPoll(snap.data()!);
  }
  const now = new Date().toISOString();
  const poll: Poll = {
    id: `poll_${today}`,
    group_id: group.id,
    poll_date: today,
    title: "Today's Family Badminton",
    target_time: group.default_time,
    time_options: group.time_options,
    courts_available: group.default_courts,
    status: "open",
    reminder_note: "",
    created_at: now,
  };
  await pollRef.set(poll);
  return poll;
}

function makeInviteCode(name: string): string {
  const base = name
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase()
    .slice(0, 4)
    .padEnd(4, "X");
  const suffix = Math.floor(10 + Math.random() * 90);
  return `${base}${suffix}`;
}

export const firestoreStore: BadmintonStore = {
  backendName: "firebase-firestore",

  async getHealth() {
    const db = await getDb();
    const snap = await db.collection("groups").get();
    return { ok: true, mode: "firebase-firestore", groups: snap.size };
  },

  async resolveGroup(groupId?: string | null, inviteCode?: string | null) {
    const db = await getDb();

    if (inviteCode) {
      const upper = inviteCode.trim().toUpperCase();
      const snap = await db
        .collection("groups")
        .where("invite_code_upper", "==", upper)
        .limit(1)
        .get();
      if (snap.empty) return null;
      return docToGroup(snap.docs[0].data());
    }

    if (groupId) {
      const snap = await db.collection("groups").doc(groupId).get();
      if (snap.exists) return docToGroup(snap.data()!);
    }

    const fallback = await db.collection("groups").limit(1).get();
    return fallback.empty ? null : docToGroup(fallback.docs[0].data());
  },

  async getDashboardState({ groupId, playerId, inviteCode }) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, inviteCode);
    if (!group) return null;

    const todayDate = getTodayDate();
    const poll = await ensureTodayPollFs(db, group);
    const groupRef = db.collection("groups").doc(group.id);

    const [playersSnap, votesSnap, matchesSnap, ledgerSnap, expensesSnap, shuttleSnap] =
      await Promise.all([
        groupRef.collection("players").get(),
        groupRef.collection("polls").doc(todayDate).collection("votes").get(),
        groupRef.collection("matches").get(),
        groupRef.collection("points_ledger").get(),
        groupRef.collection("expenses").get(),
        groupRef.collection("shuttle_bringers").get(),
      ]);

    const players = playersSnap.docs
      .map((d) => docToPlayer(d.data()))
      .sort((a, b) => {
        if (a.is_guest !== b.is_guest) return a.is_guest ? 1 : -1;
        return a.created_at.localeCompare(b.created_at);
      });

    const currentPlayer = playerId
      ? players.find((p) => p.id === playerId) || null
      : null;

    const votes = votesSnap.docs
      .map((d) => d.data() as PollVote)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

    const allMatches = matchesSnap.docs
      .map((d) => docToMatch(d.data()))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const ledger = ledgerSnap.docs
      .map((d) => d.data() as LedgerEntry)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const shuttleBringers = new Set<string>(
      shuttleSnap.docs.map((d) => String(d.id))
    );
    for (const v of votes) {
      if (v.bringing_shuttles) shuttleBringers.add(v.player_id);
    }

    const { leaderboard, topDuos } = buildLeaderboardAndDuos({
      players,
      matches: allMatches,
      ledger,
      shuttleBringers,
    });

    const playerMap = new Map(players.map((p) => [p.id, p]));
    const recentLedger = ledger.slice(0, 20).map((l) => {
      const p = playerMap.get(l.player_id);
      return {
        ...l,
        player_name: p?.name ?? "Unknown",
        player_avatar: p?.avatar ?? "🏸",
      };
    });

    const expenses = expensesSnap.docs
      .map((d) => d.data() as Expense)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 30);

    return {
      group,
      players,
      currentPlayer,
      todayDate,
      poll,
      votes,
      matches: allMatches,
      leaderboard,
      topDuos,
      recentLedger,
      expenses,
    };
  },

  async createGroup(input) {
    const db = await getDb();
    const now = new Date().toISOString();
    const groupId = newId("grp");
    let inviteCode = makeInviteCode(input.name);
    while (
      !(
        await db
          .collection("groups")
          .where("invite_code_upper", "==", inviteCode)
          .limit(1)
          .get()
      ).empty
    ) {
      inviteCode = makeInviteCode(input.name);
    }

    const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30"];
    const groupData = {
      id: groupId,
      name: input.name,
      invite_code: inviteCode,
      invite_code_upper: inviteCode,
      default_time: input.defaultTime || "18:30",
      time_options: timeOptions,
      default_courts: input.defaultCourts || 1,
      default_target_points: input.defaultTargetPoints || 21,
      win_points: 3,
      close_loss_points: 1,
      close_loss_margin: 3,
      attendance_points: 1,
      upset_bonus: 1,
      rating_k_factor: 0.3,
      created_at: now,
    };

    const groupRef = db.collection("groups").doc(groupId);
    await groupRef.set(groupData);

    const playerId = newId("plr");
    await groupRef.collection("players").doc(playerId).set({
      id: playerId,
      group_id: groupId,
      name: input.adminName,
      avatar: input.adminAvatar || "⚡",
      skill_tier: 2,
      singles_rating: 0.0,
      doubles_rating: 0.0,
      pin_hash: null,
      is_admin: true,
      is_guest: false,
      claimed: true,
      created_at: now,
    });

    const group = docToGroup(groupData);
    await ensureTodayPollFs(db, group);
    return { group, playerId };
  },

  async updateGroupSettings(groupId, input) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Group not found");

    await db
      .collection("groups")
      .doc(group.id)
      .update({
        name: (input.name || group.name).trim(),
        default_time: input.defaultTime || group.default_time,
        default_courts: Math.max(
          1,
          Math.min(2, Number(input.defaultCourts ?? group.default_courts))
        ),
        default_target_points: [11, 15, 21].includes(
          Number(input.defaultTargetPoints)
        )
          ? Number(input.defaultTargetPoints)
          : group.default_target_points,
        win_points: Math.max(1, Number(input.winPoints ?? group.win_points)),
        close_loss_points: Math.max(
          0,
          Number(input.closeLossPoints ?? group.close_loss_points)
        ),
        attendance_points: Math.max(
          0,
          Number(input.attendancePoints ?? group.attendance_points)
        ),
        upset_bonus: Math.max(0, Number(input.upsetBonus ?? group.upset_bonus)),
        rating_k_factor: Math.max(
          0.1,
          Math.min(0.6, Number(input.ratingKFactor ?? group.rating_k_factor))
        ),
      });
  },

  async claimOrSwitchPlayer({ groupId, playerId, action, pin }) {
    const db = await getDb();
    const ref = db
      .collection("groups")
      .doc(groupId)
      .collection("players")
      .doc(playerId);
    const snap = await ref.get();
    if (!snap.exists) throw new StoreException(404, "Player not found");

    const data = snap.data()!;
    const providedPin = pin ? pin.trim() : "";

    if (data.pin_hash) {
      if (!providedPin || hashPin(providedPin) !== data.pin_hash) {
        throw new StoreException(
          403,
          "Incorrect 4-digit PIN for this player.",
          true
        );
      }
    } else if (action === "claim" && providedPin) {
      if (!/^\d{4}$/.test(providedPin)) {
        throw new StoreException(400, "PIN must be exactly 4 digits.");
      }
      await ref.update({ pin_hash: hashPin(providedPin) });
    }

    await ref.update({ claimed: true });
    const updated = await ref.get();
    return docToPlayer(updated.data()!);
  },

  async createPlayer({ groupId, name, avatar, skillTier, isGuest, pin }) {
    const db = await getDb();
    const playersRef = db
      .collection("groups")
      .doc(groupId)
      .collection("players");
    const existingSnap = await playersRef.get();
    const dup = existingSnap.docs.find(
      (d) => String(d.data().name).toLowerCase() === name.toLowerCase()
    );
    if (dup) {
      throw new StoreException(
        409,
        `"${name}" is already in this family group! Tap their name to claim it.`
      );
    }

    const id = newId("plr");
    const now = new Date().toISOString();
    const playerData = {
      id,
      group_id: groupId,
      name,
      avatar,
      skill_tier: skillTier,
      singles_rating: 0.0,
      doubles_rating: 0.0,
      pin_hash: pin ? hashPin(pin) : null,
      is_admin: false,
      is_guest: isGuest,
      claimed: !isGuest,
      created_at: now,
    };
    await playersRef.doc(id).set(playerData);
    return docToPlayer(playerData);
  },

  async deletePlayer({ groupId, playerId, requesterId }) {
    const db = await getDb();
    const groupRef = db.collection("groups").doc(groupId);
    const targetRef = groupRef.collection("players").doc(playerId);
    const targetSnap = await targetRef.get();
    if (!targetSnap.exists) throw new StoreException(404, "Player not found");

    const target = targetSnap.data()!;
    const reqSnap = requesterId
      ? await groupRef.collection("players").doc(requesterId).get()
      : null;

    if (
      !target.is_guest &&
      requesterId !== playerId &&
      !Boolean(reqSnap?.data()?.is_admin)
    ) {
      throw new StoreException(
        403,
        "Only a group admin can remove another family member."
      );
    }

    const matchesSnap = await groupRef.collection("matches").get();
    const hasPlayed = matchesSnap.docs.some((d) => {
      const m = d.data();
      return (
        (m.team_a_ids as string[])?.includes(playerId) ||
        (m.team_b_ids as string[])?.includes(playerId)
      );
    });
    if (hasPlayed) {
      throw new StoreException(
        409,
        "Cannot delete a player who already has recorded match history."
      );
    }

    await targetRef.delete();
  },

  async castVote({
    groupId,
    playerId,
    cookiePlayerId,
    status,
    preferredTime,
    bringingShuttles,
    note,
  }) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Family group not found");

    const groupRef = db.collection("groups").doc(group.id);
    const playerSnap = await groupRef.collection("players").doc(playerId).get();
    if (!playerSnap.exists) {
      throw new StoreException(404, "Player not found in group");
    }
    if (playerSnap.data()!.pin_hash && cookiePlayerId !== playerId) {
      throw new StoreException(
        403,
        "This player is PIN-protected. Switch to their profile with their PIN first."
      );
    }

    const poll = await ensureTodayPollFs(db, group);
    const pollRef = groupRef.collection("polls").doc(poll.poll_date);
    const voteRef = pollRef.collection("votes").doc(playerId);
    const now = new Date().toISOString();

    const voteData: PollVote = {
      id: `vote_${playerId}`,
      poll_id: poll.id,
      player_id: playerId,
      status,
      preferred_time: preferredTime || poll.target_time,
      bringing_shuttles: bringingShuttles,
      note: note.slice(0, 120),
      updated_at: now,
    };
    await voteRef.set(voteData);

    if (bringingShuttles) {
      await groupRef.collection("shuttle_bringers").doc(playerId).set({
        player_id: playerId,
        updated_at: now,
      });
    }

    const allVotesSnap = await pollRef.collection("votes").get();
    const tally = new Map<string, number>();
    for (const d of allVotesSnap.docs) {
      const v = d.data();
      if (v.status === "in" && v.preferred_time) {
        const slot = String(v.preferred_time);
        tally.set(slot, (tally.get(slot) || 0) + 1);
      }
    }
    const topSlot = Array.from(tally.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topSlot) {
      await pollRef.update({ target_time: topSlot });
    }

    return voteData;
  },

  async updatePoll(groupId, input) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Family group not found");

    const poll = await ensureTodayPollFs(db, group);
    const nextOptions = [...poll.time_options];
    if (input.addTimeOption) {
      const slot = input.addTimeOption.trim();
      if (/^\d{2}:\d{2}$/.test(slot) && !nextOptions.includes(slot)) {
        nextOptions.push(slot);
        nextOptions.sort();
      }
    }

    await db
      .collection("groups")
      .doc(group.id)
      .collection("polls")
      .doc(poll.poll_date)
      .update({
        title: (input.title ?? poll.title).trim(),
        target_time: input.targetTime ?? poll.target_time,
        time_options: nextOptions,
        courts_available: Math.max(
          1,
          Math.min(2, Number(input.courtsAvailable ?? poll.courts_available))
        ),
        status:
          input.status && ["open", "locked", "completed"].includes(input.status)
            ? input.status
            : poll.status,
        reminder_note: (input.reminderNote ?? poll.reminder_note).slice(0, 140),
      });
  },

  async getCalendarInfo(groupId) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) return null;
    const poll = await ensureTodayPollFs(db, group);
    const groupRef = db.collection("groups").doc(group.id);

    const [playersSnap, votesSnap] = await Promise.all([
      groupRef.collection("players").get(),
      groupRef.collection("polls").doc(poll.poll_date).collection("votes").get(),
    ]);
    const playerNames = new Map(
      playersSnap.docs.map((d) => [d.id, String(d.data().name)])
    );
    const inNames = votesSnap.docs
      .filter((d) => d.data().status === "in")
      .map((d) => playerNames.get(d.id))
      .filter((n): n is string => Boolean(n));

    return {
      groupName: group.name,
      pollId: poll.id,
      pollDate: poll.poll_date,
      targetTime: poll.target_time,
      reminderNote: poll.reminder_note,
      inNames,
    };
  },

  async createGeneratedMatches({
    groupId,
    presentPlayerIds,
    courtsAvailable,
    format,
    targetPoints,
    winByTwo,
    startImmediately,
  }) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Family group not found");

    const today = getTodayDate();
    const groupRef = db.collection("groups").doc(group.id);
    const [playersSnap, matchesSnap] = await Promise.all([
      groupRef.collection("players").get(),
      groupRef.collection("matches").get(),
    ]);

    const players = playersSnap.docs.map((d) => docToPlayer(d.data()));
    const presentPlayers = players.filter((p) => presentPlayerIds.includes(p.id));
    const todayMatches = matchesSnap.docs
      .map((d) => docToMatch(d.data()))
      .filter((m) => m.match_date === today);

    const busyIds = new Set<string>();
    const busyCourts = new Set<number>();
    for (const m of todayMatches) {
      if (m.status === "live") {
        busyCourts.add(m.court_number);
        m.team_a_ids.forEach((id) => busyIds.add(id));
        m.team_b_ids.forEach((id) => busyIds.add(id));
      }
    }

    const plan = generateNextMatches({
      presentPlayers,
      todayMatches,
      courtsAvailable: Math.max(
        1,
        Math.min(2, Number(courtsAvailable ?? group.default_courts))
      ),
      format,
      busyPlayerIds: busyIds,
    });

    const pts = [11, 15, 21].includes(Number(targetPoints))
      ? Number(targetPoints)
      : group.default_target_points;
    const now = new Date().toISOString();
    const createdMatches: Match[] = [];

    for (const c of plan.courts) {
      if (busyCourts.has(c.courtNumber)) continue;
      const id = newId("m");
      const status: Match["status"] = startImmediately ? "live" : "queued";
      const match: Match = {
        id,
        group_id: group.id,
        match_date: today,
        court_number: c.courtNumber,
        mode: c.mode,
        format_label: format,
        target_points: pts,
        win_by_two: winByTwo,
        team_a_ids: c.teamAIds,
        team_b_ids: c.teamBIds,
        score_a: 0,
        score_b: 0,
        score_history: [],
        rating_changes: [],
        status,
        winner: null,
        started_at: status === "live" ? now : null,
        completed_at: null,
        created_at: now,
      };
      await groupRef.collection("matches").doc(id).set(match);
      createdMatches.push(match);
    }

    if (createdMatches.length === 0) {
      throw new StoreException(
        400,
        "All selected courts already have a live match or not enough idle players are on the bench."
      );
    }

    return { matches: createdMatches, benchPlayerIds: plan.benchPlayerIds };
  },

  async createManualMatch({
    groupId,
    teamAIds,
    teamBIds,
    courtNumber,
    targetPoints,
    winByTwo,
  }) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Family group not found");

    const id = newId("m");
    const now = new Date().toISOString();
    const today = getTodayDate();
    const pts = [11, 15, 21].includes(Number(targetPoints))
      ? Number(targetPoints)
      : group.default_target_points;

    const match: Match = {
      id,
      group_id: group.id,
      match_date: today,
      court_number: Math.max(1, Math.min(2, courtNumber)),
      mode: teamAIds.length === 1 ? "singles" : "doubles",
      format_label: "Manual",
      target_points: pts,
      win_by_two: winByTwo,
      team_a_ids: teamAIds,
      team_b_ids: teamBIds,
      score_a: 0,
      score_b: 0,
      score_history: [],
      rating_changes: [],
      status: "live",
      winner: null,
      started_at: now,
      completed_at: null,
      created_at: now,
    };

    await db
      .collection("groups")
      .doc(group.id)
      .collection("matches")
      .doc(id)
      .set(match);
    return match;
  },

  async scoreMatch({ groupId, matchId, action, scoreA: setA, scoreB: setB }) {
    const db = await getDb();
    const groupRef = db.collection("groups").doc(groupId);
    const matchRef = groupRef.collection("matches").doc(matchId);

    if (action === "delete") {
      const snap = await matchRef.get();
      if (!snap.exists) throw new StoreException(404, "Match not found");
      if (snap.data()!.status === "completed") {
        throw new StoreException(
          400,
          "Completed matches are locked in the rating history."
        );
      }
      await matchRef.delete();
      return { deleted: true };
    }

    if (action === "start") {
      const now = new Date().toISOString();
      const snap = await matchRef.get();
      if (!snap.exists) throw new StoreException(404, "Match not found");
      await matchRef.update({
        status: "live",
        started_at: snap.data()!.started_at || now,
      });
      return { match: docToMatch((await matchRef.get()).data()!) };
    }

    const updatedMatch = await db.runTransaction(async (tx) => {
      const [groupSnap, matchSnap] = await Promise.all([
        tx.get(groupRef),
        tx.get(matchRef),
      ]);
      if (!groupSnap.exists) throw new StoreException(404, "Family group not found");
      if (!matchSnap.exists) throw new StoreException(404, "Match not found");

      const group = docToGroup(groupSnap.data()!);
      const match = docToMatch(matchSnap.data()!);
      if (match.status === "completed") {
        throw new StoreException(400, "Match is already completed.");
      }

      let scoreA = match.score_a;
      let scoreB = match.score_b;
      const history = [...match.score_history];

      if (action === "point_a") {
        scoreA += 1;
        history.push("A");
      } else if (action === "point_b") {
        scoreB += 1;
        history.push("B");
      } else if (action === "undo") {
        const last = history.pop();
        if (last === "A" && scoreA > 0) scoreA -= 1;
        if (last === "B" && scoreB > 0) scoreB -= 1;
      } else if (action === "set_final") {
        scoreA = Math.max(0, Number(setA ?? scoreA));
        scoreB = Math.max(0, Number(setB ?? scoreB));
      } else {
        throw new StoreException(400, "Unknown score action");
      }

      const winner = checkMatchWinner(
        scoreA,
        scoreB,
        match.target_points,
        match.win_by_two
      );
      if (action === "set_final" && !winner) {
        throw new StoreException(
          400,
          `Score (${scoreA}-${scoreB}) has not reached the agreed target of ${match.target_points}. Unfinished games cannot affect ratings.`
        );
      }

      const now = new Date().toISOString();
      const nextStatus: Match["status"] = winner ? "completed" : "live";
      const completedAt = winner ? now : null;
      const nextMatch: Match = {
        ...match,
        score_a: scoreA,
        score_b: scoreB,
        score_history: history,
        status: nextStatus,
        winner,
        started_at: match.started_at || now,
        completed_at: completedAt,
      };

      if (nextStatus === "completed" && winner) {
        const allParticipantIds = [
          ...match.team_a_ids,
          ...match.team_b_ids,
        ];
        const playerSnaps = await Promise.all(
          allParticipantIds.map((pid) =>
            tx.get(groupRef.collection("players").doc(pid))
          )
        );
        const attendanceSnaps = await Promise.all(
          allParticipantIds.map((pid) =>
            tx.get(
              groupRef
                .collection("attendance")
                .doc(`${match.match_date}_${pid}`)
            )
          )
        );

        const playersMap = new Map<string, Player>();
        for (const s of playerSnaps) {
          if (s.exists) {
            const p = docToPlayer(s.data()!);
            playersMap.set(p.id, p);
          }
        }
        const attendedTodayIds = new Set<string>();
        attendanceSnaps.forEach((s, idx) => {
          if (s.exists) attendedTodayIds.add(allParticipantIds[idx]);
        });

        const rewards = computeMatchRewards({
          group,
          match: nextMatch,
          playersMap,
          attendedTodayIds,
          nowIso: now,
        });

        nextMatch.rating_changes = rewards.ratingChanges;

        for (const item of rewards.ledgerItems) {
          const ledId = newId("led");
          tx.set(groupRef.collection("points_ledger").doc(ledId), {
            id: ledId,
            ...item,
          });
          if (item.reason === "attendance") {
            tx.set(
              groupRef
                .collection("attendance")
                .doc(`${match.match_date}_${item.player_id}`),
              { player_id: item.player_id, date: match.match_date }
            );
          }
        }

        const field =
          match.mode === "singles" ? "singles_rating" : "doubles_rating";
        for (const rc of rewards.ratingChanges) {
          tx.update(groupRef.collection("players").doc(rc.playerId), {
            [field]: rc.after,
          });
        }
      }

      tx.update(matchRef, {
        score_a: nextMatch.score_a,
        score_b: nextMatch.score_b,
        score_history: nextMatch.score_history,
        rating_changes: nextMatch.rating_changes,
        status: nextMatch.status,
        winner: nextMatch.winner,
        started_at: nextMatch.started_at,
        completed_at: nextMatch.completed_at,
      });

      return nextMatch;
    });

    return { match: updatedMatch };
  },

  async createExpense({ groupId, title, amount, paidByPlayerId, splitPlayerIds }) {
    const db = await getDb();
    const id = newId("exp");
    const now = new Date().toISOString();
    const expense: Expense = {
      id,
      group_id: groupId,
      expense_date: getTodayDate(),
      title,
      amount: Math.round(amount * 100) / 100,
      paid_by_player_id: paidByPlayerId,
      split_player_ids: splitPlayerIds,
      created_at: now,
    };
    await db
      .collection("groups")
      .doc(groupId)
      .collection("expenses")
      .doc(id)
      .set(expense);
    return expense;
  },

  async deleteExpense(groupId, expenseId) {
    const db = await getDb();
    await db
      .collection("groups")
      .doc(groupId)
      .collection("expenses")
      .doc(expenseId)
      .delete();
  },
};

// Keep unused mapGroup referenced cleanly if needed by shared helpers
void mapGroup;
