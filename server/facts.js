// Dated facts: one true thing, with the day it became true. When it changes, the new one takes its place
// and the old one is kept for the record but never comes back in a search.
import { one, many, q } from './db.js';
import { zoneOf } from './settings.js';
import { dayOf, readDay } from './day.js';
import { redact } from './library/redact.js';
import { saveSources, removeSource } from './library/store.js';

const COLS = `id, subject, statement, to_char(as_of, 'YYYY-MM-DD') AS as_of`;
export async function saveFact(userId, { subject, statement, as_of, replaces }) {
  const s = redact(subject).text.trim().slice(0, 200); const t = redact(statement).text.trim().slice(0, 1000);
  if (!s || !t) throw Object.assign(new Error('A fact needs a subject and a statement.'), { status: 400 });
  const same = await one(`SELECT ${COLS} FROM facts WHERE user_id = $1 AND replaced_by IS NULL AND lower(subject) = lower($2) AND lower(statement) = lower($3)`, [userId, s, t]);
  if (same) return same;
  const f = await one(`INSERT INTO facts (user_id, subject, statement, as_of) VALUES ($1, $2, $3, $4) RETURNING ${COLS}`, [userId, s, t, readDay(as_of) ? as_of.trim() : dayOf(Date.now(), await zoneOf(userId))]);
  if (replaces) await retire(userId, replaces, f.id);
  await keep(userId, f);
  return f;
}
/** Also kept as a small library item, so it can be found by meaning and not only by its exact words. */
const keep = (userId, f) => saveSources(userId, [{ kind: 'fact', externalId: f.id, title: f.subject, occurredAt: f.as_of, body: `${f.subject}: ${f.statement}` }]);
async function retire(userId, id, by) {
  const old = await one('UPDATE facts SET replaced_by = $3 WHERE id = $1 AND user_id = $2 AND replaced_by IS NULL RETURNING id', [id, userId, by]).catch(() => null);
  if (old) await hide(userId, old.id);
}
async function hide(userId, factId) {
  const s = await one(`SELECT id FROM sources WHERE user_id = $1 AND kind = 'fact' AND external_id = $2`, [userId, factId]);
  if (s) await removeSource(userId, s.id);
}
export const listFacts = (userId) => many(`SELECT ${COLS} FROM facts WHERE user_id = $1 AND replaced_by IS NULL ORDER BY as_of DESC, created_at DESC LIMIT 300`, [userId]);
const forget = (userId, factId) => q(`DELETE FROM sources WHERE user_id = $1 AND kind = 'fact' AND external_id = $2`, [userId, factId]);
/** The fact it had replaced counts again, so that one can be found again too. Without a trace: as if it never was. */
export async function removeFact(userId, id, { trace = true } = {}) {
  const older = await many('SELECT id FROM facts WHERE user_id = $1 AND replaced_by = $2', [userId, id]);
  await (trace ? hide : forget)(userId, id);
  await q('DELETE FROM facts WHERE id = $1 AND user_id = $2', [id, userId]);
  for (const o of older) { await forget(userId, o.id); await keep(userId, await one(`SELECT ${COLS} FROM facts WHERE id = $1`, [o.id])); }
}
