import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

export interface UserRecord {
  id: string;
  username: string;
  passwordHash: string;
  cdr: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  createdAt: string;
}

export type PublicUser = Omit<UserRecord, 'passwordHash'>;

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

export interface RatedGameUpdate {
  userId: string;
  newCdr: number;
  outcome: 'win' | 'loss' | 'draw';
}

interface DataStore {
  mode: 'postgres' | 'file';
  init(): Promise<void>;
  findByUsername(username: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  createUser(username: string, passwordHash: string): Promise<UserRecord>;
  applyRatedResult(update: RatedGameUpdate): Promise<UserRecord | null>;
  getLeaderboard(limit?: number): Promise<LeaderboardEntry[]>;
}

const DEFAULT_CDR = 1200;
const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localDbPath = path.join(serverRoot, 'data', 'chessdot.db');

export function toPublicUser(user: UserRecord): PublicUser {
  const { passwordHash: _passwordHash, ...publicUser } = user;
  return publicUser;
}

function toWinRate(wins: number, gamesPlayed: number): number {
  if (gamesPlayed <= 0) return 0;
  return Math.round((wins / gamesPlayed) * 100);
}

class JsonFileStore implements DataStore {
  readonly mode = 'file' as const;
  private users: UserRecord[] = [];
  private writeQueue: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    await mkdir(path.dirname(localDbPath), { recursive: true });
    try {
      const raw = await readFile(localDbPath, 'utf8');
      const parsed = JSON.parse(raw) as { users?: UserRecord[] };
      this.users = Array.isArray(parsed.users) ? parsed.users : [];
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.users = [];
        await this.persist();
      } else {
        throw error;
      }
    }
  }

  private persist(): Promise<void> {
    const payload = JSON.stringify({ version: 1, users: this.users }, null, 2);
    const tempPath = `${localDbPath}.tmp`;
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(path.dirname(localDbPath), { recursive: true });
      await writeFile(tempPath, payload, 'utf8');
      await rename(tempPath, localDbPath);
    });
    return this.writeQueue;
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const target = username.trim().toLowerCase();
    return this.users.find((user) => user.username.toLowerCase() === target) ?? null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.find((user) => user.id === id) ?? null;
  }

  async createUser(username: string, passwordHash: string): Promise<UserRecord> {
    const normalized = username.trim();
    const existing = await this.findByUsername(normalized);
    if (existing) {
      const duplicate = new Error('Bu kullanıcı adı zaten alınmış.') as Error & { code?: string };
      duplicate.code = 'USERNAME_TAKEN';
      throw duplicate;
    }
    const user: UserRecord = {
      id: randomUUID(),
      username: normalized,
      passwordHash,
      cdr: DEFAULT_CDR,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      createdAt: new Date().toISOString(),
    };
    this.users.push(user);
    await this.persist();
    return user;
  }

  async applyRatedResult(update: RatedGameUpdate): Promise<UserRecord | null> {
    const user = this.users.find((item) => item.id === update.userId);
    if (!user) return null;
    user.cdr = update.newCdr;
    user.gamesPlayed += 1;
    if (update.outcome === 'win') user.wins += 1;
    else if (update.outcome === 'loss') user.losses += 1;
    else user.draws += 1;
    await this.persist();
    return user;
  }

  async getLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
    return [...this.users]
      .sort((a, b) => b.cdr - a.cdr || b.wins - a.wins || a.gamesPlayed - b.gamesPlayed || a.username.localeCompare(b.username))
      .slice(0, limit)
      .map((user, index) => ({
        rank: index + 1,
        id: user.id,
        username: user.username,
        cdr: user.cdr,
        gamesPlayed: user.gamesPlayed,
        wins: user.wins,
        losses: user.losses,
        draws: user.draws,
        winRate: toWinRate(user.wins, user.gamesPlayed),
      }));
  }
}

interface PgUserRow {
  id: string;
  username: string;
  password_hash: string;
  cdr: number;
  games_played: number;
  wins: number;
  losses: number;
  draws: number;
  created_at: Date | string;
}

function mapPgRow(row: PgUserRow): UserRecord {
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    cdr: Number(row.cdr),
    gamesPlayed: Number(row.games_played),
    wins: Number(row.wins),
    losses: Number(row.losses),
    draws: Number(row.draws),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

class PostgresStore implements DataStore {
  readonly mode = 'postgres' as const;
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
      CREATE TABLE IF NOT EXISTS chessdot_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        cdr INTEGER NOT NULL DEFAULT 1200,
        games_played INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_chessdot_users_cdr ON chessdot_users (cdr DESC, wins DESC);
    `);
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query<PgUserRow>(
      'SELECT * FROM chessdot_users WHERE username_lower = $1 LIMIT 1',
      [username.trim().toLowerCase()],
    );
    return rows[0] ? mapPgRow(rows[0]) : null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query<PgUserRow>(
      'SELECT * FROM chessdot_users WHERE id = $1 LIMIT 1',
      [id],
    );
    return rows[0] ? mapPgRow(rows[0]) : null;
  }

  async createUser(username: string, passwordHash: string): Promise<UserRecord> {
    const normalized = username.trim();
    const id = randomUUID();
    try {
      const { rows } = await this.pool.query<PgUserRow>(
        `INSERT INTO chessdot_users (id, username, username_lower, password_hash, cdr, games_played, wins, losses, draws)
         VALUES ($1, $2, $3, $4, $5, 0, 0, 0, 0)
         RETURNING *`,
        [id, normalized, normalized.toLowerCase(), passwordHash, DEFAULT_CDR],
      );
      return mapPgRow(rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        const duplicate = new Error('Bu kullanıcı adı zaten alınmış.') as Error & { code?: string };
        duplicate.code = 'USERNAME_TAKEN';
        throw duplicate;
      }
      throw error;
    }
  }

  async applyRatedResult(update: RatedGameUpdate): Promise<UserRecord | null> {
    const winInc = update.outcome === 'win' ? 1 : 0;
    const lossInc = update.outcome === 'loss' ? 1 : 0;
    const drawInc = update.outcome === 'draw' ? 1 : 0;
    const { rows } = await this.pool.query<PgUserRow>(
      `UPDATE chessdot_users
       SET cdr = $2,
           games_played = games_played + 1,
           wins = wins + $3,
           losses = losses + $4,
           draws = draws + $5
       WHERE id = $1
       RETURNING *`,
      [update.userId, update.newCdr, winInc, lossInc, drawInc],
    );
    return rows[0] ? mapPgRow(rows[0]) : null;
  }

  async getLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    const { rows } = await this.pool.query<PgUserRow>(
      `SELECT * FROM chessdot_users
       ORDER BY cdr DESC, wins DESC, games_played ASC, username ASC
       LIMIT $1`,
      [safeLimit],
    );
    return rows.map((row, index) => {
      const user = mapPgRow(row);
      return {
        rank: index + 1,
        id: user.id,
        username: user.username,
        cdr: user.cdr,
        gamesPlayed: user.gamesPlayed,
        wins: user.wins,
        losses: user.losses,
        draws: user.draws,
        winRate: toWinRate(user.wins, user.gamesPlayed),
      };
    });
  }
}

let activeStore: DataStore | null = null;

export async function initDatabase(): Promise<DataStore> {
  if (activeStore) return activeStore;
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    try {
      const pgStore = new PostgresStore(databaseUrl);
      await pgStore.init();
      activeStore = pgStore;
      console.log('[DB] Connected to PostgreSQL via DATABASE_URL.');
      return activeStore;
    } catch (error) {
      console.error('[DB WARNING] Failed to connect to PostgreSQL; falling back to local file store:', error);
    }
  } else {
    console.log('[DB] DATABASE_URL not set; using persistent local store at server/data/chessdot.db.');
  }
  const fileStore = new JsonFileStore();
  await fileStore.init();
  activeStore = fileStore;
  return activeStore;
}

export function getDb(): DataStore {
  if (!activeStore) throw new Error('Database has not been initialized yet.');
  return activeStore;
}
