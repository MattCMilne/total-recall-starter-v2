// What you removed, and getting it back. Loading an old copy used to leave it out without a word, and it was right to:
// you removed it on purpose. But everybody presses the wrong button once. So what you removed is set aside for nine days
// (aside.js), the copies have the rest, and what you tick comes back. Nothing you removed ever comes back by itself.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { pool, many, audit } from './db.js';
import { columns, putRow, rowsOf, rebuildSearch } from './backup.js';
import { listAgentFiles, openAgentFile, adminConfigured, AGENT_HOME } from './agent-admin.js';
import { publish } from './live.js';
import { ASIDE, asideRows } from './aside.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const NIGHTLY = `${AGENT_HOME}/backups/app`;
const COPY = /^total-recall-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.ndjson\.gz$/;

/** Everything the owner took away, as "type:id" with when. Nothing finds the texts any more. Only what is set aside and the copies have them. */
export async function takenAway(userId, days = 3650) {
  const rows = await many(
    `SELECT CASE WHEN kind = 'fact' THEN 'fact:' || external_id ELSE 'note:' || id END AS key, deleted_at AS at FROM sources s WHERE user_id = $1 AND deleted_at > now() - $2 * interval '1 day'
       AND NOT (kind = 'fact' AND EXISTS (SELECT 1 FROM facts f WHERE f.id::text = s.external_id)) AND NOT (kind = 'chat' AND EXISTS (SELECT 1 FROM audit_log l WHERE l.user_id = $1 AND l.action = 'chat.delete' AND l.target = s.external_id) AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id::text = s.external_id))
     UNION ALL SELECT 'person:' || id, archived_at FROM people WHERE user_id = $1 AND archived_at > now() - $2 * interval '1 day'
     UNION ALL SELECT 'chat:' || target, max(created_at) FROM audit_log l WHERE user_id = $1 AND action = 'chat.delete' AND created_at > now() - $2 * interval '1 day' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id::text = l.target) GROUP BY target
     UNION ALL SELECT type || ':' || thing, removed_at FROM set_aside WHERE user_id = $1 AND removed_at > now() - $2 * interval '1 day'`, [userId, days]);
  return new Map(rows.map((r) => [r.key, r.at]));
}

/** Is this row of a copy something that was taken away since? Then it says what it was. */
export function wasTaken(away, t, r) {
  const [type, title, extra] = t === 'sources' ? (r.deleted_at ? [] : r.kind === 'fact' ? ['fact', r.body, { about: r.title }] : ['note', r.title, { kind: r.kind, date: r.occurred_at }])
    : t === 'facts' ? ['fact', `${r.subject}: ${r.statement}`, { about: r.subject }] : t === 'people' && !r.archived_at ? ['person', r.name] : t === 'conversations' ? ['chat', r.title] : t === 'tasks' ? ['task', r.title] : t === 'job_runs' ? ['run', `${r.job}: ${r.about}`] : [];
  const id = t === 'sources' && r.kind === 'fact' ? r.external_id : r.id; const at = type && away.get(`${type}:${id}`);
  return at ? { type, id, title: String(title || 'Untitled').slice(0, 200), removed: at, ...extra } : null;
}

// ---------- a copy you loaded stays here for an hour, so what you tick doesn't have to be sent again ----------
const held = new Map();
export async function hold(stream) {
  const dir = await mkdtemp(join(tmpdir(), 'tr-copy-')); const path = join(dir, 'copy.gz'); const id = `up-${crypto.randomUUID()}`;
  try { await pipeline(stream, createWriteStream(path)); } catch (err) { await rm(dir, { recursive: true, force: true }); throw err; }
  const drop = () => { held.delete(id); return rm(dir, { recursive: true, force: true }); };
  for (const old of [...held.values()]) await old.drop(); // one at a time is enough
  const timer = setTimeout(drop, 3600_000); timer.unref(); held.set(id, { path, drop: () => { clearTimeout(timer); return drop(); } });
  return { id, open: () => createReadStream(path), drop: () => held.get(id)?.drop() };
}
async function openCopy(name) {
  if (held.has(name)) return createReadStream(held.get(name).path);
  if (!COPY.test(name)) throw bad('That copy is not here any more. Load it again.', 404);
  return openAgentFile(`${NIGHTLY}/${name}`);
}
async function* rowsIn(userId, copy, c) { yield* copy === ASIDE ? asideRows(userId, c) : rowsOf(await openCopy(copy)); }

/** A fact that comes back is true again. Did you write down another one about the same thing since? Then you hear that before you tick it. */
export async function withNewer(userId, items) {
  const about = items.filter((x) => x.type === 'fact' && x.about); if (!about.length) return items;
  const now = await many(`SELECT id, lower(subject) AS about, statement, to_char(as_of, 'YYYY-MM-DD') AS since FROM facts WHERE user_id = $1 AND replaced_by IS NULL AND lower(subject) = ANY($2) ORDER BY as_of DESC`, [userId, about.map((x) => x.about.toLowerCase())]);
  return items.map((x) => { const n = x.type === 'fact' && now.find((f) => f.about === String(x.about).toLowerCase() && f.id !== x.id); return n ? { ...x, now: { statement: n.statement, since: n.since } } : x; });
}

/** What you removed lately. Most of it is set aside. The nightly copies are only opened for what isn't, and the newest one that has it counts. */
export async function removedLately(userId) {
  const away = await takenAway(userId, 9); if (!away.size) return { items: [], missing: 0, copies: 0 };
  const items = []; let read = 0;
  const from = async (copy) => {
    const here = []; for await (const { t, r } of rowsIn(userId, copy)) { const x = wasTaken(away, t, r); if (x && !here.some((y) => y.type === x.type && y.id === x.id)) here.push({ ...x, copy }); }
    for (const x of here) away.delete(`${x.type}:${x.id}`); items.push(...here);
  };
  await from(ASIDE);
  if (away.size) try {
    if (!adminConfigured()) throw bad('The app can’t reach your agent’s disk, and that is where the nightly copies are.', 502);
    for (const copy of (await listAgentFiles(NIGHTLY)).map((x) => x.name).filter((n) => COPY.test(n)).sort().reverse()) {
      if (!away.size) break;
      read++; try { await from(copy); } catch (err) { console.error('[bring back]', copy, err.message); } // one bad copy never hides the good ones
    }
  } catch (err) { if (!items.length) throw err; console.error('[bring back]', err.message); }
  return { items: await withNewer(userId, items.sort((a, b) => new Date(b.removed) - new Date(a.removed)).slice(0, 500)), missing: away.size, copies: read };
}

const ORDER = ['conversations', 'messages', 'approvals', 'people', 'tasks', 'job_runs', 'facts', 'sources', 'shelf'];
/** Brings back what the owner ticked, from the copy it is in: the whole thing, with its own day. */
export async function bringBack(userId, items) {
  const away = await takenAway(userId); const picks = new Map();
  for (const x of (Array.isArray(items) ? items : []).slice(0, 500)) { const key = `${x?.type}:${x?.id}`; if (away.has(key)) { const c = String(x.copy || ''); if (!picks.has(c)) picks.set(c, new Set()); picks.get(c).add(key); } }
  let back = 0;
  for (const [copy, keys] of picks) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); const cols = await columns(c); const talks = new Set(); const words = new Set(); const later = []; const older = [];
      for await (const { t, r } of rowsIn(userId, copy, c)) {
        const own = wasTaken(away, t, r); const hit = own && keys.has(`${own.type}:${own.id}`);
        if (t === 'conversations' && hit) talks.add(r.id);
        if (t === 'messages' && talks.has(r.conversation_id)) words.add(r.id);
        if (t === 'facts' && r.replaced_by && keys.has(`fact:${r.replaced_by}`)) older.push([r.id, r.replaced_by]);
        const wanted = hit || (t === 'messages' && words.has(r.id)) || (t === 'approvals' && words.has(r.message_id)) || (t === 'shelf' && talks.has(r.conversation_id)) || (t === 'sources' && r.kind === 'chat' && !r.deleted_at && keys.has(`chat:${r.external_id}`));
        if (wanted) later.push({ t, r }); // a copy lists chats before their messages, and what is ticked is small
        if (hit && !(t === 'sources' && r.kind === 'fact')) back++;
      }
      for (const { t, r } of later.sort((a, b) => ORDER.indexOf(a.t) - ORDER.indexOf(b.t))) {
        if (t === 'conversations') { r.indexed_at = null; if (r.project_id && !(await c.query('SELECT 1 FROM projects WHERE id = $1', [r.project_id])).rowCount) r.project_id = null; await c.query(`DELETE FROM sources WHERE user_id = $1 AND kind = 'chat' AND external_id = $2 AND deleted_at IS NOT NULL`, [userId, r.id]); }
        if (t === 'facts') { r.replaced_by = null; r.source_id = null; }
        if (t === 'people' && (await c.query('UPDATE people SET archived_at = NULL WHERE id = $1 AND user_id = $2', [r.id, userId])).rowCount) continue;
        if (t === 'sources') { await c.query('DELETE FROM sources WHERE user_id = $1 AND (id = $2 OR (kind = $3 AND external_id = $4)) AND deleted_at IS NOT NULL', [userId, r.id, r.kind, r.external_id]); if (r.import_id && !(await c.query('SELECT 1 FROM imports WHERE id = $1', [r.import_id])).rowCount) r.import_id = null; }
        await putRow(c, cols, { t, r }, userId);
      }
      // A fact that comes back takes its place again. The older one it had replaced steps aside, or both would be true.
      for (const [id, by] of older) { if (!(await c.query('UPDATE facts SET replaced_by = $2 WHERE id = $1 AND user_id = $3 AND replaced_by IS NULL', [id, by, userId])).rowCount) continue; await c.query(`DELETE FROM chunks WHERE source_id IN (SELECT id FROM sources WHERE user_id = $1 AND kind = 'fact' AND external_id = $2)`, [userId, id]); await c.query(`UPDATE sources SET deleted_at = now(), body = '', title = '(removed)' WHERE user_id = $1 AND kind = 'fact' AND external_id = $2`, [userId, id]); }
      await c.query(`DELETE FROM set_aside WHERE user_id = $1 AND type || ':' || thing = ANY($2)`, [userId, [...keys]]);
      await c.query('COMMIT');
    } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; } finally { c.release(); }
  }
  if (back) { await rebuildSearch(userId); await audit(userId, 'backup.bring_back', String(back)); publish(userId, { type: 'home' }); publish(userId, { type: 'setup' }); }
  return { back };
}
