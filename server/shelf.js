// Everything made, sent or added, in one place: pictures, documents, sheets, videos, links.
import { one, many, q } from './db.js';

import { kindOf, titleOf, cleanLink, words } from './shelf-names.js';

const bad = (text, status = 400) => Object.assign(new Error(text), { status });
const ownProject = async (userId, id) => { if (!id) return null; if (!(await one('SELECT 1 FROM projects WHERE id = $1 AND user_id = $2', [id, userId]))) throw bad('Project not found.', 404); return id; };

/** Puts files on the shelf that are saved already. The same file never lands twice, and one you removed stays removed. */
export async function shelveFiles(userId, ids, { chat = null, origin = 'owner', project = null, source = null, title = '', about = '' } = {}) {
  const out = [];
  for (const f of ids.length ? await many('SELECT id, name, mime FROM files WHERE user_id = $1 AND id = ANY($2::uuid[])', [userId, ids]) : []) {
    const row = await one(`INSERT INTO shelf (user_id, kind, title, about, file_id, source_id, conversation_id, project_id, origin) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (user_id, file_id) WHERE file_id IS NOT NULL DO NOTHING RETURNING id`, [userId, kindOf(f.name, f.mime), words(title, 200) || titleOf(f.name), words(about, 300), f.id, source, chat, project, origin]);
    if (row) out.push(row.id);
  }
  return out;
}
export async function shelveLink(userId, { url, title, about, project = null, chat = null, origin = 'owner' }) {
  const link = cleanLink(url); if (!link) throw bad('That is not a link. It starts with https://');
  const u = new URL(link); const name = words(title, 200) || titleOf(decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '').slice(0, 90) || u.hostname.replace(/^www\./, ''));
  return one(`INSERT INTO shelf (user_id, kind, title, about, url, conversation_id, project_id, origin) VALUES ($1,'link',$2,$3,$4,$5,$6,$7)
    ON CONFLICT (user_id, url) WHERE url IS NOT NULL DO UPDATE SET removed_at = NULL, updated_at = now(), title = CASE WHEN $8 THEN EXCLUDED.title ELSE shelf.title END RETURNING id`,
  [userId, name, words(about, 300), link, chat, await ownProject(userId, project), origin, Boolean(words(title, 200))]);
}

/** Files that were in chats before there was a shelf. Looked for once, each time the app starts. */
const caughtUp = new Set();
async function catchUp(userId) {
  if (caughtUp.has(userId)) return; caughtUp.add(userId);
  try {
    const old = await many(`SELECT DISTINCT ON (f.id) f.id, f.origin, m.conversation_id AS chat FROM files f JOIN conversations c ON c.user_id = f.user_id JOIN messages m ON m.conversation_id = c.id
      AND (m.attachments @> jsonb_build_array(jsonb_build_object('id', f.id::text)) OR m.content LIKE '%/files/' || f.id::text || '%')
      WHERE f.user_id = $1 AND NOT EXISTS (SELECT 1 FROM shelf s WHERE s.file_id = f.id) ORDER BY f.id, m.created_at`, [userId]);
    for (const f of old) await shelveFiles(userId, [f.id], { chat: f.chat, origin: f.origin });
    await q('UPDATE shelf s SET created_at = f.created_at, updated_at = f.created_at FROM files f WHERE f.id = s.file_id AND s.file_id = ANY($1::uuid[])', [old.map((f) => f.id)]);
  } catch (err) { caughtUp.delete(userId); console.error('[shelf] older files not added:', err.message); }
}

const COLS = `s.id, s.kind, s.title, s.about, s.url, s.origin, s.starred, s.source_id AS source, s.created_at, s.updated_at, s.removed_at, s.file_id AS file, f.name, f.mime, f.size, c.id AS chat, c.title AS chat_title, p.id AS project_id, p.name AS project`;
const FROM = `FROM shelf s LEFT JOIN files f ON f.id = s.file_id LEFT JOIN conversations c ON c.id = s.conversation_id LEFT JOIN projects p ON p.id = COALESCE(s.project_id, c.project_id)
  WHERE s.user_id = $1 AND (s.source_id IS NULL OR EXISTS (SELECT 1 FROM sources x WHERE x.id = s.source_id AND x.deleted_at IS NULL))`;
const GROUP = { pictures: ['picture'], documents: ['document', 'slides', 'page'], sheets: ['sheet'], videos: ['video', 'sound'], links: ['link'], other: ['file'] };

export async function listShelf(userId, { group = '', project = null, find = '', from = 0, limit = 60 } = {}) {
  await catchUp(userId); const start = Math.max(0, Number(from) || 0); const n = Math.min(Math.max(Number(limit) || 60, 1), 200);
  const like = words(find, 120) ? `%${words(find, 120).replace(/[\\%_]/g, '\\$&')}%` : null;
  const items = await many(`SELECT ${COLS} ${FROM} AND (s.removed_at IS NOT NULL) = $2 AND ($3::text[] IS NULL OR s.kind = ANY($3)) AND (NOT $4 OR s.starred) AND ($5::uuid IS NULL OR p.id = $5)
    AND ($6::text IS NULL OR s.title ILIKE $6 OR s.about ILIKE $6 OR f.name ILIKE $6 OR s.url ILIKE $6 OR p.name ILIKE $6) ORDER BY s.updated_at DESC, s.id LIMIT $7 OFFSET $8`,
  [userId, group === 'removed', GROUP[group] || null, group === 'starred', project, like, n + 1, start]);
  const by = await many(`SELECT s.kind, count(*)::int AS n, count(*) FILTER (WHERE s.starred)::int AS starred ${FROM} AND s.removed_at IS NULL AND ($2::uuid IS NULL OR p.id = $2) GROUP BY s.kind`, [userId, project]);
  const sum = (list, key = 'n') => list.reduce((a, x) => a + x[key], 0);
  return { items: items.slice(0, n), next: items.length > n ? start + n : null, counts: { all: sum(by), starred: sum(by, 'starred'), ...Object.fromEntries(Object.entries(GROUP).map(([g, kinds]) => [g, sum(by.filter((x) => kinds.includes(x.kind)))])) } };
}
export const readItem = (userId, id) => one(`SELECT ${COLS} ${FROM} AND s.id = $2`, [userId, id]);

export async function changeItem(userId, id, b) {
  if (b.title !== undefined && !words(b.title, 200)) throw bad('Give it a name.');
  if (b.projectId) await ownProject(userId, b.projectId);
  const row = await one(`UPDATE shelf SET title = COALESCE($3, title), about = COALESCE($4, about), starred = COALESCE($5, starred), project_id = CASE WHEN $6 THEN $7::uuid ELSE project_id END,
    removed_at = CASE WHEN $8::boolean IS NULL THEN removed_at WHEN $8 THEN now() ELSE NULL END, updated_at = CASE WHEN $3::text IS NULL AND $4::text IS NULL THEN updated_at ELSE now() END WHERE id = $1 AND user_id = $2 RETURNING id`,
  [id, userId, b.title === undefined ? null : words(b.title, 200), b.about === undefined ? null : words(b.about, 300), typeof b.starred === 'boolean' ? b.starred : null, b.projectId !== undefined, b.projectId || null, typeof b.removed === 'boolean' ? b.removed : null]);
  if (!row) throw bad('Not found.', 404);
  return readItem(userId, id);
}
