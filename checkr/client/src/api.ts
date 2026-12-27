import { SERVER_URL, getStoredToken } from './socket';
import type { LeaderboardEntry, PublicUser, TimeControl, TournamentFormat, TournamentView } from './types';

type AuthResponse =
  | { ok: true; token: string; user: PublicUser }
  | { ok: false; error: string };

type MeResponse =
  | { ok: true; user: PublicUser }
  | { ok: false; error: string };

type LeaderboardResponse =
  | { ok: true; entries: LeaderboardEntry[] }
  | { ok: false; error: string };

export async function registerUser(username: string, password: string): Promise<AuthResponse> {
  const response = await fetch(`${SERVER_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return (await response.json()) as AuthResponse;
}

export async function loginUser(username: string, password: string): Promise<AuthResponse> {
  const response = await fetch(`${SERVER_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return (await response.json()) as AuthResponse;
}

export async function fetchCurrentUser(token?: string | null): Promise<MeResponse> {
  const activeToken = token ?? getStoredToken();
  if (!activeToken) return { ok: false, error: 'Oturum bulunamadı.' };
  const response = await fetch(`${SERVER_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${activeToken}` },
  });
  return (await response.json()) as MeResponse;
}

export async function fetchLeaderboard(): Promise<LeaderboardResponse> {
  const response = await fetch(`${SERVER_URL}/api/leaderboard`);
  return (await response.json()) as LeaderboardResponse;
}

type UserLookupResponse =
  | { ok: true; user: { id: string; username: string; cdr: number } }
  | { ok: false; error: string };

type TournamentListResponse =
  | { ok: true; tournaments: TournamentView[] }
  | { ok: false; error: string };

type TournamentDetailResponse =
  | { ok: true; tournament: TournamentView }
  | { ok: false; error: string };

export async function lookupUserByUsername(username: string): Promise<UserLookupResponse> {
  const token = getStoredToken();
  const response = await fetch(`${SERVER_URL}/api/users/lookup?username=${encodeURIComponent(username)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return (await response.json()) as UserLookupResponse;
}

export async function fetchTournaments(): Promise<TournamentListResponse> {
  const response = await fetch(`${SERVER_URL}/api/tournaments`);
  return (await response.json()) as TournamentListResponse;
}

export async function fetchTournamentById(id: string): Promise<TournamentDetailResponse> {
  const response = await fetch(`${SERVER_URL}/api/tournaments/${encodeURIComponent(id)}`);
  return (await response.json()) as TournamentDetailResponse;
}

export async function createTournament(input: {
  name: string;
  usernames: string[];
  format: TournamentFormat;
  timeControl: TimeControl;
}): Promise<TournamentDetailResponse> {
  const token = getStoredToken();
  const response = await fetch(`${SERVER_URL}/api/tournaments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(input),
  });
  return (await response.json()) as TournamentDetailResponse;
}
