// The list of what you or your agent still owe someone. A due date is a real date, so late things show up as late.
import { many, one } from './db.js';

const COLS = `id, title, detail, person, to_char(due_on, 'YYYY-MM-DD') AS due_on, status, added_by, proof, created_at, closed_at`;
const clean = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const day = (v) => { if (v === null || v === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) throw Object.assign(new Error('Write the due date as YYYY-MM-DD.'), { status: 400 }); return v; };

export const listTasks = (userId, status = 'open') => many(
  `SELECT ${COLS} FROM tasks WHERE user_id = $1 AND ($2 = 'all' OR status = $2) ORDER BY ${status === 'open' ? 'due_on NULLS LAST, created_at' : 'COALESCE(closed_at, created_at) DESC'} LIMIT 200`, [userId, status]);

export async function saveTask(userId, t, by = 'owner') {
  if (t.id) {
    const cur = await one(`SELECT ${COLS} FROM tasks WHERE id = $1 AND user_id = $2`, [t.id, userId]);
    if (!cur) throw Object.assign(new Error('That item is gone.'), { status: 404 });
    const status = ['open', 'done', 'dropped'].includes(t.status) ? t.status : cur.status;
    return one(
      `UPDATE tasks SET title = $3, detail = $4, person = $5, due_on = $6, status = $7, proof = $8, closed_at = CASE WHEN $7 = 'open' THEN NULL ELSE COALESCE(closed_at, now()) END
       WHERE id = $1 AND user_id = $2 RETURNING ${COLS}`,
      [t.id, userId, clean(t.title, 300) || cur.title, t.detail === undefined ? cur.detail : clean(t.detail, 2000), t.person === undefined ? cur.person : clean(t.person, 120),
        t.due_on === undefined ? cur.due_on : day(t.due_on), status, t.proof === undefined ? cur.proof : clean(t.proof, 1000)]);
  }
  const title = clean(t.title, 300);
  if (!title) throw Object.assign(new Error('Say what needs doing.'), { status: 400 });
  const twin = await one(`SELECT ${COLS} FROM tasks WHERE user_id = $1 AND status = 'open' AND lower(title) = lower($2)`, [userId, title]);
  if (twin) return twin;
  return one(`INSERT INTO tasks (user_id, title, detail, person, due_on, added_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLS}`,
    [userId, title, clean(t.detail, 2000), clean(t.person, 120), t.due_on ? day(t.due_on) : null, clean(by, 60)]);
}

const SMALL = new Set(['what', 'when', 'where', 'which', 'with', 'about', 'have', 'does', 'that', 'this', 'from', 'need', 'should', 'would', 'there', 'their', 'them', 'they', 'your', 'last', 'next', 'much', 'many', 'tell', 'did', 'the', 'and', 'for', 'was', 'are', 'who', 'how', 'our', 'out', 'can', 'get', 'got', 'has']);
const stems = (t) => [...new Set((String(t).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !SMALL.has(w)).map((w) => w.replace(/(?:ing|ed|es|s)$/, '').slice(0, 7)))].filter((w) => w.length > 2);
/** Open items about the same thing as a question. A deadline often lives only here, so a search has to see it. */
export async function matchTasks(userId, query, limit = 3) {
  const words = stems(query); if (!words.length) return [];
  return (await listTasks(userId)).map((t) => { const has = stems(`${t.title} ${t.detail} ${t.person}`); return { t, n: words.filter((w) => has.includes(w)).length }; })
    .filter((x) => x.n >= Math.min(2, words.length)).sort((a, b) => b.n - a.n).slice(0, limit).map(({ t }) => ({ id: t.id, title: t.title, person: t.person || null, due_on: t.due_on }));
}
