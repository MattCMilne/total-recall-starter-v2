// Finds things the way you would ask a person for them.
//   1. Meaning first: "who does my books" finds "Priya starts the bookkeeping job Monday".
//   2. Rare words count extra: a name, a code or a phone number should win. Everyday words do not.
//   3. Look-alikes step aside: forty chats about the same thing take one place, not forty.
//   4. Dated facts come back on their own, because the newest true thing beats an old chat.
//   5. Ask about now and the newest wins. Older notes used to outrank the change that came after them.
//   6. What came in a minute ago counts too. The best matches by word, and the very newest whatever their words, get their
//      meaning right then. Without that, look-alikes that were ready beat an exact match for as long as an import was being
//      prepared, and a note you just wrote could not be found in other words.
//   7. A day nobody wrote down is a guess. A file that only carries the day it came in never counts as the newest.
// Measured through the app: 24 everyday questions among 3,000 look-alike chats. The right one came back in the
// first five for 21 of them, and for all 24 once the question was put in other words as well (that is what `also` is for).
import { db, many, one, tx } from '../db.js';
import { zoneOf } from '../settings.js';
import { readDay, dawn } from '../day.js';
import { embedQuery, meaningOn, prepareFirst, MODEL } from './embed.js';
import { withoutHead } from './chunk.js';
import { wordCounts } from './words.js';

const RARE = 0.002;
const PRACTICE = `COALESCE((SELECT i.practice > 0 FROM imports i WHERE i.id = s.import_id), false) AS practice`; // made up, for a lesson
const NEWEST = 8; // pieces that just came in and get their meaning while you search
/** "What does Rob pay now", "the latest on the permit": then the newest thing said about it should win. */
export const asksAboutNow = (t) => /\b(now|current|currently|latest|newest|today|tonight|still|recent|recently|lately|so far|these days|at the moment|this (?:week|month|quarter|year)|last (?:time|call|chat|meeting|week|month))\b/i.test(t);
const lex = (w) => `'${w.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

function closeness(a, b) { let ab = 0; let aa = 0; let bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; } return ab / Math.sqrt(aa * bb || 1); }

async function candidates(userId, text, { kind, after, before, patience }) {
  const [counts, parsed, vector] = await Promise.all([wordCounts(), one(`SELECT tsvector_to_array(to_tsvector('english', $1)) AS w`, [text]), embedQuery(text, patience)]);
  const words = (parsed?.w || []).slice(0, 24).map((w) => { const f = counts.map.get(w) || 0; return { w, rare: f < RARE, weight: Math.log(1 / Math.max(f || counts.floor, 1e-6)) }; });
  const rare = words.filter((x) => x.rare);
  const meaning = Boolean(vector) && meaningOn() && db.vector; const waking = !vector && meaningOn();
  if (!words.length && !meaning) return { rows: [], rare: '', waking };
  const fresh = meaning && Boolean(await one('SELECT 1 AS n FROM chunks WHERE embed_model IS NULL LIMIT 1'));
  // With meaning on, words only have to add the rare matches. Without it, they do all the work.
  const find = rare.length ? rare.map((x) => lex(x.w)).join(' | ') : words.map((x) => lex(x.w)).join(meaning ? ' & ' : ' | ');
  const p = [userId, find || "''", kind || null, after || null, before || null];
  const sum = (list) => (list.length ? list.map((x) => { p.push(lex(x.w), x.weight); return `CASE WHEN c.search @@ $${p.length - 1}::tsquery THEN $${p.length}::float ELSE 0 END`; }).join(' + ') : '0');
  const total = (list) => list.reduce((a, x) => a + x.weight, 0) || 1;
  const scored = sum(meaning ? rare : words);
  const filtered = Boolean(kind || after || before);
  const where = `s.user_id = $1 AND s.deleted_at IS NULL AND ($3::text IS NULL OR s.kind = $3) AND ($4::timestamptz IS NULL OR s.occurred_at >= $4 OR s.date_from = 'today') AND ($5::timestamptz IS NULL OR s.occurred_at < $5 OR s.date_from = 'today')`;
  let near = '';
  if (meaning) {
    p.push(`[${vector.join(',')}]`, MODEL);
    near = `near AS (SELECT c.id FROM chunks c ${filtered ? `JOIN sources s ON s.id = c.source_id WHERE ${where} AND` : 'WHERE'} c.embed_model = $${p.length} ORDER BY c.embedding <=> $${p.length - 1}::vector LIMIT 120),`;
  }
  const v = p.length - 1;
  let share = '0'; // how much of the question is in there, word for word
  if (fresh) {
    const newest = `SELECT c.id FROM chunks c JOIN sources s ON s.id = c.source_id WHERE c.embed_model IS NULL AND ${where} ORDER BY c.id DESC LIMIT ${NEWEST}`;
    if (words.length) {
      share = `(${sum(words)}) / ${total(words)}`; p.push(words.map((x) => lex(x.w)).join(' | '));
      near += ` unread AS (SELECT id FROM (SELECT c.id, ${share} AS part FROM chunks c JOIN sources s ON s.id = c.source_id WHERE c.embed_model IS NULL AND c.search @@ $${p.length}::tsquery AND ${where} ORDER BY part DESC, c.id DESC LIMIT 60) y UNION (${newest})),`;
    } else near += ` unread AS (${newest}),`;
  }
  const rows = await tx(async (t) => {
    if (meaning) { await t.q('SET LOCAL hnsw.ef_search = 160'); if (db.iterative) await t.q("SET LOCAL hnsw.iterative_scan = 'relaxed_order'"); }
    return (await t.q(
      `WITH ${near}
       word AS (SELECT id FROM (SELECT c.id, ${scored} AS hit FROM chunks c JOIN sources s ON s.id = c.source_id WHERE $2 <> '''''' AND c.search @@ $2::tsquery AND ${where} ORDER BY hit DESC, c.id DESC LIMIT 60) x),
       ids AS (${meaning ? 'SELECT id FROM near UNION ' : ''}${fresh ? 'SELECT id FROM unread UNION ' : ''}SELECT id FROM word)
       SELECT c.id AS piece, c.embedding IS NULL AS unread, (${share})::float AS share, s.id, s.kind, s.title, s.url, s.project, s.occurred_at, s.date_from, s.external_id, ${PRACTICE}, c.content,
              ${meaning ? `CASE WHEN c.embedding IS NULL THEN 0.45 + 0.25 * (${share}) ELSE 1 - (c.embedding <=> $${v}::vector) END` : '0'}::float AS sim, (${scored})::float AS hit
       FROM ids JOIN chunks c ON c.id = ids.id JOIN sources s ON s.id = c.source_id WHERE ${where}`, p)).rows;
  });
  const left = fresh ? rows.filter((r) => r.unread) : [];
  const first = [...new Set([...left.sort((a, b) => b.share - a.share).filter((r) => r.share > 0).slice(0, 12), ...[...left].sort((a, b) => Number(b.piece) - Number(a.piece)).slice(0, NEWEST)])];
  const ready = first.length ? await prepareFirst(first.map((r) => ({ id: r.piece, content: r.content }))) : null;
  if (ready) first.forEach((r, i) => { r.sim = closeness(vector, ready[i]); });
  const most = total(meaning ? rare : words);
  const now = asksAboutNow(text);
  for (const r of rows) {
    const age = r.occurred_at && r.date_from !== 'today' ? Math.max(0, (Date.now() - r.occurred_at) / 86400_000) : 1000;
    r.score = r.sim + (meaning ? 0.12 : 1) * (r.hit / most) + 0.02 * Math.exp(-age / 180) + (now ? 0.1 * 0.5 ** (age / 21) + 0.03 * 0.5 ** (age / 120) : 0);
  }
  return { rows, rare: rare.map((x) => lex(x.w)).join(' | '), waking };
}

const wordsOf = (t) => new Set(withoutHead(t).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
export const sameThing = (a, b) => alike(wordsOf(a), wordsOf(b)) > 0.8; // forty versions of one question count as one
function alike(a, b) { let n = 0; for (const x of a) if (b.has(x)) n++; return n / Math.max(1, Math.min(a.size, b.size)); }
/** Picks the best, then the best that is not more of the same, and so on. */
function spread(rows, limit) {
  const pool = rows.sort((a, b) => b.score - a.score).slice(0, 90).map((r) => ({ r, w: wordsOf(r.content) }));
  const out = [];
  while (out.length < limit && pool.length) {
    let best = 0; let top = -Infinity;
    pool.forEach((c, i) => { let twin = 0; for (const o of out) twin = Math.max(twin, alike(c.w, o.w)); const s = c.r.score - 0.3 * Math.max(0, twin - 0.35); if (s > top) { top = s; best = i; } });
    out.push(pool.splice(best, 1)[0]);
  }
  return out.map((x) => x.r);
}

/** also: the same question in other words. Each one is searched and the best match counts.
 *  after, before: days on the owner's own calendar, both included. What has no day of its own stays in, because nobody knows.
 *  patience: how long it may wait for search by meaning to wake up. `waking` in the answer means it only looked at the words this time. */
export async function searchLibrary(userId, query, { limit = 10, kind = null, after = null, before = null, also = [], patience } = {}) {
  const clean = (v) => String(v || '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const asks = [...new Set([query, ...(Array.isArray(also) ? also : [])].map(clean).filter(Boolean))].slice(0, 4);
  if (!asks.length) return { results: [], facts: [] };
  const day = (v) => { if (!v) return null; const d = readDay(v); if (!d) throw Object.assign(new Error('Write after and before as YYYY-MM-DD.'), { status: 400 }); return d; };
  const [from, to] = [day(after), day(before)]; const zone = from || to ? await zoneOf(userId) : null;
  const found = await Promise.all(asks.map((a) => candidates(userId, a, { kind, after: from && dawn(from, zone), before: to && dawn(to, zone, 1), patience })));
  const best = new Map();
  for (const f of found) for (const r of f.rows) { const have = best.get(r.id); if (!have || r.score > have.score) best.set(r.id, r); }
  const all = [...best.values()];
  const n = Math.min(Math.max(Number(limit) || 10, 1), 30);

  // A fact has to be about as close as the best thing found. Loosely related facts only get in the way.
  const top = Math.max(0, ...all.map((r) => r.score));
  const factIds = kind ? [] : spread(all.filter((r) => r.kind === 'fact' && r.score >= top - 0.1), 5).map((r) => r.external_id);
  const words = found.map((f) => f.rare).filter(Boolean).join(' | ');
  const facts = kind ? [] : await many(
    `SELECT f.id, f.subject, f.statement, to_char(f.as_of, 'YYYY-MM-DD') AS as_of FROM facts f WHERE f.user_id = $1 AND f.replaced_by IS NULL
     AND (f.id::text = ANY($2) OR ($3 <> '' AND f.search @@ NULLIF($3, '')::tsquery)) ORDER BY (f.id::text = ANY($2)) DESC, ${words ? `ts_rank_cd(f.search, $3::tsquery) DESC,` : ''} f.as_of DESC LIMIT 5`, [userId, factIds, words]);
  return {
    facts, ...(found.some((f) => f.waking) ? { waking: true } : {}),
    results: spread(all.filter((r) => r.kind !== 'fact'), n).map((r) => ({ id: r.id, kind: r.kind, title: r.title || 'Untitled', project: r.project || null, url: r.url, date: r.occurred_at, dateFrom: r.date_from, ...(r.practice ? { practice: true } : {}), snippet: withoutHead(r.content).slice(0, 700), score: Number(r.score.toFixed(3)) })),
  };
}

export async function openSource(userId, id, { from = 0, size = 12000 } = {}) {
  const s = await one(`SELECT id, kind, title, url, project, occurred_at, date_from, body, removed_secrets, ${PRACTICE} FROM sources s WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [id, userId]);
  if (!s) return null;
  const total = s.body.length;
  const start = Math.max(0, Number(from) || 0);
  return { id: s.id, kind: s.kind, title: s.title, url: s.url, project: s.project || null, date: s.occurred_at, dateFrom: s.date_from, ...(s.practice ? { practice: true } : {}), removedSecrets: s.removed_secrets, text: s.body.slice(start, start + size), from: start, total, next: start + size < total ? start + size : null };
}

/** What is in there, by title and day. Never the texts: one page that loaded those brought a whole app down. */
export async function listSources(userId, { kind = null, project, from = 0, limit = 200 } = {}) {
  const w = `user_id = $1 AND deleted_at IS NULL AND kind NOT IN ('fact') AND ($2::text IS NULL OR kind = $2)`; const start = Math.max(0, Number(from) || 0); const n = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const [count, items] = await Promise.all([
    one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE project <> '')::int AS with_project FROM sources WHERE ${w}`, [userId, kind]),
    many(`SELECT id, kind, title, project, occurred_at AS date, date_from AS "dateFrom" FROM sources WHERE ${w} AND ($3::text IS NULL OR project = $3) ORDER BY occurred_at DESC NULLS LAST, id LIMIT $4 OFFSET $5`, [userId, kind, project === undefined ? null : project, n + 1, start]),
  ]);
  return { ...count, without_project: count.total - count.with_project, items: items.slice(0, n), next: items.length > n ? start + n : null };
}

export async function libraryStats(userId) {
  const [total, kinds, feeds] = await Promise.all([
    one(`SELECT count(*)::int AS sources, min(occurred_at) AS oldest, max(occurred_at) AS newest FROM sources WHERE user_id = $1 AND deleted_at IS NULL AND kind <> 'fact'`, [userId]),
    many(`SELECT kind, count(*)::int AS n, max(occurred_at) AS newest FROM sources WHERE user_id = $1 AND deleted_at IS NULL AND kind <> 'fact' GROUP BY kind ORDER BY n DESC`, [userId]),
    many('SELECT key, title, expected_hours, enabled, last_item_at, last_run_at, last_error FROM feeds WHERE user_id = $1 ORDER BY title', [userId]),
  ]);
  return { ...total, kinds, feeds: feeds.map((f) => ({ ...f, quiet: f.enabled && (Boolean(f.last_error) || !f.last_run_at || Date.now() - new Date(f.last_run_at) > f.expected_hours * 3600_000 * 1.5) })) };
}
