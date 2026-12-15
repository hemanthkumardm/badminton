import { createClient, type Client, type InValue, type ResultSet } from "@libsql/client";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  Expense,
  Group,
  LedgerEntry,
  Match,
  Player,
  Poll,
  PollVote,
} from "./types";

export interface DbExecutor {
  execute(stmt: { sql: string; args?: InValue[] } | string): Promise<ResultSet>;
}

declare global {
  var __libsqlClient: Client | undefined;
  var __libsqlInitPromise: Promise<Client> | undefined;
}

export function getTodayDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function newId(prefix = ""): string {
  const raw = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return prefix ? `${prefix}_${raw}` : raw;
}

export function hashPin(pin: string): string {
  return crypto.createHash("sha256").update(`smash:${pin}`).digest("hex");
}

function createLibsqlClient(): Client {
  if (globalThis.__libsqlClient) {
    return globalThis.__libsqlClient;
  }

  const remoteUrl = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (remoteUrl) {
    const client = createClient({
      url: remoteUrl,
      ...(authToken ? { authToken } : {}),
    });
    globalThis.__libsqlClient = client;
    return client;
  }

  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  if (!fs.existsSync(/*turbopackIgnore: true*/ dataDir)) {
    fs.mkdirSync(/*turbopackIgnore: true*/ dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, "badminton.db");
  const client = createClient({
    url: `file:${dbPath}`,
  });
  globalThis.__libsqlClient = client;
  return client;
}

export async function getDb(): Promise<Client> {
  const client = createLibsqlClient();
  if (!globalThis.__libsqlInitPromise) {
    globalThis.__libsqlInitPromise = initializeSchemaAndSeed(client).catch((err) => {
      globalThis.__libsqlInitPromise = undefined;
      throw err;
    });
  }
  return globalThis.__libsqlInitPromise;
}

export async function queryOne(
  db: DbExecutor,
  sql: string,
  args: InValue[] = []
): Promise<Record<string, unknown> | undefined> {
  const res = await db.execute({ sql, args });
  return res.rows[0] as unknown as Record<string, unknown> | undefined;
}

export async function queryAll(
  db: DbExecutor,
  sql: string,
  args: InValue[] = []
): Promise<Record<string, unknown>[]> {
  const res = await db.execute({ sql, args });
  return res.rows as unknown as Record<string, unknown>[];
}

async function initializeSchemaAndSeed(client: Client): Promise<Client> {
  await client.execute("PRAGMA foreign_keys = ON;");

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      invite_code TEXT UNIQUE NOT NULL,
      default_time TEXT NOT NULL DEFAULT '18:30',
      time_options TEXT NOT NULL,
      default_courts INTEGER NOT NULL DEFAULT 1,
      default_target_points INTEGER NOT NULL DEFAULT 21,
      win_points INTEGER NOT NULL DEFAULT 3,
      close_loss_points INTEGER NOT NULL DEFAULT 1,
      close_loss_margin INTEGER NOT NULL DEFAULT 3,
      attendance_points INTEGER NOT NULL DEFAULT 1,
      upset_bonus INTEGER NOT NULL DEFAULT 1,
      rating_k_factor REAL NOT NULL DEFAULT 0.30,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '🏸',
      skill_tier INTEGER NOT NULL DEFAULT 2,
      singles_rating REAL NOT NULL DEFAULT 0.0,
      doubles_rating REAL NOT NULL DEFAULT 0.0,
      pin_hash TEXT,
      is_admin INTEGER NOT NULL DEFAULT 0,
      is_guest INTEGER NOT NULL DEFAULT 0,
      claimed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      poll_date TEXT NOT NULL,
      title TEXT NOT NULL,
      target_time TEXT NOT NULL,
      time_options TEXT NOT NULL,
      courts_available INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'open',
      reminder_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(group_id, poll_date)
    );

    CREATE TABLE IF NOT EXISTS poll_votes (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      preferred_time TEXT,
      bringing_shuttles INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(poll_id, player_id)
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      match_date TEXT NOT NULL,
      court_number INTEGER NOT NULL DEFAULT 1,
      mode TEXT NOT NULL DEFAULT 'doubles',
      format_label TEXT NOT NULL DEFAULT 'Balanced',
      target_points INTEGER NOT NULL DEFAULT 21,
      win_by_two INTEGER NOT NULL DEFAULT 1,
      team_a_ids TEXT NOT NULL,
      team_b_ids TEXT NOT NULL,
      score_a INTEGER NOT NULL DEFAULT 0,
      score_b INTEGER NOT NULL DEFAULT 0,
      score_history TEXT NOT NULL DEFAULT '[]',
      rating_changes TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'queued',
      winner TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS points_ledger (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      match_id TEXT REFERENCES matches(id) ON DELETE CASCADE,
      ledger_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      points INTEGER NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      expense_date TEXT NOT NULL,
      title TEXT NOT NULL,
      amount REAL NOT NULL,
      paid_by_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      split_player_ids TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  await seedInitialGroupIfEmpty(client);
  return client;
}

async function seedInitialGroupIfEmpty(client: Client) {
  const row = await queryOne(client, "SELECT COUNT(*) as cnt FROM groups");
  if (Number(row?.cnt ?? 0) > 0) return;

  const now = new Date().toISOString();
  const today = getTodayDate();
  const groupId = "grp_family_default";
  const timeOptions = ["06:30", "07:00", "18:00", "18:30", "19:00", "19:30"];

  await client.execute({
    sql: `INSERT OR IGNORE INTO groups (
      id, name, invite_code, default_time, time_options, default_courts,
      default_target_points, win_points, close_loss_points, close_loss_margin,
      attendance_points, upset_bonus, rating_k_factor, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      groupId,
      "Family Smashers",
      "FAMILY",
      "18:30",
      JSON.stringify(timeOptions),
      1,
      21,
      3,
      1,
      3,
      1,
      1,
      0.3,
      now,
    ],
  });

  const seedPlayers = [
    { id: "plr_hemanth", name: "Hemanth", avatar: "⚡", tier: 2, admin: 1 },
    { id: "plr_dad", name: "Dad", avatar: "🦁", tier: 2, admin: 1 },
    { id: "plr_mom", name: "Mom", avatar: "🌟", tier: 2, admin: 0 },
    { id: "plr_priya", name: "Priya", avatar: "🔥", tier: 2, admin: 0 },
    { id: "plr_arjun", name: "Arjun", avatar: "🦊", tier: 2, admin: 0 },
    { id: "plr_karthik", name: "Karthik", avatar: "🐼", tier: 1, admin: 0 },
    { id: "plr_sneha", name: "Sneha", avatar: "🦋", tier: 2, admin: 0 },
  ];

  for (const p of seedPlayers) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO players (
        id, group_id, name, avatar, skill_tier, singles_rating, doubles_rating, pin_hash, is_admin, is_guest, claimed, created_at
      ) VALUES (?, ?, ?, ?, ?, 0.0, 0.0, NULL, ?, 0, 0, ?)`,
      args: [p.id, groupId, p.name, p.avatar, p.tier, p.admin, now],
    });
  }

  const pollId = newId("poll");
  await client.execute({
    sql: `INSERT OR IGNORE INTO polls (
      id, group_id, poll_date, title, target_time, time_options, courts_available, status, reminder_note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    args: [
      pollId,
      groupId,
      today,
      "Today's Family Badminton",
      "18:30",
      JSON.stringify(timeOptions),
      1,
      "Bring water & extra shuttles!",
      now,
    ],
  });

  const createdPoll = await queryOne(
    client,
    "SELECT id FROM polls WHERE group_id = ? AND poll_date = ?",
    [groupId, today]
  );
  const actualPollId = String(createdPoll?.id ?? pollId);

  const seedVotes = [
    { playerId: "plr_hemanth", status: "in", time: "18:30", shuttles: 1 },
    { playerId: "plr_dad", status: "in", time: "18:30", shuttles: 0 },
    { playerId: "plr_priya", status: "in", time: "18:30", shuttles: 0 },
    { playerId: "plr_arjun", status: "in", time: "19:00", shuttles: 0 },
    { playerId: "plr_sneha", status: "in", time: "18:30", shuttles: 0 },
    { playerId: "plr_karthik", status: "maybe", time: "19:00", shuttles: 0 },
  ];

  for (const v of seedVotes) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO poll_votes (id, poll_id, player_id, status, preferred_time, bringing_shuttles, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '', ?)`,
      args: [newId("vote"), actualPollId, v.playerId, v.status, v.time, v.shuttles, now],
    });
  }
}

export function mapGroup(row: Record<string, unknown>): Group {
  return {
    id: String(row.id),
    name: String(row.name),
    invite_code: String(row.invite_code),
    default_time: String(row.default_time),
    time_options: JSON.parse(String(row.time_options || "[]")),
    default_courts: Number(row.default_courts),
    default_target_points: Number(row.default_target_points),
    win_points: Number(row.win_points),
    close_loss_points: Number(row.close_loss_points),
    close_loss_margin: Number(row.close_loss_margin),
    attendance_points: Number(row.attendance_points),
    upset_bonus: Number(row.upset_bonus),
    rating_k_factor: Number(row.rating_k_factor ?? 0.3),
    created_at: String(row.created_at),
  };
}

export function mapPlayer(row: Record<string, unknown>): Player {
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    name: String(row.name),
    avatar: String(row.avatar),
    skill_tier: Number(row.skill_tier),
    singles_rating: Number(row.singles_rating ?? 0),
    doubles_rating: Number(row.doubles_rating ?? 0),
    has_pin: Boolean(row.pin_hash),
    is_admin: Boolean(row.is_admin),
    is_guest: Boolean(row.is_guest),
    claimed: Boolean(row.claimed),
    created_at: String(row.created_at),
  };
}

export function mapPoll(row: Record<string, unknown>): Poll {
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    poll_date: String(row.poll_date),
    title: String(row.title),
    target_time: String(row.target_time),
    time_options: JSON.parse(String(row.time_options || "[]")),
    courts_available: Number(row.courts_available),
    status: row.status as Poll["status"],
    reminder_note: String(row.reminder_note || ""),
    created_at: String(row.created_at),
  };
}

export function mapVote(row: Record<string, unknown>): PollVote {
  return {
    id: String(row.id),
    poll_id: String(row.poll_id),
    player_id: String(row.player_id),
    status: row.status as PollVote["status"],
    preferred_time: row.preferred_time ? String(row.preferred_time) : null,
    bringing_shuttles: Boolean(row.bringing_shuttles),
    note: String(row.note || ""),
    updated_at: String(row.updated_at),
  };
}

export function mapMatch(row: Record<string, unknown>): Match {
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    match_date: String(row.match_date),
    court_number: Number(row.court_number),
    mode: row.mode as Match["mode"],
    format_label: row.format_label as Match["format_label"],
    target_points: Number(row.target_points),
    win_by_two: Boolean(row.win_by_two),
    team_a_ids: JSON.parse(String(row.team_a_ids || "[]")),
    team_b_ids: JSON.parse(String(row.team_b_ids || "[]")),
    score_a: Number(row.score_a),
    score_b: Number(row.score_b),
    score_history: JSON.parse(String(row.score_history || "[]")),
    rating_changes: JSON.parse(String(row.rating_changes || "[]")),
    status: row.status as Match["status"],
    winner: row.winner ? (String(row.winner) as "A" | "B") : null,
    started_at: row.started_at ? String(row.started_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    created_at: String(row.created_at),
  };
}

export function mapLedger(row: Record<string, unknown>): LedgerEntry {
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    player_id: String(row.player_id),
    match_id: row.match_id ? String(row.match_id) : null,
    ledger_date: String(row.ledger_date),
    reason: row.reason as LedgerEntry["reason"],
    points: Number(row.points),
    description: String(row.description),
    created_at: String(row.created_at),
  };
}

export function mapExpense(row: Record<string, unknown>): Expense {
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    expense_date: String(row.expense_date),
    title: String(row.title),
    amount: Number(row.amount),
    paid_by_player_id: String(row.paid_by_player_id),
    split_player_ids: JSON.parse(String(row.split_player_ids || "[]")),
    created_at: String(row.created_at),
  };
}

export async function ensureTodayPoll(db: DbExecutor, group: Group): Promise<Poll> {
  const today = getTodayDate();
  const existing = await queryOne(
    db,
    "SELECT * FROM polls WHERE group_id = ? AND poll_date = ?",
    [group.id, today]
  );

  if (existing) {
    return mapPoll(existing);
  }

  const now = new Date().toISOString();
  const id = newId("poll");
  await db.execute({
    sql: `INSERT OR IGNORE INTO polls (
      id, group_id, poll_date, title, target_time, time_options, courts_available, status, reminder_note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', '', ?)`,
    args: [
      id,
      group.id,
      today,
      "Today's Family Badminton",
      group.default_time,
      JSON.stringify(group.time_options),
      group.default_courts,
      now,
    ],
  });

  const created = await queryOne(
    db,
    "SELECT * FROM polls WHERE group_id = ? AND poll_date = ?",
    [group.id, today]
  );
  return mapPoll(created!);
}
