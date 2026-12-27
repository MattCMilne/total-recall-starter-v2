// Brings your history in. Your browser opens the export and sends it here in small pieces,
// so a 3 GB file is fine, a dropped connection picks up again, and running it twice adds nothing.
import { createHash } from 'node:crypto';
import { many, one, q } from '../db.js';
import { saveSources } from './store.js';
import { countWords } from './words.js';
import { asTalk } from './talk.js';
import { dayOfFile, madeOn } from './dates.js';
import { zoneOf } from '../settings.js';
import { needRoom } from '../room.js';
import { PART, nameOf } from '../../public/import/parts.js';

const KINDS = new Set(['chatgpt', 'claude', 'gemini', 'grok', 'codex', 'claude-code', 'note', 'document', 'meeting', 'email', 'text', 'web', 'other']);

export async function startImport(userId, { kind, label, practice }) {
  if (!KINDS.has(kind)) throw Object.assign(new Error('That kind of history is not supported yet.'), { status: 400 });
  await needRoom('This');
  await q(`UPDATE imports SET status = 'failed', finished_at = now() WHERE user_id = $1 AND status = 'running' AND created_at < now() - interval '1 day'`, [userId]);
  return one(`INSERT INTO imports (user_id, kind, label, practice) VALUES ($1, $2, $3, $4) RETURNING id`, [userId, kind, String(label || '').slice(0, 200), [1, 2].includes(practice) ? practice : 0]);
}

export async function importBatch(userId, { importId, items }) {
  const imp = await one(`SELECT id, kind FROM imports WHERE id = $1 AND user_id = $2 AND status = 'running'`, [importId, userId]);
  if (!imp) throw Object.assign(new Error('This import was closed. Start it again; nothing is added twice.'), { status: 409 });
  await needRoom('The rest');
  const list = (Array.isArray(items) ? items : []).slice(0, 200).map((i) => ({ ...i, kind: KINDS.has(i.kind) ? i.kind : imp.kind }));
  const r = await saveSources(userId, list, { importId: imp.id });
  await q(
    `UPDATE imports SET found = found + $2, added = added + $3, updated = updated + $4, skipped = skipped + $5, failed = failed + $6, removed_secrets = removed_secrets + $7,
       problems = (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM (SELECT x FROM jsonb_array_elements(problems || $8::jsonb) x LIMIT 50) t),
       oldest = LEAST(oldest, $9), newest = GREATEST(newest, $10) WHERE id = $1`,
    [imp.id, r.found, r.added, r.updated, r.skipped, r.failed, r.removed, JSON.stringify(r.problems), r.oldest, r.newest]);
  return { found: r.found, added: r.added, updated: r.updated, skipped: r.skipped, failed: r.failed, removed: r.removed };
}

/** The import a document says it belongs to. Its own number, or none. */
export const importOf = async (userId, id) => (/^[0-9a-f-]{36}$/i.test(id || '') ? (await one(`SELECT id FROM imports WHERE id = $1 AND user_id = $2 AND status = 'running'`, [id, userId]))?.id || null : null);

const count = (v) => Math.max(0, Math.min(1e7, Math.round(Number(v) || 0)));
/** Closes an import. `empty`, `odd`, `guessed` and `broken` are what the browser saw in the file and did not send,
 *  `missing` is [number, title] of each chat that did not come in, `docs` counts documents sent one by one,
 *  `parts` names the files: read whole, torn, or never here. */
export async function finishImport(userId, { importId, problems = [], failed = false, empty, odd, guessed, broken, missing = [], docs = {}, parts = {} }) {
  const lost = (Array.isArray(missing) ? missing : []).slice(0, 2000).map((m) => [String(m?.[0] || '').slice(0, 300), String(m?.[1] || '').slice(0, 80)]).filter((m) => m[0]);
  const names = (v) => [...new Set((Array.isArray(v) ? v : []).slice(0, 1000).map((n) => String(n).slice(0, 200)))];
  const files = { read: failed ? [] : names(parts?.read), torn: names(parts?.torn), absent: names(parts?.absent), first: String(parts?.first || '').slice(0, 200) };
  const row = await one(
    `UPDATE imports SET status = $3, finished_at = now(), problems = problems || $4::jsonb, empty = $5, odd = $6, guessed = $7, broken = $8, missing = $9::jsonb,
       found = found + $10, added = added + $11, updated = updated + $12, skipped = skipped + $13, failed = failed + $14, parts = $15::jsonb WHERE id = $1 AND user_id = $2 RETURNING *`,
    [importId, userId, failed ? 'failed' : 'done', JSON.stringify((Array.isArray(problems) ? problems : []).slice(0, 40).map((p) => String(p).slice(0, 300))),
      count(empty), count(odd), count(guessed), count(broken), JSON.stringify(lost), count(docs?.found), count(docs?.added), count(docs?.updated), count(docs?.skipped), count(docs?.failed), JSON.stringify(files)]);
  if (!row) throw Object.assign(new Error('Import not found.'), { status: 404 });
  if (row.added > 50) await countWords();
  const { missing: _, parts: __, ...rest } = row; const now = (await accountFor(userId)).list.find((x) => x.id === importId);
  return { ...rest, absent: now?.absent || [], first: now?.first || '', balanced: row.found === row.added + row.updated + row.skipped + row.failed && !row.odd && !row.broken };
}
/** The last twenty, as the Library page shows them. */
export const listImports = async (userId) => (await accountFor(userId)).list.slice(0, 20).map(({ at, read, names, torn, named, ...x }) => x);

const DAY = 864e5;
/** Adds up everything of your own you ever dropped here, and says what is still not in your library. Practice files don't count.
 *  A chat that came in later counts as in. A torn or forgotten file counts until that same one came in, or a newer, whole export of the same kind. */
export async function accountFor(userId) {
  const list = (await many(`SELECT id, kind, label, status, found, added, updated, skipped, failed, empty, odd, guessed, broken, removed_secrets, problems, parts, oldest, newest, created_at, finished_at, jsonb_array_length(missing) AS named FROM imports WHERE user_id = $1 AND practice = 0 ORDER BY created_at DESC LIMIT 300`, [userId]))
    .map(({ parts, ...x }) => ({ ...x, at: +new Date(x.created_at), read: parts.read || [], torn: parts.torn || [], absent: parts.absent || [], first: parts.first || '' }));
  const total = (x) => x.found + x.empty + x.odd;
  // Parts dropped one by one belong together. Next month's export uses the same names again, so only within a week.
  const came = (name, x) => list.some((y) => y.read.includes(name) && (y.kind === x.kind || x.kind === 'other' || y.kind === 'other') && Math.abs(y.at - x.at) < 7 * DAY);
  for (const x of list) x.names = [...x.read, ...x.torn, ...x.absent, nameOf(x.label)].filter((n) => PART.test(n));
  for (const x of list) { if (x.torn.length) { x.torn = x.torn.filter((n) => !came(n, x)); x.broken = x.torn.length; } x.absent = x.absent.filter((n) => !came(n, x)); if (x.first && came(x.first, x)) x.first = ''; }
  const settles = (y, x) => (y.kind === x.kind || (x.kind === 'other' && (!x.odd || y.label === x.label))) && y.status === 'done' && y.at > +new Date(x.finished_at || x.created_at) && !y.odd && !y.broken && !y.absent.length && !y.first && total(y) > 0 && total(y) >= total(x)
    && (x.names.every((n) => y.read.includes(n)) || y.at - x.at > DAY); // part 2 doesn't settle part 1
  const open = list.map((x, i) => ({ ...x, replaced: list.slice(0, i).some((y) => settles(y, x)) })); const old = new Set(open.filter((x) => x.replaced).map((x) => x.id)); const still = open.filter((x) => !x.replaced);
  const missing = [...new Map((await many(
    `SELECT i.id AS import, m->>0 AS id, m->>1 AS title FROM imports i, jsonb_array_elements(i.missing) WITH ORDINALITY AS e (m, nr)
     WHERE i.user_id = $1 AND i.practice = 0 AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.user_id = $1 AND s.external_id = m->>0) ORDER BY i.created_at, nr`, [userId])).filter((m) => !old.has(m.import)).map((m) => [m.id, m])).values()];
  const nameless = still.reduce((n, x) => n + Math.max(0, x.odd - x.named), 0);
  const notUnderstood = missing.length + nameless; const unread = still.filter((x) => x.broken); const absent = [...new Set(still.flatMap((x) => x.absent))];
  // Two strange chats out of three thousand are named and may wait. More than that, or a file that is torn or not here, may not.
  const few = notUnderstood <= 5 && notUnderstood <= list.reduce((n, x) => n + total(x), 0) / 100;
  return {
    list: open, missing, notUnderstood, serious: unread.length > 0 || absent.length > 0 || (notUnderstood > 0 && !few),
    unread, absent, first: still.find((x) => x.first)?.first || '', stopped: still.filter((x) => x.status === 'failed'), running: still.filter((x) => x.status === 'running'),
    why: [...new Set(still.filter((x) => x.odd || x.broken).flatMap((x) => x.problems))],
  };
}

/** One document: PDF, Word, or anything that is plain text. `date` is the day on the file, which is often only the day it was downloaded. */
export async function readDocument(userId, { name, mime, buffer, date, importId = null }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(new Error('That file is empty.'), { status: 400 });
  await needRoom(name);
  const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  let text = ''; let pdf = null;
  if (ext === 'pdf' || mime === 'application/pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf');
    pdf = await getDocumentProxy(new Uint8Array(buffer));
    text = (await extractText(pdf, { mergePages: false })).text.join('\n\n');
    if (text.replace(/\s/g, '').length < 20) throw Object.assign(new Error('This PDF is a scan, so there is no text in it to save. Send it to your agent in a chat and ask it to read it.'), { status: 422 });
  } else if (ext === 'docx') {
    const mammoth = (await import('mammoth')).default;
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if (/^(txt|md|markdown|csv|tsv|json|html?|xml|srt|vtt|log|rtf|yaml|yml)$/.test(ext) || /^text\//.test(mime)) {
    text = buffer.toString('utf8');
    if (/^html?$/.test(ext)) text = text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n');
  } else {
    throw Object.assign(new Error('Save it as PDF, Word or text first.'), { status: 415 });
  }
  if (!text.trim()) throw Object.assign(new Error('There was no text in that file.'), { status: 422 });
  const day = dayOfFile({ name, text, file: date, made: await madeOn({ ext, buffer, pdf }), zone: await zoneOf(userId) });
  const r = await saveSources(userId, [{ kind: 'document', externalId: createHash('sha256').update(buffer).digest('hex'), title: name.replace(/\.[a-z0-9]+$/i, ''), occurredAt: day.at, dateFrom: day.from, body: /^(vtt|srt)$/.test(ext) ? asTalk(text) : text }], { importId });
  return { id: r.ids[0], title: name, added: r.added, updated: r.updated, skipped: r.skipped, removed: r.removed, date: day.at, dateFrom: day.from };
}
