export type PollStatus = "in" | "maybe" | "out";

export type MatchMode = "doubles" | "singles";
export type RotationFormat =
  | "Balanced"
  | "Americano"
  | "King of Court"
  | "Random"
  | "Manual";
export type MatchStatus = "queued" | "live" | "completed";

export interface Group {
  id: string;
  name: string;
  invite_code: string;
  default_time: string;
  time_options: string[];
  default_venue: string;
  venue_options: string[];
  default_courts: number;
  default_target_points: number;
  win_points: number;
  close_loss_points: number;
  close_loss_margin: number;
  attendance_points: number;
  upset_bonus: number;
  rating_k_factor: number;
  created_at: string;
}

export interface Player {
  id: string;
  group_id: string;
  player_code: string;
  name: string;
  avatar: string;
  upi_id: string;
  skill_tier: number;
  singles_rating: number;
  doubles_rating: number;
  has_pin: boolean;
  is_admin: boolean;
  is_guest: boolean;
  claimed: boolean;
  created_at: string;
}

export interface Poll {
  id: string;
  group_id: string;
  poll_date: string;
  title: string;
  target_time: string;
  time_options: string[];
  venue: string;
  court_number: number;
  courts_available: number;
  status: "open" | "locked" | "completed";
  reminder_note: string;
  created_at: string;
}

export interface PollVote {
  id: string;
  poll_id: string;
  player_id: string;
  status: PollStatus;
  preferred_time: string | null;
  bringing_shuttles: boolean;
  note: string;
  updated_at: string;
}

export interface MatchRatingChange {
  playerId: string;
  mode: MatchMode;
  before: number;
  after: number;
  delta: number;
  expectedWin: number;
}

export interface Match {
  id: string;
  group_id: string;
  match_date: string;
  court_number: number;
  mode: MatchMode;
  format_label: RotationFormat;
  target_points: number;
  win_by_two: boolean;
  team_a_ids: string[];
  team_b_ids: string[];
  score_a: number;
  score_b: number;
  score_history: ("A" | "B")[];
  rating_changes: MatchRatingChange[];
  status: MatchStatus;
  winner: "A" | "B" | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface LedgerEntry {
  id: string;
  group_id: string;
  player_id: string;
  match_id: string | null;
  ledger_date: string;
  reason: "win" | "close_loss" | "upset_bonus" | "attendance" | "streak_bonus";
  points: number;
  description: string;
  created_at: string;
}

export type PaymentMethod = "UPI" | "Cash" | "Offset";

export interface PaymentRecord {
  method: PaymentMethod;
  paid_at: string;
}

export interface Expense {
  id: string;
  group_id: string;
  expense_date: string;
  title: string;
  amount: number;
  paid_by_player_id: string;
  split_player_ids: string[];
  paid_player_ids: string[];
  paid_details: Record<string, PaymentRecord>;
  created_at: string;
}

export interface Settlement {
  id: string;
  group_id: string;
  from_player_id: string;
  to_player_id: string;
  amount: number;
  method?: PaymentMethod;
  covers_expenses?: boolean;
  settled_at: string;
}

export interface PlayerStats {
  player: Player;
  points: number;
  todayPoints: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  singlesWins: number;
  singlesLosses: number;
  doublesWins: number;
  doublesLosses: number;
  winRate: number;
  pointDiff: number;
  currentStreak: number;
  bestStreak: number;
  badges: { id: string; icon: string; label: string; detail: string }[];
}

export interface DuoStats {
  playerIds: [string, string];
  names: [string, string];
  avatars: [string, string];
  games: number;
  wins: number;
  winRate: number;
}

export interface FriendRecentMatch {
  id: string;
  match_date: string;
  mode: MatchMode;
  score_a: number;
  score_b: number;
  won: boolean;
  rating_delta: number;
  opponent_summary: string;
  completed_at: string | null;
}

export interface FriendSummary {
  player_id: string;
  player_code: string;
  group_id: string;
  group_name: string;
  name: string;
  avatar: string;
  singles_rating: number;
  doubles_rating: number;
  matches_played: number;
  wins: number;
  losses: number;
  win_rate: number;
  current_streak: number;
  best_streak: number;
  added_at: string;
  recent_matches: FriendRecentMatch[];
}

export type NotificationType = "game_invite" | "friend_added";
export type NotificationStatus = "unread" | "accepted" | "declined" | "read";

export interface PlayerNotification {
  id: string;
  to_player_id: string;
  from_player_id: string;
  from_player_code: string;
  from_name: string;
  from_avatar: string;
  group_id: string;
  group_name: string;
  invite_code: string;
  type: NotificationType;
  title: string;
  message: string;
  status: NotificationStatus;
  created_at: string;
}

export interface DashboardState {
  group: Group;
  players: Player[];
  currentPlayer: Player | null;
  todayDate: string;
  poll: Poll;
  votes: PollVote[];
  matches: Match[];
  leaderboard: PlayerStats[];
  topDuos: DuoStats[];
  recentLedger: (LedgerEntry & { player_name: string; player_avatar: string })[];
  expenses: Expense[];
  settlements: Settlement[];
  friends: FriendSummary[];
  notifications: PlayerNotification[];
}

export interface StandaloneHubState {
  needsGroup: true;
  currentPlayer: Player | null;
  summary: FriendSummary | null;
  friends: FriendSummary[];
  notifications: PlayerNotification[];
}
