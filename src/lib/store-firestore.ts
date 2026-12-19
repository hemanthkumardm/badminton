import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import {
  computeAutoTieUpdates,
  computeUpdatedPaymentState,
  reconcileEqualMutualOffsets,
} from "./balances";
import { DEFAULT_VENUE_OPTIONS, generateSixCharCode, getTodayDate, hashPin, mapGroup, newId, normalizeExpense, STATIC_GROUP_ID, STATIC_GROUP_NAME, STATIC_INVITE_CODE } from "./db";
import { buildFriendRecentMatches } from "./player-analytics";
import { buildLeaderboardAndDuos } from "./points";
import { generateNextMatches } from "./rotation";
import { checkMatchWinner, computeMatchRewards, getScoreTeamLockError, recomputeAllMatchRewards } from "./rules";
import { StoreException, type BadmintonStore } from "./store-types";
import type {
  Expense,
  FriendSummary,
  Group,
  LedgerEntry,
  Match,
  Player,
  PlayerNotification,
  Poll,
  PollVote,
  Settlement,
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
  return getFirestore(getFirebaseApp());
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
    default_venue: String(data.default_venue || "Vision Arena"),
    venue_options: Array.isArray(data.venue_options)
      ? (data.venue_options as string[])
      : DEFAULT_VENUE_OPTIONS,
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
    player_code: String(data.player_code || ""),
    name: String(data.name),
    avatar: String(data.avatar || "🏸"),
    upi_id: String(data.upi_id || ""),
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

function formatReadableTime(hhmm: string): string {
  const parts = hhmm.split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? 0);
  if (Number.isNaN(h)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

async function generateUniquePlayerCodeFs(db: Firestore): Promise<string> {
  let code = generateSixCharCode();
  for (let i = 0; i < 8; i++) {
    const snap = await db.collection("player_directory").doc(code).get();
    if (!snap.exists) return code;
    code = generateSixCharCode();
  }
  return code;
}

function buildDirectoryEntry(
  player: Player,
  groupName: string,
  matches: Match[],
  allGroupPlayers: Player[],
  stats?: {
    matchesPlayed: number;
    wins: number;
    losses: number;
    winRate: number;
    currentStreak: number;
    bestStreak: number;
  }
) {
  return {
    player_id: player.id,
    player_code: player.player_code,
    group_id: player.group_id,
    group_name: groupName,
    name: player.name,
    avatar: player.avatar,
    singles_rating: player.singles_rating,
    doubles_rating: player.doubles_rating,
    matches_played: stats?.matchesPlayed ?? 0,
    wins: stats?.wins ?? 0,
    losses: stats?.losses ?? 0,
    win_rate: stats?.winRate ?? 0,
    current_streak: stats?.currentStreak ?? 0,
    best_streak: stats?.bestStreak ?? 0,
    recent_matches: buildFriendRecentMatches(player.id, matches, allGroupPlayers),
    updated_at: new Date().toISOString(),
  };
}

async function upsertPlayerDirectoryFs(
  db: Firestore,
  entry: ReturnType<typeof buildDirectoryEntry>
): Promise<void> {
  if (!entry.player_code) return;
  await db.collection("player_directory").doc(entry.player_code).set(entry);
}

async function fetchFriendsAndNotifsFs(
  db: Firestore,
  playerId: string
): Promise<{ friends: FriendSummary[]; notifications: PlayerNotification[] }> {
  const [friendsSnap, inboxSnap] = await Promise.all([
    db
      .collection("player_connections")
      .doc(playerId)
      .collection("friends")
      .get(),
    db
      .collection("player_inbox")
      .doc(playerId)
      .collection("notifications")
      .get(),
  ]);

  const notifications = inboxSnap.docs
    .map((d) => d.data() as PlayerNotification)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 30);

  const friendMeta = friendsSnap.docs.map((d) => ({
    friend_player_id: String(d.data().friend_player_id),
    friend_player_code: String(d.data().friend_player_code),
    added_at: String(d.data().added_at || ""),
  }));

  let friends: FriendSummary[] = [];
  if (friendMeta.length > 0) {
    const dirRefs = friendMeta
      .filter((f) => f.friend_player_code)
      .map((f) => db.collection("player_directory").doc(f.friend_player_code));
    if (dirRefs.length > 0) {
      const dirSnaps = await db.getAll(...dirRefs);
      const dirByCode = new Map<string, Record<string, unknown>>();
      for (const snap of dirSnaps) {
        if (snap.exists) dirByCode.set(snap.id, snap.data()!);
      }
      friends = friendMeta
        .map((meta) => {
          const d = dirByCode.get(meta.friend_player_code);
          if (!d) return null;
          return {
            player_id: String(d.player_id),
            player_code: String(d.player_code),
            group_id: String(d.group_id),
            group_name: String(d.group_name),
            name: String(d.name),
            avatar: String(d.avatar || "🏸"),
            singles_rating: Number(d.singles_rating ?? 0),
            doubles_rating: Number(d.doubles_rating ?? 0),
            matches_played: Number(d.matches_played ?? 0),
            wins: Number(d.wins ?? 0),
            losses: Number(d.losses ?? 0),
            win_rate: Number(d.win_rate ?? 0),
            current_streak: Number(d.current_streak ?? 0),
            best_streak: Number(d.best_streak ?? 0),
            added_at: meta.added_at,
            recent_matches: Array.isArray(d.recent_matches)
              ? (d.recent_matches as FriendSummary["recent_matches"])
              : [],
          } satisfies FriendSummary;
        })
        .filter((f): f is FriendSummary => f !== null);
    }
  }

  return { friends, notifications };
}

async function syncStandaloneAccountFs(
  db: Firestore,
  account: {
    id: string;
    player_code: string;
    name: string;
    avatar: string;
    skill_tier: number;
    singles_rating: number;
    doubles_rating: number;
    pin_hash: string | null;
    home_group_id?: string;
    created_at: string;
  }
): Promise<void> {
  if (!account.pin_hash || !account.player_code) return;
  await db
    .collection("standalone_players")
    .doc(account.id)
    .set(
      {
        id: account.id,
        player_code: account.player_code,
        name: account.name,
        avatar: account.avatar,
        skill_tier: account.skill_tier,
        singles_rating: account.singles_rating,
        doubles_rating: account.doubles_rating,
        pin_hash: account.pin_hash,
        home_group_id: account.home_group_id || "",
        created_at: account.created_at,
      },
      { merge: true }
    );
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
    venue: String(data.venue || "Vision Arena"),
    court_number: Number(data.court_number ?? 1),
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
    title: "Today's Badminton Session",
    target_time: group.default_time,
    time_options: group.time_options,
    venue: group.default_venue,
    court_number: 1,
    courts_available: group.default_courts,
    status: "open",
    reminder_note: "",
    created_at: now,
  };
  await pollRef.set(poll);
  return poll;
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
      return snap.exists ? docToGroup(snap.data()!) : null;
    }

    return null;
  },

  async ensureStaticGroup() {
    const db = await getDb();
    const fixedRef = db.collection("groups").doc(STATIC_GROUP_ID);
    const fixedSnap = await fixedRef.get();
    if (fixedSnap.exists) return docToGroup(fixedSnap.data()!);

    const allSnap = await db.collection("groups").get();
    const existing = allSnap.docs
      .map((d) => d.data())
      .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))[0];
    if (existing) {
      await db.collection("groups").doc(String(existing.id)).update({ name: STATIC_GROUP_NAME });
      return docToGroup({ ...existing, name: STATIC_GROUP_NAME });
    }

    const now = new Date().toISOString();
    const groupData = {
      id: STATIC_GROUP_ID,
      name: STATIC_GROUP_NAME,
      invite_code: STATIC_INVITE_CODE,
      invite_code_upper: STATIC_INVITE_CODE,
      default_time: "18:30",
      time_options: ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30", "21:00"],
      default_venue: "Vision Arena",
      venue_options: DEFAULT_VENUE_OPTIONS,
      default_courts: 1,
      default_target_points: 21,
      win_points: 3,
      close_loss_points: 1,
      close_loss_margin: 3,
      attendance_points: 1,
      upset_bonus: 1,
      rating_k_factor: 0.3,
      created_at: now,
    };
    await fixedRef.set(groupData);
    return docToGroup(groupData);
  },

  async getDashboardState({ groupId, playerId, inviteCode }) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, inviteCode);
    if (!group) return null;

    const todayDate = getTodayDate();
    const poll = await ensureTodayPollFs(db, group);
    const groupRef = db.collection("groups").doc(group.id);

    const [playersSnap, votesSnap, matchesSnap, ledgerSnap, expensesSnap, shuttleSnap, settlementsSnap] =
      await Promise.all([
        groupRef.collection("players").get(),
        groupRef.collection("polls").doc(todayDate).collection("votes").get(),
        groupRef.collection("matches").get(),
        groupRef.collection("points_ledger").get(),
        groupRef.collection("expenses").get(),
        groupRef.collection("shuttle_bringers").get(),
        groupRef.collection("settlements").get(),
      ]);

    const rawPlayers = playersSnap.docs
      .map((d) => docToPlayer(d.data()))
      .sort((a, b) => {
        if (a.is_guest !== b.is_guest) return a.is_guest ? 1 : -1;
        return a.created_at.localeCompare(b.created_at);
      });

    const playersNeedingCode = rawPlayers.filter((p) => !p.player_code);
    for (const p of playersNeedingCode) {
      const code = await generateUniquePlayerCodeFs(db);
      p.player_code = code;
      await groupRef.collection("players").doc(p.id).update({ player_code: code });
    }
    const players = rawPlayers;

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

    if (playersNeedingCode.length > 0) {
      const statMap = new Map(leaderboard.map((s) => [s.player.id, s]));
      await Promise.all(
        playersNeedingCode.map((p) =>
          upsertPlayerDirectoryFs(
            db,
            buildDirectoryEntry(p, group.name, allMatches, players, statMap.get(p.id))
          )
        )
      );
    }

    const playerMap = new Map(players.map((p) => [p.id, p]));
    const recentLedger = ledger.slice(0, 20).map((l) => {
      const p = playerMap.get(l.player_id);
      return {
        ...l,
        player_name: p?.name ?? "Unknown",
        player_avatar: p?.avatar ?? "🏸",
      };
    });

    const rawExpenses = expensesSnap.docs
      .map((d) => normalizeExpense(d.data() as Expense & Record<string, unknown>))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    const { expenses, updated: autoWaivedExpenses } = reconcileEqualMutualOffsets(
      rawExpenses,
      new Date().toISOString()
    );
    if (autoWaivedExpenses.length > 0) {
      await Promise.all(
        autoWaivedExpenses.map((exp) =>
          groupRef.collection("expenses").doc(exp.id).update({
            paid_player_ids: exp.paid_player_ids,
            paid_details: exp.paid_details,
          })
        )
      );
    }

    const settlements = settlementsSnap.docs
      .map((d) => d.data() as Settlement)
      .sort((a, b) => b.settled_at.localeCompare(a.settled_at));

    let friends: FriendSummary[] = [];
    let notifications: PlayerNotification[] = [];
    if (currentPlayer) {
      const social = await fetchFriendsAndNotifsFs(db, currentPlayer.id);
      friends = social.friends;
      notifications = social.notifications;
    }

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
      settlements,
      friends,
      notifications,
    };
  },

  async createGroup(input) {
    const db = await getDb();
    const now = new Date().toISOString();
    const groupId = newId("grp");
    let inviteCode = generateSixCharCode();
    while (
      !(
        await db
          .collection("groups")
          .where("invite_code_upper", "==", inviteCode)
          .limit(1)
          .get()
      ).empty
    ) {
      inviteCode = generateSixCharCode();
    }

    const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30", "21:00"];
    const chosenVenue = (input.defaultVenue || "Vision Arena").trim().slice(0, 40);
    const venueOptions = DEFAULT_VENUE_OPTIONS.includes(chosenVenue)
      ? DEFAULT_VENUE_OPTIONS
      : [chosenVenue, ...DEFAULT_VENUE_OPTIONS];
    const groupData = {
      id: groupId,
      name: input.name,
      invite_code: inviteCode,
      invite_code_upper: inviteCode,
      default_time: input.defaultTime || "18:30",
      time_options: timeOptions,
      default_venue: chosenVenue,
      venue_options: venueOptions,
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

    const playerId = input.existingPlayerId || newId("plr");
    let existingStandalone: Record<string, unknown> | null = null;
    if (input.existingPlayerId) {
      const sSnap = await db.collection("standalone_players").doc(playerId).get();
      if (sSnap.exists) existingStandalone = sSnap.data()!;
    }
    const playerCode = existingStandalone?.player_code
      ? String(existingStandalone.player_code)
      : await generateUniquePlayerCodeFs(db);
    const adminPlayerRaw = {
      id: playerId,
      group_id: groupId,
      player_code: playerCode,
      name: input.adminName,
      avatar: input.adminAvatar || "⚡",
      skill_tier: existingStandalone ? Number(existingStandalone.skill_tier ?? 2) : 2,
      singles_rating: existingStandalone ? Number(existingStandalone.singles_rating ?? 0) : 0.0,
      doubles_rating: existingStandalone ? Number(existingStandalone.doubles_rating ?? 0) : 0.0,
      pin_hash: hashPin(input.adminPin),
      is_admin: true,
      is_guest: false,
      claimed: true,
      created_at: existingStandalone ? String(existingStandalone.created_at || now) : now,
    };
    await groupRef.collection("players").doc(playerId).set(adminPlayerRaw);
    const adminPlayer = docToPlayer(adminPlayerRaw);
    await Promise.all([
      upsertPlayerDirectoryFs(
        db,
        buildDirectoryEntry(adminPlayer, groupData.name, [], [adminPlayer])
      ),
      syncStandaloneAccountFs(db, {
        ...adminPlayerRaw,
        home_group_id: groupId,
      }),
    ]);

    const group = docToGroup(groupData);
    await ensureTodayPollFs(db, group);
    return { group, playerId };
  },

  async updateGroupSettings(groupId, input) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Group not found");

    const nextVenues = [...group.venue_options];
    if (input.addVenueOption) {
      const v = input.addVenueOption.trim().slice(0, 40);
      if (v && !nextVenues.includes(v)) nextVenues.push(v);
    }
    const chosenVenue = (input.defaultVenue || group.default_venue).trim().slice(0, 40);
    if (chosenVenue && !nextVenues.includes(chosenVenue)) {
      nextVenues.push(chosenVenue);
    }

    await db
      .collection("groups")
      .doc(group.id)
      .update({
        name: (input.name || group.name).trim(),
        default_time: input.defaultTime || group.default_time,
        default_venue: chosenVenue || "Vision Arena",
        venue_options: nextVenues,
        default_courts: Math.max(
          1,
          Math.min(6, Number(input.defaultCourts ?? group.default_courts))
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

  async setPlayerPin({ groupId, playerId, currentPin, newPin }) {
    const db = await getDb();
    const ref = db
      .collection("groups")
      .doc(groupId)
      .collection("players")
      .doc(playerId);
    const snap = await ref.get();
    if (!snap.exists) throw new StoreException(404, "Player not found");

    const data = snap.data()!;
    const cleanNew = newPin.trim();
    if (!/^\d{4}$/.test(cleanNew)) {
      throw new StoreException(400, "Passcode must be exactly 4 digits.");
    }
    if (data.pin_hash) {
      const provided = currentPin ? currentPin.trim() : "";
      if (!provided || hashPin(provided) !== data.pin_hash) {
        throw new StoreException(403, "Current 4-digit passcode is incorrect.");
      }
    }
    await ref.update({ pin_hash: hashPin(cleanNew), claimed: true });
    return docToPlayer((await ref.get()).data()!);
  },

  async hasLiveMatch(groupId) {
    const db = await getDb();
    const snap = await db
      .collection("groups")
      .doc(groupId)
      .collection("matches")
      .where("status", "==", "live")
      .limit(1)
      .get();
    return !snap.empty;
  },

  async createPlayer({ groupId, name, avatar, skillTier, isGuest, pin }) {
    const db = await getDb();
    const playersRef = db
      .collection("groups")
      .doc(groupId)
      .collection("players");
    const cleanName = name.trim();
    const existingSnap = await playersRef.get();
    const dup = existingSnap.docs.find(
      (d) => String(d.data().name).trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (dup) {
      throw new StoreException(
        409,
        `"${name}" is already in this group! Tap their name to claim it.`
      );
    }

    const id = newId("plr");
    const now = new Date().toISOString();
    const playerCode = await generateUniquePlayerCodeFs(db);
    const playerData = {
      id,
      group_id: groupId,
      player_code: playerCode,
      name: cleanName,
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
    const createdPlayer = docToPlayer(playerData);
    const groupSnap = await db.collection("groups").doc(groupId).get();
    const gName = groupSnap.exists ? String(groupSnap.data()!.name) : "SmashClub";
    await Promise.all([
      upsertPlayerDirectoryFs(
        db,
        buildDirectoryEntry(createdPlayer, gName, [], [createdPlayer])
      ),
      syncStandaloneAccountFs(db, {
        ...playerData,
        home_group_id: groupId,
      }),
    ]);
    return createdPlayer;
  },

  async deletePlayer({ groupId, playerId, requesterId }) {
    const db = await getDb();
    const groupRef = db.collection("groups").doc(groupId);
    const targetRef = groupRef.collection("players").doc(playerId);
    const targetSnap = await targetRef.get();
    if (!targetSnap.exists) throw new StoreException(404, "Player not found");

    const target = targetSnap.data()!;
    const [reqSnap, allPlayersSnap] = await Promise.all([
      requesterId ? groupRef.collection("players").doc(requesterId).get() : Promise.resolve(null),
      groupRef.collection("players").get(),
    ]);
    const groupHasAdmin = allPlayersSnap.docs.some((d) => Boolean(d.data().is_admin));

    if (
      groupHasAdmin &&
      !target.is_guest &&
      requesterId !== playerId &&
      !Boolean(reqSnap?.data()?.is_admin)
    ) {
      throw new StoreException(
        403,
        "Only a group admin can remove another member."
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
    if (!group) throw new StoreException(404, "Club / group not found");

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
    if (!group) throw new StoreException(404, "Club / group not found");

    const poll = await ensureTodayPollFs(db, group);
    const nextOptions = [...poll.time_options];
    if (input.addTimeOption) {
      const slot = input.addTimeOption.trim();
      if (/^\d{2}:\d{2}$/.test(slot) && !nextOptions.includes(slot)) {
        nextOptions.push(slot);
        nextOptions.sort();
      }
    }

    if (input.addVenueOption) {
      const v = input.addVenueOption.trim().slice(0, 40);
      if (v && !group.venue_options.includes(v)) {
        await db
          .collection("groups")
          .doc(group.id)
          .update({ venue_options: [...group.venue_options, v] });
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
        venue: (input.venue ?? poll.venue).trim().slice(0, 40) || group.default_venue,
        court_number: Math.max(
          1,
          Math.min(12, Number(input.courtNumber ?? poll.court_number))
        ),
        courts_available: Math.max(
          1,
          Math.min(6, Number(input.courtsAvailable ?? poll.courts_available))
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
      venue: poll.venue,
      courtNumber: poll.court_number,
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
    if (!group) throw new StoreException(404, "Club / group not found");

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
    matchDate,
  }) {
    const db = await getDb();
    const group = await this.resolveGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");
    const isSingles = teamAIds.length === 1 && teamBIds.length === 1;
    const isDoubles = teamAIds.length === 2 && teamBIds.length === 2;
    if (!isSingles && !isDoubles) {
      throw new StoreException(
        400,
        "Pick 1 player each for Singles or 2 players each for Doubles."
      );
    }

    const id = newId("m");
    const now = new Date().toISOString();
    const date =
      matchDate && /^\d{4}-\d{2}-\d{2}$/.test(matchDate)
        ? matchDate
        : getTodayDate();
    const pts = Number(targetPoints) > 0 ? Number(targetPoints) : group.default_target_points;

    const match: Match = {
      id,
      group_id: group.id,
      match_date: date,
      court_number: Math.max(1, Math.min(12, courtNumber)),
      mode: isSingles ? "singles" : "doubles",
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

  async recordDoublesResult({
    groupId,
    teamAIds,
    teamBIds,
    scoreA,
    scoreB,
    matchDate,
  }) {
    if (scoreA === scoreB) {
      throw new StoreException(400, "Enter a winner — scores cannot be tied.");
    }
    const isSingles = teamAIds.length === 1 && teamBIds.length === 1;
    const isDoubles = teamAIds.length === 2 && teamBIds.length === 2;
    if (!isSingles && !isDoubles) {
      throw new StoreException(
        400,
        "Pick 1 player each for Singles or 2 players each for Doubles."
      );
    }
    const unique = new Set([...teamAIds, ...teamBIds]);
    if (unique.size !== teamAIds.length + teamBIds.length) {
      throw new StoreException(400, "Players on Red and Blue must all be different.");
    }
    const target = Math.max(Number(scoreA), Number(scoreB), 1);
    const match = await this.createManualMatch({
      groupId,
      teamAIds,
      teamBIds,
      courtNumber: 1,
      targetPoints: target,
      winByTwo: false,
      matchDate,
    });
    const result = await this.scoreMatch({
      groupId,
      matchId: match.id,
      action: "set_final",
      scoreA: Number(scoreA),
      scoreB: Number(scoreB),
    });
    if (!result.match) throw new StoreException(500, "Could not save the result.");
    return result.match;
  },

  async deleteMatch(groupId, matchId) {
    const db = await getDb();
    const groupRef = db.collection("groups").doc(groupId);
    const matchRef = groupRef.collection("matches").doc(matchId);
    const matchSnap = await matchRef.get();
    if (!matchSnap.exists) throw new StoreException(404, "Match not found");

    const wasCompleted = matchSnap.data()!.status === "completed";
    await matchRef.delete();

    if (!wasCompleted) {
      return { deleted: true };
    }

    const [groupSnap, playersSnap, matchesSnap, ledgerSnap, attendanceSnap] =
      await Promise.all([
        groupRef.get(),
        groupRef.collection("players").get(),
        groupRef.collection("matches").get(),
        groupRef.collection("points_ledger").get(),
        groupRef.collection("attendance").get(),
      ]);

    const group = groupSnap.exists ? docToGroup(groupSnap.data()!) : null;
    if (!group) return { deleted: true };

    const players = playersSnap.docs.map((d) => docToPlayer(d.data()));
    const matches = matchesSnap.docs.map((d) => docToMatch(d.data()));
    const rebuilt = recomputeAllMatchRewards({ group, matches, players });

    const ops: Promise<unknown>[] = [];
    for (const d of ledgerSnap.docs) ops.push(d.ref.delete());
    for (const d of attendanceSnap.docs) ops.push(d.ref.delete());
    await Promise.all(ops);

    const writeOps: Promise<unknown>[] = [];
    const newLedgerEntries: LedgerEntry[] = [];
    for (const item of rebuilt.ledgerItems) {
      const ledId = newId("led");
      const entry: LedgerEntry = { id: ledId, ...item };
      newLedgerEntries.push(entry);
      writeOps.push(groupRef.collection("points_ledger").doc(ledId).set(entry));
    }
    for (const att of rebuilt.attendancePairs) {
      writeOps.push(
        groupRef
          .collection("attendance")
          .doc(`${att.date}_${att.playerId}`)
          .set({ player_id: att.playerId, date: att.date })
      );
    }
    for (const mu of rebuilt.matchRatingUpdates) {
      writeOps.push(
        groupRef
          .collection("matches")
          .doc(mu.matchId)
          .update({ rating_changes: mu.ratingChanges })
      );
    }
    for (const p of rebuilt.players) {
      writeOps.push(
        groupRef.collection("players").doc(p.id).update({
          singles_rating: p.singles_rating,
          doubles_rating: p.doubles_rating,
        })
      );
      writeOps.push(
        db.collection("standalone_players").doc(p.id).set(
          {
            singles_rating: p.singles_rating,
            doubles_rating: p.doubles_rating,
          },
          { merge: true }
        )
      );
    }
    await Promise.all(writeOps);

    const { leaderboard } = buildLeaderboardAndDuos({
      players: rebuilt.players,
      matches,
      ledger: newLedgerEntries,
      shuttleBringers: new Set(),
    });
    const statMap = new Map(leaderboard.map((s) => [s.player.id, s]));
    await Promise.all(
      rebuilt.players
        .filter((p) => p.player_code)
        .map((p) =>
          upsertPlayerDirectoryFs(
            db,
            buildDirectoryEntry(p, group.name, matches, rebuilt.players, statMap.get(p.id))
          )
        )
    );

    return { deleted: true };
  },

  async scoreMatch({ groupId, matchId, action, scoreA: setA, scoreB: setB, autoNext, actorPlayerId, sharedMode }) {
    const db = await getDb();
    const groupRef = db.collection("groups").doc(groupId);
    const matchRef = groupRef.collection("matches").doc(matchId);

    if (action === "delete") {
      return this.deleteMatch(groupId, matchId);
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

    const { updatedMatch, nextMatch } = await db.runTransaction(async (tx) => {
      const [groupSnap, matchSnap] = await Promise.all([
        tx.get(groupRef),
        tx.get(matchRef),
      ]);
      if (!groupSnap.exists) throw new StoreException(404, "Club / group not found");
      if (!matchSnap.exists) throw new StoreException(404, "Match not found");

      const group = docToGroup(groupSnap.data()!);
      const match = docToMatch(matchSnap.data()!);
      if (match.status === "completed") {
        throw new StoreException(400, "Match is already completed.");
      }
      const lockError = getScoreTeamLockError(match, action, actorPlayerId, Boolean(sharedMode));
      if (lockError) throw new StoreException(403, lockError);

      let scoreA = match.score_a;
      let scoreB = match.score_b;
      const history = [...match.score_history];

      if (action === "point_a") {
        scoreA += 1;
        history.push("A");
      } else if (action === "point_b") {
        scoreB += 1;
        history.push("B");
      } else if (action === "sub_a") {
        if (scoreA > 0) scoreA -= 1;
        const idx = history.lastIndexOf("A");
        if (idx >= 0) history.splice(idx, 1);
      } else if (action === "sub_b") {
        if (scoreB > 0) scoreB -= 1;
        const idx = history.lastIndexOf("B");
        if (idx >= 0) history.splice(idx, 1);
      } else if (action === "undo") {
        const last = history.pop();
        if (last === "A" && scoreA > 0) scoreA -= 1;
        if (last === "B" && scoreB > 0) scoreB -= 1;
      } else if (action === "reset") {
        scoreA = 0;
        scoreB = 0;
        history.length = 0;
      } else if (action === "set_final" || action === "finish_now") {
        scoreA = Math.max(0, Number(setA ?? scoreA));
        scoreB = Math.max(0, Number(setB ?? scoreB));
      } else {
        throw new StoreException(400, "Unknown score action");
      }

      if (action === "finish_now" && scoreA === scoreB) {
        throw new StoreException(400, "Enter a winner — scores cannot be tied.");
      }

      const winner: "A" | "B" | null =
        action === "finish_now"
          ? scoreA > scoreB
            ? "A"
            : "B"
          : checkMatchWinner(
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
      const effectiveTarget =
        action === "finish_now"
          ? Math.max(scoreA, scoreB, 1)
          : match.target_points;
      const nextMatch: Match = {
        ...match,
        target_points: effectiveTarget,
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
        target_points: nextMatch.target_points,
        score_a: nextMatch.score_a,
        score_b: nextMatch.score_b,
        score_history: nextMatch.score_history,
        rating_changes: nextMatch.rating_changes,
        status: nextMatch.status,
        winner: nextMatch.winner,
        started_at: nextMatch.started_at,
        completed_at: nextMatch.completed_at,
      });

      let createdNextMatch: Match | undefined;
      if (
        autoNext &&
        nextStatus === "completed" &&
        winner &&
        (action === "point_a" || action === "point_b" || action === "finish_now")
      ) {
        const nextId = newId("m");
        const nextNow = new Date(Date.now() + 1).toISOString();
        createdNextMatch = {
          id: nextId,
          group_id: group.id,
          match_date: getTodayDate(),
          court_number: match.court_number,
          mode: match.mode,
          format_label: match.format_label,
          target_points: match.target_points,
          win_by_two: match.win_by_two,
          team_a_ids: match.team_a_ids,
          team_b_ids: match.team_b_ids,
          score_a: 0,
          score_b: 0,
          score_history: [],
          rating_changes: [],
          status: "live",
          winner: null,
          started_at: nextNow,
          completed_at: null,
          created_at: nextNow,
        };
        tx.set(groupRef.collection("matches").doc(nextId), createdNextMatch);
      }

      return { updatedMatch: nextMatch, nextMatch: createdNextMatch };
    });

    if (updatedMatch.status === "completed") {
      // Refresh player_directory snapshots for match participants so friends see updated stats
      const [gSnap, pSnap, mSnap, lSnap] = await Promise.all([
        groupRef.get(),
        groupRef.collection("players").get(),
        groupRef.collection("matches").get(),
        groupRef.collection("points_ledger").get(),
      ]);
      const gName = gSnap.exists ? String(gSnap.data()!.name) : "SmashClub";
      const allPlayers = pSnap.docs.map((d) => docToPlayer(d.data()));
      const allMatches = mSnap.docs.map((d) => docToMatch(d.data()));
      const ledger = lSnap.docs.map((d) => d.data() as LedgerEntry);
      const { leaderboard } = buildLeaderboardAndDuos({
        players: allPlayers,
        matches: allMatches,
        ledger,
        shuttleBringers: new Set(),
      });
      const statMap = new Map(leaderboard.map((s) => [s.player.id, s]));
      const participantSet = new Set([
        ...updatedMatch.team_a_ids,
        ...updatedMatch.team_b_ids,
      ]);
      await Promise.all(
        allPlayers
          .filter((p) => participantSet.has(p.id) && p.player_code)
          .flatMap((p) => [
            upsertPlayerDirectoryFs(
              db,
              buildDirectoryEntry(p, gName, allMatches, allPlayers, statMap.get(p.id))
            ),
            db
              .collection("standalone_players")
              .doc(p.id)
              .set(
                {
                  singles_rating: p.singles_rating,
                  doubles_rating: p.doubles_rating,
                },
                { merge: true }
              ),
          ])
      );
    }

    return { match: updatedMatch, nextMatch };
  },

  async createExpense({ groupId, title, amount, paidByPlayerId, splitPlayerIds, expenseDate }) {
    const db = await getDb();
    const id = newId("exp");
    const now = new Date().toISOString();
    const resolvedDate =
      expenseDate && /^\d{4}-\d{2}-\d{2}$/.test(expenseDate)
        ? expenseDate
        : getTodayDate();
    const groupRef = db.collection("groups").doc(groupId);
    const existingSnap = await groupRef.collection("expenses").get();
    const existingExpenses = existingSnap.docs.map((d) =>
      normalizeExpense(d.data() as Expense & Record<string, unknown>)
    );

    const rawExpense: Expense = {
      id,
      group_id: groupId,
      expense_date: resolvedDate,
      title,
      amount: Math.round(amount * 100) / 100,
      paid_by_player_id: paidByPlayerId,
      split_player_ids: splitPlayerIds,
      paid_player_ids: [paidByPlayerId],
      paid_details: {},
      created_at: now,
    };

    const { updatedNewExpense, matchedExistingUpdates } = computeAutoTieUpdates(
      rawExpense,
      existingExpenses,
      now
    );

    await Promise.all([
      groupRef.collection("expenses").doc(id).set(updatedNewExpense),
      ...matchedExistingUpdates.map((u) =>
        groupRef.collection("expenses").doc(u.expense.id).update({
          paid_player_ids: u.paidIds,
          paid_details: u.paidDetails,
        })
      ),
    ]);

    return updatedNewExpense;
  },

  async updateExpensePayments({ groupId, expenseId, paidPlayerIds, method, actorPlayerId }) {
    const db = await getDb();
    const ref = db
      .collection("groups")
      .doc(groupId)
      .collection("expenses")
      .doc(expenseId);
    const snap = await ref.get();
    if (!snap.exists) throw new StoreException(404, "Split not found");
    const current = normalizeExpense(snap.data() as Expense & Record<string, unknown>);
    if (actorPlayerId) {
      const prevSet = new Set(current.paid_player_ids);
      const nextSet = new Set([current.paid_by_player_id, ...paidPlayerIds]);
      for (const id of current.split_player_ids) {
        if (id === current.paid_by_player_id || id === actorPlayerId) continue;
        if (prevSet.has(id) !== nextSet.has(id)) {
          throw new StoreException(
            403,
            "You can only update your own payment from My Profile."
          );
        }
      }
    }
    const { paidIds, paidDetails } = computeUpdatedPaymentState(
      current,
      paidPlayerIds,
      method === "Offset" ? "Offset" : "UPI"
    );
    await ref.update({ paid_player_ids: paidIds, paid_details: paidDetails });
    return { ...current, paid_player_ids: paidIds, paid_details: paidDetails };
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

  async createSettlement({ groupId, fromPlayerId, toPlayerId, amount, syncOnly }) {
    if (!fromPlayerId || !toPlayerId || fromPlayerId === toPlayerId) {
      throw new StoreException(400, "Pick two different players.");
    }
    if (!syncOnly && (!Number.isFinite(amount) || amount <= 0)) {
      throw new StoreException(400, "Amount must be positive.");
    }
    const db = await getDb();
    const groupRef = db.collection("groups").doc(groupId);
    const playersRef = groupRef.collection("players");
    const [fromSnap, toSnap, expensesSnap] = await Promise.all([
      playersRef.doc(fromPlayerId).get(),
      playersRef.doc(toPlayerId).get(),
      groupRef.collection("expenses").get(),
    ]);
    if (!fromSnap.exists || !toSnap.exists) {
      throw new StoreException(404, "Player not found.");
    }

    const chosenMethod = "UPI" as const;
    const settledAt = new Date().toISOString();
    let coveredAnyExpense = false;
    const updates: Promise<unknown>[] = [];

    for (const expDoc of expensesSnap.docs) {
      const exp = normalizeExpense(expDoc.data() as Expense & Record<string, unknown>);
      const fromOwesTo =
        exp.paid_by_player_id === toPlayerId &&
        exp.split_player_ids.includes(fromPlayerId) &&
        !exp.paid_player_ids.includes(fromPlayerId);
      const toOwesFrom =
        exp.paid_by_player_id === fromPlayerId &&
        exp.split_player_ids.includes(toPlayerId) &&
        !exp.paid_player_ids.includes(toPlayerId);

      if (fromOwesTo || toOwesFrom) {
        coveredAnyExpense = true;
        const addIds = [...exp.paid_player_ids];
        if (fromOwesTo) addIds.push(fromPlayerId);
        if (toOwesFrom) addIds.push(toPlayerId);
        const { paidIds, paidDetails } = computeUpdatedPaymentState(
          exp,
          addIds,
          chosenMethod,
          settledAt
        );
        updates.push(
          expDoc.ref.update({
            paid_player_ids: paidIds,
            paid_details: paidDetails,
          })
        );
      }
    }

    const id = newId("set");
    const settlement: Settlement = {
      id,
      group_id: groupId,
      from_player_id: fromPlayerId,
      to_player_id: toPlayerId,
      amount: Math.round(Math.max(0, amount) * 100) / 100,
      method: chosenMethod,
      covers_expenses: coveredAnyExpense || Boolean(syncOnly),
      settled_at: settledAt,
    };
    if (!syncOnly) {
      updates.push(groupRef.collection("settlements").doc(id).set(settlement));
    }
    await Promise.all(updates);
    return settlement;
  },

  async updatePlayerUpi({ groupId, playerId, upiId }) {
    const db = await getDb();
    const ref = db.collection("groups").doc(groupId).collection("players").doc(playerId);
    const snap = await ref.get();
    if (!snap.exists) throw new StoreException(404, "Player not found.");
    const clean = upiId.trim().slice(0, 64);
    await ref.update({ upi_id: clean });
    return docToPlayer((await ref.get()).data()!);
  },

  async addFriend({ ownerGroupId, ownerPlayerId, friendCode }) {
    const db = await getDb();
    const code = friendCode.trim().toUpperCase();
    if (!code || code.length !== 6) {
      throw new StoreException(400, "Enter a valid 6-character Player ID.");
    }

    const dirSnap = await db.collection("player_directory").doc(code).get();
    if (!dirSnap.exists) {
      throw new StoreException(
        404,
        `No player found with Player ID "${code}". Ask them to create a profile on SmashClub first.`
      );
    }

    let owner: Player | null = null;
    let ownerGroup: Group | null = null;
    if (ownerGroupId) {
      const [ownerGroupSnap, ownerPlayerSnap] = await Promise.all([
        db.collection("groups").doc(ownerGroupId).get(),
        db
          .collection("groups")
          .doc(ownerGroupId)
          .collection("players")
          .doc(ownerPlayerId)
          .get(),
      ]);
      if (ownerGroupSnap.exists && ownerPlayerSnap.exists) {
        owner = docToPlayer(ownerPlayerSnap.data()!);
        ownerGroup = docToGroup(ownerGroupSnap.data()!);
      }
    }

    if (!owner) {
      const sSnap = await db.collection("standalone_players").doc(ownerPlayerId).get();
      if (sSnap.exists) {
        const s = sSnap.data()!;
        owner = docToPlayer({ ...s, group_id: String(s.home_group_id || "") });
      }
    }

    if (!owner) {
      throw new StoreException(404, "Sign in with your player profile first.");
    }

    const d = dirSnap.data()!;
    const targetPlayerId = String(d.player_id);
    if (targetPlayerId === owner.id || code === owner.player_code) {
      throw new StoreException(400, "That is your own Player ID!");
    }

    const now = new Date().toISOString();
    const connRef = db
      .collection("player_connections")
      .doc(owner.id)
      .collection("friends")
      .doc(targetPlayerId);
    const existingConn = await connRef.get();

    await connRef.set({
      friend_player_id: targetPlayerId,
      friend_player_code: code,
      added_at: existingConn.exists ? String(existingConn.data()!.added_at || now) : now,
    });

    if (!existingConn.exists) {
      const notifId = newId("ntf");
      const notif: PlayerNotification = {
        id: notifId,
        to_player_id: targetPlayerId,
        from_player_id: owner.id,
        from_player_code: owner.player_code,
        from_name: owner.name,
        from_avatar: owner.avatar,
        group_id: ownerGroup?.id || "",
        group_name: ownerGroup?.name || "SmashClub Player",
        invite_code: ownerGroup?.invite_code || "",
        type: "friend_added",
        title: `${owner.avatar} ${owner.name} added you as a friend`,
        message: `You can now view each other's ratings and send invites! Their Player ID is ${owner.player_code}.`,
        status: "unread",
        created_at: now,
      };
      await db
        .collection("player_inbox")
        .doc(targetPlayerId)
        .collection("notifications")
        .doc(notifId)
        .set(notif);
    }

    return {
      player_id: targetPlayerId,
      player_code: String(d.player_code),
      group_id: String(d.group_id),
      group_name: String(d.group_name),
      name: String(d.name),
      avatar: String(d.avatar || "🏸"),
      singles_rating: Number(d.singles_rating ?? 0),
      doubles_rating: Number(d.doubles_rating ?? 0),
      matches_played: Number(d.matches_played ?? 0),
      wins: Number(d.wins ?? 0),
      losses: Number(d.losses ?? 0),
      win_rate: Number(d.win_rate ?? 0),
      current_streak: Number(d.current_streak ?? 0),
      best_streak: Number(d.best_streak ?? 0),
      added_at: now,
      recent_matches: Array.isArray(d.recent_matches)
        ? (d.recent_matches as FriendSummary["recent_matches"])
        : [],
    };
  },

  async removeFriend({ ownerPlayerId, friendPlayerId }) {
    const db = await getDb();
    await db
      .collection("player_connections")
      .doc(ownerPlayerId)
      .collection("friends")
      .doc(friendPlayerId)
      .delete();
  },

  async sendGameInvite({ fromGroupId, fromPlayerId, toPlayerId, customNote }) {
    const db = await getDb();
    const [groupSnap, senderSnap] = await Promise.all([
      db.collection("groups").doc(fromGroupId).get(),
      db
        .collection("groups")
        .doc(fromGroupId)
        .collection("players")
        .doc(fromPlayerId)
        .get(),
    ]);
    if (!groupSnap.exists || !senderSnap.exists) {
      throw new StoreException(404, "Sign in with your player profile to send invites.");
    }
    const group = docToGroup(groupSnap.data()!);
    const sender = docToPlayer(senderSnap.data()!);
    const poll = await ensureTodayPollFs(db, group);
    const now = new Date().toISOString();
    const timeStr = formatReadableTime(poll.target_time);
    const defaultMsg = `Join "${group.name}" today at ${poll.venue} (Court ${poll.court_number}, ${timeStr}) — Game ID: ${group.invite_code}`;
    const message = customNote?.trim() ? `${customNote.trim()} • ${defaultMsg}` : defaultMsg;

    const notifId = newId("ntf");
    const notif: PlayerNotification = {
      id: notifId,
      to_player_id: toPlayerId,
      from_player_id: sender.id,
      from_player_code: sender.player_code,
      from_name: sender.name,
      from_avatar: sender.avatar,
      group_id: group.id,
      group_name: group.name,
      invite_code: group.invite_code,
      type: "game_invite",
      title: `${sender.avatar} ${sender.name} invited you to play!`,
      message,
      status: "unread",
      created_at: now,
    };

    await db
      .collection("player_inbox")
      .doc(toPlayerId)
      .collection("notifications")
      .doc(notifId)
      .set(notif);

    return notif;
  },

  async respondNotification({ playerId, currentGroupId, notificationId, action }) {
    const db = await getDb();
    const notifRef = db
      .collection("player_inbox")
      .doc(playerId)
      .collection("notifications")
      .doc(notificationId);
    const notifSnap = await notifRef.get();
    if (!notifSnap.exists) {
      throw new StoreException(404, "Notification not found.");
    }

    const notif = notifSnap.data() as PlayerNotification;
    if (action === "decline" || action === "read") {
      await notifRef.update({ status: action === "decline" ? "declined" : "read" });
      return {};
    }

    const targetGroupSnap = await db.collection("groups").doc(notif.group_id).get();
    if (!targetGroupSnap.exists) {
      await notifRef.update({ status: "declined" });
      throw new StoreException(404, "That game group no longer exists.");
    }
    const targetGroup = docToGroup(targetGroupSnap.data()!);
    const targetGroupRef = db.collection("groups").doc(targetGroup.id);

    let joinedPlayerId = playerId;
    const sameIdSnap = await targetGroupRef.collection("players").doc(playerId).get();
    if (!sameIdSnap.exists) {
      const targetPlayersSnap = await targetGroupRef.collection("players").get();
      let sourceData: Record<string, unknown> | null = null;
      const standaloneSnap = await db.collection("standalone_players").doc(playerId).get();
      if (standaloneSnap.exists) {
        sourceData = standaloneSnap.data()!;
      } else if (currentGroupId) {
        const curSnap = await db
          .collection("groups")
          .doc(currentGroupId)
          .collection("players")
          .doc(playerId)
          .get();
        if (curSnap.exists) sourceData = curSnap.data()!;
      }

      const recipientName = sourceData ? String(sourceData.name) : "Invited Player";
      const existingByName = targetPlayersSnap.docs.find(
        (d) => String(d.data().name).toLowerCase() === recipientName.toLowerCase()
      );
      if (existingByName) {
        joinedPlayerId = existingByName.id;
      } else {
        const code = sourceData?.player_code
          ? String(sourceData.player_code)
          : await generateUniquePlayerCodeFs(db);
        const now = new Date().toISOString();
        const cloned = {
          id: playerId,
          group_id: targetGroup.id,
          player_code: code,
          name: recipientName,
          avatar: sourceData ? String(sourceData.avatar || "🏸") : "🏸",
          skill_tier: sourceData ? Number(sourceData.skill_tier ?? 2) : 2,
          singles_rating: sourceData ? Number(sourceData.singles_rating ?? 0) : 0.0,
          doubles_rating: sourceData ? Number(sourceData.doubles_rating ?? 0) : 0.0,
          pin_hash: sourceData?.pin_hash ?? null,
          is_admin: false,
          is_guest: false,
          claimed: true,
          created_at: sourceData ? String(sourceData.created_at || now) : now,
        };
        await targetGroupRef.collection("players").doc(playerId).set(cloned);
        const created = docToPlayer(cloned);
        await upsertPlayerDirectoryFs(
          db,
          buildDirectoryEntry(created, targetGroup.name, [], [created])
        );
        joinedPlayerId = playerId;
      }
    }

    if (notif.type === "game_invite") {
      const poll = await ensureTodayPollFs(db, targetGroup);
      const now = new Date().toISOString();
      const voteRef = targetGroupRef
        .collection("polls")
        .doc(poll.poll_date)
        .collection("votes")
        .doc(joinedPlayerId);
      const existingVote = await voteRef.get();
      const prev = existingVote.exists ? (existingVote.data() as PollVote) : null;
      await voteRef.set({
        id: prev?.id || newId("vote"),
        poll_id: poll.id,
        player_id: joinedPlayerId,
        status: "in",
        preferred_time: prev?.preferred_time || poll.target_time,
        bringing_shuttles: Boolean(prev?.bringing_shuttles),
        note: prev?.note || `Joined via invite from ${notif.from_name}`,
        updated_at: now,
      });
    }

    await notifRef.update({ status: "accepted" });
    return {
      inviteCode: targetGroup.invite_code,
      groupId: targetGroup.id,
      joinedPlayerId,
    };
  },

  async getHubOnlyState(playerId) {
    const db = await getDb();
    if (!playerId) {
      return {
        needsGroup: true,
        currentPlayer: null,
        summary: null,
        friends: [],
        notifications: [],
      };
    }

    const sSnap = await db.collection("standalone_players").doc(playerId).get();
    if (!sSnap.exists) {
      return {
        needsGroup: true,
        currentPlayer: null,
        summary: null,
        friends: [],
        notifications: [],
      };
    }

    const raw = sSnap.data()!;
    const currentPlayer = docToPlayer({
      ...raw,
      group_id: String(raw.home_group_id || ""),
      has_pin: true,
      claimed: true,
      is_admin: false,
      is_guest: false,
    });

    const [{ friends, notifications }, dirSnap] = await Promise.all([
      fetchFriendsAndNotifsFs(db, currentPlayer.id),
      currentPlayer.player_code
        ? db.collection("player_directory").doc(currentPlayer.player_code).get()
        : Promise.resolve(null),
    ]);

    let summary: FriendSummary | null = null;
    if (dirSnap && dirSnap.exists) {
      const d = dirSnap.data()!;
      summary = {
        player_id: currentPlayer.id,
        player_code: currentPlayer.player_code,
        group_id: String(d.group_id || ""),
        group_name: String(d.group_name || "SmashClub Player"),
        name: currentPlayer.name,
        avatar: currentPlayer.avatar,
        singles_rating: Number(d.singles_rating ?? currentPlayer.singles_rating),
        doubles_rating: Number(d.doubles_rating ?? currentPlayer.doubles_rating),
        matches_played: Number(d.matches_played ?? 0),
        wins: Number(d.wins ?? 0),
        losses: Number(d.losses ?? 0),
        win_rate: Number(d.win_rate ?? 0),
        current_streak: Number(d.current_streak ?? 0),
        best_streak: Number(d.best_streak ?? 0),
        added_at: currentPlayer.created_at,
        recent_matches: Array.isArray(d.recent_matches)
          ? (d.recent_matches as FriendSummary["recent_matches"])
          : [],
      };
    }

    return {
      needsGroup: true,
      currentPlayer,
      summary,
      friends,
      notifications,
    };
  },

  async createStandalonePlayer({ name, avatar, skillTier, pin }) {
    const db = await getDb();
    const id = newId("plr");
    const now = new Date().toISOString();
    const playerCode = await generateUniquePlayerCodeFs(db);
    const pinHash = hashPin(pin);
    const raw = {
      id,
      group_id: "",
      player_code: playerCode,
      name,
      avatar: avatar || "🏸",
      skill_tier: skillTier,
      singles_rating: 0.0,
      doubles_rating: 0.0,
      pin_hash: pinHash,
      home_group_id: "",
      is_admin: false,
      is_guest: false,
      claimed: true,
      created_at: now,
    };
    const player = docToPlayer(raw);
    await Promise.all([
      db.collection("standalone_players").doc(id).set(raw),
      upsertPlayerDirectoryFs(
        db,
        buildDirectoryEntry(player, "Independent Player", [], [player])
      ),
    ]);
    return player;
  },

  async signInStandalonePlayer({ playerCode, pin }) {
    const db = await getDb();
    const code = playerCode.trim().toUpperCase();
    const dirSnap = await db.collection("player_directory").doc(code).get();
    if (!dirSnap.exists) {
      throw new StoreException(404, `No player profile found for ID "${code}".`);
    }
    const d = dirSnap.data()!;
    const playerId = String(d.player_id);
    const sSnap = await db.collection("standalone_players").doc(playerId).get();
    if (!sSnap.exists) {
      throw new StoreException(
        404,
        "Account does not have a standalone 4-digit passcode yet."
      );
    }
    const s = sSnap.data()!;
    if (!s.pin_hash || hashPin(pin) !== s.pin_hash) {
      throw new StoreException(403, "Incorrect 4-digit passcode.", true);
    }
    const homeGroupId = s.home_group_id ? String(s.home_group_id) : null;
    return {
      player: docToPlayer({
        ...s,
        group_id: homeGroupId || "",
        claimed: true,
      }),
      homeGroupId,
    };
  },

  async joinGroupWithExistingPlayer({ groupId, existingPlayerId }) {
    const db = await getDb();
    const [groupSnap, sSnap, sameIdSnap] = await Promise.all([
      db.collection("groups").doc(groupId).get(),
      db.collection("standalone_players").doc(existingPlayerId).get(),
      db.collection("groups").doc(groupId).collection("players").doc(existingPlayerId).get(),
    ]);
    if (!groupSnap.exists) throw new StoreException(404, "Club / group not found");
    if (sameIdSnap.exists) return docToPlayer(sameIdSnap.data()!);
    if (!sSnap.exists) throw new StoreException(404, "Standalone player profile not found.");

    const s = sSnap.data()!;
    const group = docToGroup(groupSnap.data()!);
    const existingSnap = await db.collection("groups").doc(groupId).collection("players").get();
    const dupByName = existingSnap.docs.find(
      (doc) => String(doc.data().name).toLowerCase() === String(s.name).toLowerCase()
    );
    if (dupByName) {
      return docToPlayer(dupByName.data());
    }

    const playerRaw = {
      id: existingPlayerId,
      group_id: groupId,
      player_code: String(s.player_code || (await generateUniquePlayerCodeFs(db))),
      name: String(s.name),
      avatar: String(s.avatar || "🏸"),
      skill_tier: Number(s.skill_tier ?? 2),
      singles_rating: Number(s.singles_rating ?? 0),
      doubles_rating: Number(s.doubles_rating ?? 0),
      pin_hash: s.pin_hash ?? null,
      is_admin: false,
      is_guest: false,
      claimed: true,
      created_at: String(s.created_at || new Date().toISOString()),
    };
    await db
      .collection("groups")
      .doc(groupId)
      .collection("players")
      .doc(existingPlayerId)
      .set(playerRaw);

    const created = docToPlayer(playerRaw);
    await upsertPlayerDirectoryFs(
      db,
      buildDirectoryEntry(created, group.name, [], [created])
    );
    return created;
  },
};

// Keep unused mapGroup referenced cleanly if needed by shared helpers
void mapGroup;
