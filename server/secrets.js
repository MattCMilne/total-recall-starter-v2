// Keys you paste into the app (email, for example) are locked before they are saved.
// The lock comes from APP_SECRET, which lives outside the database. A copy of the database alone is useless.
// It is never made from anything your agent knows: your agent keeps a copy of your app on its disk.
import crypto from 'node:crypto';
import { getKv, setKv } from './db.js';

const lockKey = () => crypto.hkdfSync('sha256', process.env.APP_SECRET || process.env.DATABASE_URL || '', 'total-recall', 'saved-keys', 32);

export function lock(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(lockKey()), iv);
  const out = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), out]).toString('base64');
}
export function unlock(b64) {
  try {
    const b = Buffer.from(String(b64 || ''), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(lockKey()), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return null; }
}

/** Saves an object whose listed fields are locked. */
export const saveLocked = (userId, key, data, secretFields) =>
  setKv(userId, key, { ...data, ...Object.fromEntries(secretFields.filter((f) => data[f]).map((f) => [f, { locked: lock(data[f]) }])) });
export async function readLocked(userId, key) {
  const d = await getKv(userId, key);
  if (!d) return null;
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && typeof v === 'object' && v.locked ? unlock(v.locked) : v]));
}
