import { createClient, type Client, type InValue, type ResultSet } from "@libsql/client";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  Expense,
  Group,
  LedgerEntry,
  Match,
  PaymentRecord,
  Player,
  PlayerNotification,
  Poll,
  PollVote,
  Settlement,
} from "./types";

export const STATIC_GROUP_NAME = "DBS OJIs";
export const STATIC_GROUP_ID = "grp_dbsojis";
export const STATIC_INVITE_CODE = "DBSOJI";

export interface DbExecutor {
  execute(stmt: { sql: string; args?: InValue[] } | string): Promise<ResultSet>;
}

export const DEFAULT_VENUE_OPTIONS = [
  "Vision Arena",
  "Vanasiri",
  "BBMP",
  "JP",
];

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

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateSixCharCode(): string {
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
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
      default_venue TEXT NOT NULL DEFAULT 'Vision Arena',
      venue_options TEXT NOT NULL DEFAULT '["Vision Arena","Vanasiri","BBMP","JP"]',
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
      player_code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '🏸',
      upi_id TEXT NOT NULL DEFAULT '',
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
      venue TEXT NOT NULL DEFAULT 'Vision Arena',
      court_number INTEGER NOT NULL DEFAULT 1,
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
      paid_player_ids TEXT NOT NULL DEFAULT '[]',
      paid_details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settlements (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      from_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      to_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'UPI',
      covers_expenses INTEGER NOT NULL DEFAULT 0,
      settled_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS standalone_players (
      id TEXT PRIMARY KEY,
      player_code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '🏸',
      skill_tier INTEGER NOT NULL DEFAULT 2,
      singles_rating REAL NOT NULL DEFAULT 0.0,
      doubles_rating REAL NOT NULL DEFAULT 0.0,
      pin_hash TEXT NOT NULL,
      home_group_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY,
      owner_player_id TEXT NOT NULL,
      friend_player_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(owner_player_id, friend_player_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      to_player_id TEXT NOT NULL,
      from_player_id TEXT NOT NULL,
      from_player_code TEXT NOT NULL,
      from_name TEXT NOT NULL,
      from_avatar TEXT NOT NULL,
      group_id TEXT NOT NULL,
      group_name TEXT NOT NULL,
      invite_code TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unread',
      created_at TEXT NOT NULL
    );
  `);

  // Safe additive migrations for existing local SQLite DB files
  const migrations = [
    "ALTER TABLE groups ADD COLUMN default_venue TEXT NOT NULL DEFAULT 'Vision Arena'",
    `ALTER TABLE groups ADD COLUMN venue_options TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_VENUE_OPTIONS)}'`,
    "ALTER TABLE polls ADD COLUMN venue TEXT NOT NULL DEFAULT 'Vision Arena'",
    "ALTER TABLE polls ADD COLUMN court_number INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE players ADD COLUMN player_code TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE players ADD COLUMN upi_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE expenses ADD COLUMN paid_player_ids TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE expenses ADD COLUMN paid_details TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE settlements ADD COLUMN method TEXT NOT NULL DEFAULT 'UPI'",
    "ALTER TABLE settlements ADD COLUMN covers_expenses INTEGER NOT NULL DEFAULT 0",
  ];
  for (const sql of migrations) {
    try {
      await client.execute(sql);
    } catch {
      // Column already exists
    }
  }
  return client;
}

export function mapGroup(row: Record<string, unknown>): Group {
  return {
    id: String(row.id),
    name: String(row.name),
    invite_code: String(row.invite_code),
    default_time: String(row.default_time),
    time_options: JSON.parse(String(row.time_options || "[]")),
    default_venue: String(row.default_venue || "Vision Arena"),
    venue_options: row.venue_options
      ? JSON.parse(String(row.venue_options))
      : DEFAULT_VENUE_OPTIONS,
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
    player_code: String(row.player_code || ""),
    name: String(row.name),
    avatar: String(row.avatar),
    upi_id: String(row.upi_id || ""),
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

export function mapNotification(row: Record<string, unknown>): PlayerNotification {
  return {
    id: String(row.id),
    to_player_id: String(row.to_player_id),
    from_player_id: String(row.from_player_id),
    from_player_code: String(row.from_player_code),
    from_name: String(row.from_name),
    from_avatar: String(row.from_avatar || "🏸"),
    group_id: String(row.group_id),
    group_name: String(row.group_name),
    invite_code: String(row.invite_code),
    type: (row.type as PlayerNotification["type"]) || "game_invite",
    title: String(row.title),
    message: String(row.message),
    status: (row.status as PlayerNotification["status"]) || "unread",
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
    venue: String(row.venue || "Vision Arena"),
    court_number: Number(row.court_number ?? 1),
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

function normalizePaidDetails(
  raw: Record<string, PaymentRecord>
): Record<string, PaymentRecord> {
  const out: Record<string, PaymentRecord> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!val || typeof val !== "object") continue;
    out[key] = {
      method: val.method === "Offset" ? "Offset" : "UPI",
      paid_at: String(val.paid_at || ""),
    };
  }
  return out;
}

export function mapExpense(row: Record<string, unknown>): Expense {
  const paidBy = String(row.paid_by_player_id);
  const splitIds: string[] = JSON.parse(String(row.split_player_ids || "[]"));
  let paidIds: string[] = [];
  try {
    paidIds = JSON.parse(String(row.paid_player_ids || "[]"));
  } catch {
    paidIds = [];
  }
  if (!Array.isArray(paidIds) || paidIds.length === 0) {
    paidIds = [paidBy];
  } else if (!paidIds.includes(paidBy)) {
    paidIds = [paidBy, ...paidIds];
  }
  let paidDetails: Record<string, PaymentRecord> = {};
  try {
    const parsed = JSON.parse(String(row.paid_details || "{}"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      paidDetails = parsed as Record<string, PaymentRecord>;
    }
  } catch {
    paidDetails = {};
  }
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    expense_date: String(row.expense_date),
    title: String(row.title),
    amount: Number(row.amount),
    paid_by_player_id: paidBy,
    split_player_ids: splitIds,
    paid_player_ids: paidIds,
    paid_details: normalizePaidDetails(paidDetails),
    created_at: String(row.created_at),
  };
}

export function mapSettlement(row: Record<string, unknown>): Settlement {
  return {
    id: String(row.id),
    group_id: String(row.group_id),
    from_player_id: String(row.from_player_id),
    to_player_id: String(row.to_player_id),
    amount: Number(row.amount),
    method: "UPI",
    covers_expenses: Boolean(row.covers_expenses),
    settled_at: String(row.settled_at),
  };
}

export function normalizeExpense(raw: Partial<Expense> & Record<string, unknown>): Expense {
  const paidBy = String(raw.paid_by_player_id || "");
  const splitIds = Array.isArray(raw.split_player_ids)
    ? raw.split_player_ids.map(String)
    : [];
  const paidIdsRaw = Array.isArray(raw.paid_player_ids)
    ? raw.paid_player_ids.map(String)
    : [];
  const paidIds = paidIdsRaw.length === 0 ? [paidBy] : paidIdsRaw.includes(paidBy)
    ? paidIdsRaw
    : [paidBy, ...paidIdsRaw];
  const rawDetails =
    raw.paid_details && typeof raw.paid_details === "object" && !Array.isArray(raw.paid_details)
      ? (raw.paid_details as Record<string, PaymentRecord>)
      : {};
  return {
    id: String(raw.id),
    group_id: String(raw.group_id),
    expense_date: String(raw.expense_date),
    title: String(raw.title),
    amount: Number(raw.amount),
    paid_by_player_id: paidBy,
    split_player_ids: splitIds,
    paid_player_ids: paidIds,
    paid_details: normalizePaidDetails(rawDetails),
    created_at: String(raw.created_at),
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
      id, group_id, poll_date, title, target_time, time_options, venue, court_number, courts_available, status, reminder_note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'open', '', ?)`,
    args: [
      id,
      group.id,
      today,
      "Today's Badminton Session",
      group.default_time,
      JSON.stringify(group.time_options),
      group.default_venue,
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
