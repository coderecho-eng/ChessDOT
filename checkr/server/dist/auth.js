import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
const JWT_SECRET = process.env.JWT_SECRET?.trim() || 'chessdot-dev-jwt-secret-change-me';
if (!process.env.JWT_SECRET?.trim() && process.env.NODE_ENV === 'production') {
    console.warn('[AUTH WARNING] JWT_SECRET environment variable is not set in production!');
}
export async function hashPassword(password) {
    return bcrypt.hash(password, 10);
}
export async function verifyPassword(password, hash) {
    return bcrypt.compare(password, hash);
}
export function signToken(user) {
    const payload = { sub: user.id, username: user.username };
    return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}
export function verifyToken(token) {
    if (!token || typeof token !== 'string')
        return null;
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (typeof decoded.sub !== 'string' || typeof decoded.username !== 'string')
            return null;
        return { sub: decoded.sub, username: decoded.username };
    }
    catch {
        return null;
    }
}
export function validateUsername(raw) {
    if (typeof raw !== 'string')
        return { ok: false, error: 'Kullanıcı adı geçersiz.' };
    const value = raw.trim();
    if (value.length < 3 || value.length > 20) {
        return { ok: false, error: 'Kullanıcı adı 3 ile 20 karakter arasında olmalı.' };
    }
    if (!/^[a-zA-Z0-9_.-]+$/.test(value)) {
        return { ok: false, error: 'Kullanıcı adı sadece harf, rakam ve _ . - içerebilir.' };
    }
    return { ok: true, value };
}
export function validatePassword(raw) {
    if (typeof raw !== 'string')
        return { ok: false, error: 'Şifre geçersiz.' };
    if (raw.length < 6 || raw.length > 128) {
        return { ok: false, error: 'Şifre en az 6 karakter olmalı.' };
    }
    return { ok: true, value: raw };
}
