import {
  DEFAULT_VENUE_OPTIONS,
  ensureTodayPoll,
  generateSixCharCode,
  getDb,
  getTodayDate,
  hashPin,
  mapExpense,
  mapGroup,
  mapLedger,
  mapMatch,
  mapNotification,
  mapPlayer,
  mapVote,
  newId,
  queryAll,
  queryOne,
  STATIC_GROUP_ID,
  STATIC_GROUP_NAME,
  STATIC_INVITE_CODE,
} from "./db";
import { buildFriendRecentMatches } from "./player-analytics";
import { buildLeaderboardAndDuos } from "./points";
import { computeAutoTieUpdates, computeUpdatedPaymentState } from "./balances";
import { generateNextMatches } from "./rotation";
import { checkMatchWinner, computeMatchRewards, getScoreTeamLockError, recomputeAllMatchRewards } from "./rules";
import { getDashboardState as getLibsqlDashboardState, resolveGroup as resolveLibsqlGroup } from "./state";
import { StoreException, type BadmintonStore } from "./store-types";
import type {
  FriendSummary,
  Match,
  Player,
  PlayerNotification,
  StandaloneHubState,
} from "./types";

function formatReadableTimeSql(hhmm: string): string {
  const parts = hhmm.split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? 0);
  if (Number.isNaN(h)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

async function generateUniquePlayerCodeSql(): Promise<string> {
  const db = await getDb();
  let code = generateSixCharCode();
  for (let i = 0; i < 8; i++) {
    const [inPlayers, inStandalone] = await Promise.all([
      queryOne(db, "SELECT 1 FROM players WHERE UPPER(player_code) = ?", [code]),
      queryOne(db, "SELECT 1 FROM standalone_players WHERE UPPER(player_code) = ?", [code]),
    ]);
    if (!inPlayers && !inStandalone) return code;
    code = generateSixCharCode();
  }
  return code;
}

function mapStandaloneRow(row: Record<string, unknown>): Player {
  return {
    id: String(row.id),
    group_id: String(row.home_group_id || ""),
    player_code: String(row.player_code || ""),
    name: String(row.name),
    avatar: String(row.avatar || "🏸"),
    upi_id: String(row.upi_id || ""),
    skill_tier: Number(row.skill_tier ?? 2),
    singles_rating: Number(row.singles_rating ?? 0),
    doubles_rating: Number(row.doubles_rating ?? 0),
    has_pin: Boolean(row.pin_hash),
    is_admin: false,
    is_guest: false,
    claimed: true,
    created_at: String(row.created_at),
  };
}

async function buildFriendSummarySql(
  friendPlayerId: string,
  addedAt: string
): Promise<FriendSummary | null> {
  const db = await getDb();
  const pRow = await queryOne(db, "SELECT * FROM players WHERE id = ?", [
    friendPlayerId,
  ]);
  if (!pRow) {
    const sRow = await queryOne(
      db,
      "SELECT * FROM standalone_players WHERE id = ?",
      [friendPlayerId]
    );
    if (!sRow) return null;
    const sp = mapStandaloneRow(sRow);
    return {
      player_id: sp.id,
      player_code: sp.player_code,
      group_id: "",
      group_name: "Independent Player",
      name: sp.name,
      avatar: sp.avatar,
      singles_rating: sp.singles_rating,
      doubles_rating: sp.doubles_rating,
      matches_played: 0,
      wins: 0,
      losses: 0,
      win_rate: 0,
      current_streak: 0,
      best_streak: 0,
      added_at: addedAt,
      recent_matches: [],
    };
  }
  const friendPlayer = mapPlayer(pRow);

  const [gRow, grpPlayersRows, matchRows, ledgerRows] = await Promise.all([
    queryOne(db, "SELECT * FROM groups WHERE id = ?", [friendPlayer.group_id]),
    queryAll(db, "SELECT * FROM players WHERE group_id = ?", [friendPlayer.group_id]),
    queryAll(db, "SELECT * FROM matches WHERE group_id = ?", [friendPlayer.group_id]),
    queryAll(db, "SELECT * FROM points_ledger WHERE group_id = ?", [
      friendPlayer.group_id,
    ]),
  ]);

  const grpPlayers = grpPlayersRows.map(mapPlayer);
  const matches = matchRows.map(mapMatch);
  const ledger = ledgerRows.map(mapLedger);
  const { leaderboard } = buildLeaderboardAndDuos({
    players: grpPlayers,
    matches,
    ledger,
    shuttleBringers: new Set(),
  });
  const stat = leaderboard.find((s) => s.player.id === friendPlayer.id);

  return {
    player_id: friendPlayer.id,
    player_code: friendPlayer.player_code,
    group_id: friendPlayer.group_id,
    group_name: gRow ? String(gRow.name) : "SmashClub",
    name: friendPlayer.name,
    avatar: friendPlayer.avatar,
    singles_rating: friendPlayer.singles_rating,
    doubles_rating: friendPlayer.doubles_rating,
    matches_played: stat?.matchesPlayed ?? 0,
    wins: stat?.wins ?? 0,
    losses: stat?.losses ?? 0,
    win_rate: stat?.winRate ?? 0,
    current_streak: stat?.currentStreak ?? 0,
    best_streak: stat?.bestStreak ?? 0,
    added_at: addedAt,
    recent_matches: buildFriendRecentMatches(friendPlayer.id, matches, grpPlayers),
  };
}

export const libsqlStore: BadmintonStore = {
  backendName: "local-sqlite",

  async getHealth() {
    const db = await getDb();
    const row = await queryOne(db, "SELECT COUNT(*) as cnt FROM groups");
    return {
      ok: true,
      mode: process.env.TURSO_DATABASE_URL ? "turso" : "local-sqlite",
      groups: Number(row?.cnt ?? 0),
    };
  },

  resolveGroup(groupId, inviteCode) {
    return resolveLibsqlGroup(groupId, inviteCode);
  },

  async ensureStaticGroup() {
    const db = await getDb();
    let row = await queryOne(db, "SELECT * FROM groups WHERE id = ?", [
      STATIC_GROUP_ID,
    ]);
    if (!row) {
      const first = await queryOne(
        db,
        "SELECT * FROM groups ORDER BY created_at ASC LIMIT 1"
      );
      if (first) {
        await db.execute({
          sql: "UPDATE groups SET name = ? WHERE id = ?",
          args: [STATIC_GROUP_NAME, String(first.id)],
        });
        row = await queryOne(db, "SELECT * FROM groups WHERE id = ?", [
          String(first.id),
        ]);
      } else {
        const now = new Date().toISOString();
        const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30", "21:00"];
        await db.execute({
          sql: `INSERT OR IGNORE INTO groups (
            id, name, invite_code, default_time, time_options, default_venue, venue_options, default_courts,
            default_target_points, win_points, close_loss_points, close_loss_margin,
            attendance_points, upset_bonus, rating_k_factor, created_at
          ) VALUES (?, ?, ?, '18:30', ?, 'Vision Arena', ?, 1, 21, 3, 1, 3, 1, 1, 0.30, ?)`,
          args: [
            STATIC_GROUP_ID,
            STATIC_GROUP_NAME,
            STATIC_INVITE_CODE,
            JSON.stringify(timeOptions),
            JSON.stringify(DEFAULT_VENUE_OPTIONS),
            now,
          ],
        });
        row = await queryOne(db, "SELECT * FROM groups WHERE id = ?", [
          STATIC_GROUP_ID,
        ]);
      }
    }
    return mapGroup(row!);
  },

  async getDashboardState(params) {
    const state = await getLibsqlDashboardState(params);
    if (!state || !state.currentPlayer) return state;

    const db = await getDb();
    const [friendRows, notifRows] = await Promise.all([
      queryAll(
        db,
        "SELECT friend_player_id, created_at FROM friendships WHERE owner_player_id = ? ORDER BY created_at DESC",
        [state.currentPlayer.id]
      ),
      queryAll(
        db,
        "SELECT * FROM notifications WHERE to_player_id = ? ORDER BY created_at DESC LIMIT 30",
        [state.currentPlayer.id]
      ),
    ]);

    const friendSummaries = (
      await Promise.all(
        friendRows.map((r) =>
          buildFriendSummarySql(String(r.friend_player_id), String(r.created_at))
        )
      )
    ).filter((f): f is FriendSummary => f !== null);

    return {
      ...state,
      friends: friendSummaries,
      notifications: notifRows.map(mapNotification),
    };
  },

  async createGroup(input) {
    const db = await getDb();
    const now = new Date().toISOString();
    const groupId = newId("grp");
    let inviteCode = generateSixCharCode();
    while (
      await queryOne(db, "SELECT 1 FROM groups WHERE invite_code = ?", [
        inviteCode,
      ])
    ) {
      inviteCode = generateSixCharCode();
    }

    const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30", "21:00"];
    const chosenVenue = (input.defaultVenue || "Vision Arena").trim().slice(0, 40);
    const venueOptions = DEFAULT_VENUE_OPTIONS.includes(chosenVenue)
      ? DEFAULT_VENUE_OPTIONS
      : [chosenVenue, ...DEFAULT_VENUE_OPTIONS];
    await db.execute({
      sql: `INSERT INTO groups (
        id, name, invite_code, default_time, time_options, default_venue, venue_options, default_courts,
        default_target_points, win_points, close_loss_points, close_loss_margin,
        attendance_points, upset_bonus, rating_k_factor, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 3, 1, 3, 1, 1, 0.30, ?)`,
      args: [
        groupId,
        input.name,
        inviteCode,
        input.defaultTime || "18:30",
        JSON.stringify(timeOptions),
        chosenVenue,
        JSON.stringify(venueOptions),
        input.defaultCourts || 1,
        input.defaultTargetPoints || 21,
        now,
      ],
    });

    const preferredId = input.existingPlayerId?.trim() || null;
    let standaloneRow: Record<string, unknown> | undefined;
    if (preferredId) {
      standaloneRow = await queryOne(
        db,
        "SELECT * FROM standalone_players WHERE id = ?",
        [preferredId]
      );
    }
    const existingInPlayers = preferredId
      ? await queryOne(db, "SELECT id FROM players WHERE id = ?", [preferredId])
      : undefined;
    const playerId = preferredId && !existingInPlayers ? preferredId : newId("plr");
    const playerCode =
      standaloneRow && !existingInPlayers
        ? String(standaloneRow.player_code)
        : await generateUniquePlayerCodeSql();
    const pinHash = hashPin(input.adminPin);
    await db.execute({
      sql: `INSERT INTO players (
        id, group_id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, is_admin, is_guest, claimed, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1, ?)`,
      args: [
        playerId,
        groupId,
        playerCode,
        input.adminName,
        input.adminAvatar || "⚡",
        standaloneRow ? Number(standaloneRow.skill_tier ?? 2) : 2,
        standaloneRow ? Number(standaloneRow.singles_rating ?? 0) : 0.0,
        standaloneRow ? Number(standaloneRow.doubles_rating ?? 0) : 0.0,
        pinHash,
        standaloneRow ? String(standaloneRow.created_at || now) : now,
      ],
    });
    await db.execute({
      sql: `INSERT OR REPLACE INTO standalone_players (
        id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, home_group_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        playerId,
        playerCode,
        input.adminName,
        input.adminAvatar || "⚡",
        standaloneRow ? Number(standaloneRow.skill_tier ?? 2) : 2,
        standaloneRow ? Number(standaloneRow.singles_rating ?? 0) : 0.0,
        standaloneRow ? Number(standaloneRow.doubles_rating ?? 0) : 0.0,
        pinHash,
        groupId,
        standaloneRow ? String(standaloneRow.created_at || now) : now,
      ],
    });

    const groupRow = await queryOne(db, "SELECT * FROM groups WHERE id = ?", [
      groupId,
    ]);
    const group = mapGroup(groupRow!);
    await ensureTodayPoll(db, group);
    return { group, playerId };
  },

  async updateGroupSettings(groupId, input) {
    const db = await getDb();
    const group = await resolveLibsqlGroup(groupId, null);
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

    await db.execute({
      sql: `UPDATE groups SET
        name = ?, default_time = ?, default_venue = ?, venue_options = ?, default_courts = ?, default_target_points = ?,
        win_points = ?, close_loss_points = ?, attendance_points = ?,
        upset_bonus = ?, rating_k_factor = ?
       WHERE id = ?`,
      args: [
        (input.name || group.name).trim(),
        input.defaultTime || group.default_time,
        chosenVenue || "Vision Arena",
        JSON.stringify(nextVenues),
        Math.max(1, Math.min(6, Number(input.defaultCourts ?? group.default_courts))),
        [11, 15, 21].includes(Number(input.defaultTargetPoints))
          ? Number(input.defaultTargetPoints)
          : group.default_target_points,
        Math.max(1, Number(input.winPoints ?? group.win_points)),
        Math.max(0, Number(input.closeLossPoints ?? group.close_loss_points)),
        Math.max(0, Number(input.attendancePoints ?? group.attendance_points)),
        Math.max(0, Number(input.upsetBonus ?? group.upset_bonus)),
        Math.max(0.1, Math.min(0.6, Number(input.ratingKFactor ?? group.rating_k_factor))),
        group.id,
      ],
    });
  },

  async claimOrSwitchPlayer({ groupId, playerId, action, pin }) {
    const db = await getDb();
    const row = await queryOne(
      db,
      "SELECT * FROM players WHERE id = ? AND group_id = ?",
      [playerId, groupId]
    );
    if (!row) throw new StoreException(404, "Player not found");

    const providedPin = pin ? pin.trim() : "";
    if (row.pin_hash) {
      if (!providedPin || hashPin(providedPin) !== row.pin_hash) {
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
      await db.execute({
        sql: "UPDATE players SET pin_hash = ? WHERE id = ?",
        args: [hashPin(providedPin), playerId],
      });
    }

    await db.execute({
      sql: "UPDATE players SET claimed = 1 WHERE id = ?",
      args: [playerId],
    });
    const updated = await queryOne(db, "SELECT * FROM players WHERE id = ?", [
      playerId,
    ]);
    return mapPlayer(updated!);
  },

  async setPlayerPin({ groupId, playerId, currentPin, newPin }) {
    const db = await getDb();
    const row = await queryOne(
      db,
      "SELECT * FROM players WHERE id = ? AND group_id = ?",
      [playerId, groupId]
    );
    if (!row) throw new StoreException(404, "Player not found");

    const cleanNew = newPin.trim();
    if (!/^\d{4}$/.test(cleanNew)) {
      throw new StoreException(400, "Passcode must be exactly 4 digits.");
    }
    if (row.pin_hash) {
      const provided = currentPin ? currentPin.trim() : "";
      if (!provided || hashPin(provided) !== row.pin_hash) {
        throw new StoreException(403, "Current 4-digit passcode is incorrect.");
      }
    }
    await db.execute({
      sql: "UPDATE players SET pin_hash = ?, claimed = 1 WHERE id = ? AND group_id = ?",
      args: [hashPin(cleanNew), playerId, groupId],
    });
    const updated = await queryOne(db, "SELECT * FROM players WHERE id = ?", [playerId]);
    return mapPlayer(updated!);
  },

  async hasLiveMatch(groupId) {
    const db = await getDb();
    const row = await queryOne(
      db,
      "SELECT id FROM matches WHERE group_id = ? AND status = 'live' LIMIT 1",
      [groupId]
    );
    return Boolean(row);
  },

  async createPlayer({ groupId, name, avatar, skillTier, isGuest, pin }) {
    const db = await getDb();
    const cleanName = name.trim();
    const dup = await queryOne(
      db,
      "SELECT id FROM players WHERE group_id = ? AND LOWER(TRIM(name)) = LOWER(?)",
      [groupId, cleanName]
    );
    if (dup) {
      throw new StoreException(
        409,
        `"${name}" is already in this group! Tap their name to claim it.`
      );
    }

    const id = newId("plr");
    const now = new Date().toISOString();
    const playerCode = await generateUniquePlayerCodeSql();
    const pinHash = pin ? hashPin(pin) : null;
    await db.execute({
      sql: `INSERT INTO players (
        id, group_id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, is_admin, is_guest, claimed, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0.0, 0.0, ?, 0, ?, ?, ?)`,
      args: [
        id,
        groupId,
        playerCode,
        cleanName,
        avatar,
        skillTier,
        pinHash,
        isGuest ? 1 : 0,
        isGuest ? 0 : 1,
        now,
      ],
    });
    if (!isGuest && pinHash) {
      await db.execute({
        sql: `INSERT OR REPLACE INTO standalone_players (
          id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, home_group_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 0.0, 0.0, ?, ?, ?)`,
        args: [id, playerCode, cleanName, avatar, skillTier, pinHash, groupId, now],
      });
    }
    const created = await queryOne(db, "SELECT * FROM players WHERE id = ?", [
      id,
    ]);
    return mapPlayer(created!);
  },

  async deletePlayer({ groupId, playerId, requesterId }) {
    const db = await getDb();
    const target = await queryOne(
      db,
      "SELECT id, is_guest, pin_hash FROM players WHERE id = ? AND group_id = ?",
      [playerId, groupId]
    );
    if (!target) throw new StoreException(404, "Player not found");

    const [requester, adminRow] = await Promise.all([
      requesterId
        ? queryOne(
            db,
            "SELECT id, is_admin FROM players WHERE id = ? AND group_id = ?",
            [requesterId, groupId]
          )
        : Promise.resolve(undefined),
      queryOne(
        db,
        "SELECT 1 FROM players WHERE group_id = ? AND is_admin = 1 LIMIT 1",
        [groupId]
      ),
    ]);

    if (
      Boolean(adminRow) &&
      !Number(target.is_guest) &&
      requesterId !== playerId &&
      !Number(requester?.is_admin ?? 0)
    ) {
      throw new StoreException(
        403,
        "Only a group admin can remove another member."
      );
    }

    const playedMatches = await queryOne(
      db,
      "SELECT COUNT(*) as cnt FROM matches WHERE group_id = ? AND (team_a_ids LIKE ? OR team_b_ids LIKE ?)",
      [groupId, `%${playerId}%`, `%${playerId}%`]
    );
    if (Number(playedMatches?.cnt ?? 0) > 0) {
      throw new StoreException(
        409,
        "Cannot delete a player who already has recorded match history."
      );
    }

    await db.execute({
      sql: "DELETE FROM players WHERE id = ? AND group_id = ?",
      args: [playerId, groupId],
    });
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
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");

    const playerRow = await queryOne(
      db,
      "SELECT id, pin_hash FROM players WHERE id = ? AND group_id = ?",
      [playerId, group.id]
    );
    if (!playerRow) throw new StoreException(404, "Player not found in group");
    if (playerRow.pin_hash && cookiePlayerId !== playerId) {
      throw new StoreException(
        403,
        "This player is PIN-protected. Switch to their profile with their PIN first."
      );
    }

    const poll = await ensureTodayPoll(db, group);
    const now = new Date().toISOString();
    const existing = await queryOne(
      db,
      "SELECT id FROM poll_votes WHERE poll_id = ? AND player_id = ?",
      [poll.id, playerId]
    );

    if (existing) {
      await db.execute({
        sql: `UPDATE poll_votes
         SET status = ?, preferred_time = ?, bringing_shuttles = ?, note = ?, updated_at = ?
         WHERE id = ?`,
        args: [
          status,
          preferredTime || poll.target_time,
          bringingShuttles ? 1 : 0,
          note.slice(0, 120),
          now,
          String(existing.id),
        ],
      });
    } else {
      await db.execute({
        sql: `INSERT INTO poll_votes (
          id, poll_id, player_id, status, preferred_time, bringing_shuttles, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          newId("vote"),
          poll.id,
          playerId,
          status,
          preferredTime || poll.target_time,
          bringingShuttles ? 1 : 0,
          note.slice(0, 120),
          now,
        ],
      });
    }

    const inVotes = await queryAll(
      db,
      "SELECT preferred_time FROM poll_votes WHERE poll_id = ? AND status = 'in' AND preferred_time IS NOT NULL",
      [poll.id]
    );
    if (inVotes.length > 0) {
      const tally = new Map<string, number>();
      for (const v of inVotes) {
        const slot = String(v.preferred_time);
        tally.set(slot, (tally.get(slot) || 0) + 1);
      }
      const topSlot = Array.from(tally.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (topSlot) {
        await db.execute({
          sql: "UPDATE polls SET target_time = ? WHERE id = ?",
          args: [topSlot, poll.id],
        });
      }
    }

    const voteRow = await queryOne(
      db,
      "SELECT * FROM poll_votes WHERE poll_id = ? AND player_id = ?",
      [poll.id, playerId]
    );
    return mapVote(voteRow!);
  },

  async updatePoll(groupId, input) {
    const db = await getDb();
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");

    const poll = await ensureTodayPoll(db, group);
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
        await db.execute({
          sql: "UPDATE groups SET venue_options = ? WHERE id = ?",
          args: [JSON.stringify([...group.venue_options, v]), group.id],
        });
      }
    }

    await db.execute({
      sql: `UPDATE polls SET
        title = ?, target_time = ?, time_options = ?, venue = ?, court_number = ?, courts_available = ?,
        status = ?, reminder_note = ?
       WHERE id = ?`,
      args: [
        (input.title ?? poll.title).trim(),
        input.targetTime ?? poll.target_time,
        JSON.stringify(nextOptions),
        (input.venue ?? poll.venue).trim().slice(0, 40) || group.default_venue,
        Math.max(1, Math.min(12, Number(input.courtNumber ?? poll.court_number))),
        Math.max(
          1,
          Math.min(6, Number(input.courtsAvailable ?? poll.courts_available))
        ),
        input.status && ["open", "locked", "completed"].includes(input.status)
          ? input.status
          : poll.status,
        (input.reminderNote ?? poll.reminder_note).slice(0, 140),
        poll.id,
      ],
    });
  },

  async getCalendarInfo(groupId) {
    const db = await getDb();
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) return null;

    const poll = await ensureTodayPoll(db, group);
    const inRows = await queryAll(
      db,
      `SELECT p.name FROM poll_votes pv
       JOIN players p ON p.id = pv.player_id
       WHERE pv.poll_id = ? AND pv.status = 'in'`,
      [poll.id]
    );
    return {
      groupName: group.name,
      pollId: poll.id,
      pollDate: poll.poll_date,
      targetTime: poll.target_time,
      venue: poll.venue,
      courtNumber: poll.court_number,
      reminderNote: poll.reminder_note,
      inNames: inRows.map((r) => String(r.name)),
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
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");

    const today = getTodayDate();
    const [allPlayerRows, todayRows] = await Promise.all([
      queryAll(db, "SELECT * FROM players WHERE group_id = ?", [group.id]),
      queryAll(
        db,
        "SELECT * FROM matches WHERE group_id = ? AND match_date = ?",
        [group.id, today]
      ),
    ]);

    const players = allPlayerRows.map(mapPlayer);
    const presentPlayers = players.filter((p) => presentPlayerIds.includes(p.id));
    const todayMatches = todayRows.map(mapMatch);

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
      const status = startImmediately ? "live" : "queued";
      await db.execute({
        sql: `INSERT INTO matches (
          id, group_id, match_date, court_number, mode, format_label, target_points,
          win_by_two, team_a_ids, team_b_ids, score_a, score_b, score_history,
          rating_changes, status, winner, started_at, completed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '[]', '[]', ?, NULL, ?, NULL, ?)`,
        args: [
          id,
          group.id,
          today,
          c.courtNumber,
          c.mode,
          format,
          pts,
          winByTwo ? 1 : 0,
          JSON.stringify(c.teamAIds),
          JSON.stringify(c.teamBIds),
          status,
          status === "live" ? now : null,
          now,
        ],
      });
      const row = await queryOne(db, "SELECT * FROM matches WHERE id = ?", [id]);
      createdMatches.push(mapMatch(row!));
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
    const group = await resolveLibsqlGroup(groupId, null);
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

    await db.execute({
      sql: `INSERT INTO matches (
        id, group_id, match_date, court_number, mode, format_label, target_points,
        win_by_two, team_a_ids, team_b_ids, score_a, score_b, score_history,
        rating_changes, status, winner, started_at, completed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, 'Manual', ?, ?, ?, ?, 0, 0, '[]', '[]', 'live', NULL, ?, NULL, ?)`,
      args: [
        id,
        group.id,
        date,
        Math.max(1, Math.min(12, courtNumber)),
        isSingles ? "singles" : "doubles",
        pts,
        winByTwo ? 1 : 0,
        JSON.stringify(teamAIds),
        JSON.stringify(teamBIds),
        now,
        now,
      ],
    });
    const row = await queryOne(db, "SELECT * FROM matches WHERE id = ?", [id]);
    return mapMatch(row!);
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
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");

    const row = await queryOne(
      db,
      "SELECT * FROM matches WHERE id = ? AND group_id = ?",
      [matchId, group.id]
    );
    if (!row) throw new StoreException(404, "Match not found");

    const wasCompleted = String(row.status) === "completed";
    if (!wasCompleted) {
      await db.execute({ sql: "DELETE FROM matches WHERE id = ?", args: [matchId] });
      return { deleted: true };
    }

    const tx = await db.transaction("write");
    try {
      await tx.execute({ sql: "DELETE FROM matches WHERE id = ?", args: [matchId] });
      await tx.execute({
        sql: "DELETE FROM points_ledger WHERE group_id = ?",
        args: [group.id],
      });

      const [playerRows, matchRows] = await Promise.all([
        queryAll(tx, "SELECT * FROM players WHERE group_id = ?", [group.id]),
        queryAll(tx, "SELECT * FROM matches WHERE group_id = ?", [group.id]),
      ]);
      const players = playerRows.map(mapPlayer);
      const matches = matchRows.map(mapMatch);
      const rebuilt = recomputeAllMatchRewards({ group, matches, players });

      for (const item of rebuilt.ledgerItems) {
        await tx.execute({
          sql: `INSERT INTO points_ledger (
            id, group_id, player_id, match_id, ledger_date, reason, points, description, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            newId("led"),
            item.group_id,
            item.player_id,
            item.match_id,
            item.ledger_date,
            item.reason,
            item.points,
            item.description,
            item.created_at,
          ],
        });
      }

      for (const mu of rebuilt.matchRatingUpdates) {
        await tx.execute({
          sql: "UPDATE matches SET rating_changes = ? WHERE id = ?",
          args: [JSON.stringify(mu.ratingChanges), mu.matchId],
        });
      }

      for (const p of rebuilt.players) {
        await tx.execute({
          sql: "UPDATE players SET singles_rating = ?, doubles_rating = ? WHERE id = ?",
          args: [p.singles_rating, p.doubles_rating, p.id],
        });
        await tx.execute({
          sql: "UPDATE standalone_players SET singles_rating = ?, doubles_rating = ? WHERE id = ?",
          args: [p.singles_rating, p.doubles_rating, p.id],
        });
      }

      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    } finally {
      tx.close();
    }
    return { deleted: true };
  },

  async scoreMatch({ groupId, matchId, action, scoreA: setA, scoreB: setB, autoNext, actorPlayerId, sharedMode }) {
    const db = await getDb();
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");

    const row = await queryOne(
      db,
      "SELECT * FROM matches WHERE id = ? AND group_id = ?",
      [matchId, group.id]
    );
    if (!row) throw new StoreException(404, "Match not found");

    const match = mapMatch(row);
    if (action === "delete") {
      return this.deleteMatch(group.id, match.id);
    }

    if (action === "start") {
      const now = new Date().toISOString();
      await db.execute({
        sql: "UPDATE matches SET status = 'live', started_at = COALESCE(started_at, ?) WHERE id = ?",
        args: [now, match.id],
      });
      const updated = await queryOne(db, "SELECT * FROM matches WHERE id = ?", [
        match.id,
      ]);
      return { match: mapMatch(updated!) };
    }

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
    const nextStatus = winner ? "completed" : "live";
    const completedAt = winner ? now : null;
    const effectiveTarget =
      action === "finish_now"
        ? Math.max(scoreA, scoreB, 1)
        : match.target_points;

    const tx = await db.transaction("write");
    let updatedMatch: Match;
    let createdNextMatch: Match | undefined;
    try {
      await tx.execute({
        sql: `UPDATE matches SET
          target_points = ?, score_a = ?, score_b = ?, score_history = ?, status = ?,
          winner = ?, started_at = COALESCE(started_at, ?), completed_at = ?
         WHERE id = ?`,
        args: [
          effectiveTarget,
          scoreA,
          scoreB,
          JSON.stringify(history),
          nextStatus,
          winner,
          now,
          completedAt,
          match.id,
        ],
      });

      const updatedRow = await queryOne(
        tx,
        "SELECT * FROM matches WHERE id = ?",
        [match.id]
      );
      updatedMatch = mapMatch(updatedRow!);

      if (updatedMatch.status === "completed" && updatedMatch.winner) {
        const existingLedger = await queryOne(
          tx,
          "SELECT COUNT(*) as cnt FROM points_ledger WHERE match_id = ?",
          [match.id]
        );
        if (Number(existingLedger?.cnt ?? 0) === 0) {
          const [playerRows, attRows] = await Promise.all([
            queryAll(tx, "SELECT * FROM players WHERE group_id = ?", [
              group.id,
            ]),
            queryAll(
              tx,
              "SELECT DISTINCT player_id FROM points_ledger WHERE group_id = ? AND ledger_date = ? AND reason = 'attendance'",
              [group.id, updatedMatch.match_date]
            ),
          ]);
          const playersMap = new Map(
            playerRows.map((r) => {
              const p = mapPlayer(r);
              return [p.id, p];
            })
          );
          const attendedTodayIds = new Set(
            attRows.map((r) => String(r.player_id))
          );

          const rewards = computeMatchRewards({
            group,
            match: updatedMatch,
            playersMap,
            attendedTodayIds,
            nowIso: now,
          });

          for (const item of rewards.ledgerItems) {
            await tx.execute({
              sql: `INSERT INTO points_ledger (
                id, group_id, player_id, match_id, ledger_date, reason, points, description, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [
                newId("led"),
                item.group_id,
                item.player_id,
                item.match_id,
                item.ledger_date,
                item.reason,
                item.points,
                item.description,
                item.created_at,
              ],
            });
          }

          const col =
            updatedMatch.mode === "singles"
              ? "singles_rating"
              : "doubles_rating";
          for (const rc of rewards.ratingChanges) {
            await tx.execute({
              sql: `UPDATE players SET ${col} = ? WHERE id = ?`,
              args: [rc.after, rc.playerId],
            });
            await tx.execute({
              sql: `UPDATE standalone_players SET ${col} = ? WHERE id = ?`,
              args: [rc.after, rc.playerId],
            });
          }

          await tx.execute({
            sql: "UPDATE matches SET rating_changes = ? WHERE id = ?",
            args: [JSON.stringify(rewards.ratingChanges), updatedMatch.id],
          });
          updatedMatch.rating_changes = rewards.ratingChanges;
        }
      }

      if (
        autoNext &&
        updatedMatch.status === "completed" &&
        updatedMatch.winner &&
        (action === "point_a" || action === "point_b" || action === "finish_now")
      ) {
        const nextId = newId("m");
        const nextNow = new Date(Date.now() + 1).toISOString();
        const nextDate = getTodayDate();
        await tx.execute({
          sql: `INSERT INTO matches (
            id, group_id, match_date, court_number, mode, format_label, target_points,
            win_by_two, team_a_ids, team_b_ids, score_a, score_b, score_history,
            rating_changes, status, winner, started_at, completed_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '[]', '[]', 'live', NULL, ?, NULL, ?)`,
          args: [
            nextId,
            group.id,
            nextDate,
            match.court_number,
            match.mode,
            match.format_label,
            match.target_points,
            match.win_by_two ? 1 : 0,
            JSON.stringify(match.team_a_ids),
            JSON.stringify(match.team_b_ids),
            nextNow,
            nextNow,
          ],
        });
        const nextRow = await queryOne(tx, "SELECT * FROM matches WHERE id = ?", [nextId]);
        if (nextRow) createdNextMatch = mapMatch(nextRow);
      }

      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    } finally {
      tx.close();
    }

    return { match: updatedMatch, nextMatch: createdNextMatch };
  },

  async createExpense({ groupId, title, amount, paidByPlayerId, splitPlayerIds, expenseDate }) {
    const db = await getDb();
    const id = newId("exp");
    const now = new Date().toISOString();
    const resolvedDate =
      expenseDate && /^\d{4}-\d{2}-\d{2}$/.test(expenseDate)
        ? expenseDate
        : getTodayDate();
    const existingRows = await queryAll(
      db,
      "SELECT * FROM expenses WHERE group_id = ?",
      [groupId]
    );
    const existingExpenses = existingRows.map(mapExpense);

    const rawExpense = {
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

    await db.execute({
      sql: `INSERT INTO expenses (
        id, group_id, expense_date, title, amount, paid_by_player_id, split_player_ids, paid_player_ids, paid_details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        updatedNewExpense.id,
        updatedNewExpense.group_id,
        updatedNewExpense.expense_date,
        updatedNewExpense.title,
        updatedNewExpense.amount,
        updatedNewExpense.paid_by_player_id,
        JSON.stringify(updatedNewExpense.split_player_ids),
        JSON.stringify(updatedNewExpense.paid_player_ids),
        JSON.stringify(updatedNewExpense.paid_details),
        updatedNewExpense.created_at,
      ],
    });

    for (const u of matchedExistingUpdates) {
      await db.execute({
        sql: "UPDATE expenses SET paid_player_ids = ?, paid_details = ? WHERE id = ? AND group_id = ?",
        args: [
          JSON.stringify(u.paidIds),
          JSON.stringify(u.paidDetails),
          u.expense.id,
          groupId,
        ],
      });
    }

    const row = await queryOne(db, "SELECT * FROM expenses WHERE id = ?", [id]);
    return mapExpense(row!);
  },

  async updateExpensePayments({ groupId, expenseId, paidPlayerIds, method, actorPlayerId }) {
    const db = await getDb();
    const row = await queryOne(
      db,
      "SELECT * FROM expenses WHERE id = ? AND group_id = ?",
      [expenseId, groupId]
    );
    if (!row) throw new StoreException(404, "Split not found");
    const current = mapExpense(row);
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
    await db.execute({
      sql: "UPDATE expenses SET paid_player_ids = ?, paid_details = ? WHERE id = ? AND group_id = ?",
      args: [JSON.stringify(paidIds), JSON.stringify(paidDetails), expenseId, groupId],
    });
    return { ...current, paid_player_ids: paidIds, paid_details: paidDetails };
  },

  async deleteExpense(groupId, expenseId) {
    const db = await getDb();
    await db.execute({
      sql: "DELETE FROM expenses WHERE id = ? AND group_id = ?",
      args: [expenseId, groupId],
    });
  },

  async createSettlement({ groupId, fromPlayerId, toPlayerId, amount, syncOnly }) {
    if (!fromPlayerId || !toPlayerId || fromPlayerId === toPlayerId) {
      throw new StoreException(400, "Pick two different players.");
    }
    if (!syncOnly && (!Number.isFinite(amount) || amount <= 0)) {
      throw new StoreException(400, "Amount must be positive.");
    }
    const db = await getDb();
    const [fromRow, toRow, expRows] = await Promise.all([
      queryOne(db, "SELECT id FROM players WHERE id = ? AND group_id = ?", [
        fromPlayerId,
        groupId,
      ]),
      queryOne(db, "SELECT id FROM players WHERE id = ? AND group_id = ?", [
        toPlayerId,
        groupId,
      ]),
      queryAll(db, "SELECT * FROM expenses WHERE group_id = ?", [groupId]),
    ]);
    if (!fromRow || !toRow) {
      throw new StoreException(404, "Player not found.");
    }

    const chosenMethod = "UPI" as const;
    const settledAt = new Date().toISOString();
    let coveredAnyExpense = false;

    for (const r of expRows) {
      const exp = mapExpense(r);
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
        await db.execute({
          sql: "UPDATE expenses SET paid_player_ids = ?, paid_details = ? WHERE id = ? AND group_id = ?",
          args: [JSON.stringify(paidIds), JSON.stringify(paidDetails), exp.id, groupId],
        });
      }
    }

    const id = newId("set");
    const cleanAmount = Math.round(Math.max(0, amount) * 100) / 100;
    if (!syncOnly) {
      await db.execute({
        sql: `INSERT INTO settlements (
          id, group_id, from_player_id, to_player_id, amount, method, covers_expenses, settled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          id,
          groupId,
          fromPlayerId,
          toPlayerId,
          cleanAmount,
          chosenMethod,
          coveredAnyExpense ? 1 : 0,
          settledAt,
        ],
      });
    }
    return {
      id,
      group_id: groupId,
      from_player_id: fromPlayerId,
      to_player_id: toPlayerId,
      amount: cleanAmount,
      method: chosenMethod,
      covers_expenses: coveredAnyExpense || Boolean(syncOnly),
      settled_at: settledAt,
    };
  },

  async updatePlayerUpi({ groupId, playerId, upiId }) {
    const db = await getDb();
    const row = await queryOne(
      db,
      "SELECT * FROM players WHERE id = ? AND group_id = ?",
      [playerId, groupId]
    );
    if (!row) throw new StoreException(404, "Player not found.");
    const clean = upiId.trim().slice(0, 64);
    await db.execute({
      sql: "UPDATE players SET upi_id = ? WHERE id = ? AND group_id = ?",
      args: [clean, playerId, groupId],
    });
    const updated = await queryOne(db, "SELECT * FROM players WHERE id = ?", [playerId]);
    return mapPlayer(updated!);
  },

  async addFriend({ ownerGroupId, ownerPlayerId, friendCode }) {
    const db = await getDb();
    const code = friendCode.trim().toUpperCase();
    if (!code || code.length !== 6) {
      throw new StoreException(400, "Enter a valid 6-character Player ID.");
    }

    const [friendPlayerRow, friendStandaloneRow] = await Promise.all([
      queryOne(db, "SELECT * FROM players WHERE UPPER(player_code) = ?", [code]),
      queryOne(db, "SELECT * FROM standalone_players WHERE UPPER(player_code) = ?", [code]),
    ]);
    const friendData = friendPlayerRow
      ? mapPlayer(friendPlayerRow)
      : friendStandaloneRow
      ? mapStandaloneRow(friendStandaloneRow)
      : null;

    if (!friendData) {
      throw new StoreException(
        404,
        `No player found with Player ID "${code}". Ask them to create a profile on SmashClub first.`
      );
    }

    let owner: Player | null = null;
    let ownerGroupRow: Record<string, unknown> | undefined;
    if (ownerGroupId) {
      const [ownerRow, gRow] = await Promise.all([
        queryOne(db, "SELECT * FROM players WHERE id = ? AND group_id = ?", [
          ownerPlayerId,
          ownerGroupId,
        ]),
        queryOne(db, "SELECT * FROM groups WHERE id = ?", [ownerGroupId]),
      ]);
      if (ownerRow) owner = mapPlayer(ownerRow);
      ownerGroupRow = gRow;
    }
    if (!owner) {
      const sRow = await queryOne(
        db,
        "SELECT * FROM standalone_players WHERE id = ?",
        [ownerPlayerId]
      );
      if (sRow) owner = mapStandaloneRow(sRow);
    }

    if (!owner) {
      throw new StoreException(404, "Sign in with your player profile first.");
    }

    if (friendData.id === owner.id || code === owner.player_code) {
      throw new StoreException(400, "That is your own Player ID!");
    }

    const existing = await queryOne(
      db,
      "SELECT created_at FROM friendships WHERE owner_player_id = ? AND friend_player_id = ?",
      [owner.id, friendData.id]
    );
    const now = new Date().toISOString();
    if (!existing) {
      await db.execute({
        sql: "INSERT INTO friendships (id, owner_player_id, friend_player_id, created_at) VALUES (?, ?, ?, ?)",
        args: [newId("fr"), owner.id, friendData.id, now],
      });
      await db.execute({
        sql: `INSERT INTO notifications (
          id, to_player_id, from_player_id, from_player_code, from_name, from_avatar,
          group_id, group_name, invite_code, type, title, message, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'friend_added', ?, ?, 'unread', ?)`,
        args: [
          newId("ntf"),
          friendData.id,
          owner.id,
          owner.player_code,
          owner.name,
          owner.avatar,
          ownerGroupRow ? String(ownerGroupRow.id) : "",
          ownerGroupRow ? String(ownerGroupRow.name) : "SmashClub Player",
          ownerGroupRow ? String(ownerGroupRow.invite_code) : "",
          `${owner.avatar} ${owner.name} added you as a friend`,
          `You can now view each other's ratings and send invites! Their Player ID is ${owner.player_code}.`,
          now,
        ],
      });
    }

    const summary = await buildFriendSummarySql(
      friendData.id,
      existing ? String(existing.created_at) : now
    );
    if (!summary) throw new StoreException(404, "Friend profile could not be loaded.");
    return summary;
  },

  async removeFriend({ ownerPlayerId, friendPlayerId }) {
    const db = await getDb();
    await db.execute({
      sql: "DELETE FROM friendships WHERE owner_player_id = ? AND friend_player_id = ?",
      args: [ownerPlayerId, friendPlayerId],
    });
  },

  async sendGameInvite({ fromGroupId, fromPlayerId, toPlayerId, customNote }) {
    const db = await getDb();
    const [group, senderRow] = await Promise.all([
      resolveLibsqlGroup(fromGroupId, null),
      queryOne(db, "SELECT * FROM players WHERE id = ? AND group_id = ?", [
        fromPlayerId,
        fromGroupId,
      ]),
    ]);
    if (!group || !senderRow) {
      throw new StoreException(404, "Sign in with your player profile to send invites.");
    }

    const sender = mapPlayer(senderRow);
    const poll = await ensureTodayPoll(db, group);
    const now = new Date().toISOString();
    const timeStr = formatReadableTimeSql(poll.target_time);
    const defaultMsg = `Join "${group.name}" today at ${poll.venue} (Court ${poll.court_number}, ${timeStr}) — Game ID: ${group.invite_code}`;
    const message = customNote?.trim() ? `${customNote.trim()} • ${defaultMsg}` : defaultMsg;
    const notifId = newId("ntf");

    await db.execute({
      sql: `INSERT INTO notifications (
        id, to_player_id, from_player_id, from_player_code, from_name, from_avatar,
        group_id, group_name, invite_code, type, title, message, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'game_invite', ?, ?, 'unread', ?)`,
      args: [
        notifId,
        toPlayerId,
        sender.id,
        sender.player_code,
        sender.name,
        sender.avatar,
        group.id,
        group.name,
        group.invite_code,
        `${sender.avatar} ${sender.name} invited you to play!`,
        message,
        now,
      ],
    });

    const created = await queryOne(db, "SELECT * FROM notifications WHERE id = ?", [
      notifId,
    ]);
    return mapNotification(created!) as PlayerNotification;
  },

  async respondNotification({ playerId, currentGroupId, notificationId, action }) {
    const db = await getDb();
    const notifRow = await queryOne(
      db,
      "SELECT * FROM notifications WHERE id = ? AND to_player_id = ?",
      [notificationId, playerId]
    );
    if (!notifRow) {
      throw new StoreException(404, "Notification not found.");
    }
    const notif = mapNotification(notifRow);

    if (action === "decline" || action === "read") {
      await db.execute({
        sql: "UPDATE notifications SET status = ? WHERE id = ?",
        args: [action === "decline" ? "declined" : "read", notificationId],
      });
      return {};
    }

    const targetGroup = await resolveLibsqlGroup(notif.group_id, null);
    if (!targetGroup) {
      await db.execute({
        sql: "UPDATE notifications SET status = 'declined' WHERE id = ?",
        args: [notificationId],
      });
      throw new StoreException(404, "That game group no longer exists.");
    }

    let joinedPlayerId = playerId;
    const samePlayer = await queryOne(
      db,
      "SELECT id FROM players WHERE id = ? AND group_id = ?",
      [playerId, targetGroup.id]
    );
    if (!samePlayer) {
      const standaloneSource = await queryOne(
        db,
        "SELECT * FROM standalone_players WHERE id = ?",
        [playerId]
      );
      const sourceRow =
        standaloneSource ||
        (currentGroupId
          ? await queryOne(db, "SELECT * FROM players WHERE id = ? AND group_id = ?", [
              playerId,
              currentGroupId,
            ])
          : await queryOne(db, "SELECT * FROM players WHERE id = ?", [playerId]));

      const recipientName = sourceRow ? String(sourceRow.name) : "Invited Player";
      const existingByName = await queryOne(
        db,
        "SELECT id FROM players WHERE group_id = ? AND LOWER(name) = LOWER(?)",
        [targetGroup.id, recipientName]
      );
      if (existingByName) {
        joinedPlayerId = String(existingByName.id);
      } else {
        const idUsedElsewhere = await queryOne(
          db,
          "SELECT 1 FROM players WHERE id = ?",
          [playerId]
        );
        const newPlrId = idUsedElsewhere ? newId("plr") : playerId;
        const code =
          sourceRow?.player_code && !idUsedElsewhere
            ? String(sourceRow.player_code)
            : await generateUniquePlayerCodeSql();
        const now = new Date().toISOString();
        await db.execute({
          sql: `INSERT INTO players (
            id, group_id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating,
            pin_hash, is_admin, is_guest, claimed, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?)`,
          args: [
            newPlrId,
            targetGroup.id,
            code,
            recipientName,
            sourceRow ? String(sourceRow.avatar || "🏸") : "🏸",
            sourceRow ? Number(sourceRow.skill_tier ?? 2) : 2,
            sourceRow ? Number(sourceRow.singles_rating ?? 0) : 0.0,
            sourceRow ? Number(sourceRow.doubles_rating ?? 0) : 0.0,
            sourceRow?.pin_hash ? String(sourceRow.pin_hash) : null,
            sourceRow ? String(sourceRow.created_at || now) : now,
          ],
        });
        joinedPlayerId = newPlrId;
      }
    }

    if (notif.type === "game_invite") {
      const poll = await ensureTodayPoll(db, targetGroup);
      const now = new Date().toISOString();
      const existingVote = await queryOne(
        db,
        "SELECT id, preferred_time, bringing_shuttles FROM poll_votes WHERE poll_id = ? AND player_id = ?",
        [poll.id, joinedPlayerId]
      );
      if (existingVote) {
        await db.execute({
          sql: "UPDATE poll_votes SET status = 'in', updated_at = ? WHERE id = ?",
          args: [now, String(existingVote.id)],
        });
      } else {
        await db.execute({
          sql: `INSERT INTO poll_votes (
            id, poll_id, player_id, status, preferred_time, bringing_shuttles, note, updated_at
          ) VALUES (?, ?, ?, 'in', ?, 0, ?, ?)`,
          args: [
            newId("vote"),
            poll.id,
            joinedPlayerId,
            poll.target_time,
            `Joined via invite from ${notif.from_name}`,
            now,
          ],
        });
      }
    }

    await db.execute({
      sql: "UPDATE notifications SET status = 'accepted' WHERE id = ?",
      args: [notificationId],
    });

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
      } satisfies StandaloneHubState;
    }

    const sRow = await queryOne(
      db,
      "SELECT * FROM standalone_players WHERE id = ?",
      [playerId]
    );
    const pRow = sRow
      ? sRow
      : await queryOne(db, "SELECT * FROM players WHERE id = ?", [playerId]);
    if (!pRow) {
      return {
        needsGroup: true,
        currentPlayer: null,
        summary: null,
        friends: [],
        notifications: [],
      } satisfies StandaloneHubState;
    }

    const currentPlayer = sRow ? mapStandaloneRow(sRow) : mapPlayer(pRow);
    const [friendRows, notifRows, summary] = await Promise.all([
      queryAll(
        db,
        "SELECT friend_player_id, created_at FROM friendships WHERE owner_player_id = ? ORDER BY created_at DESC",
        [currentPlayer.id]
      ),
      queryAll(
        db,
        "SELECT * FROM notifications WHERE to_player_id = ? ORDER BY created_at DESC LIMIT 30",
        [currentPlayer.id]
      ),
      buildFriendSummarySql(currentPlayer.id, currentPlayer.created_at),
    ]);

    const friends = (
      await Promise.all(
        friendRows.map((r) =>
          buildFriendSummarySql(String(r.friend_player_id), String(r.created_at))
        )
      )
    ).filter((f): f is FriendSummary => f !== null);

    return {
      needsGroup: true,
      currentPlayer,
      summary,
      friends,
      notifications: notifRows.map(mapNotification),
    };
  },

  async createStandalonePlayer({ name, avatar, skillTier, pin }) {
    const db = await getDb();
    const id = newId("plr");
    const now = new Date().toISOString();
    const playerCode = await generateUniquePlayerCodeSql();
    const pinHash = hashPin(pin);
    await db.execute({
      sql: `INSERT INTO standalone_players (
        id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, home_group_id, created_at
      ) VALUES (?, ?, ?, ?, ?, 0.0, 0.0, ?, '', ?)`,
      args: [id, playerCode, name, avatar || "🏸", skillTier, pinHash, now],
    });
    const row = await queryOne(db, "SELECT * FROM standalone_players WHERE id = ?", [id]);
    return mapStandaloneRow(row!);
  },

  async signInStandalonePlayer({ playerCode, pin }) {
    const db = await getDb();
    const code = playerCode.trim().toUpperCase();
    const sRow = await queryOne(
      db,
      "SELECT * FROM standalone_players WHERE UPPER(player_code) = ?",
      [code]
    );
    const pRow = sRow
      ? sRow
      : await queryOne(db, "SELECT * FROM players WHERE UPPER(player_code) = ?", [code]);
    if (!pRow) {
      throw new StoreException(404, `No player profile found for ID "${code}".`);
    }
    if (!pRow.pin_hash || hashPin(pin) !== String(pRow.pin_hash)) {
      throw new StoreException(403, "Incorrect 4-digit passcode.", true);
    }
    const homeGroupId = sRow
      ? (pRow.home_group_id ? String(pRow.home_group_id) : null)
      : String(pRow.group_id);
    return {
      player: sRow ? mapStandaloneRow(pRow) : mapPlayer(pRow),
      homeGroupId,
    };
  },

  async joinGroupWithExistingPlayer({ groupId, existingPlayerId }) {
    const db = await getDb();
    const group = await resolveLibsqlGroup(groupId, null);
    if (!group) throw new StoreException(404, "Club / group not found");

    const same = await queryOne(
      db,
      "SELECT * FROM players WHERE id = ? AND group_id = ?",
      [existingPlayerId, groupId]
    );
    if (same) return mapPlayer(same);

    const sRow = await queryOne(
      db,
      "SELECT * FROM standalone_players WHERE id = ?",
      [existingPlayerId]
    );
    if (!sRow) throw new StoreException(404, "Standalone player profile not found.");

    const dupByName = await queryOne(
      db,
      "SELECT * FROM players WHERE group_id = ? AND LOWER(name) = LOWER(?)",
      [groupId, String(sRow.name)]
    );
    if (dupByName) return mapPlayer(dupByName);

    const usedInPlayers = await queryOne(db, "SELECT 1 FROM players WHERE id = ?", [
      existingPlayerId,
    ]);
    const newPlrId = usedInPlayers ? newId("plr") : existingPlayerId;
    const code = usedInPlayers
      ? await generateUniquePlayerCodeSql()
      : String(sRow.player_code);
    const now = String(sRow.created_at || new Date().toISOString());
    await db.execute({
      sql: `INSERT INTO players (
        id, group_id, player_code, name, avatar, skill_tier, singles_rating, doubles_rating,
        pin_hash, is_admin, is_guest, claimed, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?)`,
      args: [
        newPlrId,
        groupId,
        code,
        String(sRow.name),
        String(sRow.avatar || "🏸"),
        Number(sRow.skill_tier ?? 2),
        Number(sRow.singles_rating ?? 0),
        Number(sRow.doubles_rating ?? 0),
        String(sRow.pin_hash),
        now,
      ],
    });
    const row = await queryOne(db, "SELECT * FROM players WHERE id = ?", [newPlrId]);
    return mapPlayer(row!);
  },
};
