// Saves things into your library. Rules it never breaks:
//   the text is kept word for word, original dates are kept, the same item never lands twice,
//   an older or smaller export never erases newer history, and secrets are taken out first.
import crypto from 'node:crypto';
import { many, one, q, tx } from '../db.js';
import { redact } from './redact.js';
import { chunkText } from './chunk.js';
import { embedBacklog } from './embed.js';

const KIND = /^[a-z0-9-]{1,30}$/;
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const date = (v) => { if (!v) return null; const d = new Date(typeof v === 'number' && v < 1e11 ? v * 1000 : v); return isNaN(d) || d.getFullYear() < 1990 || d > new Date(Date.now() + 2 * 86400_000) ? null : d; };

let kick = null;
const wakeEmbedder = () => { clearTimeout(kick); kick = setTimeout(() => embedBacklog(), 1500); kick.unref?.(); };

/** Saves up to a few hundred items in one go. Returns what happened to each. */
export async function saveSources(userId, items, { importId = null } = {}) {
  const result = { found: items.length, added: 0, updated: 0, skipped: 0, failed: 0, removed: 0, problems: [], oldest: null, newest: null, ids: [] };
  const ready = [];
  for (const it of items) {
    try {
      const kind = String(it.kind || 'note');
      if (!KIND.test(kind)) throw new Error('unknown kind');
      const clean = redact(it.body);
      const body = clean.text.trim();
      if (!body) { result.skipped++; continue; }
      const title = redact(it.title).text.replace(/\s+/g, ' ').trim().slice(0, 300);
      const at = date(it.occurredAt);
      result.removed += clean.removed;
      if (at) { if (!result.oldest || at < result.oldest) result.oldest = at; if (!result.newest || at > result.newest) result.newest = at; }
      ready.push({ kind, externalId: String(it.externalId || hash(`${title}\n${body}`)).slice(0, 300), title, url: /^https?:\/\//.test(it.url || '') ? String(it.url).slice(0, 2000) : null, project: String(it.project || '').slice(0, 200), at, body, removed: clean.removed, hash: hash(`${title}\n${body}`) });
    } catch (err) { result.failed++; if (result.problems.length < 20) result.problems.push(`${String(it.title || it.externalId || 'item').slice(0, 80)}: ${err.message}`); }
  }
  if (!ready.length) return result;
  const known = new Map((await many(
    `SELECT id, kind, external_id, content_hash, length(body) AS size, deleted_at FROM sources WHERE user_id = $1 AND (kind, external_id) IN (SELECT * FROM unnest($2::text[], $3::text[]))`,
    [userId, ready.map((r) => r.kind), ready.map((r) => r.externalId)])).map((r) => [`${r.kind}\n${r.external_id}`, r]));

  await tx(async (t) => {
    for (const r of ready) {
      const old = known.get(`${r.kind}\n${r.externalId}`);
      if (old && (old.content_hash === r.hash || old.deleted_at || r.body.length < old.size * 0.8)) { result.skipped++; result.ids.push(old.id); continue; }
      const row = await t.one(
        `INSERT INTO sources (user_id, kind, external_id, title, url, project, occurred_at, body, content_hash, removed_secrets, import_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (user_id, kind, external_id) DO UPDATE SET title = EXCLUDED.title, url = COALESCE(EXCLUDED.url, sources.url), project = CASE WHEN EXCLUDED.project <> '' THEN EXCLUDED.project ELSE sources.project END,
           occurred_at = COALESCE(EXCLUDED.occurred_at, sources.occurred_at), body = EXCLUDED.body, content_hash = EXCLUDED.content_hash, removed_secrets = EXCLUDED.removed_secrets, updated_at = now()
         RETURNING id`,
        [userId, r.kind, r.externalId, r.title, r.url, r.project, r.at, r.body, r.hash, r.removed, importId]);
      if (old) await t.q('DELETE FROM chunks WHERE source_id = $1', [row.id]);
      const pieces = chunkText({ kind: r.kind, title: r.title, project: r.project, occurredAt: r.at, body: r.body });
      await t.q(`INSERT INTO chunks (user_id, source_id, position, content) SELECT $1, $2, ord, c FROM unnest($3::text[]) WITH ORDINALITY AS u(c, ord)`, [userId, row.id, pieces]);
      known.set(`${r.kind}\n${r.externalId}`, { id: row.id, content_hash: r.hash, size: r.body.length });
      result.ids.push(row.id);
      if (old) result.updated++; else result.added++;
    }
  });
  wakeEmbedder();
  return result;
}

export async function saveNote(userId, { title, body, kind = 'note', occurredAt, url, project, externalId }) {
  const r = await saveSources(userId, [{ kind, title, body, occurredAt: occurredAt || new Date(), url, project, externalId }]);
  if (r.failed || !r.ids.length) throw Object.assign(new Error(r.problems[0] || 'There was nothing to save.'), { status: 400 });
  return { id: r.ids[0], removed: r.removed, new: r.added === 1 };
}

/** Removing something hides it and keeps it hidden, even if you import the same export again. */
export async function removeSource(userId, id) {
  const row = await one(`UPDATE sources SET deleted_at = now(), body = '', title = '(removed)' WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id`, [id, userId]);
  if (row) await q('DELETE FROM chunks WHERE source_id = $1', [id]);
  return Boolean(row);
}

export async function touchFeed(userId, key, { title, expectedHours, itemAt, error } = {}) {
  if (!/^[a-z0-9-]{1,40}$/.test(key || '')) return;
  await q(
    `INSERT INTO feeds (user_id, key, title, expected_hours, last_item_at, last_run_at, last_error) VALUES ($1, $2, $3, $4, $5, now(), $6)
     ON CONFLICT (user_id, key) DO UPDATE SET title = COALESCE(NULLIF($3, ''), feeds.title), expected_hours = COALESCE($7, feeds.expected_hours),
       last_item_at = GREATEST(feeds.last_item_at, EXCLUDED.last_item_at), last_run_at = now(), last_error = $6`,
    [userId, key, title || key, expectedHours || 168, itemAt || null, error || null, expectedHours || null]);
}
