// A link anybody can open without signing in, to one page or file and nothing else.
//   - your agent can ask for one. It exists only after your OK, and what it shows is the copy you saw
//   - the address can't be guessed, search engines are told to stay away, and you can turn it off any time
//   - a shared page can't run programs or load anything from elsewhere, so it can't reach your app or your sign-in
import crypto from 'node:crypto';
import { one, many, q, getKv, setKv, audit } from './db.js';
import { saveFile, takeAgentFile, sendData } from './files.js';
import { askOwner } from './oks.js';
import { howItEnded, plain } from './apps.js';
import { renderMarkdown, escapeHtml } from '../public/markdown.js';
import { wontShow } from './share-rules.js';

export const SHARE = 'SHARE_LINK';
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 200);
const ext = (name) => (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();
const isPage = (f) => /^html?$/.test(ext(f.name)) || /^text\/html/i.test(f.mime);
const isWords = (f) => /^(md|markdown|txt)$/.test(ext(f.name));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const wordsOf = (html) => html.replace(/<(style|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/h\d|\/li|\/tr|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '’').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/ *\n\s*/g, '\n').trim();

// ---------- the address ----------
const HERE = crypto.randomBytes(16).toString('hex'); // how the app knows itself when it looks for itself at your own address
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const ownAddress = async (userId) => (await getKv(userId, 'address'))?.host || null;
const linkTo = async (userId, base, token) => { const own = await ownAddress(userId); return `${own ? `https://${own}` : base}/s/${token}`; };
export async function useAddress(userId, typed) {
  const host = String(typed || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/\.$/, '');
  if (!host) { await setKv(userId, 'address', {}); return null; }
  if (!HOST.test(host) || /\.(internal|local|localhost|lan|home)$/.test(host)) throw bad('Type it like app.yourname.com.');
  const said = await fetch(`https://${host}/s/here`, { redirect: 'manual', signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.text() : ''), () => null);
  if (said === null) throw bad(`Nothing answers at ${host} yet. New records often take a few minutes, sometimes a day. Look on Railway for the green check, then try again.`, 409);
  if (said.trim() !== HERE) throw bad(`${host} works, but it doesn’t lead to this app. Check on Railway that it was added to the App box.`, 409);
  await setKv(userId, 'address', { host }); await audit(userId, 'address.set', host);
  return host;
}

// ---------- making one ----------
const same = (userId, print, title) => one('SELECT id, token, live_at FROM shares WHERE user_id = $1 AND sha = $2 AND title = $3 AND off_at IS NULL ORDER BY live_at NULLS LAST, created_at DESC LIMIT 1', [userId, print, title]);
const add = (userId, fileId, title, print, live) => one('INSERT INTO shares (user_id, file_id, title, sha, token, live_at) VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END) RETURNING id, token, live_at', [userId, fileId, title, print, crypto.randomBytes(18).toString('base64url'), live]);

/** Your agent asks. It hears the link once you said OK, and never before. */
export async function askShare(userId, a, { base, link, hold } = {}) {
  const title = clean(a.title); if (!title) throw bad('Give it a title the reader will understand.');
  const f = await takeAgentFile(String(a.path || '').trim()); const text = isPage(f) || isWords(f) ? f.buffer.toString('utf8') : null;
  const wrong = isPage(f) && wontShow(text); if (wrong) throw bad(wrong);
  const print = sha(f.buffer); let s = await same(userId, print, title);
  if (s?.live_at) return { done: true, link: await linkTo(userId, base, s.token), note: 'The owner said OK to exactly this page before.' };
  s ||= await add(userId, (await saveFile(userId, { ...f, origin: 'agent' })).id, title, print, false);
  const words = text === null ? '' : isPage(f) ? wordsOf(text) : text; const most = 20_000;
  const row = await askOwner(userId, { tool: SHARE, input: { share: s.id }, app: 'A link', title: `Make a link to “${title}”`, from: a.chat || null,
    summary: plain(`Make a link to “${title}”\n\nAnyone who has the link can open it, without signing in. You can turn it off in Library.\n\nFile: ${f.name}${words ? `\n\n${words.slice(0, most)}${words.length > most ? '\n\n(There is more. Open the page to see all of it.)' : ''}` : ''}`) });
  return howItEnded(userId, row, { link, hold });
}
/** After your OK, and only then. */
export async function goShare(userId, { share }, base) {
  const s = await one('UPDATE shares SET live_at = COALESCE(live_at, now()) WHERE id = $1 AND user_id = $2 AND off_at IS NULL RETURNING token', [share, userId]);
  return s ? { done: true, link: await linkTo(userId, base, s.token) } : { done: false, error: 'That page is gone.' };
}

const shown = async (userId, base, s) => ({ id: s.id, title: s.title, file: s.file_id, on: !s.off_at, created_at: s.live_at, url: await linkTo(userId, base, s.token) });
const listShares = async (userId, base) => Promise.all((await many('SELECT * FROM shares WHERE user_id = $1 AND live_at IS NOT NULL ORDER BY off_at IS NOT NULL, live_at DESC LIMIT 200', [userId])).map((s) => shown(userId, base, s)));
/** One nobody said OK to is dropped. The question itself is gone after three days. */
export const pruneShares = () => q(`DELETE FROM shares WHERE live_at IS NULL AND created_at < now() - interval '4 days'`);

// ---------- what a visitor gets ----------
const SAFE = "default-src 'none'; img-src data:; font-src data:; media-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-popups allow-popups-to-escape-sandbox";
const frame = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>
<style>:root{color-scheme:light dark}body{max-width:720px;margin:0 auto;padding:40px 22px 80px;font:17px/1.6 -apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}h1,h3,h4{line-height:1.25}a{color:#0b6bcb}@media(prefers-color-scheme:dark){a{color:#6cb6ff}}.table{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{padding:8px 10px;border-bottom:1px solid #8885;text-align:left}pre{overflow-x:auto;padding:14px;border:1px solid #8885;border-radius:8px}.copy{display:none}</style>${body}</html>`;
function sendShared(req, res, f, title) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive'); res.setHeader('Referrer-Policy', 'no-referrer');
  if (!isPage(f) && !isWords(f)) return sendData(req, res, f, { keep: false });
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Security-Policy', SAFE); res.type('html');
  const text = f.data.toString('utf8');
  return res.send(isPage(f) ? text : frame(title, `<h1>${escapeHtml(title)}</h1>${ext(f.name) === 'txt' ? `<p style="white-space:pre-wrap">${escapeHtml(text)}</p>` : renderMarkdown(text)}`));
}

export function mountShares(app, { publicUrl, wrap, requireUser, rateLimit, isUuid }) {
  app.get('/s/here', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.type('text/plain').send(HERE); });
  app.get('/s/:token', rateLimit({ windowMs: 60_000, max: 120 }), wrap(async (req, res) => {
    const s = await one('SELECT s.title, f.name, f.mime, f.data FROM shares s JOIN files f ON f.id = s.file_id WHERE s.token = $1 AND s.live_at IS NOT NULL AND s.off_at IS NULL', [String(req.params.token).slice(0, 60)]);
    if (s) return sendShared(req, res, s, s.title);
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Security-Policy', SAFE);
    return res.status(404).type('html').send(frame('This link is off', '<h1>This link is off</h1><p>Ask the person who sent it for a new one.</p>'));
  }));

  // Everything below is yours alone.
  app.get('/api/ok/:id/page', requireUser, wrap(async (req, res) => { // the very thing they will see, before you say OK
    const s = isUuid(req.params.id) && await one(`SELECT s.title, f.name, f.mime, f.data FROM app_requests r JOIN shares s ON s.id::text = r.input->>'share' AND s.user_id = r.user_id JOIN files f ON f.id = s.file_id WHERE r.id = $1 AND r.user_id = $2 AND r.tool = $3`, [req.params.id, req.user.id, SHARE]);
    return s ? sendShared(req, res, s, s.title) : res.status(404).json({ error: 'That page is gone.' });
  }));
  app.get('/api/shares', requireUser, wrap(async (req, res) => res.json(await listShares(req.user.id, publicUrl(req)))));
  app.post('/api/shares', requireUser, wrap(async (req, res) => { // you press the button yourself, so that is the OK
    const f = isUuid(req.body?.fileId) && await one('SELECT id, name, mime, data FROM files WHERE id = $1 AND user_id = $2', [req.body.fileId, req.user.id]); if (!f) throw bad('File not found.', 404);
    const wrong = isPage(f) && wontShow(f.data.toString('utf8')); if (wrong) throw bad(`This page would not look right for others. ${wrong}`, 409);
    const title = clean(req.body.title) || f.name; const print = sha(f.data); let s = await same(req.user.id, print, title);
    if (!s?.live_at) { s = await add(req.user.id, f.id, title, print, true); await audit(req.user.id, 'share.on', title); }
    res.status(201).json({ id: s.id, url: await linkTo(req.user.id, publicUrl(req), s.token) });
  }));
  app.patch('/api/shares/:id', requireUser, wrap(async (req, res) => {
    if (!isUuid(req.params.id) || typeof req.body?.on !== 'boolean') throw bad('Not found.', 404);
    const s = await one('UPDATE shares SET off_at = CASE WHEN $3 THEN NULL ELSE now() END WHERE id = $1 AND user_id = $2 AND live_at IS NOT NULL RETURNING *', [req.params.id, req.user.id, req.body.on]); if (!s) throw bad('Not found.', 404);
    await audit(req.user.id, req.body.on ? 'share.on' : 'share.off', s.title); res.json(await shown(req.user.id, publicUrl(req), s));
  }));
  app.get('/api/address', requireUser, wrap(async (req, res) => {
    const { RAILWAY_PROJECT_ID: p, RAILWAY_SERVICE_ID: s, RAILWAY_ENVIRONMENT_ID: e } = process.env;
    res.json({ own: await ownAddress(req.user.id), now: publicUrl(req), railway: p && s ? `https://railway.com/project/${p}/service/${s}/settings${e ? `?environmentId=${e}` : ''}` : 'https://railway.com/dashboard' });
  }));
  app.put('/api/address', requireUser, rateLimit({ windowMs: 60_000, max: 10 }), wrap(async (req, res) => res.json({ own: await useAddress(req.user.id, req.body?.host) })));
}
