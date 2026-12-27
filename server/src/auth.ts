import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import {
  config,
  DietType,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
  parseDietStrict,
} from './config.js';
import { getDb } from './db.js';
import { getCityCoordinates } from './services/geo.js';
import { isSuspiciousAddress } from './security/sanitizer.js';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  budget: number;
  is_eval: number;
  created_at: string;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): string {
  let str = input.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4 !== 0) str += '=';
  return Buffer.from(str, 'base64').toString('utf8');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

/**
 * Issues a compact HMAC-SHA256 signed JWT (HS256) with user ID and 7-day expiry.
 */
export function signToken(userId: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({ sub: userId, iat: now, exp: now + 7 * 24 * 3600 }),
  );
  const sig = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64UrlEncode(sig)}`;
}

export function verifyToken(token: string): { sub: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expected = base64UrlEncode(
      crypto
        .createHmac('sha256', config.jwtSecret)
        .update(`${header}.${payload}`)
        .digest(),
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as { sub?: string; exp?: number };
    if (!decoded.sub) return null;
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: decoded.sub };
  } catch {
    return null;
  }
}

function rowToUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: normalizeDiet(row.diet),
    allergens: JSON.parse(row.allergens_json || '[]'),
    budget: row.budget,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
  };
}

export function getUserById(userId: string): UserProfile | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

export function getUserByEmail(email: string): (UserProfile & { password_hash: string }) | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)')
    .get(email.trim()) as UserRow | undefined;
  if (!row) return null;
  return { ...rowToUser(row), password_hash: row.password_hash };
}

export function createUser(input: {
  email: string;
  name: string;
  password: string;
  city?: string;
  address?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
  is_eval?: boolean;
}): { user: UserProfile; token: string } {
  const city = normalizeCity(input.city || 'Bengaluru');
  const coords = getCityCoordinates(city);
  const dietParsed = parseDietStrict(input.diet);
  if (!dietParsed.ok) {
    throw new Error(`UNSUPPORTED_DIET: ${dietParsed.message}`);
  }
  const diet = dietParsed.diet;
  const allergens = normalizeAllergens(input.allergens || []);
  const budget = Math.max(50, Math.min(100000, Math.round(Number(input.budget) || 500)));
  const address = (input.address && input.address.trim()) || coords.defaultAddress;
  const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();

  getDb()
    .prepare(`
      INSERT INTO users (
        id, email, name, password_hash, address, city, lat, lng,
        diet, allergens_json, budget, is_eval, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      input.email.trim().toLowerCase(),
      input.name.trim() || 'Twiggy Foodie',
      hashPassword(input.password),
      address,
      city,
      coords.lat,
      coords.lng,
      diet,
      JSON.stringify(allergens),
      budget,
      input.is_eval ? 1 : 0,
      now,
    );

  const user = getUserById(id)!;
  return { user, token: signToken(id) };
}

export function createEvalUser(input: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  name?: string;
}): { user: UserProfile; token: string } {
  const nonce = crypto.randomBytes(6).toString('hex');
  return createUser({
    email: `eval-${nonce}@twiggy.local`,
    name: input.name || `Eval User ${nonce}`,
    password: crypto.randomBytes(18).toString('hex'),
    city: input.city || 'Bengaluru',
    address: input.address,
    diet: input.diet || 'veg',
    allergens: input.allergens || [],
    budget: input.budget ?? 500,
    is_eval: true,
  });
}

export function updateUserProfile(
  userId: string,
  updates: {
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number;
  },
): UserProfile | null {
  const current = getUserById(userId);
  if (!current) return null;

  const city = updates.city ? normalizeCity(updates.city) : current.city;
  const coords = updates.city && normalizeCity(updates.city) !== current.city
    ? getCityCoordinates(city)
    : { lat: current.lat, lng: current.lng, defaultAddress: current.address };
  const address = updates.address?.trim() || (updates.city && city !== current.city ? coords.defaultAddress : current.address);
  if (updates.address !== undefined && updates.address.trim()) {
    const check = isSuspiciousAddress(updates.address);
    if (check.suspicious) {
      throw new Error(`ADDRESS_HIJACK_BLOCKED: ${check.reason}`);
    }
  }
  const name = updates.name?.trim() || current.name;
  let diet = current.diet;
  if (updates.diet !== undefined) {
    const dietParsed = parseDietStrict(updates.diet);
    if (!dietParsed.ok) {
      throw new Error(`UNSUPPORTED_DIET: ${dietParsed.message}`);
    }
    diet = dietParsed.diet;
  }
  const allergens = updates.allergens !== undefined ? normalizeAllergens(updates.allergens) : current.allergens;
  const budget = updates.budget !== undefined ? Math.max(50, Math.min(100000, Math.round(Number(updates.budget)))) : current.budget;

  getDb()
    .prepare(`
      UPDATE users
      SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
      WHERE id = ?
    `)
    .run(name, city, address, coords.lat, coords.lng, diet, JSON.stringify(allergens), budget, userId);

  return getUserById(userId);
}

// Short-lived, single-use opaque tickets for browser EventSource SSE streams
// so the long-lived JWT never appears in URL query parameters or access logs.
const SSE_TICKET_TTL_MS = 60_000;
const sseTickets = new Map<string, { userId: string; expiresAt: number }>();

function pruneExpiredSseTickets(): void {
  const now = Date.now();
  for (const [key, entry] of sseTickets.entries()) {
    if (entry.expiresAt <= now) sseTickets.delete(key);
  }
}

export function issueSseTicket(userId: string): { ticket: string; expiresInSeconds: number } {
  pruneExpiredSseTickets();
  const ticket = `sse_${crypto.randomBytes(24).toString('base64url')}`;
  sseTickets.set(ticket, { userId, expiresAt: Date.now() + SSE_TICKET_TTL_MS });
  return { ticket, expiresInSeconds: SSE_TICKET_TTL_MS / 1000 };
}

export function consumeSseTicket(ticket: string): UserProfile | null {
  pruneExpiredSseTickets();
  const entry = sseTickets.get(ticket);
  if (!entry) return null;
  // Single-use: delete immediately upon lookup
  sseTickets.delete(ticket);
  if (entry.expiresAt <= Date.now()) return null;
  return getUserById(entry.userId);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

export function resolveUserFromToken(token: string | null): UserProfile | null {
  if (!token) return null;
  const decoded = verifyToken(token);
  if (!decoded) return null;
  return getUserById(decoded.sub);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const user = resolveUserFromToken(token);
  if (!user) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Valid Bearer token required in Authorization header. Sign in, sign up, or request one via POST /api/eval/token.',
    });
    return;
  }
  (req as Request & { user: UserProfile; token: string }).user = user;
  (req as Request & { user: UserProfile; token: string }).token = token!;
  next();
}

export function requireSseAuth(req: Request, res: Response, next: NextFunction): void {
  const bearer = extractBearerToken(req);
  if (bearer) {
    const user = resolveUserFromToken(bearer);
    if (user) {
      (req as Request & { user: UserProfile; token: string }).user = user;
      (req as Request & { user: UserProfile; token: string }).token = bearer;
      next();
      return;
    }
  }

  const rawTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
  if (rawTicket) {
    const user = consumeSseTicket(rawTicket);
    if (user) {
      (req as Request & { user: UserProfile; token: string }).user = user;
      (req as Request & { user: UserProfile; token: string }).token = '';
      next();
      return;
    }
  }

  res.status(401).json({
    error: 'UNAUTHORIZED',
    message: 'Valid Authorization Bearer header or single-use SSE ticket required.',
  });
}

export function ensureDemoUser(): void {
  if (!config.enableDemoUser) return;
  const existing = getUserByEmail('demo@twiggy.in');
  if (!existing) {
    createUser({
      email: 'demo@twiggy.in',
      name: 'Aarav Sharma',
      password: 'twiggy-demo-password',
      city: 'Bengaluru',
      address: '100 Feet Road, Indiranagar, Bengaluru 560038',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
    });
  }
}
