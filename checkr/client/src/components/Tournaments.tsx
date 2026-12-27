import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { createTournament, fetchTournamentById, fetchTournaments, lookupUserByUsername } from '../api';
import { socket } from '../socket';
import type { PublicUser, TimeControl, TournamentFormat, TournamentMatch, TournamentView } from '../types';
import { IconClose } from './Icons';

const CONTROLS: { id: TimeControl; label: string }[] = [
  { id: 'bullet', label: '1+0' },
  { id: 'blitz3', label: '3+0' },
  { id: 'blitz5', label: '5+0' },
  { id: 'rapid', label: '10+0' },
];

function controlLabel(id: TimeControl): string {
  return CONTROLS.find((c) => c.id === id)?.label ?? id;
}

function roundTitle(round: number, totalRounds: number, format: TournamentFormat): string {
  if (format === 'league') return `Tur ${round}`;
  const remaining = totalRounds - round;
  if (remaining === 0) return 'Final';
  if (remaining === 1) return 'Yarı Final';
  if (remaining === 2) return 'Çeyrek Final';
  return `Tur ${round}`;
}

interface InvitedPlayer {
  id: string;
  username: string;
  cdr: number;
}

/* ---------- 3-Step Create Tournament Wizard Modal ---------- */
export function TournamentCreateModal({
  user,
  onClose,
  onCreated,
}: {
  user: PublicUser;
  onClose: () => void;
  onCreated: (tournament: TournamentView) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const [timeControl, setTimeControl] = useState<TimeControl>('blitz5');
  const [inviteInput, setInviteInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [players, setPlayers] = useState<InvitedPlayer[]>([
    { id: user.id, username: user.username, cdr: user.cdr },
  ]);
  const [format, setFormat] = useState<TournamentFormat>('league');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const goToStep2 = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 3) {
      setError('Turnuva adı en az 3 karakter olmalı.');
      return;
    }
    setError('');
    setStep(2);
  };

  const handleAddPlayer = async (event?: FormEvent) => {
    event?.preventDefault();
    const target = inviteInput.trim();
    if (!target) return;
    if (players.some((p) => p.username.toLowerCase() === target.toLowerCase())) {
      setError('Bu oyuncu zaten listede.');
      return;
    }
    if (players.length >= 16) {
      setError('En fazla 16 oyuncu eklenebilir.');
      return;
    }
    setError('');
    setLookingUp(true);
    try {
      const res = await lookupUserByUsername(target);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (players.some((p) => p.id === res.user.id)) {
        setError('Bu oyuncu zaten listede.');
        return;
      }
      setPlayers((prev) => [...prev, res.user]);
      setInviteInput('');
    } catch {
      setError('Oyuncu aranamadı.');
    } finally {
      setLookingUp(false);
    }
  };

  const removePlayer = (id: string) => {
    if (id === user.id) return;
    setPlayers((prev) => prev.filter((p) => p.id !== id));
  };

  const goToStep3 = () => {
    if (players.length < 2) {
      setError('En az 2 oyuncu eklemelisiniz.');
      return;
    }
    setError('');
    setStep(3);
  };

  const handleCreate = async () => {
    setError('');
    setSubmitting(true);
    try {
      const res = await createTournament({
        name: name.trim(),
        usernames: players.map((p) => p.username),
        format,
        timeControl,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onCreated(res.tournament);
    } catch {
      setError('Turnuva oluşturulamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className="modal-card wide" role="dialog" aria-modal="true" aria-labelledby="t-create-title" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="t-create-title">Turnuva Düzenle</h2>
          <button className="modal-close" aria-label="Kapat" onClick={onClose}><IconClose size={16} /></button>
        </div>

        <div className="wizard-steps" role="tablist">
          <button type="button" className={step === 1 ? 'active' : step > 1 ? 'done' : ''} onClick={() => setStep(1)}>
            1. Turnuva Adı
          </button>
          <button type="button" className={step === 2 ? 'active' : step > 2 ? 'done' : ''} onClick={() => { if (name.trim().length >= 3) setStep(2); }}>
            2. Oyuncular ({players.length})
          </button>
          <button type="button" className={step === 3 ? 'active' : ''} onClick={() => { if (name.trim().length >= 3 && players.length >= 2) setStep(3); }}>
            3. Format
          </button>
        </div>

        {step === 1 && (
          <form className="wizard-body" onSubmit={goToStep2}>
            <div className="form-field">
              <label htmlFor="tournament-name">Turnuva Adı</label>
              <input
                id="tournament-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Örn: Hafta Sonu Yıldırım Kupası"
                minLength={3}
                maxLength={50}
                autoFocus
                required
              />
            </div>

            <div className="form-field">
              <label>Maç Süresi</label>
              <div className="segmented">
                {CONTROLS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={timeControl === c.id ? 'active mono' : 'mono'}
                    onClick={() => setTimeControl(c.id)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            {error && <p className="inline-error no-pad" role="alert">{error}</p>}

            <div className="wizard-footer">
              <button type="button" className="btn-secondary" onClick={onClose}>İptal</button>
              <button type="submit" className="btn-primary">Devam</button>
            </div>
          </form>
        )}

        {step === 2 && (
          <div className="wizard-body">
            <form className="invite-add-row" onSubmit={handleAddPlayer}>
              <input
                type="text"
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder="Kayıtlı kullanıcı adı girin"
                autoFocus
              />
              <button type="submit" className="btn-secondary" disabled={lookingUp || !inviteInput.trim()}>
                {lookingUp ? 'Aranıyor…' : 'Ekle'}
              </button>
            </form>

            {error && <p className="inline-error no-pad" role="alert">{error}</p>}

            <div className="invited-list">
              {players.map((p) => (
                <div className="invited-row" key={p.id}>
                  <div className="invited-info">
                    <strong>{p.username}</strong>
                    <span className="cdr-badge">{p.cdr} CDR</span>
                    {p.id === user.id && <span className="muted-tag">Düzenleyen</span>}
                  </div>
                  {p.id !== user.id && (
                    <button type="button" className="btn-link" onClick={() => removePlayer(p.id)} aria-label={`${p.username} çıkar`}>
                      Çıkar
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="wizard-footer">
              <button type="button" className="btn-secondary" onClick={() => { setError(''); setStep(1); }}>Geri</button>
              <button type="button" className="btn-primary" onClick={goToStep3} disabled={players.length < 2}>
                Devam ({players.length} oyuncu)
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="wizard-body">
            <div className="format-grid">
              <button
                type="button"
                className={`format-option ${format === 'league' ? 'selected' : ''}`}
                onClick={() => setFormat('league')}
              >
                <strong>Lig</strong>
                <span>Herkes herkesle birer maç oynar. Galibiyet 1, beraberlik 0.5 puan.</span>
              </button>
              <button
                type="button"
                className={`format-option ${format === 'knockout' ? 'selected' : ''}`}
                onClick={() => setFormat('knockout')}
              >
                <strong>Elemeli</strong>
                <span>Tek maç eleme usulü. Kazanan bir üst tura yükselir, berabere tekrar oynanır.</span>
              </button>
            </div>

            <div className="wizard-summary">
              <div><span className="muted">Turnuva</span><strong>{name.trim()}</strong></div>
              <div><span className="muted">Süre</span><strong className="mono">{controlLabel(timeControl)}</strong></div>
              <div><span className="muted">Oyuncu</span><strong className="mono">{players.length}</strong></div>
              <div><span className="muted">Format</span><strong>{format === 'league' ? 'Lig' : 'Elemeli'}</strong></div>
            </div>

            {error && <p className="inline-error no-pad" role="alert">{error}</p>}

            <div className="wizard-footer">
              <button type="button" className="btn-secondary" onClick={() => { setError(''); setStep(2); }}>Geri</button>
              <button type="button" className="btn-primary" onClick={handleCreate} disabled={submitting}>
                {submitting ? 'Oluşturuluyor…' : 'Turnuvayı Oluştur'}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------- Tournaments List Page (/tournaments) ---------- */
export function TournamentsPage({
  user,
  onOpenCreate,
}: {
  user: PublicUser | null;
  onOpenCreate: () => void;
}) {
  const [tournaments, setTournaments] = useState<TournamentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetchTournaments()
      .then((res) => {
        if (!alive) return;
        if (res.ok) setTournaments(res.tournaments);
        else setError(res.error);
      })
      .catch(() => {
        if (alive) setError('Turnuvalar alınamadı.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    const onUpdate = (updated: TournamentView) => {
      setTournaments((prev) => {
        const exists = prev.some((t) => t.id === updated.id);
        if (exists) return prev.map((t) => (t.id === updated.id ? updated : t));
        return [updated, ...prev];
      });
    };
    socket.on('tournament:update', onUpdate);
    return () => {
      alive = false;
      socket.off('tournament:update', onUpdate);
    };
  }, []);

  return (
    <main className="lobby-page">
      <div className="page-container">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2>Turnuvalar</h2>
            </div>
            <button className="btn-primary btn-sm" onClick={onOpenCreate}>
              {user ? 'Turnuva Düzenle' : 'Turnuva Düzenle (Giriş Gerekli)'}
            </button>
          </div>
          {loading ? (
            <div className="table-empty">Yükleniyor…</div>
          ) : error ? (
            <div className="table-empty">{error}</div>
          ) : tournaments.length === 0 ? (
            <div className="table-empty">Henüz düzenlenmiş turnuva yok.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Turnuva</th>
                    <th>Format</th>
                    <th className="num">Süre</th>
                    <th className="num">Oyuncu</th>
                    <th>Durum</th>
                    <th className="num">İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {tournaments.map((t) => (
                    <tr key={t.id}>
                      <td className="strong">{t.name}</td>
                      <td className="muted">{t.format === 'league' ? 'Lig' : 'Elemeli'}</td>
                      <td className="num mono muted">{controlLabel(t.timeControl)}</td>
                      <td className="num mono muted">{t.participants.length}</td>
                      <td>
                        <span className={`t-status ${t.status}`}>
                          {t.status === 'completed' ? `Bitti · ${t.championUsername ?? ''}` : 'Devam ediyor'}
                        </span>
                      </td>
                      <td className="num">
                        <Link className="btn-link accent-text" to={`/tournament/${t.id}`}>Görüntüle</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

/* ---------- Tournament Detail Page (/tournament/:id) ---------- */
export function TournamentDetailPage({
  user,
  savePlayerKey,
  onOpenAuth,
}: {
  user: PublicUser | null;
  savePlayerKey: (gameId: string, key: string) => void;
  onOpenAuth: () => void;
}) {
  const { tournamentId = '' } = useParams();
  const [tournament, setTournament] = useState<TournamentView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    fetchTournamentById(tournamentId)
      .then((res) => {
        if (!alive) return;
        if (res.ok) setTournament(res.tournament);
        else setError(res.error);
      })
      .catch(() => {
        if (alive) setError('Turnuva yüklenemedi.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    const onUpdate = (updated: TournamentView) => {
      if (updated.id === tournamentId) setTournament(updated);
    };
    socket.on('tournament:update', onUpdate);
    return () => {
      alive = false;
      socket.off('tournament:update', onUpdate);
    };
  }, [tournamentId]);

  const startMatch = (match: TournamentMatch) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setActionError('');
    if (!socket.connected) socket.connect();
    socket.emit('tournament:match:start', { tournamentId, matchId: match.id }, (res) => {
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
      savePlayerKey(res.gameId, res.playerKey);
      navigate(`/game/${res.gameId}`);
    });
  };

  if (loading) return <main className="status-page">Turnuva yükleniyor…</main>;
  if (error || !tournament) {
    return (
      <main className="status-page">
        <div className="panel error-card">
          <h2>Turnuva bulunamadı</h2>
          <p>{error || 'Kayıt mevcut değil.'}</p>
          <Link className="btn-secondary" to="/tournaments">Turnuvalara dön</Link>
        </div>
      </main>
    );
  }

  const rounds = Array.from({ length: tournament.totalRounds }, (_, i) => i + 1);

  return (
    <main className="lobby-page">
      <div className="page-container stack">
        <div className="panel">
          <div className="panel-header">
            <div className="t-detail-head">
              <h2>{tournament.name}</h2>
              <div className="t-meta-row">
                <span className="cdr-badge">{tournament.format === 'league' ? 'Lig' : 'Elemeli'}</span>
                <span className="mono muted-tag">{controlLabel(tournament.timeControl)}</span>
                <span className="muted-tag">{tournament.participants.length} oyuncu</span>
                <span className="muted-tag">Düzenleyen: {tournament.creatorUsername}</span>
              </div>
            </div>
            <Link className="btn-secondary btn-sm" to="/tournaments">Tüm Turnuvalar</Link>
          </div>
          {tournament.status === 'completed' && tournament.championUsername && (
            <div className="champion-bar">
              Şampiyon: <strong>{tournament.championUsername}</strong>
            </div>
          )}
          {actionError && <p className="panel-error" role="alert">{actionError}</p>}
        </div>

        {tournament.format === 'league' ? (
          <div className="t-league-grid">
            <section className="panel">
              <div className="panel-header"><h2>Puan Durumu</h2></div>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Oyuncu</th>
                    <th className="num">O</th>
                    <th className="num">G</th>
                    <th className="num">B</th>
                    <th className="num">M</th>
                    <th className="num">P</th>
                  </tr>
                </thead>
                <tbody>
                  {tournament.standings.map((s) => (
                    <tr key={s.userId} className={s.userId === user?.id ? 'me' : ''}>
                      <td className="mono muted">{s.rank}</td>
                      <td className="strong">{s.username}</td>
                      <td className="num mono muted">{s.played}</td>
                      <td className="num mono muted">{s.wins}</td>
                      <td className="num mono muted">{s.draws}</td>
                      <td className="num mono muted">{s.losses}</td>
                      <td className="num mono accent-text">{s.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="panel">
              <div className="panel-header"><h2>Fikstür</h2></div>
              <div className="fixtures-body">
                {rounds.map((round) => {
                  const roundMatches = tournament.matches.filter((m) => m.round === round);
                  return (
                    <div className="fixture-round" key={round}>
                      <div className="fixture-round-title">{roundTitle(round, tournament.totalRounds, 'league')}</div>
                      {roundMatches.map((m) => {
                        const isMine = Boolean(user && (m.whiteId === user.id || m.blackId === user.id));
                        const canPlay = isMine && (m.status === 'pending' || m.status === 'playing');
                        return (
                          <div className="match-row" key={m.id}>
                            <div className="match-players">
                              <span className={m.winnerId === m.whiteId ? 'strong' : ''}>{m.whiteName}</span>
                              <span className="muted">vs</span>
                              <span className={m.winnerId === m.blackId ? 'strong' : ''}>{m.blackName}</span>
                            </div>
                            <div className="match-action">
                              {m.status === 'finished' ? (
                                <span className="mono muted-tag">
                                  {m.winnerId === m.whiteId ? '1–0' : m.winnerId === m.blackId ? '0–1' : '½–½'}
                                </span>
                              ) : canPlay ? (
                                <button className="btn-primary btn-sm" onClick={() => startMatch(m)}>
                                  {m.status === 'playing' ? 'Oyuna Dön' : 'Oyna'}
                                </button>
                              ) : (
                                <span className="muted-tag">{m.status === 'playing' ? 'Oynanıyor' : 'Bekliyor'}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        ) : (
          <section className="panel">
            <div className="panel-header"><h2>Eleme Ağacı</h2></div>
            <div className="bracket-scroll">
              <div className="bracket-grid">
                {rounds.map((round) => {
                  const roundMatches = tournament.matches
                    .filter((m) => m.round === round)
                    .sort((a, b) => a.position - b.position);
                  return (
                    <div className="bracket-col" key={round}>
                      <div className="bracket-col-title">{roundTitle(round, tournament.totalRounds, 'knockout')}</div>
                      <div className="bracket-matches">
                        {roundMatches.map((m) => {
                          const isMine = Boolean(user && (m.whiteId === user.id || m.blackId === user.id));
                          const canPlay = isMine && (m.status === 'pending' || m.status === 'playing') && Boolean(m.whiteId && m.blackId);
                          return (
                            <div className="bracket-card" key={m.id}>
                              <div className={`bracket-slot ${m.winnerId && m.winnerId === m.whiteId ? 'winner' : ''}`}>
                                <span>{m.whiteName ?? '—'}</span>
                                {m.status === 'finished' && m.resultKind !== 'bye' && (
                                  <span className="mono">{m.winnerId === m.whiteId ? '1' : '0'}</span>
                                )}
                              </div>
                              <div className={`bracket-slot ${m.winnerId && m.winnerId === m.blackId ? 'winner' : ''}`}>
                                <span>{m.blackName ?? (m.resultKind === 'bye' ? 'BAY' : '—')}</span>
                                {m.status === 'finished' && m.resultKind !== 'bye' && (
                                  <span className="mono">{m.winnerId === m.blackId ? '1' : '0'}</span>
                                )}
                              </div>
                              {canPlay && (
                                <button className="btn-primary btn-sm btn-block bracket-play-btn" onClick={() => startMatch(m)}>
                                  {m.status === 'playing' ? 'Oyuna Dön' : 'Maça Gir'}
                                </button>
                              )}
                              {m.resultKind === 'draw-replay' && m.status === 'pending' && (
                                <div className="bracket-note">Berabere — tekrar oynanacak</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
