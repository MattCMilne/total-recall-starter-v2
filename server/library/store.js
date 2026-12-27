// Saves things into your library. Rules it never breaks:
//   the text is kept word for word, original dates are kept, the same item never lands twice,
//   an older or smaller export never erases newer history, and secrets are taken out first.
import crypto from 'node:crypto';
import { many, one, q, tx } from '../db.js';
import { zoneOf } from '../settings.js';
import { dayOf, readMoment } from '../day.js';
import { redact } from './redact.js';
import { chunkText } from './chunk.js';
import { givenDay } from './dates.js';
import { embedBacklog } from './embed.js';

const KIND = /^[a-z0-9-]{1,30}$/;
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const date = (v, zone) => { const d = readMoment(v, zone); return !d || d.getFullYear() < 1990 || d > new Date(Date.now() + 2 * 86400_000) ? null : d; };
const line = (v, max) => redact(v).text.replace(/\s+/g, ' ').trim().slice(0, max);

let kick = null;
/** Cuts an item into the pieces that search looks through. Old pieces of the same item make place. */
export async function cutUp(t, userId, s, zone) {
  const pieces = chunkText({ kind: s.kind, title: s.title, project: s.project, day: s.occurred_at ? dayOf(s.occurred_at, zone) : '', body: s.body });
  await t.q('DELETE FROM chunks WHERE source_id = $1', [s.id]);
  await t.q(`INSERT INTO chunks (user_id, source_id, position, content) SELECT $1, $2, ord, c FROM unnest($3::text[]) WITH ORDINALITY AS u(c, ord)`, [userId, s.id, pieces.length ? pieces : [s.title || '-']]);
}
/** A big import comes in first and is prepared after. One note is prepared right away, because the next thing is somebody looking for it. */
const wakeEmbedder = (few) => { if (few && !kick) return void embedBacklog(); clearTimeout(kick); kick = setTimeout(() => { kick = null; embedBacklog(); }, 1500); kick.unref?.(); };

/** Saves up to a few hundred items in one go. Returns what happened to each. */
export async function saveSources(userId, items, { importId = null } = {}) {
  const result = { found: items.length, added: 0, updated: 0, skipped: 0, failed: 0, removed: 0, problems: [], oldest: null, newest: null, ids: [] };
  const ready = []; const zone = await zoneOf(userId);
  for (const it of items) {
    try {
      const kind = String(it.kind || 'note');
      if (!KIND.test(kind)) throw new Error('unknown kind');
      const clean = redact(it.body);
      const body = clean.text.trim();
      if (!body) { result.skipped++; continue; }
      const title = line(it.title, 300);
      const at = date(it.occurredAt, zone);
      result.removed += clean.removed;
      if (at) { if (!result.oldest || at < result.oldest) result.oldest = at; if (!result.newest || at > result.newest) result.newest = at; }
      ready.push({ kind, externalId: String(it.externalId || hash(`${title}\n${body}`)).slice(0, 300), title, url: /^https?:\/\//.test(it.url || '') ? String(it.url).slice(0, 2000) : null, project: String(it.project || '').slice(0, 200), at, from: at && ['file', 'today'].includes(it.dateFrom) ? it.dateFrom : '', body, removed: clean.removed, hash: hash(`${title}\n${body}`) });
    } catch (err) { result.failed++; if (result.problems.length < 20) result.problems.push(`“${String(it.title || it.externalId || 'item').slice(0, 80)}”: ${err.message}`); }
  }
  if (!ready.length) return result;
  const known = new Map((await many(
    `SELECT id, kind, external_id, content_hash, length(body) AS size, occurred_at, fixed, deleted_at FROM sources WHERE user_id = $1 AND (kind, external_id) IN (SELECT * FROM unnest($2::text[], $3::text[]))`,
    [userId, ready.map((r) => r.kind), ready.map((r) => r.externalId)])).map((r) => [`${r.kind}\n${r.external_id}`, r]));

  await tx(async (t) => {
    for (const r of ready) {
      const old = known.get(`${r.kind}\n${r.externalId}`);
      // The same text again, and now it does say which day it is from: only the day changes.
      const newDay = old && !old.deleted_at && old.content_hash === r.hash && r.at && !r.from && !old.fixed.includes('date') && +r.at !== +(old.occurred_at || 0);
      if (old && !newDay && (old.content_hash === r.hash || old.deleted_at || r.body.length < old.size * 0.8)) { result.skipped++; result.ids.push(old.id); continue; }
      const row = await t.one(
        `INSERT INTO sources (user_id, kind, external_id, title, url, project, occurred_at, date_from, body, content_hash, removed_secrets, import_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (user_id, kind, external_id) DO UPDATE SET title = CASE WHEN 'title' = ANY(sources.fixed) THEN sources.title ELSE EXCLUDED.title END, url = COALESCE(EXCLUDED.url, sources.url),
           project = CASE WHEN EXCLUDED.project <> '' AND NOT 'project' = ANY(sources.fixed) THEN EXCLUDED.project ELSE sources.project END,
           occurred_at = CASE WHEN EXCLUDED.occurred_at IS NULL OR 'date' = ANY(sources.fixed) THEN sources.occurred_at ELSE EXCLUDED.occurred_at END,
           date_from = CASE WHEN EXCLUDED.occurred_at IS NULL OR 'date' = ANY(sources.fixed) THEN sources.date_from ELSE EXCLUDED.date_from END,
           body = EXCLUDED.body, content_hash = EXCLUDED.content_hash, removed_secrets = EXCLUDED.removed_secrets, updated_at = now()
         RETURNING id, kind, title, project, occurred_at, body`,
        [userId, r.kind, r.externalId, r.title, r.url, r.project, r.at, r.from, r.body, r.hash, r.removed, importId]);
      await cutUp(t, userId, row, zone);
      known.set(`${r.kind}\n${r.externalId}`, { id: row.id, content_hash: r.hash, size: r.body.length, occurred_at: r.at, fixed: old?.fixed || [] });
      result.ids.push(row.id);
      if (old) result.updated++; else result.added++;
    }
  });
  wakeEmbedder(ready.length <= 3);
  return result;
}

/** One thing at a time. Your own note is from now. A mail or a meeting that comes without its day gets today's, and says so. */
export async function saveNote(userId, { title, body, kind = 'note', occurredAt, url, project, externalId }) {
  const r = await saveSources(userId, [{ kind, title, body, occurredAt: occurredAt || new Date(), dateFrom: occurredAt || ['note', 'chat'].includes(kind) ? '' : 'today', url, project, externalId }]);
  if (r.failed || !r.ids.length) throw Object.assign(new Error(r.problems[0] || 'There was nothing to save.'), { status: 400 });
  return { id: r.ids[0], removed: r.removed, new: r.added === 1 };
}

/** The owner puts something right: its title, its day or its project. It stays right when the same export comes in again. */
export async function changeSource(userId, id, { title, date: day, project }) {
  const zone = await zoneOf(userId);
  const s = await one(`SELECT id, kind, title, project, occurred_at, date_from, fixed, body FROM sources WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL AND kind <> 'fact'`, [id, userId]);
  if (!s) throw Object.assign(new Error('Not found.'), { status: 404 });
  const next = { ...s }; const fixed = new Set(s.fixed);
  if (title !== undefined) { next.title = line(title, 300); if (!next.title) throw Object.assign(new Error('Give it a title.'), { status: 400 }); if (next.title !== s.title) fixed.add('title'); }
  if (project !== undefined) { next.project = line(project, 200); if (next.project !== s.project) fixed.add('project'); }
  if (day !== undefined) { const at = givenDay(day, zone); if (!s.occurred_at || dayOf(s.occurred_at, zone) !== dayOf(at, zone)) next.occurred_at = at; next.date_from = ''; fixed.add('date'); } // the same day again means: yes, that is right
  await tx(async (t) => {
    await t.q('UPDATE sources SET title = $2, project = $3, occurred_at = $4, date_from = $5, fixed = $6, updated_at = now() WHERE id = $1', [s.id, next.title, next.project, next.occurred_at, next.date_from, [...fixed]]);
    if (next.title !== s.title || next.project !== s.project || next.occurred_at !== s.occurred_at) await cutUp(t, userId, next, zone);
  });
  wakeEmbedder(true);
  return { id: s.id, title: next.title, project: next.project || null, date: next.occurred_at, dateFrom: next.date_from };
}

/** Removing something hides it and keeps it hidden, even if you import the same export again. */
export async function removeSource(userId, id) {
  const row = await one(`UPDATE sources SET deleted_at = now(), body = '', title = '(removed)' WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id`, [id, userId]);
  if (row) await q('DELETE FROM chunks WHERE source_id = $1', [id]);
  return Boolean(row);
}

/** The library keeps a copy of every chat with your agent. When a chat is deleted for good, that copy goes with it. */
export async function removeChatCopy(userId, chat) {
  const row = await one(`SELECT id FROM sources WHERE user_id = $1 AND kind = 'chat' AND external_id = $2`, [userId, chat]);
  return row ? removeSource(userId, row.id) : false;
}

export async function touchFeed(userId, key, { title, expectedHours, itemAt, error } = {}) {
  if (!/^[a-z0-9-]{1,40}$/.test(key || '')) return;
  await q(
    `INSERT INTO feeds (user_id, key, title, expected_hours, last_item_at, last_run_at, last_error) VALUES ($1, $2, $3, $4, $5, now(), $6)
     ON CONFLICT (user_id, key) DO UPDATE SET title = COALESCE(NULLIF($3, ''), feeds.title), expected_hours = COALESCE($7, feeds.expected_hours),
       last_item_at = GREATEST(feeds.last_item_at, EXCLUDED.last_item_at), last_run_at = now(), last_error = $6`,
    [userId, key, title || key, expectedHours || 168, itemAt || null, error || null, expectedHours || null]);
}
