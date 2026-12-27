import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { Chess, type Color as ChessColor, type Square } from 'chess.js';
import { Server, type Socket } from 'socket.io';
import {
  hashPassword,
  signToken,
  validatePassword,
  validateUsername,
  verifyPassword,
  verifyToken,
} from './auth.js';
import { getDb, initDatabase, toPublicUser, type PublicUser } from './db.js';
import { calculateCdrMatch, type CdrMatchResult } from './elo.js';
import {
  applyMatchOutcome,
  buildTournamentRecord,
  getTournamentDb,
  initTournamentStore,
  toTournamentView,
  type TournamentFormat,
  type TournamentParticipant,
  type TournamentView,
} from './tournaments.js';

type Color = 'white' | 'black';
type TimeControl = 'bullet' | 'blitz3' | 'blitz5' | 'rapid';
type PieceCode = 'q' | 'r' | 'b' | 'n';
type GameStatus = 'waiting' | 'playing' | 'finished';
type FinishKind = 'checkmate' | 'stalemate' | 'draw' | 'resign' | 'timeout' | 'abandon';

interface MoveInput {
  from: string;
  to: string;
  promotion?: PieceCode;
}

interface PlayerMeta {
  username: string;
  cdr: number | null;
  isGuest: boolean;
}

interface GameSnapshot {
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
  lastMove: [string, string] | null;
  lastMoveCapture: boolean;
  moveId: number;
  checkSquare: string | null;
  status: GameStatus;
  result: { kind: FinishKind; winner: Color | null } | null;
  playerCount: number;
  drawOfferBy: Color | null;
  opponentDisconnected: { deadlineAt: number } | null;
}

interface GamePlayer {
  key: string;
  socketId: string;
  userId: string | null;
  username: string;
  cdr: number | null;
  isGuest: boolean;
}

interface Game {
  id: string;
  chess: Chess;
  players: Partial<Record<Color, GamePlayer>>;
  clocks: Record<Color, number>;
  initialMs: number;
  timeControl: TimeControl;
  incrementMs: number;
  rated: boolean;
  cdrChanges: CdrMatchResult | null;
  cdrProcessed: boolean;
  lastTick: number;
  status: GameStatus;
  result: GameSnapshot['result'];
  drawOfferBy: Color | null;
  lastMove: [string, string] | null;
  lastMoveCapture: boolean;
  moveId: number;
  disconnected: Partial<Record<Color, number>>;
  tournamentRef?: { tournamentId: string; matchId: string };
}

interface QueueEntry {
  socketId: string;
  playerKey: string;
  userId: string | null;
  username: string;
  cdr: number;
  isGuest: boolean;
  timeControl: TimeControl;
  rated: boolean;
  joinedAt: number;
  lastReportedRange: number | 'all';
}

interface PresencePayload {
  onlinePlayers: number;
  activeGames: number;
}

interface CreateInput { playerKey: string; timeControl: TimeControl }
interface JoinInput { gameId: string; playerKey: string }
interface MoveEvent { gameId: string; playerKey: string; move: MoveInput }
interface ActionEvent { gameId: string; playerKey: string; action: 'resign' | 'draw-offer' | 'draw-accept' | 'draw-decline' }
interface MatchmakingJoinInput { playerKey: string; timeControl: TimeControl; rated: boolean }
interface AuthSetInput { token: string | null }
interface TournamentMatchStartInput { tournamentId: string; matchId: string }

type CreateResult = { ok: true; gameId: string; color: Color; snapshot: GameSnapshot } | { ok: false; error: string };
type JoinResult = { ok: true; color: Color; playerKey: string; snapshot: GameSnapshot } | { ok: false; error: string };
type MatchmakingJoinResult = { ok: true; rated: boolean; timeControl: TimeControl } | { ok: false; error: string };
type TournamentMatchStartResult = { ok: true; gameId: string; playerKey: string } | { ok: false; error: string };

interface ClientToServerEvents {
  'auth:set': (input: AuthSetInput, callback?: (user: PublicUser | null) => void) => void;
  'game:create': (input: CreateInput, callback: (result: CreateResult) => void) => void;
  'game:join': (input: JoinInput, callback: (result: JoinResult) => void) => void;
  'game:move': (input: MoveEvent) => void;
  'game:action': (input: ActionEvent) => void;
  'matchmaking:join': (input: MatchmakingJoinInput, callback: (result: MatchmakingJoinResult) => void) => void;
  'matchmaking:cancel': () => void;
  'tournament:match:start': (input: TournamentMatchStartInput, callback: (result: TournamentMatchStartResult) => void) => void;
}

interface ServerToClientEvents {
  'game:state': (snapshot: GameSnapshot) => void;
  'game:clock': (update: { gameId: string; clocks: Record<Color, number>; clockUpdatedAt: number }) => void;
  'game:error': (message: string) => void;
  'matchmaking:searching': (payload: { timeControl: TimeControl; rated: boolean; range: number | 'all'; elapsedMs: number }) => void;
  'matchmaking:found': (payload: { gameId: string; color: Color; playerKey: string }) => void;
  'presence:update': (payload: PresencePayload) => void;
  'auth:user': (user: PublicUser) => void;
  'tournament:update': (tournament: TournamentView) => void;
}

interface SocketData {
  user: PublicUser | null;
}

const PORT = Number(process.env.PORT ?? 3000);
const DISCONNECT_GRACE_MS = 30_000;
const controls: Record<TimeControl, { initialMs: number; incrementMs: number }> = {
  bullet: { initialMs: 60_000, incrementMs: 0 },
  blitz3: { initialMs: 180_000, incrementMs: 0 },
  blitz5: { initialMs: 300_000, incrementMs: 0 },
  rapid: { initialMs: 600_000, incrementMs: 0 },
};

const games = new Map<string, Game>();
const matchmakingQueue = new Map<string, QueueEntry>();

const app = express();
app.use(cors({ origin: '*', methods: ['GET', 'POST', 'OPTIONS'] }));
app.use(express.json());

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'chessdot-server',
    storage: getDb().mode,
    onlinePlayers: io.engine.clientsCount,
    activeGames: countActiveGames(),
  });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const usernameCheck = validateUsername(req.body?.username);
    if (!usernameCheck.ok) {
      res.status(400).json({ ok: false, error: usernameCheck.error });
      return;
    }
    const passwordCheck = validatePassword(req.body?.password);
    if (!passwordCheck.ok) {
      res.status(400).json({ ok: false, error: passwordCheck.error });
      return;
    }
    const passwordHash = await hashPassword(passwordCheck.value);
    const created = await getDb().createUser(usernameCheck.value, passwordHash);
    const publicUser = toPublicUser(created);
    const token = signToken(publicUser);
    res.status(201).json({ ok: true, token, user: publicUser });
  } catch (error) {
    if ((error as { code?: string }).code === 'USERNAME_TAKEN') {
      res.status(409).json({ ok: false, error: 'Bu kullanıcı adı zaten alınmış.' });
      return;
    }
    console.error('[AUTH] Register error:', error);
    res.status(500).json({ ok: false, error: 'Kayıt işlemi sırasında sunucu hatası oluştu.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const usernameCheck = validateUsername(req.body?.username);
    if (!usernameCheck.ok) {
      res.status(400).json({ ok: false, error: 'Kullanıcı adı veya şifre hatalı.' });
      return;
    }
    const passwordRaw = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!passwordRaw) {
      res.status(400).json({ ok: false, error: 'Şifre girilmelidir.' });
      return;
    }
    const user = await getDb().findByUsername(usernameCheck.value);
    if (!user) {
      res.status(401).json({ ok: false, error: 'Kullanıcı adı veya şifre hatalı.' });
      return;
    }
    const valid = await verifyPassword(passwordRaw, user.passwordHash);
    if (!valid) {
      res.status(401).json({ ok: false, error: 'Kullanıcı adı veya şifre hatalı.' });
      return;
    }
    const publicUser = toPublicUser(user);
    const token = signToken(publicUser);
    res.json({ ok: true, token, user: publicUser });
  } catch (error) {
    console.error('[AUTH] Login error:', error);
    res.status(500).json({ ok: false, error: 'Giriş işlemi sırasında sunucu hatası oluştu.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const payload = verifyToken(extractBearer(req.headers.authorization));
    if (!payload) {
      res.status(401).json({ ok: false, error: 'Oturum geçersiz veya süresi dolmuş.' });
      return;
    }
    const user = await getDb().findById(payload.sub);
    if (!user) {
      res.status(401).json({ ok: false, error: 'Kullanıcı bulunamadı.' });
      return;
    }
    res.json({ ok: true, user: toPublicUser(user) });
  } catch (error) {
    console.error('[AUTH] Me error:', error);
    res.status(500).json({ ok: false, error: 'Kullanıcı bilgisi alınamadı.' });
  }
});

app.get('/api/leaderboard', async (_req, res) => {
  try {
    const entries = await getDb().getLeaderboard(50);
    res.json({ ok: true, entries });
  } catch (error) {
    console.error('[LEADERBOARD] Error:', error);
    res.status(500).json({ ok: false, error: 'Liderlik tablosu alınamadı.' });
  }
});

app.get('/api/users/lookup', async (req, res) => {
  try {
    const payload = verifyToken(extractBearer(req.headers.authorization));
    if (!payload) {
      res.status(401).json({ ok: false, error: 'Bu işlem için giriş yapmalısınız.' });
      return;
    }
    const rawUsername = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    if (!rawUsername) {
      res.status(400).json({ ok: false, error: 'Kullanıcı adı girin.' });
      return;
    }
    const user = await getDb().findByUsername(rawUsername);
    if (!user) {
      res.status(404).json({ ok: false, error: `"${rawUsername}" adlı kayıtlı oyuncu bulunamadı.` });
      return;
    }
    res.json({ ok: true, user: { id: user.id, username: user.username, cdr: user.cdr } });
  } catch (error) {
    console.error('[USERS] Lookup error:', error);
    res.status(500).json({ ok: false, error: 'Oyuncu aranamadı.' });
  }
});

app.get('/api/tournaments', async (_req, res) => {
  try {
    const records = await getTournamentDb().list();
    res.json({ ok: true, tournaments: records.map(toTournamentView) });
  } catch (error) {
    console.error('[TOURNAMENTS] List error:', error);
    res.status(500).json({ ok: false, error: 'Turnuvalar alınamadı.' });
  }
});

app.get('/api/tournaments/:id', async (req, res) => {
  try {
    const record = await getTournamentDb().findById(req.params.id);
    if (!record) {
      res.status(404).json({ ok: false, error: 'Turnuva bulunamadı.' });
      return;
    }
    res.json({ ok: true, tournament: toTournamentView(record) });
  } catch (error) {
    console.error('[TOURNAMENTS] Detail error:', error);
    res.status(500).json({ ok: false, error: 'Turnuva detayları alınamadı.' });
  }
});

app.post('/api/tournaments', async (req, res) => {
  try {
    const payload = verifyToken(extractBearer(req.headers.authorization));
    if (!payload) {
      res.status(401).json({ ok: false, error: 'Turnuva düzenlemek için giriş yapmalısınız.' });
      return;
    }
    const creator = await getDb().findById(payload.sub);
    if (!creator) {
      res.status(401).json({ ok: false, error: 'Kullanıcı bulunamadı.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 3 || name.length > 50) {
      res.status(400).json({ ok: false, error: 'Turnuva adı 3 ile 50 karakter arasında olmalı.' });
      return;
    }

    const format = req.body?.format as TournamentFormat;
    if (format !== 'league' && format !== 'knockout') {
      res.status(400).json({ ok: false, error: 'Geçersiz turnuva formatı.' });
      return;
    }

    const timeControl = req.body?.timeControl as TimeControl;
    if (!Object.hasOwn(controls, timeControl)) {
      res.status(400).json({ ok: false, error: 'Geçersiz süre seçimi.' });
      return;
    }

    const rawUsernames: unknown[] = Array.isArray(req.body?.usernames) ? req.body.usernames : [];
    const seenIds = new Set<string>([creator.id]);
    const participants: TournamentParticipant[] = [
      { userId: creator.id, username: creator.username, cdr: creator.cdr },
    ];

    for (const raw of rawUsernames) {
      if (typeof raw !== 'string') continue;
      const cleaned = raw.trim();
      if (!cleaned) continue;
      const found = await getDb().findByUsername(cleaned);
      if (!found) {
        res.status(400).json({ ok: false, error: `"${cleaned}" adlı kayıtlı oyuncu bulunamadı.` });
        return;
      }
      if (!seenIds.has(found.id)) {
        seenIds.add(found.id);
        participants.push({ userId: found.id, username: found.username, cdr: found.cdr });
      }
    }

    if (participants.length < 2) {
      res.status(400).json({ ok: false, error: 'Turnuva için en az 2 oyuncu eklemelisiniz.' });
      return;
    }
    if (participants.length > 16) {
      res.status(400).json({ ok: false, error: 'Bir turnuvada en fazla 16 oyuncu olabilir.' });
      return;
    }

    const record = buildTournamentRecord({
      name,
      creator: { userId: creator.id, username: creator.username, cdr: creator.cdr },
      participants,
      format,
      timeControl,
    });
    await getTournamentDb().save(record);
    const view = toTournamentView(record);
    io.emit('tournament:update', view);
    res.status(201).json({ ok: true, tournament: view });
  } catch (error) {
    console.error('[TOURNAMENTS] Create error:', error);
    res.status(500).json({ ok: false, error: 'Turnuva oluşturulamadı.' });
  }
});

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  pingInterval: 10_000,
  pingTimeout: 20_000,
});

function opposite(color: Color): Color {
  return color === 'white' ? 'black' : 'white';
}

function countActiveGames(): number {
  let count = 0;
  for (const game of games.values()) {
    if (game.status === 'playing') count += 1;
  }
  return count;
}

function emitPresence() {
  io.emit('presence:update', {
    onlinePlayers: io.engine.clientsCount,
    activeGames: countActiveGames(),
  });
}

function colorFor(game: Game, playerKey: string, userId?: string | null): Color | undefined {
  if (game.players.white?.key === playerKey) return 'white';
  if (game.players.black?.key === playerKey) return 'black';
  if (userId) {
    if (game.players.white?.userId === userId) return 'white';
    if (game.players.black?.userId === userId) return 'black';
  }
  return undefined;
}

function findKingSquare(game: Game, color: ChessColor): string | null {
  for (const row of game.chess.board()) {
    for (const piece of row) {
      if (piece?.type === 'k' && piece.color === color) return piece.square;
    }
  }
  return null;
}

function buildPlayerMeta(player: GamePlayer | undefined): PlayerMeta | undefined {
  if (!player) return undefined;
  return {
    username: player.username,
    cdr: player.cdr,
    isGuest: player.isGuest,
  };
}

function snapshot(game: Game, color: Color): GameSnapshot {
  const now = Date.now();
  const clocks = { ...game.clocks };
  if (game.status === 'playing') {
    const turn = game.chess.turn() === 'w' ? 'white' : 'black';
    clocks[turn] = Math.max(0, clocks[turn] - Math.max(0, now - game.lastTick));
  }

  const dests: Record<string, string[]> = {};
  const promotions: MoveInput[] = [];
  if (game.status === 'playing' && game.chess.turn() === (color === 'white' ? 'w' : 'b')) {
    for (const move of game.chess.moves({ verbose: true })) {
      const from = move.from;
      const to = move.to;
      if (!dests[from]) dests[from] = [];
      if (!dests[from].includes(to)) dests[from].push(to);
      if (move.promotion) promotions.push({ from, to, promotion: move.promotion as PieceCode });
    }
  }

  const checkedColor = game.chess.turn() === 'w' ? 'white' : 'black';
  const opp = opposite(color);
  const oppDeadline = game.status === 'playing' ? game.disconnected[opp] : undefined;

  return {
    gameId: game.id,
    fen: game.chess.fen(),
    color,
    turnColor: game.chess.turn() === 'w' ? 'white' : 'black',
    dests,
    promotions,
    clocks,
    initialMs: game.initialMs,
    clockUpdatedAt: now,
    timeControl: game.timeControl,
    incrementMs: game.incrementMs,
    rated: game.rated,
    players: {
      white: buildPlayerMeta(game.players.white),
      black: buildPlayerMeta(game.players.black),
    },
    cdrChanges: game.cdrChanges,
    history: game.chess.history(),
    lastMove: game.lastMove,
    lastMoveCapture: game.lastMoveCapture,
    moveId: game.moveId,
    checkSquare: game.chess.isCheck() ? findKingSquare(game, checkedColor === 'white' ? 'w' : 'b') : null,
    status: game.status,
    result: game.result,
    playerCount: Number(Boolean(game.players.white)) + Number(Boolean(game.players.black)),
    drawOfferBy: game.drawOfferBy,
    opponentDisconnected: oppDeadline ? { deadlineAt: oppDeadline } : null,
  };
}

function broadcast(game: Game) {
  for (const color of ['white', 'black'] as const) {
    const player = game.players[color];
    if (player) io.to(player.socketId).emit('game:state', snapshot(game, color));
  }
}

async function applyCdrIfEligible(game: Game): Promise<void> {
  if (game.cdrProcessed || !game.rated || !game.result) return;
  const white = game.players.white;
  const black = game.players.black;
  if (!white?.userId || !black?.userId || white.userId === black.userId) return;

  game.cdrProcessed = true;
  try {
    const db = getDb();
    const [whiteUser, blackUser] = await Promise.all([
      db.findById(white.userId),
      db.findById(black.userId),
    ]);
    if (!whiteUser || !blackUser) return;

    const winner = game.result.winner;
    const changes = calculateCdrMatch(
      { cdr: whiteUser.cdr, gamesPlayed: whiteUser.gamesPlayed },
      { cdr: blackUser.cdr, gamesPlayed: blackUser.gamesPlayed },
      winner,
    );

    const whiteOutcome = winner === 'white' ? 'win' : winner === 'black' ? 'loss' : 'draw';
    const blackOutcome = winner === 'black' ? 'win' : winner === 'white' ? 'loss' : 'draw';

    const [updatedWhite, updatedBlack] = await Promise.all([
      db.applyRatedResult({ userId: whiteUser.id, newCdr: changes.white.after, outcome: whiteOutcome }),
      db.applyRatedResult({ userId: blackUser.id, newCdr: changes.black.after, outcome: blackOutcome }),
    ]);

    game.cdrChanges = changes;
    if (updatedWhite) {
      white.cdr = updatedWhite.cdr;
      io.to(white.socketId).emit('auth:user', toPublicUser(updatedWhite));
      const whiteSocket = io.sockets.sockets.get(white.socketId);
      if (whiteSocket) whiteSocket.data.user = toPublicUser(updatedWhite);
    }
    if (updatedBlack) {
      black.cdr = updatedBlack.cdr;
      io.to(black.socketId).emit('auth:user', toPublicUser(updatedBlack));
      const blackSocket = io.sockets.sockets.get(black.socketId);
      if (blackSocket) blackSocket.data.user = toPublicUser(updatedBlack);
    }
    broadcast(game);
  } catch (error) {
    game.cdrProcessed = false;
    console.error('[CDR] Failed to update ratings for game', game.id, error);
  }
}

async function recordTournamentOutcome(game: Game): Promise<void> {
  if (!game.tournamentRef || !game.result) return;
  try {
    const { tournamentId, matchId } = game.tournamentRef;
    const record = await getTournamentDb().findById(tournamentId);
    if (!record) return;
    const winnerPlayer = game.result.winner ? game.players[game.result.winner] : null;
    const updated = applyMatchOutcome(record, matchId, winnerPlayer?.userId ?? null, game.result.kind);
    if (!updated) return;
    await getTournamentDb().save(record);
    io.emit('tournament:update', toTournamentView(record));
  } catch (error) {
    console.error('[TOURNAMENTS] Outcome update failed:', error);
  }
}

function finish(game: Game, kind: FinishKind, winner: Color | null) {
  if (game.status === 'finished') return;
  game.status = 'finished';
  game.result = { kind, winner };
  game.drawOfferBy = null;
  game.disconnected = {};
  emitPresence();
  void applyCdrIfEligible(game);
  void recordTournamentOutcome(game);
}

function updateClock(game: Game, now = Date.now()): boolean {
  if (game.status !== 'playing') return false;
  const color = game.chess.turn() === 'w' ? 'white' : 'black';
  game.clocks[color] = Math.max(0, game.clocks[color] - Math.max(0, now - game.lastTick));
  game.lastTick = now;
  if (game.clocks[color] === 0) {
    finish(game, 'timeout', opposite(color));
    return true;
  }
  return false;
}

function checkDisconnectDeadlines(game: Game, now = Date.now()): boolean {
  if (game.status !== 'playing') return false;
  for (const color of ['white', 'black'] as const) {
    const deadline = game.disconnected[color];
    if (deadline && now >= deadline) {
      finish(game, 'abandon', opposite(color));
      return true;
    }
  }
  return false;
}

function errorTo(socketId: string, message: string) {
  io.to(socketId).emit('game:error', message);
}

async function resolveSocketUser(token: string | null | undefined): Promise<PublicUser | null> {
  const payload = verifyToken(token);
  if (!payload) return null;
  const record = await getDb().findById(payload.sub);
  return record ? toPublicUser(record) : null;
}

function playerFromSocket(socket: Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>, key: string): GamePlayer {
  const user = socket.data.user;
  if (user) {
    return {
      key,
      socketId: socket.id,
      userId: user.id,
      username: user.username,
      cdr: user.cdr,
      isGuest: false,
    };
  }
  return {
    key,
    socketId: socket.id,
    userId: null,
    username: 'Misafir',
    cdr: null,
    isGuest: true,
  };
}

function rangeForWait(elapsedMs: number): number | 'all' {
  if (elapsedMs >= 10_000) return 'all';
  if (elapsedMs >= 5_000) return 250;
  return 100;
}

function createMatchedGame(a: QueueEntry, b: QueueEntry) {
  const id = randomBytes(5).toString('hex');
  const control = controls[a.timeControl];
  const now = Date.now();
  const [whiteEntry, blackEntry] = Math.random() < 0.5 ? [a, b] : [b, a];

  const game: Game = {
    id,
    chess: new Chess(),
    players: {
      white: {
        key: whiteEntry.playerKey,
        socketId: whiteEntry.socketId,
        userId: whiteEntry.userId,
        username: whiteEntry.username,
        cdr: whiteEntry.rated || !whiteEntry.isGuest ? whiteEntry.cdr : null,
        isGuest: whiteEntry.isGuest,
      },
      black: {
        key: blackEntry.playerKey,
        socketId: blackEntry.socketId,
        userId: blackEntry.userId,
        username: blackEntry.username,
        cdr: blackEntry.rated || !blackEntry.isGuest ? blackEntry.cdr : null,
        isGuest: blackEntry.isGuest,
      },
    },
    clocks: { white: control.initialMs, black: control.initialMs },
    initialMs: control.initialMs,
    timeControl: a.timeControl,
    incrementMs: control.incrementMs,
    rated: a.rated && !a.isGuest && !b.isGuest,
    cdrChanges: null,
    cdrProcessed: false,
    lastTick: now,
    status: 'playing',
    result: null,
    drawOfferBy: null,
    lastMove: null,
    lastMoveCapture: false,
    moveId: 0,
    disconnected: {},
  };
  games.set(id, game);

  const whiteSocket = io.sockets.sockets.get(whiteEntry.socketId);
  const blackSocket = io.sockets.sockets.get(blackEntry.socketId);
  if (whiteSocket) void whiteSocket.join(id);
  if (blackSocket) void blackSocket.join(id);

  io.to(whiteEntry.socketId).emit('matchmaking:found', { gameId: id, color: 'white', playerKey: whiteEntry.playerKey });
  io.to(blackEntry.socketId).emit('matchmaking:found', { gameId: id, color: 'black', playerKey: blackEntry.playerKey });
  emitPresence();
  broadcast(game);
}

function processMatchmaking() {
  const now = Date.now();
  const entries = [...matchmakingQueue.values()];
  const matched = new Set<string>();

  for (const entry of entries) {
    if (matched.has(entry.socketId)) continue;
    const sock = io.sockets.sockets.get(entry.socketId);
    if (!sock) {
      matchmakingQueue.delete(entry.socketId);
      matched.add(entry.socketId);
      continue;
    }

    const waitA = now - entry.joinedAt;
    const rangeA = entry.rated ? rangeForWait(waitA) : 'all';

    let bestMatch: QueueEntry | null = null;
    let bestDiff = Infinity;

    for (const candidate of entries) {
      if (candidate.socketId === entry.socketId || matched.has(candidate.socketId)) continue;
      if (candidate.timeControl !== entry.timeControl || candidate.rated !== entry.rated) continue;
      if (candidate.playerKey === entry.playerKey) continue;
      if (entry.userId && candidate.userId === entry.userId) continue;

      if (entry.rated) {
        const waitB = now - candidate.joinedAt;
        const rangeB = rangeForWait(waitB);
        const allowed = rangeA === 'all' || rangeB === 'all' ? Infinity : Math.max(rangeA, rangeB);
        const diff = Math.abs(entry.cdr - candidate.cdr);
        if (diff <= allowed && diff < bestDiff) {
          bestDiff = diff;
          bestMatch = candidate;
        }
      } else {
        bestMatch = candidate;
        break;
      }
    }

    if (bestMatch) {
      matched.add(entry.socketId);
      matched.add(bestMatch.socketId);
      matchmakingQueue.delete(entry.socketId);
      matchmakingQueue.delete(bestMatch.socketId);
      createMatchedGame(entry, bestMatch);
    } else {
      entry.lastReportedRange = rangeA;
      io.to(entry.socketId).emit('matchmaking:searching', {
        timeControl: entry.timeControl,
        rated: entry.rated,
        range: rangeA,
        elapsedMs: waitA,
      });
    }
  }
}

io.use((socket, next) => {
  const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : null;
  resolveSocketUser(token)
    .then((user) => {
      socket.data.user = user;
      next();
    })
    .catch(() => {
      socket.data.user = null;
      next();
    });
});

io.on('connection', (socket) => {
  emitPresence();

  socket.on('auth:set', async (input, callback) => {
    try {
      const user = await resolveSocketUser(input?.token);
      socket.data.user = user;
      if (typeof callback === 'function') callback(user);
    } catch {
      socket.data.user = null;
      if (typeof callback === 'function') callback(null);
    }
  });

  socket.on('game:create', (input, callback) => {
    if (typeof callback !== 'function') return;
    if (!input || typeof input.playerKey !== 'string' || input.playerKey.length < 8 || input.playerKey.length > 128
      || !Object.hasOwn(controls, input.timeControl)) {
      callback({ ok: false, error: 'Oyun ayarları geçersiz.' });
      return;
    }
    const id = randomBytes(5).toString('hex');
    const control = controls[input.timeControl];
    const now = Date.now();
    const game: Game = {
      id,
      chess: new Chess(),
      players: { white: playerFromSocket(socket, input.playerKey) },
      clocks: { white: control.initialMs, black: control.initialMs },
      initialMs: control.initialMs,
      timeControl: input.timeControl,
      incrementMs: control.incrementMs,
      rated: false,
      cdrChanges: null,
      cdrProcessed: false,
      lastTick: now,
      status: 'waiting',
      result: null,
      drawOfferBy: null,
      lastMove: null,
      lastMoveCapture: false,
      moveId: 0,
      disconnected: {},
    };
    games.set(id, game);
    void socket.join(id);
    callback({ ok: true, gameId: id, color: 'white', snapshot: snapshot(game, 'white') });
  });

  socket.on('game:join', (input, callback) => {
    if (typeof callback !== 'function') return;
    if (!input || typeof input.gameId !== 'string' || !/^[a-f0-9]{10}$/.test(input.gameId)
      || typeof input.playerKey !== 'string' || input.playerKey.length < 8 || input.playerKey.length > 128) {
      callback({ ok: false, error: 'Oda bilgileri geçersiz.' });
      return;
    }
    const game = games.get(input.gameId);
    if (!game) {
      callback({ ok: false, error: 'Bu oyun bulunamadı veya sunucu yeniden başlatıldı.' });
      return;
    }

    const authUser = socket.data.user;
    let color = colorFor(game, input.playerKey, authUser?.id ?? null);
    let resolvedKey = input.playerKey;

    if (!color) {
      if (game.status !== 'waiting' || game.players.black) {
        callback({ ok: false, error: 'Bu oyun dolu veya başlamış.' });
        return;
      }
      color = 'black';
      game.players.black = playerFromSocket(socket, input.playerKey);
      game.status = 'playing';
      game.lastTick = Date.now();
      emitPresence();
    } else {
      const existing = game.players[color]!;
      resolvedKey = existing.key;
      existing.socketId = socket.id;
      if (authUser && !existing.userId && !game.rated) {
        existing.userId = authUser.id;
        existing.username = authUser.username;
        existing.cdr = authUser.cdr;
        existing.isGuest = false;
      }
      delete game.disconnected[color];
      if (color === 'white' && game.status === 'waiting' && game.players.black) {
        if (!game.tournamentRef || game.players.black.socketId) {
          game.status = 'playing';
          game.lastTick = Date.now();
          emitPresence();
        }
      } else if (color === 'black' && game.status === 'waiting' && game.tournamentRef && game.players.white?.socketId) {
        game.status = 'playing';
        game.lastTick = Date.now();
        emitPresence();
      }
    }

    void socket.join(game.id);
    broadcast(game);
    callback({ ok: true, color, playerKey: resolvedKey, snapshot: snapshot(game, color) });
  });

  socket.on('game:move', (payload) => {
    if (!payload || typeof payload.gameId !== 'string' || typeof payload.playerKey !== 'string') {
      errorTo(socket.id, 'Hamle isteği geçersiz.');
      return;
    }
    const { gameId, playerKey, move } = payload;
    const game = games.get(gameId);
    if (!game) return errorTo(socket.id, 'Oyun bulunamadı.');
    const color = colorFor(game, playerKey, socket.data.user?.id ?? null);
    if (!color || game.players[color]?.socketId !== socket.id) return errorTo(socket.id, 'Bu oyun için oyuncu yetkiniz yok.');
    const rejectMove = (message: string) => {
      errorTo(socket.id, message);
      io.to(socket.id).emit('game:state', snapshot(game, color));
    };
    if (game.status !== 'playing') return rejectMove('Bu oyun şu anda hamle kabul etmiyor.');
    if (updateClock(game) || checkDisconnectDeadlines(game)) {
      broadcast(game);
      return;
    }
    if ((game.chess.turn() === 'w' ? 'white' : 'black') !== color) return rejectMove('Sıra sizde değil.');
    if (!move || typeof move.from !== 'string' || typeof move.to !== 'string' || !/^[a-h][1-8]$/.test(move.from) || !/^[a-h][1-8]$/.test(move.to)) {
      return rejectMove('Hamle biçimi geçersiz.');
    }
    if (move.promotion !== undefined && !['q', 'r', 'b', 'n'].includes(move.promotion)) return rejectMove('Terfi taşı geçersiz.');
    try {
      const applied = game.chess.move({
        from: move.from as Square,
        to: move.to as Square,
        ...(move.promotion ? { promotion: move.promotion } : {}),
      });
      if (!applied) return rejectMove('Bu hamle yasal değil.');
      game.clocks[color] += game.incrementMs;
      game.lastTick = Date.now();
      game.lastMove = [applied.from, applied.to];
      game.lastMoveCapture = applied.captured !== undefined;
      game.moveId += 1;
      game.drawOfferBy = null;

      if (game.chess.isCheckmate()) finish(game, 'checkmate', opposite(color));
      else if (game.chess.isStalemate()) finish(game, 'stalemate', null);
      else if (game.chess.isDraw()) finish(game, 'draw', null);
      broadcast(game);
    } catch (error) {
      if (error instanceof Error) rejectMove(error.message);
      else rejectMove('Hamle sunucuda doğrulanamadı.');
    }
  });

  socket.on('game:action', (payload) => {
    if (!payload || typeof payload.gameId !== 'string' || typeof payload.playerKey !== 'string'
      || !['resign', 'draw-offer', 'draw-accept', 'draw-decline'].includes(payload.action)) {
      errorTo(socket.id, 'Oyun işlemi geçersiz.');
      return;
    }
    const { gameId, playerKey, action } = payload;
    const game = games.get(gameId);
    if (!game) return errorTo(socket.id, 'Oyun bulunamadı.');
    const color = colorFor(game, playerKey, socket.data.user?.id ?? null);
    if (!color || game.players[color]?.socketId !== socket.id) return errorTo(socket.id, 'Bu oyun için oyuncu yetkiniz yok.');
    if (game.status !== 'playing') return errorTo(socket.id, 'Bu oyun şu anda işlem kabul etmiyor.');
    if (updateClock(game) || checkDisconnectDeadlines(game)) {
      broadcast(game);
      return;
    }
    if (action === 'resign') {
      finish(game, 'resign', opposite(color));
    } else if (action === 'draw-offer') {
      if (game.drawOfferBy === color) return errorTo(socket.id, 'Beraberlik teklifiniz zaten gönderildi.');
      game.drawOfferBy = color;
    } else if (action === 'draw-accept') {
      if (game.drawOfferBy !== opposite(color)) return errorTo(socket.id, 'Kabul edilecek bir beraberlik teklifi yok.');
      finish(game, 'draw', null);
    } else if (action === 'draw-decline') {
      if (game.drawOfferBy !== opposite(color)) return errorTo(socket.id, 'Reddedilecek bir beraberlik teklifi yok.');
      game.drawOfferBy = null;
    } else {
      return errorTo(socket.id, 'Oyun işlemi geçersiz.');
    }
    broadcast(game);
  });

  socket.on('matchmaking:join', async (input, callback) => {
    if (typeof callback !== 'function') return;
    if (!input || typeof input.playerKey !== 'string' || input.playerKey.length < 8 || input.playerKey.length > 128
      || !Object.hasOwn(controls, input.timeControl) || typeof input.rated !== 'boolean') {
      callback({ ok: false, error: 'Eşleştirme isteği geçersiz.' });
      return;
    }

    if (input.rated && !socket.data.user) {
      callback({ ok: false, error: 'Dereceli eşleşme için giriş yapmalısınız.' });
      return;
    }

    let freshUser = socket.data.user;
    if (freshUser) {
      const record = await getDb().findById(freshUser.id);
      if (record) {
        freshUser = toPublicUser(record);
        socket.data.user = freshUser;
      }
    }

    // Remove previous entry for same socket or same authenticated user
    matchmakingQueue.delete(socket.id);
    if (freshUser) {
      for (const [sid, entry] of matchmakingQueue.entries()) {
        if (entry.userId === freshUser.id) matchmakingQueue.delete(sid);
      }
    }

    const joinedAt = Date.now();
    matchmakingQueue.set(socket.id, {
      socketId: socket.id,
      playerKey: input.playerKey,
      userId: freshUser?.id ?? null,
      username: freshUser?.username ?? 'Misafir',
      cdr: freshUser?.cdr ?? 1200,
      isGuest: !freshUser,
      timeControl: input.timeControl,
      rated: input.rated,
      joinedAt,
      lastReportedRange: input.rated ? 100 : 'all',
    });

    callback({ ok: true, rated: input.rated, timeControl: input.timeControl });
    processMatchmaking();
  });

  socket.on('matchmaking:cancel', () => {
    matchmakingQueue.delete(socket.id);
  });

  socket.on('tournament:match:start', async (input, callback) => {
    if (typeof callback !== 'function') return;
    const authUser = socket.data.user;
    if (!authUser) {
      callback({ ok: false, error: 'Turnuva maçına girmek için giriş yapmalısınız.' });
      return;
    }
    if (!input || typeof input.tournamentId !== 'string' || typeof input.matchId !== 'string') {
      callback({ ok: false, error: 'Geçersiz maç bilgisi.' });
      return;
    }
    try {
      const record = await getTournamentDb().findById(input.tournamentId);
      if (!record) {
        callback({ ok: false, error: 'Turnuva bulunamadı.' });
        return;
      }
      const match = record.matches.find((m) => m.id === input.matchId);
      if (!match || !match.whiteId || !match.blackId) {
        callback({ ok: false, error: 'Bu maç henüz hazır değil.' });
        return;
      }
      if (match.status === 'finished') {
        callback({ ok: false, error: 'Bu maç zaten tamamlandı.' });
        return;
      }
      if (match.whiteId !== authUser.id && match.blackId !== authUser.id) {
        callback({ ok: false, error: 'Bu maçın oyuncusu değilsiniz.' });
        return;
      }

      const myColor: Color = match.whiteId === authUser.id ? 'white' : 'black';

      // Reuse already-created live game if opponent started it first
      if (match.gameId) {
        const existingGame = games.get(match.gameId);
        if (existingGame && existingGame.status !== 'finished') {
          const myPlayer = existingGame.players[myColor];
          if (myPlayer) {
            callback({ ok: true, gameId: existingGame.id, playerKey: myPlayer.key });
            return;
          }
        }
      }

      const [whiteRec, blackRec] = await Promise.all([
        getDb().findById(match.whiteId),
        getDb().findById(match.blackId),
      ]);
      if (!whiteRec || !blackRec) {
        callback({ ok: false, error: 'Oyuncu hesapları bulunamadı.' });
        return;
      }

      const gameId = randomBytes(5).toString('hex');
      const control = controls[record.timeControl];
      const whiteKey = randomBytes(12).toString('hex');
      const blackKey = randomBytes(12).toString('hex');
      const now = Date.now();

      const game: Game = {
        id: gameId,
        chess: new Chess(),
        players: {
          white: {
            key: whiteKey,
            socketId: myColor === 'white' ? socket.id : '',
            userId: whiteRec.id,
            username: whiteRec.username,
            cdr: whiteRec.cdr,
            isGuest: false,
          },
          black: {
            key: blackKey,
            socketId: myColor === 'black' ? socket.id : '',
            userId: blackRec.id,
            username: blackRec.username,
            cdr: blackRec.cdr,
            isGuest: false,
          },
        },
        clocks: { white: control.initialMs, black: control.initialMs },
        initialMs: control.initialMs,
        timeControl: record.timeControl,
        incrementMs: control.incrementMs,
        rated: true,
        cdrChanges: null,
        cdrProcessed: false,
        lastTick: now,
        status: 'waiting',
        result: null,
        drawOfferBy: null,
        lastMove: null,
        lastMoveCapture: false,
        moveId: 0,
        disconnected: {},
        tournamentRef: { tournamentId: record.id, matchId: match.id },
      };

      games.set(gameId, game);
      match.gameId = gameId;
      match.status = 'playing';
      await getTournamentDb().save(record);
      io.emit('tournament:update', toTournamentView(record));
      emitPresence();

      callback({ ok: true, gameId, playerKey: myColor === 'white' ? whiteKey : blackKey });
    } catch (error) {
      console.error('[TOURNAMENTS] Start match error:', error);
      callback({ ok: false, error: 'Maç başlatılamadı.' });
    }
  });

  socket.on('disconnect', () => {
    matchmakingQueue.delete(socket.id);
    const now = Date.now();
    for (const game of games.values()) {
      if (game.status !== 'playing') continue;
      for (const color of ['white', 'black'] as const) {
        const player = game.players[color];
        if (player && player.socketId === socket.id) {
          game.disconnected[color] = now + DISCONNECT_GRACE_MS;
          broadcast(game);
        }
      }
    }
    emitPresence();
  });
});

let clockBroadcastTicks = 0;
setInterval(() => {
  const now = Date.now();
  for (const game of games.values()) {
    if (updateClock(game, now) || checkDisconnectDeadlines(game, now)) {
      broadcast(game);
      continue;
    }
    if (game.status !== 'playing' || clockBroadcastTicks % 5 !== 0) continue;
    const update = { gameId: game.id, clocks: { ...game.clocks }, clockUpdatedAt: now };
    for (const player of Object.values(game.players)) {
      if (player) io.to(player.socketId).emit('game:clock', update);
    }
  }
  if (clockBroadcastTicks % 10 === 0) {
    processMatchmaking();
  }
  clockBroadcastTicks += 1;
}, 100);

async function start() {
  await initDatabase();
  await initTournamentStore();
  httpServer.listen(PORT, () => {
    console.log(`ChessDOT game server listening on http://localhost:${PORT}`);
  });
}

void start();
