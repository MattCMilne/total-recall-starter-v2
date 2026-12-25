import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { q, one, many } from './db.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'tr_session';
const SESSION_DAYS = 30;
/** One rule everywhere: when you deploy, when you change it, and on the form at Railway. */
export const PASSWORD_MIN = 10;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const key = await scrypt(password, Buffer.from(salt, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hash, 'base64');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

export const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

/** True when two secrets match, without leaking how much of them matched. */
export function sameSecret(a, b) {
  const x = Buffer.from(sha(String(a || '')));
  const y = Buffer.from(sha(String(b || '')));
  return Boolean(a) && Boolean(b) && crypto.timingSafeEqual(x, y);
}

/**
 * Creates your login from the two boxes you filled in when you deployed (OWNER_EMAIL, OWNER_PASSWORD).
 * Forgot your password? Change OWNER_PASSWORD where the app is hosted and it is reset on the next start.
 * A password you change inside the app stays yours: it is only replaced when that variable changes.
 */
export async function ensureOwner() {
  const email = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.OWNER_PASSWORD || '');
  if (!email || !password) return ownerProblem();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return 'OWNER_EMAIL is not an email address. Fix it where your app is hosted, then redeploy.';
  if (password.length < PASSWORD_MIN) return `OWNER_PASSWORD needs at least ${PASSWORD_MIN} characters. Change it where your app is hosted, then redeploy.`;
  if (password === 'at-least-10-characters') return 'OWNER_PASSWORD is still the example. Choose your own, then restart.';
  const mark = sha(`${email}:${password}`);
  const users = await many('SELECT id, email, env_password_mark FROM users ORDER BY created_at');
  const me = users.find((u) => u.email.toLowerCase() === email) || (users.length === 1 ? users[0] : null);
  if (me?.env_password_mark === mark) return null;
  const hash = await hashPassword(password);
  if (me) {
    await q('UPDATE users SET email = $2, password_hash = $3, env_password_mark = $4 WHERE id = $1', [me.id, email, hash, mark]);
    await q('DELETE FROM sessions WHERE user_id = $1', [me.id]);
  } else {
    await q('INSERT INTO users (email, name, password_hash, env_password_mark) VALUES ($1, $2, $3, $4)', [email, String(process.env.OWNER_NAME || '').trim().slice(0, 80), hash, mark]);
  }
  return null;
}
async function ownerProblem() {
  return (await one('SELECT 1 FROM users LIMIT 1')) ? null : 'No login yet. Set OWNER_EMAIL and OWNER_PASSWORD where your app is hosted, then redeploy.';
}

let ownerRow = null;
/** The one person this app belongs to. */
export async function owner() {
  if (ownerRow) return ownerRow;
  const email = String(process.env.OWNER_EMAIL || '').trim();
  ownerRow = (email && await one('SELECT id, email, name FROM users WHERE lower(email) = lower($1)', [email]))
    || await one('SELECT id, email, name FROM users ORDER BY created_at LIMIT 1');
  return ownerRow;
}
export const forgetOwner = () => { ownerRow = null; };

const bearerOf = (req) => (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();

/** True when a request came in from the internet: the host's front door writes these on every one, and nobody outside can leave them off. */
export const fromOutside = (req) => ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'x-railway-edge', 'forwarded', 'cf-connecting-ip'].some((h) => req.get(h));
/**
 * Your agent signs in with AGENT_KEY. It is generated for you and never leaves your project.
 * It works over your project's private network only, so even a copy of it is no use to anyone outside.
 */
export async function requireAgent(req, res, next) {
  try {
    if (!sameSecret(bearerOf(req), process.env.AGENT_KEY)) return res.status(401).json({ error: 'bad key' });
    if (fromOutside(req) && !/^(1|yes|true|on)$/i.test(process.env.AGENT_FROM_OUTSIDE || '')) return res.status(403).json({ error: 'This key only works inside your project. See AGENT_FROM_OUTSIDE in docs/ENV.md.' });
    req.user = await owner();
    if (!req.user) return res.status(503).json({ error: 'no owner yet' });
    req.via = 'agent';
    next();
  } catch (err) { next(err); }
}

export async function newAccessToken(userId, kind, name, { days, clientId } = {}) {
  const token = `tr_${{ builder: 'b', progress: 'p', mcp: 'm' }[kind] || 'r'}_${crypto.randomBytes(32).toString('base64url')}`;
  const expires = days ? new Date(Date.now() + days * 86400_000) : null;
  await q('INSERT INTO access_tokens (user_id, kind, name, token_hash, client_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
    [userId, kind, String(name).slice(0, 80), sha(token), clientId || null, expires]);
  return { token, expires };
}
export async function findAccessToken(token, kind) {
  if (!token) return null;
  const row = await one(
    `UPDATE access_tokens SET last_used_at = now() WHERE token_hash = $1 AND kind = $2 AND revoked_at IS NULL
     AND (expires_at IS NULL OR expires_at > now()) RETURNING id, user_id, name, client_id`, [sha(token), kind]);
  if (!row) return null;
  return { ...row, user: await one('SELECT id, email, name FROM users WHERE id = $1', [row.user_id]) };
}
/** The AI that helps you build signs in with a key you approved in the app. It expires by itself. */
export async function requireBuilder(req, res, next) {
  try {
    const t = await findAccessToken(bearerOf(req), 'builder');
    if (!t?.user) return res.status(401).json({ error: 'Not connected, or the connection expired. Pair again.' });
    req.user = t.user;
    req.via = t.name;
    next();
  } catch (err) { next(err); }
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export async function startSession(res, userId, secure) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await q('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [sha(token), userId, expires]);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}${secure ? '; Secure' : ''}`);
}

/** After a new password: every other phone and computer has to sign in again. This one stays. */
export async function endOtherSessions(req, userId) {
  const gone = await q('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [userId, sha(readCookie(req, COOKIE) || '')]);
  return gone.rowCount;
}

export async function endSession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) await q('DELETE FROM sessions WHERE id = $1', [sha(token)]);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Attaches req.user when the session cookie is valid. Never trusts a user id from the request. */
export async function loadUser(req, _res, next) {
  try {
    const token = readCookie(req, COOKIE);
    if (token) {
      req.user = await one(
        `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id = $1 AND s.expires_at > now()`, [sha(token)]);
      if (req.user) req.via = 'owner';
    }
    next();
  } catch (err) { next(err); }
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

/** Rejects cross-site writes: a state-changing request must come from this app's own origin. */
export function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin) return res.status(403).json({ error: 'Missing origin.' });
  try {
    if (new URL(origin).host !== host) return res.status(403).json({ error: 'Cross-site request refused.' });
  } catch { return res.status(403).json({ error: 'Bad origin.' }); }
  next();
}

/**
 * Wrong passwords, counted for everybody together. An address can be faked, this can't be: after 30 in a quarter of an hour
 * the door stays shut for the rest of it. A device you signed in on before has a count of its own, so a stranger who guesses
 * never keeps you out.
 */
const wrong = new Map(); // '' for everybody, or the number of a device you know
const lately = (who) => { const list = (wrong.get(who) || []).filter((t) => Date.now() - t < 15 * 60_000); wrong.set(who, list); return list; };
export const tooManyWrong = (device = '') => lately(device).length >= (device ? 10 : 30);
export const countWrong = (device = '') => { lately(device).push(Date.now()); };

const DEVICE = 'tr_device';
const deviceMark = (user, id) => crypto.createHmac('sha256', user.password_hash).update(`device:${id}`).digest('base64url');
/** The number of a device where you signed in with this same password. After a new password the mark is worth nothing. */
export function knownDevice(req, user) {
  const [id, mark] = String(readCookie(req, DEVICE) || '').split('.');
  return user && /^[\w-]{16,40}$/.test(id || '') && sameSecret(mark, deviceMark(user, id)) ? id : '';
}
export function rememberDevice(req, res, user, secure) {
  const id = knownDevice(req, user) || crypto.randomBytes(16).toString('base64url');
  res.append('Set-Cookie', `${DEVICE}=${id}.${deviceMark(user, id)}; Path=/api/login; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`);
}

/** Small in-memory rate limiter, enough for a single-owner app. */
export function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.' });
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();
    next();
  };
}
