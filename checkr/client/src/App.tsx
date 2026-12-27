import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { Config } from '@lichess-org/chessground/config';
import type { Key } from '@lichess-org/chessground/types';
import { fetchCurrentUser, fetchLeaderboard, loginUser, registerUser } from './api';
import { IconCheck, IconClose, IconFlag, IconHandshake, IconLink } from './components/Icons';
import { TournamentCreateModal, TournamentDetailPage, TournamentsPage } from './components/Tournaments';
import { getStoredToken, socket, syncSocketToken, TOKEN_STORAGE_KEY } from './socket';
import type {
  Color,
  GameSnapshot,
  LeaderboardEntry,
  MoveInput,
  PresencePayload,
  PublicUser,
  TenchDifficulty,
  TimeControl,
} from './types';

const controls: { id: TimeControl; label: string; name: string }[] = [
  { id: 'bullet', label: '1+0', name: 'Bullet' },
  { id: 'blitz3', label: '3+0', name: 'Blitz' },
  { id: 'blitz5', label: '5+0', name: 'Blitz' },
  { id: 'rapid', label: '10+0', name: 'Rapid' },
];

const tenchLevels: { id: TenchDifficulty; name: string; cdr: string; detail: string }[] = [
  { id: 'easy', name: 'Kolay', cdr: '~800', detail: 'Derinlik 1' },
  { id: 'medium', name: 'Orta', cdr: '~1400', detail: 'Derinlik 2' },
  { id: 'hard', name: 'Zor', cdr: '~2000+', detail: 'Derinlik 4' },
];

function playerKey(gameId: string): string {
  const storageKey = `chessdot:player:${gameId}`;
  const existing = window.localStorage.getItem(storageKey);
  if (existing) return existing;
  const key = window.crypto.randomUUID();
  window.localStorage.setItem(storageKey, key);
  return key;
}

function savePlayerKey(gameId: string, key: string) {
  window.localStorage.setItem(`chessdot:player:${gameId}`, key);
}

function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : `${delta}`;
}

function formatResultKind(kind: NonNullable<GameSnapshot['result']>['kind']): string {
  switch (kind) {
    case 'checkmate': return 'Şah mat';
    case 'resign': return 'Terk edildi';
    case 'timeout': return 'Süre doldu';
    case 'stalemate': return 'Pat';
    case 'abandon': return 'Bağlantı kesildi (Hükmen)';
    default: return 'Beraberlik';
  }
}

/* ---------- Navbar (56px, flat single row) ---------- */
function Navbar({
  user,
  presence,
  onAbout,
  onOpenLeaderboard,
  onOpenAuth,
  onLogout,
}: {
  user: PublicUser | null;
  presence: PresencePayload;
  onAbout: () => void;
  onOpenLeaderboard: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}) {
  const location = useLocation();
  const isPlay = location.pathname === '/' || location.pathname.startsWith('/game') || location.pathname.startsWith('/tench');
  const isTournaments = location.pathname.startsWith('/tournament');

  return (
    <header className="navbar">
      <div className="nav-left">
        <Link className="brand" to="/" aria-label="ChessDOT ana sayfa">
          <span className="logo-crop nav-logo-crop">
            <img src="/newlogo.png" alt="ChessDOT" />
          </span>
        </Link>
        <nav className="nav-tabs" aria-label="Ana menü">
          <Link className={`nav-tab ${isPlay ? 'active' : ''}`} to="/">Oyna</Link>
          <Link className={`nav-tab ${isTournaments ? 'active' : ''}`} to="/tournaments">Turnuvalar</Link>
          <button className="nav-tab" onClick={onOpenLeaderboard}>Liderlik Tablosu</button>
          <button className="nav-tab" onClick={onAbout}>Hakkında</button>
        </nav>
      </div>

      <div className="nav-right">
        <div className="nav-presence" aria-live="polite">
          <span className="mono">{presence.onlinePlayers}</span> çevrimiçi
          <span className="nav-dot">·</span>
          <span className="mono">{presence.activeGames}</span> maç
        </div>
        {user ? (
          <div className="nav-user">
            <span className="nav-username">{user.username}</span>
            <span className="cdr-badge">{user.cdr} CDR</span>
            <button className="btn-link" onClick={onLogout}>Çıkış</button>
          </div>
        ) : (
          <button className="btn-primary btn-sm" onClick={onOpenAuth}>Giriş Yap / Kayıt Ol</button>
        )}
      </div>
    </header>
  );
}

/* ---------- About Modal ---------- */
function AboutModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="modal-card wide" role="dialog" aria-modal="true" aria-labelledby="about-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div className="about-brand">
            <span className="logo-crop about-logo-crop">
              <img src="/newlogo.png" alt="ChessDOT" />
            </span>
            <h2 id="about-title">Hakkında</h2>
          </div>
          <button className="modal-close" aria-label="Kapat" onClick={onClose}><IconClose size={16} /></button>
        </div>
        <div className="modal-body">
          <p>
            <strong>ChessDOT</strong>, <strong>EKELAB© (2026)</strong> tarafından geliştirilen, kâr amacı gütmeyen ve ticari dağıtımı yasak (<strong>CC BY-NC-SA 4.0</strong>) açık kaynaklı çevrimiçi satranç uygulamasıdır.
          </p>
          <h3>Bileşenler</h3>
          <ul>
            <li><strong>Tench Engine:</strong> Web Worker içinde çalışan yerleşik TypeScript satranç motoru (Kolay ~800, Orta ~1400, Zor ~2000+ CDR).</li>
            <li><strong>CDR Puan Sistemi:</strong> Gerçek FIDE Arpad Elo formülüyle (K=40 / K=20 / K=10) hesaplanır.</li>
            <li><strong>Satranç Taşları (Monarchy):</strong> slither77 tarafından tasarlanmıştır (CC BY-NC-SA 4.0).</li>
            <li><strong>Tahta ve Kurallar:</strong> Lichess Chessground ve chess.js.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}

/* ---------- Auth Modal ---------- */
function AuthModal({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: (token: string, user: PublicUser) => void;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = mode === 'login'
        ? await loginUser(username, password)
        : await registerUser(username, password);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onSuccess(result.token, result.user);
      onClose();
    } catch {
      setError('Sunucuya bağlanılamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="auth-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2 id="auth-title">{mode === 'login' ? 'Giriş Yap' : 'Kayıt Ol'}</h2>
          <button className="modal-close" aria-label="Kapat" onClick={onClose}><IconClose size={16} /></button>
        </div>
        <div className="tab-bar">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setError(''); }}>Giriş Yap</button>
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setError(''); }}>Kayıt Ol</button>
        </div>
        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="form-field">
            <label htmlFor="auth-username">Kullanıcı Adı</label>
            <input
              id="auth-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="ornek_oyuncu"
              minLength={3}
              maxLength={20}
              required
            />
          </div>
          <div className="form-field">
            <label htmlFor="auth-password">Şifre</label>
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="En az 6 karakter"
              minLength={6}
              maxLength={128}
              required
            />
          </div>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button className="btn-primary btn-block" type="submit" disabled={submitting}>
            {submitting ? 'İşleniyor…' : mode === 'login' ? 'Giriş Yap' : 'Hesap Oluştur (1200 CDR)'}
          </button>
        </form>
        <p className="modal-note">Hesap olmadan misafir olarak puansız oynayabilirsiniz.</p>
      </section>
    </div>
  );
}

/* ---------- Leaderboard Modal (Top 50) ---------- */
function LeaderboardModal({
  currentUserId,
  onClose,
}: {
  currentUserId: string | null;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    fetchLeaderboard()
      .then((res) => {
        if (!alive) return;
        if (res.ok) setEntries(res.entries);
        else setError(res.error);
      })
      .catch(() => {
        if (alive) setError('Liderlik tablosu alınamadı.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="modal-card wide" role="dialog" aria-modal="true" aria-labelledby="lb-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2 id="lb-title">Liderlik Tablosu · Top 50 CDR</h2>
          <button className="modal-close" aria-label="Kapat" onClick={onClose}><IconClose size={16} /></button>
        </div>
        <div className="table-wrap">
          {loading ? (
            <div className="table-empty">Yükleniyor…</div>
          ) : error ? (
            <div className="table-empty">{error}</div>
          ) : entries.length === 0 ? (
            <div className="table-empty">Henüz kayıtlı oyuncu yok.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Oyuncu</th>
                  <th className="num">CDR</th>
                  <th className="num">Maç</th>
                  <th className="num hide-sm">G/B/M</th>
                  <th className="num">Oran</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} className={entry.id === currentUserId ? 'me' : ''}>
                    <td className="mono muted">{entry.rank}</td>
                    <td className="strong">{entry.username}</td>
                    <td className="num mono accent-text">{entry.cdr}</td>
                    <td className="num mono muted">{entry.gamesPlayed}</td>
                    <td className="num mono muted hide-sm">{entry.wins}/{entry.draws}/{entry.losses}</td>
                    <td className="num mono muted">%{entry.winRate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}

/* ---------- Home (Asymmetric Lichess-style Lobby) ---------- */
function Home({
  user,
  onOpenAuth,
  onOpenLeaderboard,
  onOpenTournamentCreate,
}: {
  user: PublicUser | null;
  onOpenAuth: () => void;
  onOpenLeaderboard: () => void;
  onOpenTournamentCreate: () => void;
}) {
  const [poolTab, setPoolTab] = useState<'rated' | 'quick'>('rated');
  const [friendControl, setFriendControl] = useState<TimeControl>('blitz3');
  const [tenchDifficulty, setTenchDifficulty] = useState<TenchDifficulty>('easy');
  const [tenchColor, setTenchColor] = useState<'white' | 'black' | 'random'>('white');
  const [creating, setCreating] = useState(false);
  const [topLeaders, setTopLeaders] = useState<LeaderboardEntry[]>([]);
  const [queueState, setQueueState] = useState<{
    rated: boolean;
    timeControl: TimeControl;
    range: number | 'all';
    elapsedMs: number;
  } | null>(null);
  const [error, setError] = useState('');
  const creationAttempt = useRef(0);
  const creationTimeout = useRef<number | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    fetchLeaderboard()
      .then((res) => {
        if (alive && res.ok) setTopLeaders(res.entries.slice(0, 10));
      })
      .catch(() => { /* silent */ });
    return () => { alive = false; };
  }, [user]);

  useEffect(() => {
    const onSearching = (payload: { timeControl: TimeControl; rated: boolean; range: number | 'all'; elapsedMs: number }) => {
      setQueueState(payload);
    };
    const onFound = (payload: { gameId: string; color: Color; playerKey: string }) => {
      savePlayerKey(payload.gameId, payload.playerKey);
      setQueueState(null);
      navigate(`/game/${payload.gameId}`);
    };
    socket.on('matchmaking:searching', onSearching);
    socket.on('matchmaking:found', onFound);
    return () => {
      socket.off('matchmaking:searching', onSearching);
      socket.off('matchmaking:found', onFound);
      if (creationTimeout.current !== null) window.clearTimeout(creationTimeout.current);
      socket.emit('matchmaking:cancel');
    };
  }, [navigate]);

  const startMatchmaking = (timeControl: TimeControl, rated: boolean) => {
    setError('');
    if (rated && !user) {
      onOpenAuth();
      return;
    }
    if (!socket.connected) socket.connect();
    const key = window.crypto.randomUUID();
    setQueueState({ rated, timeControl, range: rated ? 100 : 'all', elapsedMs: 0 });
    socket.emit('matchmaking:join', { playerKey: key, timeControl, rated }, (result) => {
      if (!result.ok) {
        setQueueState(null);
        setError(result.error);
      }
    });
  };

  const cancelMatchmaking = () => {
    socket.emit('matchmaking:cancel');
    setQueueState(null);
  };

  const createGame = () => {
    const attempt = ++creationAttempt.current;
    if (creationTimeout.current !== null) window.clearTimeout(creationTimeout.current);
    setCreating(true);
    setError('');
    if (!socket.connected) socket.connect();
    const key = window.crypto.randomUUID();
    socket.emit('game:create', { playerKey: key, timeControl: friendControl }, (result) => {
      if (attempt !== creationAttempt.current) return;
      if (creationTimeout.current !== null) window.clearTimeout(creationTimeout.current);
      creationTimeout.current = null;
      setCreating(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      savePlayerKey(result.gameId, key);
      navigate(`/game/${result.gameId}`);
    });
    creationTimeout.current = window.setTimeout(() => {
      if (attempt !== creationAttempt.current) return;
      setCreating(false);
      setError('Sunucuya ulaşılamadı.');
    }, 10_000);
  };

  const startTenchGame = () => navigate(`/tench?difficulty=${tenchDifficulty}&color=${tenchColor}`);

  return (
    <main className="lobby-page">
      <div className="lobby-layout">
        {/* Left / Main: Quick Pairing Grid + Friend Invite */}
        <section className="lobby-main">
          <div className="panel">
            <div className="tab-bar underline">
              <button
                type="button"
                className={poolTab === 'rated' ? 'active' : ''}
                onClick={() => { setPoolTab('rated'); setError(''); }}
              >
                Dereceli Eşleşme (CDR)
              </button>
              <button
                type="button"
                className={poolTab === 'quick' ? 'active' : ''}
                onClick={() => { setPoolTab('quick'); setError(''); }}
              >
                Hızlı Eşleşme (Puansız)
              </button>
            </div>

            <div className="pairing-grid" role="group" aria-label="Hızlı eşleşme süreleri">
              {controls.map((control) => (
                <button
                  key={control.id}
                  className="pairing-tile"
                  onClick={() => startMatchmaking(control.id, poolTab === 'rated')}
                >
                  <strong className="mono">{control.label}</strong>
                  <span>{control.name}</span>
                </button>
              ))}
            </div>

            <div className="panel-foot-bar">
              <span>
                {poolTab === 'rated'
                  ? user
                    ? `${user.username} · ${user.cdr} CDR`
                    : 'Dereceli maç için giriş gerekir'
                  : 'Misafir olarak puansız oyna'}
              </span>
              {poolTab === 'rated' && !user && (
                <button className="btn-link accent-text" onClick={onOpenAuth}>Giriş Yap</button>
              )}
            </div>
          </div>

          <div className="panel friend-panel">
            <div className="panel-header">
              <h2>Arkadaşınla Oyna</h2>
              <span className="muted-tag">Puansız · Davet bağlantısı</span>
            </div>
            <div className="friend-controls">
              <div className="segmented">
                {controls.map((control) => (
                  <button
                    key={control.id}
                    type="button"
                    className={friendControl === control.id ? 'active' : ''}
                    onClick={() => setFriendControl(control.id)}
                  >
                    {control.label}
                  </button>
                ))}
              </div>
              <button className="btn-primary" onClick={createGame} disabled={creating}>
                <IconLink size={15} />
                <span>{creating ? 'Oluşturuluyor…' : 'Oda Oluştur'}</span>
              </button>
            </div>
            {error && <p className="inline-error" role="alert">{error}</p>}
          </div>

          <div className="panel tournament-cta-panel">
            <div className="panel-header">
              <h2>Turnuva Düzenle</h2>
              <span className="muted-tag">{user ? 'Lig / Elemeli' : 'Hesap gerekli'}</span>
            </div>
            <div className="tournament-cta-body">
              <span className="muted-tag">Kayıtlı oyuncuları davet edip lig veya eleme usulü turnuva oluşturun.</span>
              <div className="tournament-cta-actions">
                <button className="btn-secondary" onClick={onOpenTournamentCreate}>Turnuva Düzenle</button>
                <Link className="btn-link" to="/tournaments">Tüm Turnuvalar</Link>
              </div>
            </div>
          </div>

          {user && (
            <div className="panel account-strip">
              <div className="account-strip-user">
                <strong>{user.username}</strong>
                <span className="cdr-badge">{user.cdr} CDR</span>
              </div>
              <div className="account-strip-stats mono">
                <span>{user.gamesPlayed} maç</span>
                <span>{user.wins}G · {user.draws}B · {user.losses}M</span>
                <span>%{user.gamesPlayed > 0 ? Math.round((user.wins / user.gamesPlayed) * 100) : 0}</span>
              </div>
            </div>
          )}
        </section>

        {/* Right Sidebar: Tench Engine + Top 10 CDR Preview */}
        <aside className="lobby-side">
          <section className="panel">
            <div className="panel-header">
              <div className="tench-title-row">
                <img className="tench-thumb" src="/tenchnew.png" alt="Tench" />
                <div>
                  <h2>Tench Engine</h2>
                  <span className="muted-tag">Yerleşik motor · Puansız</span>
                </div>
              </div>
            </div>
            <div className="panel-body-stack">
              <div className="segmented three">
                {tenchLevels.map((level) => (
                  <button
                    key={level.id}
                    type="button"
                    className={tenchDifficulty === level.id ? 'active' : ''}
                    onClick={() => setTenchDifficulty(level.id)}
                  >
                    <strong>{level.name}</strong>
                    <span className="mono">{level.cdr}</span>
                  </button>
                ))}
              </div>
              <div className="segmented three compact">
                {([
                  { id: 'white', label: 'Beyaz' },
                  { id: 'black', label: 'Siyah' },
                  { id: 'random', label: 'Rastgele' },
                ] as const).map((choice) => (
                  <button
                    key={choice.id}
                    type="button"
                    className={tenchColor === choice.id ? 'active' : ''}
                    onClick={() => setTenchColor(choice.id)}
                  >
                    {choice.label}
                  </button>
                ))}
              </div>
              <button className="btn-primary btn-block" onClick={startTenchGame}>
                Oyuna Başla
              </button>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2>Top 10 CDR</h2>
              <button className="btn-link" onClick={onOpenLeaderboard}>Tümü (Top 50)</button>
            </div>
            {topLeaders.length === 0 ? (
              <div className="table-empty">Henüz sıralama verisi yok.</div>
            ) : (
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Oyuncu</th>
                    <th className="num">CDR</th>
                  </tr>
                </thead>
                <tbody>
                  {topLeaders.map((entry) => (
                    <tr key={entry.id} className={entry.id === user?.id ? 'me' : ''}>
                      <td className="mono muted">{entry.rank}</td>
                      <td className="strong">{entry.username}</td>
                      <td className="num mono accent-text">{entry.cdr}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </aside>
      </div>

      {queueState && (
        <div className="modal-backdrop">
          <section className="modal-card mm-modal" role="dialog" aria-modal="true" aria-labelledby="mm-title">
            <div className="spinner-lg" aria-hidden="true" />
            <h2 id="mm-title">
              Rakip aranıyor... {queueState.rated ? '(CDR Havuzu)' : '(Hızlı Havuz)'}
            </h2>
            <div className="mm-details mono">
              <span>{controls.find((c) => c.id === queueState.timeControl)?.label}</span>
              {queueState.rated && (
                <span>{queueState.range === 'all' ? 'Tüm havuz' : `±${queueState.range} CDR`}</span>
              )}
              <span>{Math.floor(queueState.elapsedMs / 1000)} sn</span>
            </div>
            <button className="btn-secondary btn-block" onClick={cancelMatchmaking}>İptal</button>
          </section>
        </div>
      )}
    </main>
  );
}

/* ---------- Utilities ---------- */
function formatClock(milliseconds: number): string {
  const remaining = Math.max(0, Math.floor(milliseconds));
  const minutes = Math.floor(remaining / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1_000);
  const tenths = Math.floor((remaining % 1_000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

function boardKey(value: string): Key | null {
  return /^[a-h][1-8]$/.test(value) ? value as Key : null;
}

function legalDestinations(dests: GameSnapshot['dests']): Map<Key, Key[]> {
  const result = new Map<Key, Key[]>();
  for (const [from, targets] of Object.entries(dests)) {
    const origin = boardKey(from);
    if (!origin) continue;
    const validTargets = targets.map(boardKey).filter((key): key is Key => key !== null);
    result.set(origin, validTargets);
  }
  return result;
}

function playMoveSound(kind: 'move' | 'capture' | 'check') {
  const AudioContextConstructor = window.AudioContext;
  if (!AudioContextConstructor) return;
  const context = new AudioContextConstructor();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.value = kind === 'check' ? 660 : kind === 'capture' ? 390 : 520;
  gain.gain.setValueAtTime(0.08, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.09);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.09);
  oscillator.onended = () => void context.close();
}

/* ---------- Online Game ---------- */
function Game() {
  const { gameId = '' } = useParams();
  const boardElement = useRef<HTMLDivElement>(null);
  const boardApi = useRef<Api | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const playerRef = useRef('');
  const pendingRef = useRef<MoveInput | null>(null);
  const lastSoundedMove = useRef(0);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [clockSync, setClockSync] = useState<{ clocks: GameSnapshot['clocks']; receivedAt: number } | null>(null);
  const [promotionMove, setPromotionMove] = useState<MoveInput | null>(null);
  const [clockNow, setClockNow] = useState(() => performance.now());
  const [wallNow, setWallNow] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [joining, setJoining] = useState(true);
  const [actionPending, setActionPending] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!gameId) return;
    let alive = true;
    playerRef.current = playerKey(gameId);

    const join = () => {
      socket.emit('game:join', { gameId, playerKey: playerRef.current }, (result) => {
        if (!alive) return;
        setJoining(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        playerRef.current = result.playerKey;
        savePlayerKey(gameId, result.playerKey);
        setError('');
        setClockSync({ clocks: result.snapshot.clocks, receivedAt: performance.now() });
        setSnapshot(result.snapshot);
      });
    };
    const onState = (next: GameSnapshot) => {
      if (!alive || next.gameId !== gameId) return;
      setError('');
      setClockSync({ clocks: next.clocks, receivedAt: performance.now() });
      setSnapshot(next);
    };
    const onClock = (update: { gameId: string; clocks: GameSnapshot['clocks']; clockUpdatedAt: number }) => {
      if (!alive || update.gameId !== gameId) return;
      setClockSync({ clocks: update.clocks, receivedAt: performance.now() });
    };
    const onError = (message: string) => {
      if (alive) setError(message);
    };
    const onConnect = () => join();

    socket.on('game:state', onState);
    socket.on('game:clock', onClock);
    socket.on('game:error', onError);
    socket.on('connect', onConnect);
    if (socket.connected) join();
    else socket.connect();

    return () => {
      alive = false;
      socket.off('game:state', onState);
      socket.off('game:clock', onClock);
      socket.off('game:error', onError);
      socket.off('connect', onConnect);
    };
  }, [gameId]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setClockNow(performance.now());
      setWallNow(Date.now());
    }, 100);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    snapshotRef.current = snapshot;
    if (snapshot && snapshot.moveId > lastSoundedMove.current) {
      lastSoundedMove.current = snapshot.moveId;
      playMoveSound(snapshot.checkSquare ? 'check' : snapshot.lastMoveCapture ? 'capture' : 'move');
    }
  }, [snapshot]);

  useEffect(() => {
    const element = boardElement.current;
    if (!element) return;
    if (!boardApi.current) boardApi.current = Chessground(element, {});
    const current = boardApi.current;
    if (!snapshot) return;

    const config: Config = {
      fen: snapshot.fen,
      orientation: snapshot.color,
      turnColor: snapshot.turnColor,
      lastMove: snapshot.lastMove ?? undefined,
      check: Boolean(snapshot.checkSquare),
      coordinates: true,
      viewOnly: snapshot.status !== 'playing' || snapshot.turnColor !== snapshot.color,
      movable: {
        free: false,
        color: snapshot.status === 'playing' && snapshot.turnColor === snapshot.color ? snapshot.color : undefined,
        dests: legalDestinations(snapshot.dests),
        showDests: true,
        events: {
          after: (from, to) => {
            const promotion = snapshotRef.current?.promotions.some((move) => move.from === from && move.to === to);
            if (promotion) {
              const move = { from, to };
              pendingRef.current = move;
              setPromotionMove(move);
              return;
            }
            socket.emit('game:move', {
              gameId,
              playerKey: playerRef.current,
              move: { from, to },
            });
          },
        },
      },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      drawable: { enabled: false, visible: false },
    };
    current.set(config);
  }, [gameId, snapshot]);

  useEffect(() => () => {
    boardApi.current?.destroy();
    boardApi.current = null;
  }, []);

  const currentClock = (color: Color) => {
    if (!snapshot) return 0;
    const elapsed = snapshot.status === 'playing' && snapshot.turnColor === color
      ? Math.max(0, clockNow - (clockSync?.receivedAt ?? clockNow))
      : 0;
    return Math.max(0, (clockSync?.clocks[color] ?? snapshot.clocks[color]) - elapsed);
  };

  const submitAction = (action: 'resign' | 'draw-offer' | 'draw-accept' | 'draw-decline') => {
    if (!snapshot || actionPending) return;
    setActionPending(true);
    socket.emit('game:action', { gameId, playerKey: playerRef.current, action });
    window.setTimeout(() => setActionPending(false), 300);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Bağlantı kopyalanamadı.');
    }
  };

  if (joining && !snapshot && !error) {
    return <main className="status-page">Odaya bağlanılıyor…</main>;
  }
  if (error && !snapshot) {
    return (
      <main className="status-page">
        <div className="panel error-card">
          <h2>Odaya bağlanılamadı</h2>
          <p>{error}</p>
          <button className="btn-secondary" onClick={() => navigate('/')}>Ana sayfa</button>
        </div>
      </main>
    );
  }
  if (!snapshot) return null;

  const isMyTurn = snapshot.status === 'playing' && snapshot.turnColor === snapshot.color;
  const opponent: Color = snapshot.color === 'white' ? 'black' : 'white';
  const myMeta = snapshot.players[snapshot.color];
  const oppMeta = snapshot.players[opponent];
  const disconnectRemainingSec = snapshot.opponentDisconnected
    ? Math.max(0, Math.ceil((snapshot.opponentDisconnected.deadlineAt - wallNow) / 1000))
    : null;

  const moves = Array.from({ length: Math.ceil(snapshot.history.length / 2) }, (_, index) => ({
    number: index + 1,
    white: snapshot.history[index * 2],
    black: snapshot.history[index * 2 + 1],
  }));

  const statusText = snapshot.status === 'waiting'
    ? 'Rakip bekleniyor'
    : snapshot.status === 'finished'
      ? snapshot.result?.winner === null ? 'Berabere' : snapshot.result?.winner === snapshot.color ? 'Kazandın' : 'Kaybettin'
      : isMyTurn ? 'Sıra sende' : 'Rakibin hamlesi';

  const choosePromotion = (piece: 'q' | 'r' | 'b' | 'n') => {
    const move = pendingRef.current;
    if (move) socket.emit('game:move', { gameId, playerKey: playerRef.current, move: { ...move, promotion: piece } });
    pendingRef.current = null;
    setPromotionMove(null);
  };

  return (
    <main className="game-page">
      <div className="game-layout">
        <section className="board-column">
          {disconnectRemainingSec !== null && (
            <div className="disconnect-banner" role="alert">
              <strong className="mono">{disconnectRemainingSec}s</strong>
              <span>Rakibin bağlantısı koptu. {disconnectRemainingSec} saniye içinde dönmezse hükmen galip sayılacaksınız...</span>
            </div>
          )}

          <div className="player-strip">
            <div className="player-name">
              <strong>{oppMeta?.username ?? 'Rakip bekleniyor'}</strong>
              {oppMeta && (
                oppMeta.cdr !== null
                  ? <span className="cdr-badge">{oppMeta.cdr} CDR</span>
                  : <span className="muted-tag">Misafir</span>
              )}
              {snapshot.opponentDisconnected && <span className="disconnect-tag">Koptu</span>}
            </div>
            <div className={`clock ${snapshot.turnColor === opponent && snapshot.status === 'playing' ? 'active' : ''}`}>
              {formatClock(currentClock(opponent))}
            </div>
          </div>

          <div className="board-shell">
            <div className="board" ref={boardElement} />
            {promotionMove && (
              <div className="promotion-backdrop">
                <div className="promotion-picker" role="dialog" aria-label="Terfi taşı seç">
                  <p>Terfi taşı</p>
                  <div className="promotion-options">
                    {(['q', 'r', 'b', 'n'] as const).map((piece) => (
                      <button key={piece} onClick={() => choosePromotion(piece)} aria-label={{ q: 'Vezir', r: 'Kale', b: 'Fil', n: 'At' }[piece]}>
                        <span className={`promotion-piece ${snapshot.color} ${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[piece]}`} />
                      </button>
                    ))}
                  </div>
                  <button className="btn-link" onClick={() => {
                    pendingRef.current = null;
                    setPromotionMove(null);
                    boardApi.current?.set({ fen: snapshot.fen });
                  }}>İptal</button>
                </div>
              </div>
            )}
          </div>

          <div className="player-strip">
            <div className="player-name">
              <strong>{myMeta?.username ?? 'Sen'}</strong>
              {myMeta && (
                myMeta.cdr !== null
                  ? <span className="cdr-badge">{myMeta.cdr} CDR</span>
                  : <span className="muted-tag">Misafir</span>
              )}
            </div>
            <div className={`clock ${snapshot.turnColor === snapshot.color && snapshot.status === 'playing' ? 'active' : ''}`}>
              {formatClock(currentClock(snapshot.color))}
            </div>
          </div>
        </section>

        <aside className="panel game-panel">
          <div className="panel-header">
            <span className="status-line">
              <span className={`status-dot ${snapshot.status}`} />
              {statusText}
            </span>
            <span className="meta-right">
              {snapshot.rated && <span className="cdr-badge">CDR</span>}
              <span className="mono muted">{controls.find((c) => c.id === snapshot.timeControl)?.label}</span>
            </span>
          </div>

          {snapshot.status === 'waiting' && (
            <div className="invite-box">
              <p>Oyun bağlantısını paylaşın:</p>
              <button className="btn-primary btn-block" onClick={copyLink}>
                {copied ? <><IconCheck size={14} /> Kopyalandı</> : <><IconLink size={14} /> Bağlantıyı Kopyala</>}
              </button>
            </div>
          )}

          {snapshot.status === 'finished' && (
            <div className="result-box">
              <strong>{statusText}</strong>
              <span className="muted-tag">{snapshot.result ? formatResultKind(snapshot.result.kind) : 'Oyun bitti'}</span>
              {snapshot.cdrChanges && (
                <div className="cdr-summary">
                  {(['white', 'black'] as const).map((color) => {
                    const meta = snapshot.players[color];
                    const change = snapshot.cdrChanges![color];
                    const cls = change.delta > 0 ? 'pos' : change.delta < 0 ? 'neg' : 'muted';
                    return (
                      <div className="cdr-row" key={color}>
                        <span>{meta?.username ?? (color === 'white' ? 'Beyaz' : 'Siyah')}</span>
                        <span className="mono">
                          {change.after} CDR <span className={cls}>({formatDelta(change.delta)})</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              <Link className="btn-primary btn-block" to="/">Yeni Oyun</Link>
            </div>
          )}

          <div className="moves-panel">
            <div className="moves-header">
              <span>Hamleler</span>
              <span className="mono muted">{snapshot.history.length}</span>
            </div>
            <div className="move-list" aria-live="polite">
              {moves.length === 0 ? <p className="empty-moves">—</p> : moves.map((move, rowIdx) => {
                const isLastWhite = rowIdx === moves.length - 1 && !move.black;
                const isLastBlack = rowIdx === moves.length - 1 && Boolean(move.black);
                return (
                  <div className="move-row" key={move.number}>
                    <span className="move-number">{move.number}.</span>
                    <span className={isLastWhite ? 'move-latest' : ''}>{move.white}</span>
                    <span className={isLastBlack ? 'move-latest' : ''}>{move.black ?? ''}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {snapshot.status === 'playing' && (
            <div className="game-actions">
              {snapshot.drawOfferBy === opponent ? (
                <>
                  <button className="btn-secondary" disabled={actionPending} onClick={() => submitAction('draw-accept')}>
                    <IconCheck size={14} /> Beraberliği Kabul Et
                  </button>
                  <button className="btn-secondary" disabled={actionPending} onClick={() => submitAction('draw-decline')}>Reddet</button>
                </>
              ) : (
                <button
                  className="btn-secondary"
                  disabled={actionPending || snapshot.drawOfferBy === snapshot.color}
                  onClick={() => submitAction('draw-offer')}
                >
                  <IconHandshake size={14} />
                  {snapshot.drawOfferBy === snapshot.color ? 'Teklif Gönderildi' : 'Beraberlik'}
                </button>
              )}
              <button className="btn-secondary danger-btn" disabled={actionPending} onClick={() => submitAction('resign')}>
                <IconFlag size={14} /> Terk Et
              </button>
            </div>
          )}

          {error && <p className="panel-error" role="alert">{error}</p>}
        </aside>
      </div>
    </main>
  );
}

/* ---------- Tench Engine Game ---------- */
type TenchStatus = 'playing' | 'checkmate' | 'stalemate' | 'draw' | 'invalid';
interface TenchPosition {
  fen: string;
  legalMoves: string[];
  dests: Map<Key, Key[]>;
  promotions: MoveInput[];
  status: TenchStatus;
  turnColor: Color;
  checkSquare: Key | null;
  lastMove: [Key, Key] | null;
  history: string[];
}
interface TenchResponse {
  id: number;
  type: 'position' | 'bestmove' | 'error';
  fen?: string;
  legalMoves?: string[];
  status?: TenchStatus;
  turnColor?: Color;
  checkSquare?: string;
  move?: string;
  message?: string;
}
const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function tenchPositionFromMessage(message: TenchResponse, previous?: TenchPosition): TenchPosition {
  const fen = message.fen ?? INITIAL_FEN;
  const legalMoves = message.legalMoves ?? [];
  const dests: Record<string, string[]> = {};
  const promotions: MoveInput[] = [];
  for (const move of legalMoves) {
    const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(move);
    if (!match) continue;
    const [, from, to, promotion] = match;
    (dests[from] ??= []).push(to);
    if (promotion) promotions.push({ from, to, promotion: promotion as MoveInput['promotion'] });
  }
  const moveFrom = message.move ? boardKey(message.move.slice(0, 2)) : null;
  const moveTo = message.move ? boardKey(message.move.slice(2, 4)) : null;
  const lastMove: [Key, Key] | null = moveFrom && moveTo ? [moveFrom, moveTo] : null;
  return {
    fen,
    legalMoves,
    dests: legalDestinations(dests),
    promotions,
    status: message.status ?? 'invalid',
    turnColor: message.turnColor ?? 'white',
    checkSquare: message.checkSquare ? boardKey(message.checkSquare) : null,
    lastMove,
    history: message.move ? [...(previous?.history ?? []), message.move] : previous?.history ?? [],
  };
}

function TenchGame() {
  const [searchParams] = useSearchParams();
  const requestedDifficulty = searchParams.get('difficulty');
  const difficulty: TenchDifficulty = requestedDifficulty === 'hard' || requestedDifficulty === 'medium' || requestedDifficulty === 'easy'
    ? requestedDifficulty
    : 'easy';
  const colorChoice = searchParams.get('color');
  const [humanColor] = useState<Color>(() => colorChoice === 'white' || colorChoice === 'black'
    ? colorChoice
    : Math.random() < 0.5 ? 'white' : 'black');
  const level = tenchLevels.find((item) => item.id === difficulty) ?? tenchLevels[0];
  const boardElement = useRef<HTMLDivElement>(null);
  const boardApi = useRef<Api | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const positionRef = useRef<TenchPosition | null>(null);
  const requestId = useRef(0);
  const [position, setPosition] = useState<TenchPosition | null>(null);
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState('');
  const [thinking, setThinking] = useState(false);
  const [movePending, setMovePending] = useState(false);
  const [promotionMove, setPromotionMove] = useState<MoveInput | null>(null);

  const sendApply = (move: string, fen: string) => {
    setMovePending(true);
    workerRef.current?.postMessage({ id: ++requestId.current, type: 'apply', fen, move });
  };

  useEffect(() => {
    const worker = new Worker(new URL('./tench.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = ({ data }: MessageEvent<TenchResponse>) => {
      if (data.type === 'error') {
        setEngineError(data.message ?? 'Tench işlemi başarısız oldu.');
        setThinking(false);
        setMovePending(false);
        boardApi.current?.set({ fen: positionRef.current?.fen ?? INITIAL_FEN });
        return;
      }
      if (data.type === 'bestmove') {
        setThinking(false);
        const current = positionRef.current;
        if (data.move && data.move !== '0000' && current) sendApply(data.move, current.fen);
        return;
      }
      if (data.type === 'position') {
        const next = tenchPositionFromMessage(data, positionRef.current ?? undefined);
        positionRef.current = next;
        setPosition(next);
        setEngineReady(true);
        setEngineError('');
        setThinking(false);
        setMovePending(false);
      }
    };
    worker.onerror = () => {
      setEngineError('Tench worker başlatılamadı.');
      setThinking(false);
      setMovePending(false);
    };
    worker.postMessage({ id: ++requestId.current, type: 'position', fen: INITIAL_FEN });
    return () => {
      worker.terminate();
      workerRef.current = null;
      boardApi.current?.destroy();
      boardApi.current = null;
    };
  }, []);

  useEffect(() => {
    if (!engineReady || !position || position.status !== 'playing' || position.turnColor === humanColor
      || thinking || movePending || promotionMove || engineError) return;
    setThinking(true);
    workerRef.current?.postMessage({ id: ++requestId.current, type: 'search', fen: position.fen, difficulty });
  }, [difficulty, engineError, engineReady, humanColor, movePending, position, promotionMove, thinking]);

  useEffect(() => {
    if (!boardElement.current) return;
    if (!boardApi.current) boardApi.current = Chessground(boardElement.current, {});
    if (!position) return;
    const config: Config = {
      fen: position.fen,
      orientation: humanColor,
      turnColor: position.turnColor,
      lastMove: position.lastMove ?? undefined,
      check: Boolean(position.checkSquare),
      coordinates: true,
      viewOnly: !engineReady || Boolean(engineError) || position.status !== 'playing'
        || position.turnColor !== humanColor || thinking || movePending,
      movable: {
        free: false,
        color: engineReady && !engineError && position.status === 'playing'
          && position.turnColor === humanColor && !thinking && !movePending ? humanColor : undefined,
        dests: position.dests,
        showDests: true,
        events: {
          after: (from, to) => {
            const current = positionRef.current;
            if (!current || current.turnColor !== humanColor || movePending || thinking) return;
            if (current.promotions.some((move) => move.from === from && move.to === to)) {
              setPromotionMove({ from, to });
              return;
            }
            sendApply(`${from}${to}`, current.fen);
          },
        },
      },
      premovable: { enabled: false },
      draggable: { showGhost: true },
      drawable: { enabled: false, visible: false },
    };
    boardApi.current.set(config);
  }, [engineError, engineReady, humanColor, movePending, position, thinking]);

  const choosePromotion = (piece: 'q' | 'r' | 'b' | 'n') => {
    const current = positionRef.current;
    if (promotionMove && current) sendApply(`${promotionMove.from}${promotionMove.to}${piece}`, current.fen);
    setPromotionMove(null);
  };

  if (engineError) {
    return (
      <main className="status-page">
        <div className="panel error-card">
          <h2>Tench başlatılamadı</h2>
          <p>{engineError}</p>
          <Link className="btn-secondary" to="/">Ana sayfa</Link>
        </div>
      </main>
    );
  }
  if (!position) return <main className="status-page">Tench hazırlanıyor…</main>;

  const isFinished = position.status !== 'playing';
  const resultText = position.status === 'checkmate'
    ? position.turnColor === humanColor ? 'Tench kazandı' : 'Kazandın'
    : position.status === 'stalemate' ? 'Pat' : position.status === 'draw' ? 'Berabere' : '';
  const moves = Array.from({ length: Math.ceil(position.history.length / 2) }, (_, index) => ({
    number: index + 1,
    white: position.history[index * 2],
    black: position.history[index * 2 + 1],
  }));

  return (
    <main className="game-page">
      <div className="game-layout">
        <section className="board-column">
          <div className="player-strip">
            <img className="tench-thumb sm" src="/tenchnew.png" alt="Tench" />
            <div className="player-name">
              <strong>Tench Engine</strong>
              <span className="cdr-badge">{level.cdr}</span>
              <span className="muted-tag">{level.name} · {level.detail}</span>
            </div>
            {thinking && <span className="muted-tag">Düşünüyor…</span>}
          </div>

          <div className="board-shell">
            <div className="board" ref={boardElement} />
            {promotionMove && (
              <div className="promotion-backdrop">
                <div className="promotion-picker" role="dialog" aria-label="Terfi taşı seç">
                  <p>Terfi taşı</p>
                  <div className="promotion-options">
                    {(['q', 'r', 'b', 'n'] as const).map((piece) => (
                      <button key={piece} onClick={() => choosePromotion(piece)} aria-label={{ q: 'Vezir', r: 'Kale', b: 'Fil', n: 'At' }[piece]}>
                        <span className={`promotion-piece ${humanColor} ${{ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[piece]}`} />
                      </button>
                    ))}
                  </div>
                  <button className="btn-link" onClick={() => {
                    setPromotionMove(null);
                    boardApi.current?.set({ fen: position.fen });
                  }}>İptal</button>
                </div>
              </div>
            )}
          </div>

          <div className="player-strip">
            <div className="player-name">
              <strong>Sen</strong>
              <span className="muted-tag">{humanColor === 'white' ? 'Beyaz' : 'Siyah'} · Puansız</span>
            </div>
          </div>
        </section>

        <aside className="panel game-panel">
          <div className="panel-header">
            <span className="status-line">
              <span className={`status-dot ${isFinished ? 'finished' : 'playing'}`} />
              {isFinished ? resultText : thinking ? 'Tench düşünüyor…' : position.turnColor === humanColor ? 'Sıra sende' : 'Tench'}
            </span>
            <span className="muted-tag mono">{level.name}</span>
          </div>

          <div className="moves-panel">
            <div className="moves-header">
              <span>Hamleler</span>
              <span className="mono muted">{position.history.length}</span>
            </div>
            <div className="move-list" aria-live="polite">
              {moves.length === 0 ? <p className="empty-moves">—</p> : moves.map((move, rowIdx) => {
                const isLastWhite = rowIdx === moves.length - 1 && !move.black;
                const isLastBlack = rowIdx === moves.length - 1 && Boolean(move.black);
                return (
                  <div className="move-row" key={move.number}>
                    <span className="move-number">{move.number}.</span>
                    <span className={isLastWhite ? 'move-latest' : ''}>{move.white ? `${move.white.slice(0, 2)}${move.white.slice(2, 4)}${move.white[4] ?? ''}` : ''}</span>
                    <span className={isLastBlack ? 'move-latest' : ''}>{move.black ? `${move.black.slice(0, 2)}${move.black.slice(2, 4)}${move.black[4] ?? ''}` : ''}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {isFinished && (
            <div className="result-box">
              <strong>{resultText}</strong>
              <Link className="btn-primary btn-block" to="/">Yeni Oyun</Link>
            </div>
          )}

          <div className="game-actions">
            <Link className="btn-secondary btn-block" to="/">Oyundan Çık</Link>
          </div>
        </aside>
      </div>
    </main>
  );
}

/* ---------- Root App ---------- */
export default function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [presence, setPresence] = useState<PresencePayload>({ onlinePlayers: 0, activeGames: 0 });
  const [aboutOpen, setAboutOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [tournamentCreateOpen, setTournamentCreateOpen] = useState(false);
  const navigate = useNavigate();

  const openTournamentCreate = useCallback(() => {
    if (!user) {
      setAuthOpen(true);
      return;
    }
    setTournamentCreateOpen(true);
  }, [user]);

  const handleAuthSuccess = useCallback((token: string, nextUser: PublicUser) => {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    setUser(nextUser);
    void syncSocketToken(token);
  }, []);

  const handleLogout = useCallback(() => {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    setUser(null);
    void syncSocketToken(null);
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (token) {
      fetchCurrentUser(token)
        .then((res) => {
          if (res.ok) {
            setUser(res.user);
            void syncSocketToken(token);
          } else {
            window.localStorage.removeItem(TOKEN_STORAGE_KEY);
            void syncSocketToken(null);
          }
        })
        .catch(() => { /* keep token while offline */ });
    }

    const onPresence = (payload: PresencePayload) => setPresence(payload);
    const onAuthUser = (updatedUser: PublicUser) => setUser(updatedUser);

    socket.on('presence:update', onPresence);
    socket.on('auth:user', onAuthUser);
    if (!socket.connected) socket.connect();

    return () => {
      socket.off('presence:update', onPresence);
      socket.off('auth:user', onAuthUser);
    };
  }, []);

  return (
    <>
      <Navbar
        user={user}
        presence={presence}
        onAbout={() => setAboutOpen(true)}
        onOpenLeaderboard={() => setLeaderboardOpen(true)}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
      />
      <Routes>
        <Route
          path="/"
          element={(
            <Home
              user={user}
              onOpenAuth={() => setAuthOpen(true)}
              onOpenLeaderboard={() => setLeaderboardOpen(true)}
              onOpenTournamentCreate={openTournamentCreate}
            />
          )}
        />
        <Route path="/game/:gameId" element={<Game />} />
        <Route path="/tench" element={<TenchGame />} />
        <Route
          path="/tournaments"
          element={<TournamentsPage user={user} onOpenCreate={openTournamentCreate} />}
        />
        <Route
          path="/tournament/:tournamentId"
          element={<TournamentDetailPage user={user} savePlayerKey={savePlayerKey} onOpenAuth={() => setAuthOpen(true)} />}
        />
        <Route
          path="*"
          element={(
            <Home
              user={user}
              onOpenAuth={() => setAuthOpen(true)}
              onOpenLeaderboard={() => setLeaderboardOpen(true)}
              onOpenTournamentCreate={openTournamentCreate}
            />
          )}
        />
      </Routes>
      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} />}
      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} onSuccess={handleAuthSuccess} />}
      {leaderboardOpen && <LeaderboardModal currentUserId={user?.id ?? null} onClose={() => setLeaderboardOpen(false)} />}
      {tournamentCreateOpen && user && (
        <TournamentCreateModal
          user={user}
          onClose={() => setTournamentCreateOpen(false)}
          onCreated={(tournament) => {
            setTournamentCreateOpen(false);
            navigate(`/tournament/${tournament.id}`);
          }}
        />
      )}
      <footer className="site-footer">
        <span>EKELAB© 2026 · ChessDOT · CC BY-NC-SA 4.0</span>
        <div className="footer-links">
          <button onClick={() => setLeaderboardOpen(true)}>Liderlik Tablosu</button>
          <button onClick={() => setAboutOpen(true)}>Hakkında</button>
        </div>
      </footer>
    </>
  );
}
