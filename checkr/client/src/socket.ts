import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, PublicUser, ServerToClientEvents } from './types';

export const SERVER_URL = (import.meta.env.VITE_SERVER_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const TOKEN_STORAGE_KEY = 'chessdot:token';

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(SERVER_URL, {
  autoConnect: false,
  transports: ['websocket', 'polling'],
  auth: {
    token: getStoredToken(),
  },
});

export function syncSocketToken(token: string | null): Promise<PublicUser | null> {
  socket.auth = { token };
  if (!socket.connected) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    socket.emit('auth:set', { token }, (user) => {
      resolve(user);
    });
  });
}
