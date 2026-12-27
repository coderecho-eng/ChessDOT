import type { Key } from '@lichess-org/chessground/types';

export type Color = 'white' | 'black';
export type TimeControl = 'bullet' | 'blitz3' | 'blitz5' | 'rapid';
export type TenchDifficulty = 'easy' | 'medium' | 'hard';
export type FinishKind = 'checkmate' | 'stalemate' | 'draw' | 'resign' | 'timeout' | 'abandon';

export interface PublicUser {
  id: string;
  username: string;
  cdr: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  username: string;
  cdr: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
}

export interface PlayerMeta {
  username: string;
  cdr: number | null;
  isGuest: boolean;
}

export interface PlayerRatingChange {
  before: number;
  after: number;
  delta: number;
  kFactor: number;
  expectedScore: number;
}

export interface CdrMatchResult {
  white: PlayerRatingChange;
  black: PlayerRatingChange;
}

export interface PresencePayload {
  onlinePlayers: number;
  activeGames: number;
}

export type TournamentFormat = 'league' | 'knockout';
export type TournamentStatus = 'active' | 'completed';
export type MatchStatus = 'waiting' | 'pending' | 'playing' | 'finished';

export interface TournamentParticipant {
  userId: string;
  username: string;
  cdr: number;
}

export interface TournamentMatch {
  id: string;
  round: number;
  position: number;
  whiteId: string | null;
  whiteName: string | null;
  blackId: string | null;
  blackName: string | null;
  status: MatchStatus;
  winnerId: string | null;
  resultKind: string | null;
  gameId: string | null;
  nextMatchId: string | null;
  nextSlot: 'white' | 'black' | null;
}

export interface LeagueStanding {
  rank: number;
  userId: string;
  username: string;
  cdr: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
}

export interface TournamentView {
  id: string;
  name: string;
  creatorId: string;
  creatorUsername: string;
  format: TournamentFormat;
  timeControl: TimeControl;
  status: TournamentStatus;
  participants: TournamentParticipant[];
  matches: TournamentMatch[];
  standings: LeagueStanding[];
  totalRounds: number;
  championId: string | null;
  championUsername: string | null;
  createdAt: string;
}

export type TournamentMatchStartResult =
  | { ok: true; gameId: string; playerKey: string }
  | { ok: false; error: string };

export interface MoveInput {
  from: string;
  to: string;
  promotion?: 'q' | 'r' | 'b' | 'n';
}

export interface GameSnapshot {
  gameId: string;
  fen: string;
  color: Color;
  turnColor: Color;
  dests: Record<string, string[]>;
  promotions: MoveInput[];
  clocks: Record<Color, number>;
  initialMs: number;
  clockUpdatedAt: number;
  timeControl: TimeControl;
  incrementMs: number;
  rated: boolean;
  players: Partial<Record<Color, PlayerMeta>>;
  cdrChanges: CdrMatchResult | null;
  history: string[];
  lastMove: [Key, Key] | null;
  lastMoveCapture: boolean;
  moveId: number;
  checkSquare: string | null;
  status: 'waiting' | 'playing' | 'finished';
  result: {
    kind: FinishKind;
    winner: Color | null;
  } | null;
  playerCount: number;
  drawOfferBy: Color | null;
  opponentDisconnected: { deadlineAt: number } | null;
}

export type CreateResult =
  | { ok: true; gameId: string; color: Color; snapshot: GameSnapshot }
  | { ok: false; error: string };

export type JoinResult =
  | { ok: true; color: Color; playerKey: string; snapshot: GameSnapshot }
  | { ok: false; error: string };

export type MatchmakingJoinResult =
  | { ok: true; rated: boolean; timeControl: TimeControl }
  | { ok: false; error: string };

export interface ServerToClientEvents {
  'game:state': (snapshot: GameSnapshot) => void;
  'game:clock': (update: { gameId: string; clocks: Record<Color, number>; clockUpdatedAt: number }) => void;
  'game:error': (message: string) => void;
  'matchmaking:searching': (payload: { timeControl: TimeControl; rated: boolean; range: number | 'all'; elapsedMs: number }) => void;
  'matchmaking:found': (payload: { gameId: string; color: Color; playerKey: string }) => void;
  'presence:update': (payload: PresencePayload) => void;
  'auth:user': (user: PublicUser) => void;
  'tournament:update': (tournament: TournamentView) => void;
}

export interface ClientToServerEvents {
  'auth:set': (input: { token: string | null }, callback?: (user: PublicUser | null) => void) => void;
  'game:create': (
    input: { playerKey: string; timeControl: TimeControl },
    callback: (result: CreateResult) => void,
  ) => void;
  'game:join': (
    input: { gameId: string; playerKey: string },
    callback: (result: JoinResult) => void,
  ) => void;
  'game:move': (input: { gameId: string; playerKey: string; move: MoveInput }) => void;
  'game:action': (
    input: {
      gameId: string;
      playerKey: string;
      action: 'resign' | 'draw-offer' | 'draw-accept' | 'draw-decline';
    },
  ) => void;
  'matchmaking:join': (
    input: { playerKey: string; timeControl: TimeControl; rated: boolean },
    callback: (result: MatchmakingJoinResult) => void,
  ) => void;
  'matchmaking:cancel': () => void;
  'tournament:match:start': (
    input: { tournamentId: string; matchId: string },
    callback: (result: TournamentMatchStartResult) => void,
  ) => void;
}
