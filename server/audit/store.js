// What the last audit of each step found. Kept apart from the tests, because Setup reads it on every page.
import { getKv, setKv } from '../db.js';

export const getAudits = async (userId) => (await getKv(userId, 'audits')) || {};
export async function saveAudit(userId, step, result) {
  const all = await getAudits(userId);
  if (result === null) delete all[step]; else all[step] = result;
  await setKv(userId, 'audits', all);
  return result;
}
/** Passed, and still about the same thing: another AI model or another phone app needs its own audit. */
export const stands = (a, about) => Boolean(a?.ok && (a.about ?? null) === (about ?? null));
