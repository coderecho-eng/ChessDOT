import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

export type TournamentFormat = 'league' | 'knockout';
export type TournamentTimeControl = 'bullet' | 'blitz3' | 'blitz5' | 'rapid';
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
  resultKind: string | null; // 'checkmate' | 'resign' | 'timeout' | 'abandon' | 'draw' | 'bye'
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

export interface TournamentRecord {
  id: string;
  name: string;
  creatorId: string;
  creatorUsername: string;
  format: TournamentFormat;
  timeControl: TournamentTimeControl;
  status: TournamentStatus;
  participants: TournamentParticipant[];
  matches: TournamentMatch[];
  championId: string | null;
  championUsername: string | null;
  createdAt: string;
}

export interface TournamentView extends TournamentRecord {
  standings: LeagueStanding[];
  totalRounds: number;
}

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localTournamentsPath = path.join(serverRoot, 'data', 'tournaments.json');

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function generateLeagueMatches(participants: TournamentParticipant[]): TournamentMatch[] {
  const players: (TournamentParticipant | null)[] = [...participants];
  if (players.length % 2 === 1) players.push(null);

  const count = players.length;
  const totalRounds = count - 1;
  const matches: TournamentMatch[] = [];

  for (let round = 0; round < totalRounds; round += 1) {
    let pos = 0;
    for (let i = 0; i < count / 2; i += 1) {
      const pA = players[i];
      const pB = players[count - 1 - i];
      if (!pA || !pB) continue;

      const swap = (round + i) % 2 === 1;
      const white = swap ? pB : pA;
      const black = swap ? pA : pB;

      matches.push({
        id: randomBytes(4).toString('hex'),
        round: round + 1,
        position: pos,
        whiteId: white.userId,
        whiteName: white.username,
        blackId: black.userId,
        blackName: black.username,
        status: 'pending',
        winnerId: null,
        resultKind: null,
        gameId: null,
        nextMatchId: null,
        nextSlot: null,
      });
      pos += 1;
    }

    // Circle rotation keeping index 0 fixed
    const last = players.pop()!;
    players.splice(1, 0, last);
  }

  return matches;
}

function generateKnockoutMatches(participants: TournamentParticipant[]): TournamentMatch[] {
  // Seed by CDR descending so top seeds get byes when count isn't a power of 2
  const seeded = [...participants].sort((a, b) => b.cdr - a.cdr || a.username.localeCompare(b.username));
  const bracketSize = Math.max(2, nextPowerOfTwo(seeded.length));
  const totalRounds = Math.log2(bracketSize);

  const rounds: TournamentMatch[][] = [];
  for (let r = 1; r <= totalRounds; r += 1) {
    const matchCount = bracketSize / Math.pow(2, r);
    const roundMatches: TournamentMatch[] = [];
    for (let pos = 0; pos < matchCount; pos += 1) {
      roundMatches.push({
        id: randomBytes(4).toString('hex'),
        round: r,
        position: pos,
        whiteId: null,
        whiteName: null,
        blackId: null,
        blackName: null,
        status: r === 1 ? 'pending' : 'waiting',
        winnerId: null,
        resultKind: null,
        gameId: null,
        nextMatchId: null,
        nextSlot: null,
      });
    }
    rounds.push(roundMatches);
  }

  // Link nextMatchId pointers
  for (let r = 0; r < rounds.length - 1; r += 1) {
    for (let pos = 0; pos < rounds[r].length; pos += 1) {
      const parent = rounds[r + 1][Math.floor(pos / 2)];
      rounds[r][pos].nextMatchId = parent.id;
      rounds[r][pos].nextSlot = pos % 2 === 0 ? 'white' : 'black';
    }
  }

  // Build standard bracket slots (seed 0 vs null/last, alternating)
  const slots: (TournamentParticipant | null)[] = new Array(bracketSize).fill(null);
  for (let i = 0; i < seeded.length; i += 1) {
    slots[i] = seeded[i];
  }

  // Pair top half with bottom half reversed so top seeds receive byes
  const orderedPairs: [TournamentParticipant | null, TournamentParticipant | null][] = [];
  for (let i = 0; i < bracketSize / 2; i += 1) {
    orderedPairs.push([slots[i], slots[bracketSize - 1 - i]]);
  }

  const allMatches = rounds.flat();
  const findById = (id: string) => allMatches.find((m) => m.id === id);

  const firstRound = rounds[0];
  for (let pos = 0; pos < firstRound.length; pos += 1) {
    const match = firstRound[pos];
    const [a, b] = orderedPairs[pos];
    if (a) {
      match.whiteId = a.userId;
      match.whiteName = a.username;
    }
    if (b) {
      match.blackId = b.userId;
      match.blackName = b.username;
    }

    // Handle BYE automatically
    if (a && !b) {
      match.status = 'finished';
      match.winnerId = a.userId;
      match.resultKind = 'bye';
      if (match.nextMatchId && match.nextSlot) {
        const next = findById(match.nextMatchId);
        if (next) {
          if (match.nextSlot === 'white') {
            next.whiteId = a.userId;
            next.whiteName = a.username;
          } else {
            next.blackId = a.userId;
            next.blackName = a.username;
          }
          if (next.whiteId && next.blackId) next.status = 'pending';
        }
      }
    } else if (!a && b) {
      match.status = 'finished';
      match.winnerId = b.userId;
      match.resultKind = 'bye';
      if (match.nextMatchId && match.nextSlot) {
        const next = findById(match.nextMatchId);
        if (next) {
          if (match.nextSlot === 'white') {
            next.whiteId = b.userId;
            next.whiteName = b.username;
          } else {
            next.blackId = b.userId;
            next.blackName = b.username;
          }
          if (next.whiteId && next.blackId) next.status = 'pending';
        }
      }
    } else if (!a && !b) {
      match.status = 'finished';
      match.resultKind = 'bye';
    }
  }

  return allMatches;
}

export function computeLeagueStandings(tournament: TournamentRecord): LeagueStanding[] {
  const map = new Map<string, LeagueStanding>();
  for (const p of tournament.participants) {
    map.set(p.userId, {
      rank: 0,
      userId: p.userId,
      username: p.username,
      cdr: p.cdr,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
    });
  }

  for (const match of tournament.matches) {
    if (match.status !== 'finished' || !match.whiteId || !match.blackId) continue;
    const white = map.get(match.whiteId);
    const black = map.get(match.blackId);
    if (!white || !black) continue;

    white.played += 1;
    black.played += 1;
    if (match.winnerId === match.whiteId) {
      white.wins += 1;
      white.points += 1;
      black.losses += 1;
    } else if (match.winnerId === match.blackId) {
      black.wins += 1;
      black.points += 1;
      white.losses += 1;
    } else {
      white.draws += 1;
      black.draws += 1;
      white.points += 0.5;
      black.points += 0.5;
    }
  }

  return [...map.values()]
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.played - b.played || b.cdr - a.cdr || a.username.localeCompare(b.username))
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function toTournamentView(record: TournamentRecord): TournamentView {
  const totalRounds = record.matches.reduce((max, m) => Math.max(max, m.round), 0);
  return {
    ...record,
    standings: record.format === 'league' ? computeLeagueStandings(record) : [],
    totalRounds,
  };
}

export function buildTournamentRecord(input: {
  name: string;
  creator: TournamentParticipant;
  participants: TournamentParticipant[];
  format: TournamentFormat;
  timeControl: TournamentTimeControl;
}): TournamentRecord {
  const matches = input.format === 'league'
    ? generateLeagueMatches(input.participants)
    : generateKnockoutMatches(input.participants);

  return {
    id: randomBytes(5).toString('hex'),
    name: input.name.trim(),
    creatorId: input.creator.userId,
    creatorUsername: input.creator.username,
    format: input.format,
    timeControl: input.timeControl,
    status: 'active',
    participants: input.participants,
    matches,
    championId: null,
    championUsername: null,
    createdAt: new Date().toISOString(),
  };
}

export function applyMatchOutcome(
  tournament: TournamentRecord,
  matchId: string,
  winnerId: string | null,
  resultKind: string,
): boolean {
  const match = tournament.matches.find((m) => m.id === matchId);
  if (!match || match.status === 'finished') return false;

  // In knockout, a draw replays the match so someone always advances
  if (tournament.format === 'knockout' && !winnerId) {
    match.status = 'pending';
    match.gameId = null;
    match.resultKind = 'draw-replay';
    return true;
  }

  match.status = 'finished';
  match.winnerId = winnerId;
  match.resultKind = resultKind;

  if (tournament.format === 'knockout') {
    const winnerName = winnerId === match.whiteId ? match.whiteName : match.blackName;
    if (match.nextMatchId && match.nextSlot && winnerId) {
      const next = tournament.matches.find((m) => m.id === match.nextMatchId);
      if (next) {
        if (match.nextSlot === 'white') {
          next.whiteId = winnerId;
          next.whiteName = winnerName;
        } else {
          next.blackId = winnerId;
          next.blackName = winnerName;
        }
        if (next.whiteId && next.blackId) {
          next.status = 'pending';
        }
      }
    } else if (!match.nextMatchId && winnerId) {
      tournament.status = 'completed';
      tournament.championId = winnerId;
      tournament.championUsername = winnerName ?? null;
    }
  } else {
    const allDone = tournament.matches.every((m) => m.status === 'finished');
    if (allDone) {
      const standings = computeLeagueStandings(tournament);
      tournament.status = 'completed';
      if (standings[0]) {
        tournament.championId = standings[0].userId;
        tournament.championUsername = standings[0].username;
      }
    }
  }

  return true;
}

interface TournamentStore {
  init(): Promise<void>;
  list(): Promise<TournamentRecord[]>;
  findById(id: string): Promise<TournamentRecord | null>;
  save(record: TournamentRecord): Promise<void>;
}

class JsonTournamentStore implements TournamentStore {
  private records: TournamentRecord[] = [];
  private writeQueue: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    await mkdir(path.dirname(localTournamentsPath), { recursive: true });
    try {
      const raw = await readFile(localTournamentsPath, 'utf8');
      const parsed = JSON.parse(raw) as { tournaments?: TournamentRecord[] };
      this.records = Array.isArray(parsed.tournaments) ? parsed.tournaments : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.records = [];
        await this.persist();
      } else {
        throw error;
      }
    }
  }

  private persist(): Promise<void> {
    const payload = JSON.stringify({ version: 1, tournaments: this.records }, null, 2);
    const tempPath = `${localTournamentsPath}.tmp`;
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(path.dirname(localTournamentsPath), { recursive: true });
      await writeFile(tempPath, payload, 'utf8');
      await rename(tempPath, localTournamentsPath);
    });
    return this.writeQueue;
  }

  async list(): Promise<TournamentRecord[]> {
    return [...this.records].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findById(id: string): Promise<TournamentRecord | null> {
    return this.records.find((r) => r.id === id) ?? null;
  }

  async save(record: TournamentRecord): Promise<void> {
    const idx = this.records.findIndex((r) => r.id === record.id);
    if (idx >= 0) this.records[idx] = record;
    else this.records.push(record);
    await this.persist();
  }
}

class PostgresTournamentStore implements TournamentStore {
  private pool: Pool;

  constructor(connectionString: string) {
    const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
    this.pool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }

  async init(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chessdot_tournaments (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  async list(): Promise<TournamentRecord[]> {
    const { rows } = await this.pool.query<{ data: TournamentRecord }>(
      'SELECT data FROM chessdot_tournaments ORDER BY created_at DESC LIMIT 100',
    );
    return rows.map((row) => row.data);
  }

  async findById(id: string): Promise<TournamentRecord | null> {
    const { rows } = await this.pool.query<{ data: TournamentRecord }>(
      'SELECT data FROM chessdot_tournaments WHERE id = $1 LIMIT 1',
      [id],
    );
    return rows[0]?.data ?? null;
  }

  async save(record: TournamentRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO chessdot_tournaments (id, data, created_at)
       VALUES ($1, $2::jsonb, $3::timestamptz)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
      [record.id, JSON.stringify(record), record.createdAt],
    );
  }
}

let activeTournamentStore: TournamentStore | null = null;

export async function initTournamentStore(): Promise<TournamentStore> {
  if (activeTournamentStore) return activeTournamentStore;
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    try {
      const pgStore = new PostgresTournamentStore(databaseUrl);
      await pgStore.init();
      activeTournamentStore = pgStore;
      return activeTournamentStore;
    } catch (error) {
      console.error('[TOURNAMENTS WARNING] PostgreSQL init failed; using local JSON store:', error);
    }
  }
  const fileStore = new JsonTournamentStore();
  await fileStore.init();
  activeTournamentStore = fileStore;
  return activeTournamentStore;
}

export function getTournamentDb(): TournamentStore {
  if (!activeTournamentStore) throw new Error('Tournament store not initialized.');
  return activeTournamentStore;
}
