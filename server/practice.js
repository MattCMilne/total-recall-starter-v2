// Practice files, in and out with one press. Sam Rivera and his business are made up (public/practice).
// They come in through the same door as your own history, so what you see is how it really works. But they carry a mark:
//   on your screen and for your agent, so nobody takes Sam's life for yours,
//   and in Setup, so nothing gets a check mark because of them.
// Taking them out leaves nothing of his behind. What you or your agent wrote down while they were in stays, unless you tick it,
// and what you ticked can come back for nine days (aside.js).
import { readFileSync } from 'node:fs';
import { one, many, q, tx, audit } from './db.js';
import { publish } from './live.js';
import { removeFact } from './facts.js';
import { removeSource } from './library/store.js';
import { setAside } from './aside.js';

const pack = JSON.parse(readFileSync(new URL('../public/practice/pack.json', import.meta.url), 'utf8'));
const SAMS = new RegExp(`(?<![\\p{L}\\p{N}])(?:${pack.names.map((n) => n.replace(/\s+/g, '\\s+')).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

export const practiceIn = async (userId) => Boolean(await one('SELECT 1 AS n FROM imports WHERE user_id = $1 AND practice > 0 LIMIT 1', [userId]));
export const PRACTICE_FIRST = 'Sam’s practice files are still in your library, so this would test his things and not yours. Open Library and press “Take it all out”. Then audit again.';

/** What came into being while practice was in. `sam` only says that a name from Sam's files is in it. Your roofer can be a Luis too,
 *  so nothing goes because of a name. The owner decides. */
const MADE = {
  fact: `SELECT id, subject || ': ' || statement AS text FROM facts WHERE user_id = $1 AND created_at >= $2 AND replaced_by IS NULL`,
  note: `SELECT id, title AS text, left(body, 4000) AS more FROM sources WHERE user_id = $1 AND created_at >= $2 AND deleted_at IS NULL AND import_id IS NULL AND kind NOT IN ('fact', 'chat')`,
  person: `SELECT id, name || CASE WHEN relationship <> '' THEN ', ' || relationship ELSE '' END AS text, facts::text || notes AS more FROM people WHERE user_id = $1 AND created_at >= $2 AND archived_at IS NULL`,
  task: `SELECT id, title AS text, person || ' ' || detail AS more FROM tasks WHERE user_id = $1 AND created_at >= $2`,
  chat: `SELECT c.id, c.title AS text, (SELECT string_agg(left(m.content, 1500), ' ') FROM messages m WHERE m.conversation_id = c.id) AS more FROM conversations c WHERE c.user_id = $1 AND c.created_at >= $2`,
  phone: `SELECT id, title AS text, left(body, 4000) AS more FROM sources WHERE user_id = $1 AND created_at >= $2 AND deleted_at IS NULL AND kind = 'chat' AND external_id LIKE 'phone-%'`,
  run: `SELECT id, job || ': ' || about AS text, made AS more FROM job_runs WHERE user_id = $1 AND created_at >= $2`,
};
const byId = (table) => (userId, id) => q(`DELETE FROM ${table} WHERE user_id = $1 AND id = $2`, [userId, id]);
const GONE = {
  // A fact goes with the ones it replaced during practice. The one from before practice, if there was one, counts again.
  fact: async (userId, id, since) => { for (const f of await many(`WITH RECURSIVE c AS (SELECT id, 0 AS n FROM facts WHERE user_id = $1 AND id = $2 UNION ALL SELECT f.id, c.n + 1 FROM facts f JOIN c ON f.replaced_by = c.id WHERE f.created_at >= $3) SELECT id FROM c ORDER BY n`, [userId, id, since])) await removeFact(userId, f.id, { trace: false }); },
  note: byId('sources'), person: byId('people'), task: byId('tasks'), run: byId('job_runs'),
  chat: async (userId, id) => { await q(`DELETE FROM sources WHERE user_id = $1 AND kind = 'chat' AND external_id = $2`, [userId, id]); await q('DELETE FROM shelf WHERE user_id = $1 AND conversation_id = $2', [userId, id]); await byId('conversations')(userId, id); },
  phone: removeSource, // it still lives on the phone, so it leaves a mark that keeps it out
};

export async function practiceState(userId) {
  const s = await one(`SELECT min(i.created_at) AS since, array_agg(DISTINCT i.practice) AS parts, (SELECT count(*)::int FROM sources s JOIN imports p ON p.id = s.import_id WHERE s.user_id = $1 AND p.practice > 0 AND s.deleted_at IS NULL) AS items FROM imports i WHERE i.user_id = $1 AND i.practice > 0`, [userId]);
  if (!s?.since) return { on: false, items: 0, parts: [], made: [] };
  const made = (await Promise.all(Object.entries(MADE).map(async ([type, sql]) => (await many(`${sql} ORDER BY created_at DESC LIMIT 100`, [userId, s.since])).map((x) => ({ type, id: String(x.id), text: String(x.text || 'Untitled').slice(0, 200), sam: SAMS.test(`${x.text} ${x.more || ''}`) }))))).flat().sort((a, b) => b.sam - a.sam);
  return { on: true, since: s.since, items: s.items, parts: s.parts, made };
}

/** Takes one import out as if it never came: the same file can be dropped again later. What you removed by hand stays removed. */
export async function takeOutImport(userId, id) {
  const imp = await one('SELECT id, practice, status FROM imports WHERE id = $1 AND user_id = $2', [id, userId]);
  if (!imp) throw bad('That import is gone.', 404);
  const n = await tx(async (t) => {
    const gone = (await t.q(`DELETE FROM sources WHERE user_id = $1 AND import_id = $2 AND ($3 OR deleted_at IS NULL)`, [userId, imp.id, imp.practice > 0])).rowCount;
    await t.q('DELETE FROM imports WHERE id = $1', [imp.id]); return gone;
  });
  return n;
}

/** Sam goes home. `also` is what the owner ticked. */
export async function takeOutPractice(userId, also = []) {
  const state = await practiceState(userId);
  if (!state.on) return { removed: 0, also: 0 };
  // Only what is on the list goes. Nothing older, and nothing that belongs to something else.
  const listed = new Set(state.made.map((x) => `${x.type}:${x.id}`)); const picks = (Array.isArray(also) ? also : []).slice(0, 600).map((x) => ({ type: String(x?.type), id: String(x?.id) })).filter((x) => listed.has(`${x.type}:${x.id}`));
  for (const { type, id } of picks) { await setAside(userId, type === 'phone' ? 'note' : type, id); await GONE[type](userId, id, state.since); }
  let removed = 0; for (const i of await many('SELECT id FROM imports WHERE user_id = $1 AND practice > 0', [userId])) removed += await takeOutImport(userId, i.id);
  await audit(userId, 'practice.out', `${removed} and ${picks.length}`);
  publish(userId, { type: 'home' }); publish(userId, { type: 'setup' });
  return { removed, also: picks.length };
}

export function mountPractice(app, { wrap, requireUser }) {
  app.get('/api/practice', requireUser, wrap(async (req, res) => res.json(await practiceState(req.user.id))));
  app.post('/api/practice/out', requireUser, wrap(async (req, res) => res.json(await takeOutPractice(req.user.id, req.body?.also))));
  app.delete('/api/import/:id', requireUser, wrap(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw bad('That import is gone.', 404);
    const removed = await takeOutImport(req.user.id, req.params.id);
    await audit(req.user.id, 'import.out', `${req.params.id}: ${removed}`); publish(req.user.id, { type: 'setup' });
    res.json({ removed });
  }));
}
