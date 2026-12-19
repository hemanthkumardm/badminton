import type {
  DashboardState,
  Expense,
  FriendSummary,
  Group,
  Match,
  PaymentMethod,
  Player,
  PlayerNotification,
  PollStatus,
  PollVote,
  RotationFormat,
  Settlement,
  StandaloneHubState,
} from "./types";

export interface StoreError {
  status: number;
  message: string;
  needsPin?: boolean;
}

export class StoreException extends Error {
  status: number;
  needsPin?: boolean;
  constructor(status: number, message: string, needsPin?: boolean) {
    super(message);
    this.status = status;
    this.needsPin = needsPin;
  }
}

export interface BadmintonStore {
  backendName: "firebase-firestore" | "local-sqlite";
  getHealth(): Promise<{ ok: boolean; mode: string; groups: number }>;
  resolveGroup(groupId?: string | null, inviteCode?: string | null): Promise<Group | null>;
  ensureStaticGroup(): Promise<Group>;
  getDashboardState(params: {
    groupId?: string | null;
    playerId?: string | null;
    inviteCode?: string | null;
  }): Promise<DashboardState | null>;

  createGroup(input: {
    name: string;
    adminName: string;
    adminAvatar: string;
    adminPin: string;
    existingPlayerId?: string | null;
    defaultVenue?: string;
    defaultTime?: string;
    defaultCourts?: number;
    defaultTargetPoints?: number;
  }): Promise<{ group: Group; playerId: string }>;

  updateGroupSettings(
    groupId: string,
    input: {
      name?: string;
      defaultTime?: string;
      defaultVenue?: string;
      addVenueOption?: string;
      defaultCourts?: number;
      defaultTargetPoints?: number;
      winPoints?: number;
      closeLossPoints?: number;
      attendancePoints?: number;
      upsetBonus?: number;
      ratingKFactor?: number;
    }
  ): Promise<void>;

  claimOrSwitchPlayer(input: {
    groupId: string;
    playerId: string;
    action: "claim" | "switch";
    pin?: string;
  }): Promise<Player>;

  setPlayerPin(input: {
    groupId: string;
    playerId: string;
    currentPin?: string;
    newPin: string;
  }): Promise<Player>;

  hasLiveMatch(groupId: string): Promise<boolean>;

  createPlayer(input: {
    groupId: string;
    name: string;
    avatar: string;
    skillTier: number;
    isGuest: boolean;
    pin?: string;
  }): Promise<Player>;

  deletePlayer(input: {
    groupId: string;
    playerId: string;
    requesterId?: string | null;
  }): Promise<void>;

  castVote(input: {
    groupId: string;
    playerId: string;
    cookiePlayerId?: string | null;
    status: PollStatus;
    preferredTime?: string | null;
    bringingShuttles: boolean;
    note: string;
  }): Promise<PollVote>;

  updatePoll(
    groupId: string,
    input: {
      title?: string;
      targetTime?: string;
      addTimeOption?: string;
      venue?: string;
      addVenueOption?: string;
      courtNumber?: number;
      courtsAvailable?: number;
      status?: "open" | "locked" | "completed";
      reminderNote?: string;
    }
  ): Promise<void>;

  getCalendarInfo(groupId: string): Promise<{
    groupName: string;
    pollId: string;
    pollDate: string;
    targetTime: string;
    venue: string;
    courtNumber: number;
    reminderNote: string;
    inNames: string[];
  } | null>;

  createGeneratedMatches(input: {
    groupId: string;
    presentPlayerIds: string[];
    courtsAvailable?: number;
    format: RotationFormat;
    targetPoints?: number;
    winByTwo: boolean;
    startImmediately: boolean;
  }): Promise<{ matches: Match[]; benchPlayerIds: string[] }>;

  createManualMatch(input: {
    groupId: string;
    teamAIds: string[];
    teamBIds: string[];
    courtNumber: number;
    targetPoints?: number;
    winByTwo: boolean;
    matchDate?: string;
  }): Promise<Match>;

  recordDoublesResult(input: {
    groupId: string;
    teamAIds: string[];
    teamBIds: string[];
    scoreA: number;
    scoreB: number;
    matchDate?: string;
  }): Promise<Match>;

  scoreMatch(input: {
    groupId: string;
    matchId: string;
    action:
      | "point_a"
      | "point_b"
      | "sub_a"
      | "sub_b"
      | "undo"
      | "set_final"
      | "finish_now"
      | "reset"
      | "start"
      | "delete";
    scoreA?: number;
    scoreB?: number;
    autoNext?: boolean;
    actorPlayerId?: string;
    sharedMode?: boolean;
  }): Promise<{ deleted?: boolean; match?: Match; nextMatch?: Match }>;

  deleteMatch(groupId: string, matchId: string): Promise<{ deleted: true }>;

  createExpense(input: {
    groupId: string;
    title: string;
    amount: number;
    paidByPlayerId: string;
    splitPlayerIds: string[];
    expenseDate?: string;
  }): Promise<Expense>;

  updateExpensePayments(input: {
    groupId: string;
    expenseId: string;
    paidPlayerIds: string[];
    method?: PaymentMethod;
    actorPlayerId?: string;
  }): Promise<Expense>;

  deleteExpense(groupId: string, expenseId: string): Promise<void>;

  createSettlement(input: {
    groupId: string;
    fromPlayerId: string;
    toPlayerId: string;
    amount: number;
    method?: PaymentMethod;
    syncOnly?: boolean;
  }): Promise<Settlement>;

  updatePlayerUpi(input: {
    groupId: string;
    playerId: string;
    upiId: string;
  }): Promise<Player>;

  addFriend(input: {
    ownerGroupId?: string | null;
    ownerPlayerId: string;
    friendCode: string;
  }): Promise<FriendSummary>;

  getHubOnlyState(playerId?: string | null): Promise<StandaloneHubState>;

  createStandalonePlayer(input: {
    name: string;
    avatar: string;
    skillTier: number;
    pin: string;
  }): Promise<Player>;

  signInStandalonePlayer(input: {
    playerCode: string;
    pin: string;
  }): Promise<{ player: Player; homeGroupId?: string | null }>;

  joinGroupWithExistingPlayer(input: {
    groupId: string;
    existingPlayerId: string;
  }): Promise<Player>;

  removeFriend(input: {
    ownerPlayerId: string;
    friendPlayerId: string;
  }): Promise<void>;

  sendGameInvite(input: {
    fromGroupId: string;
    fromPlayerId: string;
    toPlayerId: string;
    customNote?: string;
  }): Promise<PlayerNotification>;

  respondNotification(input: {
    playerId: string;
    currentGroupId?: string | null;
    notificationId: string;
    action: "accept" | "decline" | "read";
  }): Promise<{ inviteCode?: string; groupId?: string; joinedPlayerId?: string }>;
}
