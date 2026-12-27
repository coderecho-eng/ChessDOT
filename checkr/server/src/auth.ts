import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { PublicUser } from './db.js';

const JWT_SECRET = process.env.JWT_SECRET?.trim() || 'chessdot-dev-jwt-secret-change-me';
if (!process.env.JWT_SECRET?.trim() && process.env.NODE_ENV === 'production') {
  console.warn('[AUTH WARNING] JWT_SECRET environment variable is not set in production!');
}

export interface TokenPayload {
  sub: string;
  username: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: PublicUser): string {
  const payload: TokenPayload = { sub: user.id, username: user.username };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}

export function verifyToken(token: string | undefined | null): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as Partial<TokenPayload>;
    if (typeof decoded.sub !== 'string' || typeof decoded.username !== 'string') return null;
    return { sub: decoded.sub, username: decoded.username };
  } catch {
    return null;
  }
}

export function validateUsername(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Kullanıcı adı geçersiz.' };
  const value = raw.trim();
  if (value.length < 3 || value.length > 20) {
    return { ok: false, error: 'Kullanıcı adı 3 ile 20 karakter arasında olmalı.' };
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(value)) {
    return { ok: false, error: 'Kullanıcı adı sadece harf, rakam ve _ . - içerebilir.' };
  }
  return { ok: true, value };
}

export function validatePassword(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Şifre geçersiz.' };
  if (raw.length < 6 || raw.length > 128) {
    return { ok: false, error: 'Şifre en az 6 karakter olmalı.' };
  }
  return { ok: true, value: raw };
}
