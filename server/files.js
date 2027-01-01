// Photos and files, in both directions.
//   You send one: it is placed on your agent's disk. A photo also goes straight into the message, so your agent sees it.
//   Your agent sends one: it saves the file in its outbox and writes "MEDIA:<path>" on its own line.
import crypto from 'node:crypto';
import { one, q } from './db.js';
import { AGENT_HOME, adminConfigured, downloadAgentFile, writeAgentFile } from './agent-admin.js';

export const MAX_FILE = 25 * 1024 * 1024;
const PHOTO = /^image\/(png|jpe?g|webp|gif)$/i;
const TEXTISH = /^(text\/|application\/(json|xml|csv|x-yaml|javascript))/i;
export const isPhoto = (mime) => PHOTO.test(mime || '');

export function safeName(name) {
  const n = String(name || 'file').replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (n.length > 120 ? n.slice(0, 80) + n.slice(-40) : n) || 'file';
}

export async function saveFile(userId, { name, mime, buffer, origin = 'owner' }) {
  if (!buffer?.length) throw Object.assign(new Error('That file is empty.'), { status: 400 });
  if (buffer.length > MAX_FILE) throw Object.assign(new Error('Files can be up to 25 MB.'), { status: 413 });
  return one(
    `INSERT INTO files (user_id, name, mime, size, data, origin) VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, name, mime, size, origin`,
    [userId, safeName(name), String(mime || 'application/octet-stream').split(';')[0].slice(0, 100), buffer.length, buffer, origin]);
}
export const getFile = (userId, id) => one('SELECT * FROM files WHERE id = $1 AND user_id = $2', [id, userId]);

/** Puts a file on your agent's disk, so it can open it, change it and hand back a new one. Returns the line that says where. */
async function onDisk(f) {
  const path = `${AGENT_HOME}/inbox/${new Date().toISOString().slice(0, 7)}/${crypto.randomBytes(3).toString('hex')}-${f.name.replace(/\s+/g, '_')}`;
  await writeAgentFile(path, f.data, f.mime);
  return `[Attached file: ${f.name}, saved at ${path}]`;
}

/** Turns text plus attachments into what the agent receives. A photo without words still arrives. `news` goes in front. */
export async function buildInput(userId, text, fileIds, news = '') {
  const attachments = [];
  const photos = [];
  const notes = [];
  for (const id of fileIds.slice(0, 10)) {
    const f = await getFile(userId, id);
    if (!f) throw Object.assign(new Error('One of the files is missing. Add it again.'), { status: 400 });
    attachments.push({ id: f.id, name: f.name, mime: f.mime, size: f.size });
    if (isPhoto(f.mime) && f.size <= 6 * 1024 * 1024) {
      photos.push({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.data.toString('base64')}` } });
      // Seeing it is enough to talk about it. To change it, your agent needs the file. A full disk never holds the message back.
      if (adminConfigured()) { const where = await onDisk(f).catch(() => null); if (where) notes.push(where); }
    } else if (adminConfigured()) {
      notes.push(await onDisk(f));
    } else if (TEXTISH.test(f.mime) && f.size < 100_000) {
      notes.push(`[Attached file: ${f.name}]\n${f.data.toString('utf8')}`);
    } else {
      throw Object.assign(new Error('This kind of file needs the app to reach your agent’s disk. Check HERMES_ADMIN_URL.'), { status: 409 });
    }
  }
  const said = [news, text].filter(Boolean).join('\n\n') || (photos.length ? 'I sent you a photo. Take a look.' : '');
  const words = [said, ...notes].filter(Boolean).join('\n\n');
  if (!photos.length) return { input: words, attachments };
  return { input: [{ role: 'user', content: [{ type: 'text', text: words }, ...photos] }], attachments };
}

const MEDIA_LINE = /^[ \t>*-]*(?:MEDIA|FILE):[ \t]*[`"']?(\/[^\n`"']+?)[`"']?[ \t]*$/gim;
// Only places meant for sharing. Never the agent's settings, keys or chats.
const SHAREABLE = new RegExp(`^${AGENT_HOME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/(outbox|cache/(images|audio|video|documents|screenshots)|image_cache|audio_cache|generated)/`);

/** One file from the agent's outbox, as it is right now. */
export async function takeAgentFile(path) {
  if (!SHAREABLE.test(path) || path.includes('..')) throw Object.assign(new Error(`Save it in ${AGENT_HOME}/outbox/ first and give me that path.`), { status: 400 });
  const { buffer, mime } = await downloadAgentFile(path, MAX_FILE).catch((err) => { throw Object.assign(new Error(err.status === 404 ? `There is no file at ${path}.` : err.message), { status: err.status === 404 ? 404 : 409 }); });
  return { name: path.split('/').pop(), mime, buffer };
}

/** Finds files the agent handed back, keeps a copy, and turns each path into a link that works. */
export async function collectAgentFiles(userId, content) {
  if (!content || !adminConfigured()) return { content, files: [] };
  const found = [...content.matchAll(MEDIA_LINE)].slice(0, 10);
  const files = [];
  let out = content;
  for (const m of found) {
    const path = m[1].trim();
    let replacement;
    if (!SHAREABLE.test(path) || path.includes('..')) replacement = `*(A file was left out: it is not in the outbox.)*`;
    else {
      try {
        const { buffer, mime } = await downloadAgentFile(path, MAX_FILE);
        const f = await saveFile(userId, { name: path.split('/').pop(), mime, buffer, origin: 'agent' });
        files.push(f);
        replacement = isPhoto(f.mime) ? `![${f.name}](/files/${f.id})` : `[${f.name}](/files/${f.id})`;
      } catch (err) {
        replacement = `*(The file ${path.split('/').pop()} could not be opened: ${err.message})*`;
      }
    }
    out = out.replace(m[0], replacement);
  }
  return { content: out, files };
}

/** Serves a saved file to its owner. Only photos and PDFs open in the browser; everything else downloads. */
export async function sendFile(req, res) {
  const f = await getFile(req.user.id, req.params.id);
  if (!f) return res.status(404).json({ error: 'File not found.' });
  return sendData(req, res, f);
}
/** `keep: false` for a link you can turn off: nobody's browser holds on to it. */
export function sendData(req, res, f, { keep = true } = {}) {
  const plays = /^(video\/(mp4|webm|quicktime)|audio\/[\w.+-]+)$/i.test(f.mime);
  const inline = isPhoto(f.mime) || f.mime === 'application/pdf' || plays;
  res.setHeader('Content-Type', inline ? f.mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; object-src 'self'; sandbox");
  res.setHeader('Cache-Control', keep ? 'private, max-age=86400, immutable' : 'no-store');
  // An iPhone only plays a video when it can ask for it in pieces.
  const m = plays && /^bytes=(\d*)-(\d*)$/.exec(req.get('range') || '');
  if (plays) res.setHeader('Accept-Ranges', 'bytes');
  if (m && (m[1] || m[2])) {
    const size = f.data.length; const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])); const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end) { res.setHeader('Content-Range', `bytes */${size}`); return res.status(416).end(); }
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`); return res.status(206).end(f.data.subarray(start, end + 1));
  }
  res.end(f.data);
}

/** Uploads that were never sent are removed after two days. Anything a message shows is kept, also a message that is only set aside (aside.js). */
export const pruneFiles = () => q(
  `DELETE FROM files f WHERE f.created_at < now() - interval '2 days'
   AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.attachments @> jsonb_build_array(jsonb_build_object('id', f.id::text)))
   AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.content LIKE '%/files/' || f.id::text || '%')
   AND NOT EXISTS (SELECT 1 FROM shelf s WHERE s.file_id = f.id AND (s.removed_at IS NULL OR s.removed_at > now() - interval '9 days'))
   AND NOT EXISTS (SELECT 1 FROM shares x WHERE x.file_id = f.id)
   AND NOT EXISTS (SELECT 1 FROM set_aside a WHERE a.rows::text LIKE '%' || f.id::text || '%')`);
