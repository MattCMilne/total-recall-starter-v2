import express from 'express';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pool, migrate, one, many, q, audit, SCHEMA } from './db.js';
import { loadUser, requireUser, requireAgent, requireBuilder, sameOrigin, rateLimit, verifyPassword, hashPassword, startSession, endSession, endOtherSessions, ensureOwner, owner, findAccessToken, tooManyWrong, countWrong, knownDevice, rememberDevice, PASSWORD_MIN } from './auth.js';
import { getSettings, sanitizeSettings, saveSettings, chosenZone, zoneOf, BUILT_IN_PAGES } from './settings.js';
import { dayOf } from './day.js';
import { sendMessage, readChat, decideApproval, ownerSaidYes, stopReply, resumeOpenRuns, lastSaid } from './chat.js';
import { meet } from './meeting.js';
import { saveFile, sendFile, MAX_FILE } from './files.js';
import { listShelf, readItem, changeItem, shelveFiles, shelveLink } from './shelf.js';
import { SHARE, goShare, mountShares } from './share.js';
import { openProject, addTask, startScan, takeItems } from './projects.js';
import { saveLogo, removeLogo, savedLogo, logoIcon, MAX_LOGO, NO_LOGO } from './logo.js';
import { openLive, closeLive, publish, BUILD } from './live.js';
import { telnyxStatus, verifySignature, handleWebhook, sendText } from './telnyx.js';
import { appsOn, connectApps, signInApps, signedInApps, disconnectApps, listApps, lookAgain, forgetApp, startLink, runAppTool } from './apps.js';
import { browse, nameOf, logoOf } from './catalog.js';
import { decide, oneOk, waitingOks, settleOks } from './oks.js';
import { JOB_SITES, maySites, allowSites, jobSites, takeBack } from './jobsites.js';
import { searchLibrary, openSource, libraryStats } from './library/search.js';
import { saveNote, changeSource, removeSource, removeChatCopy } from './library/store.js';
import { listFacts, saveFact, removeFact } from './facts.js';
import { setAside } from './aside.js';
import { embedStatus, warmUp } from './library/embed.js';
import { startImport, importBatch, finishImport, listImports, readDocument, importOf } from './library/import.js';
import { listPeople, savePerson, archivePerson } from './people.js';
import { listTasks, saveTask } from './tasks.js';
import { listCards, removeCard } from './cards.js';
import { boardNumbers, boardApps } from './board.js';
import { handleMcp, handleApps } from './mcp.js';
import { mountOauth } from './oauth.js';
import { mountSetup, restart } from './setup.js';
import { mountBuilder } from './builder.js';
import { mountAudit } from './audit/index.js';
import { mountPractice } from './practice.js';
import { letterIcon } from './letters.js';
import { mountEmail, mountEmailSettings } from './email.js';
import { startJobs, stopJobs, agentClock } from './jobs.js';
import { throwAway } from './secondapp.js';
import { NEW_VERSION, goLive, goBack, listVersions, whenChanged } from './ownapp.js';
import { PRESS, computerState, control, afterStep, pressIt, letGo, screenLine } from './computer.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const SECURE = process.env.NODE_ENV === 'production';
const SECOND = process.env.SECOND_APP === 'yes'; // set by secondapp.js for the empty app an audit opens next door. Never set it yourself.
let startProblem = null;
app.set('trust proxy', 1);
app.disable('x-powered-by');
/** Not every browser counts the line to its computer's screen as "self", so it is named. */
const ownLine = (req) => { const host = String(req.headers['x-forwarded-host'] || req.headers.host || ''); return /^[\w.-]+(?::\d+)?$/.test(host) ? ` ${SECURE ? 'wss' : 'ws'}://${host}` : ''; };

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-DNS-Prefetch-Control', 'off'); // a link is looked up when you press it, not before
  if (SECURE) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'" + ownLine(req) + "; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  next();
});

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

// ---------- is the app up ----------
app.get('/healthz', wrap(async (_req, res) => {
  await q('SELECT 1');
  res.json({ ok: true });
}));

// ---------- messages from outside services. Each one proves who it is before anything is read. ----------
app.post('/webhooks/telnyx', express.text({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const ok = verifySignature(req.body, req.get('telnyx-signature-ed25519'), req.get('telnyx-timestamp'));
  if (!ok) return res.status(401).json({ error: 'bad signature' });
  try {
    const me = await owner();
    if (!me) return res.status(503).json({ error: 'no owner account yet' });
    const result = await handleWebhook(me.id, JSON.parse(req.body));
    res.json({ ok: true, result });
  } catch (err) {
    console.error('[telnyx] webhook error:', err.message);
    res.status(500).json({ error: 'could not save event' }); // Telnyx retries
  }
});
mountEmail(app);

// ---------- your agent's own door (private key, private network) ----------
const mcpJson = express.json({ limit: '4mb' });
async function mcpUser(req, res, next) {
  try {
    const token = (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const t = token.startsWith('tr_m_') ? await findAccessToken(token, 'mcp') : null;
    if (t?.user) { req.user = t.user; req.via = t.name; return next(); }
    if (token && !token.startsWith('tr_')) return requireAgent(req, res, () => { req.via = 'my agent'; next(); });
    const base = publicUrl(req);
    res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`);
    res.status(401).json({ error: 'Sign in first.' });
  } catch (err) { next(err); }
}
app.post('/mcp', mcpUser, mcpJson, wrap(handleMcp));
app.post('/mcp/apps', mcpUser, mcpJson, wrap((req, res) => handleApps(req, res, { base: publicUrl(req), link: (id) => `${publicUrl(req)}/ok/${id}` })));
app.get(['/mcp', '/mcp/apps'], (_req, res) => res.status(405).setHeader('Allow', 'POST').end());
app.delete(['/mcp', '/mcp/apps'], (_req, res) => res.status(405).setHeader('Allow', 'POST').end());

/** The address people use to open this app. */
export function publicUrl(req) {
  const set = process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '');
  return (set || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}
mountOauth(app, { publicUrl, wrap });
mountBuilder(app, { publicUrl, wrap, requireBuilder });

// ---------- the app's own API ----------
app.use('/api', (req, res, next) => (/^\/(import\/batch|library\/document|files|backup\/restore|agent\/restore|audit\/backup\/copy)/.test(req.path) ? next() : express.json({ limit: '512kb' })(req, res, next)));
app.use(loadUser);
app.use('/api', sameOrigin);
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

// ---------- auth ----------
app.get('/api/hello', wrap(async (_req, res) => {
  // What the sign-in page needs to know. Nothing private.
  const me = await owner();
  const s = me ? await getSettings(me.id) : null;
  res.json({ build: BUILD, problem: startProblem, appName: s?.brand.appName || 'Total Recall', accent: s?.brand.accent || '#1D9BF0', second: s?.brand.second || '', ground: s?.brand.ground || '', logoText: s?.brand.logoText || 'TR', logo: s?.brand.logo || '', logoWide: Boolean(s?.brand.logoWide), logoPlate: s?.brand.logoPlate || 'light' });
}));
app.post('/api/login', rateLimit({ windowMs: 60_000, max: 8 }), wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const user = await one('SELECT * FROM users WHERE lower(email) = lower($1)', [String(email || '')]);
  const device = knownDevice(req, user);
  if (tooManyWrong(device)) return res.status(429).json({ error: `Too many wrong passwords. ${device ? 'Wait' : 'Sign in on a phone or computer you used before, or wait'} fifteen minutes and try again.` });
  if (!user || !(await verifyPassword(String(password || ''), user.password_hash))) {
    countWrong(device);
    return res.status(401).json({ error: 'Email or password is wrong.' });
  }
  await startSession(res, user.id, SECURE);
  rememberDevice(req, res, user, SECURE);
  await audit(user.id, 'login');
  res.json({ ok: true });
}));

app.post('/api/logout', wrap(async (req, res) => {
  await endSession(req, res);
  res.json({ ok: true });
}));

app.post('/api/password', requireUser, rateLimit({ windowMs: 60_000, max: 5 }), wrap(async (req, res) => {
  const { current, next } = req.body || {};
  const user = await one('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await verifyPassword(String(current || ''), user.password_hash))) return res.status(400).json({ error: 'Current password is wrong.' });
  if (String(next || '').length < PASSWORD_MIN) return res.status(400).json({ error: `Use at least ${PASSWORD_MIN} characters.` });
  const hash = await hashPassword(next);
  await q('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, hash]);
  rememberDevice(req, res, { password_hash: hash }, SECURE);
  const others = await endOtherSessions(req, req.user.id);
  await audit(req.user.id, 'password.change');
  res.json({ ok: true, signedOut: others });
}));

// ---------- me + settings ----------
app.get('/api/me', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  res.json({ user: req.user, settings: await getSettings(req.user.id), zoneChosen: Boolean(await chosenZone(req.user.id)), builtIns: BUILT_IN_PAGES, build: BUILD });
}));

app.put('/api/settings', requireUser, wrap(async (req, res) => {
  const current = await getSettings(req.user.id);
  const next = sanitizeSettings(req.body || {}, current);
  // A stale settings form (including an older client) must never erase a page.
  const removed = current.customPages.filter((p) => !next.customPages.some((n) => n.key === p.key));
  if (removed.length && (removed.length !== 1 || req.body?.deleteArchivedPage !== removed[0].key ||
      !current.menu.some((m) => m.key === removed[0].key && m.hidden))) {
    return res.status(409).json({ error: 'Delete one page at a time from Archived in Settings.' });
  }
  await saveSettings(req.user.id, next);
  if (req.body?.brand?.timeZone) agentClock().catch((err) => console.error('[agent] clock:', err.message));
  res.json({ settings: next });
}));

// Your logo. Its colors become the app's colors right away; the page offers the old ones back.
app.put('/api/logo', requireUser, express.raw({ type: () => true, limit: MAX_LOGO }), wrap(async (req, res) => {
  const made = await saveLogo(req.user.id, Buffer.isBuffer(req.body) ? req.body : null); const s = await getSettings(req.user.id);
  Object.assign(s.brand, made, made.logoColors.length ? { accent: made.logoColors[0], second: made.logoColors[1] || '', ground: '' } : {});
  await saveSettings(req.user.id, s); res.json({ settings: s });
}));
app.delete('/api/logo', requireUser, wrap(async (req, res) => {
  await removeLogo(req.user.id); const s = await getSettings(req.user.id); Object.assign(s.brand, NO_LOGO);
  await saveSettings(req.user.id, s); res.json({ settings: s });
}));
// Open to everybody, because the page where you sign in shows it.
app.get('/logo', wrap(async (_req, res) => {
  const me = await owner(); const png = me && await savedLogo(me.id); if (!png) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=3600'); res.type('png').send(png);
}));

// ---------- projects ----------
app.get('/api/projects', requireUser, wrap(async (req, res) => {
  res.json(await many(
    `SELECT p.*, (SELECT count(*)::int FROM conversations c WHERE c.project_id = p.id AND c.archived_at IS NULL) AS chat_count,
       (SELECT count(*)::int FROM tasks t WHERE t.project_id = p.id AND t.status = 'open') AS open_count
     FROM projects p WHERE p.user_id = $1 AND (p.archived_at IS NOT NULL) = $2 ORDER BY p.updated_at DESC`, [req.user.id, Boolean(req.query.archived)]));
}));

app.post('/api/projects', requireUser, wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'Give the project a name.' });
  res.status(201).json(await one(
    `INSERT INTO projects (user_id, name, description, goal, instructions) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [req.user.id, name, ...['description', 'goal', 'instructions'].map((k) => String(req.body?.[k] || '').slice(0, 2000))]));
}));

app.patch('/api/projects/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 120) : null;
  if (name === '') return res.status(400).json({ error: 'Name cannot be empty.' });
  const row = await one(
    `UPDATE projects SET name = COALESCE($3, name), description = COALESCE($4, description), goal = COALESCE($5, goal), instructions = COALESCE($6, instructions),
       archived_at = CASE WHEN $7::boolean IS NULL THEN archived_at WHEN $7 THEN now() ELSE NULL END, updated_at = now()
     WHERE id = $1 AND user_id = $2 RETURNING *`,
    [req.params.id, req.user.id, name, ...['description', 'goal', 'instructions'].map((k) => (req.body?.[k] !== undefined ? String(req.body[k]).slice(0, 2000) : null)), typeof req.body?.archived === 'boolean' ? req.body.archived : null]);
  row ? res.json(row) : res.status(404).json({ error: 'Not found.' });
}));

app.get('/api/projects/:id', requireUser, wrap(async (req, res) => { const p = isUuid(req.params.id) && await openProject(req.user.id, req.params.id); p ? res.json(p) : res.status(404).json({ error: 'Not found.' }); }));
app.post('/api/projects/:id/tasks', requireUser, wrap(async (req, res) => { if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' }); const t = await addTask(req.user.id, req.params.id, req.body || {}); publish(req.user.id, { type: 'home' }); res.status(201).json(t); }));
app.post('/api/projects/:id/scan', requireUser, rateLimit({ windowMs: 60_000, max: 6 }), wrap(async (req, res) => (isUuid(req.params.id) ? res.status(202).json(await startScan(req.user.id, req.params.id)) : res.status(404).json({ error: 'Not found.' }))));
app.post('/api/projects/:id/scan/take', requireUser, wrap(async (req, res) => { if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' }); const r = await takeItems(req.user.id, req.params.id, req.body?.titles); publish(req.user.id, { type: 'home' }); res.json(r); }));

// Deleting a project keeps its chats. They just lose the project label.
app.delete('/api/projects/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const row = await one('DELETE FROM projects WHERE id = $1 AND user_id = $2 RETURNING id', [req.params.id, req.user.id]);
  row ? res.json({ ok: true }) : res.status(404).json({ error: 'Not found.' });
}));

// One compact record per answer, including work still in progress. No bodies or tool inputs.
app.get('/api/activity', requireUser, wrap(async (req, res) => {
  const rows = await many(
    `SELECT m.id, m.status, m.progress, m.steps, m.updated_at, c.id AS chat, c.title
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.user_id = $1 AND m.role = 'assistant'
      ORDER BY m.updated_at DESC LIMIT 10`, [req.user.id]);
  res.json(rows.map(({ steps, ...r }) => ({ ...r, said: lastSaid(steps) })));
}));

// ---------- conversations ----------
app.get('/api/conversations', requireUser, wrap(async (req, res) => {
  const archived = req.query.archived === '1';
  const project = isUuid(req.query.project) ? req.query.project : null;
  const search = String(req.query.q || '').trim().slice(0, 120);
  res.json(await many(
    `SELECT id, title, starred, project_id, unread_message_id IS NOT NULL AS unread, archived_at, created_at, updated_at FROM conversations
     WHERE user_id = $1 AND (archived_at IS NOT NULL) = $2 AND ($3::uuid IS NULL OR project_id = $3)
       AND ($4 = '' OR strpos(lower(title), lower($4)) > 0 OR id::text IN (
         SELECT s.external_id FROM sources s JOIN chunks k ON k.source_id = s.id
         WHERE s.user_id = $1 AND k.user_id = $1 AND s.kind = 'chat' AND s.deleted_at IS NULL
           AND k.search @@ plainto_tsquery('english', $4)))
     ORDER BY ${archived ? 'archived_at DESC' : 'starred DESC, updated_at DESC'} LIMIT 200`,
    [req.user.id, archived, project, search]));
}));

app.post('/api/meet', requireUser, rateLimit({ windowMs: 60_000, max: 6 }), wrap(async (req, res) => res.status(201).json(await meet(req.user))));
app.post('/api/conversations', requireUser, wrap(async (req, res) => {
  const project = isUuid(req.body?.projectId) ? req.body.projectId : null;
  if (project && !(await one('SELECT 1 FROM projects WHERE id = $1 AND user_id = $2', [project, req.user.id]))) {
    return res.status(404).json({ error: 'Project not found.' });
  }
  res.status(201).json(await one(
    `INSERT INTO conversations (user_id, project_id, hermes_session_id) VALUES ($1, $2, $3) RETURNING *`,
    [req.user.id, project, `tr-app-${crypto.randomUUID()}`]));
}));

app.get('/api/conversations/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const chat = await readChat(req.user, req.params.id);
  chat ? res.json(chat) : res.status(404).json({ error: 'Chat not found.' });
}));

app.post('/api/conversations/:id/read', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id) || !isUuid(req.body?.message)) return res.sendStatus(400);
  const read = await one(`UPDATE conversations SET unread_message_id = NULL
    WHERE id = $1 AND user_id = $2 AND unread_message_id = $3 RETURNING id`, [req.params.id, req.user.id, req.body.message]);
  if (read) publish(req.user.id, { type: 'read', chat: read.id });
  res.json({ read: !!read });
}));

// Star, rename, move to a project, archive, restore.
app.patch('/api/conversations/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const b = req.body || {};
  const conv = await one('SELECT * FROM conversations WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!conv) return res.status(404).json({ error: 'Chat not found.' });
  if (b.projectId && !(isUuid(b.projectId) && await one('SELECT 1 FROM projects WHERE id = $1 AND user_id = $2', [b.projectId, req.user.id]))) {
    return res.status(404).json({ error: 'Project not found.' });
  }
  const title = b.title !== undefined ? String(b.title).trim().slice(0, 120) : null;
  if (title === '') return res.status(400).json({ error: 'Name cannot be empty.' });
  const row = await one(
    `UPDATE conversations SET
       title = COALESCE($3, title),
       title_set_by_owner = title_set_by_owner OR $3 IS NOT NULL,
       starred = COALESCE($4, starred),
       project_id = CASE WHEN $5 THEN $6::uuid ELSE project_id END,
       archived_at = CASE WHEN $7::boolean IS NULL THEN archived_at WHEN $7 THEN now() ELSE NULL END
     WHERE id = $1 AND user_id = $2 RETURNING id, title, starred, project_id, (SELECT name FROM projects WHERE id = conversations.project_id) AS project_name, archived_at, updated_at`,
    [conv.id, req.user.id, title, typeof b.starred === 'boolean' ? b.starred : null,
      'projectId' in b, b.projectId || null, typeof b.archived === 'boolean' ? b.archived : null]);
  if (typeof b.archived === 'boolean') await audit(req.user.id, b.archived ? 'chat.archive' : 'chat.restore', conv.id);
  publish(req.user.id, { type: 'chat-changed', chat: row.id, conversation: row });
  res.json(row);
}));

// Delete forever. Only allowed from the archive, so a chat is always archived first.
app.delete('/api/conversations/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const row = await one(
    `DELETE FROM conversations WHERE id = $1 AND user_id = $2 AND archived_at IS NOT NULL RETURNING id`, [req.params.id, req.user.id]);
  if (!row) return res.status(409).json({ error: 'Archive the chat first. Delete lives in Archived chats.' });
  publish(req.user.id, { type: 'chat-changed', chat: row.id });
  await removeChatCopy(req.user.id, row.id);
  await audit(req.user.id, 'chat.delete', row.id);
  res.json({ ok: true });
}));

app.post('/api/conversations/:id/messages', requireUser, rateLimit({ windowMs: 60_000, max: 30 }), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const text = String(req.body?.text || '').trim();
  const fileIds = Array.isArray(req.body?.files) ? req.body.files.filter(isUuid) : [];
  if (!text && !fileIds.length) return res.status(400).json({ error: 'Write a message first.' });
  if (text.length > 100_000) return res.status(400).json({ error: 'That is very long. Send it as a file instead.' });
  const r = await sendMessage(req.user, req.params.id, { text, requestId: req.body?.requestId, fileIds });
  res.status(r.status).json(r.body);
}));
app.get('/api/live', requireUser, openLive);

app.post('/api/files', requireUser, express.raw({ type: () => true, limit: MAX_FILE + 1024 }), wrap(async (req, res) => {
  const name = decodeURIComponent(String(req.get('x-file-name') || 'file'));
  res.status(201).json(await saveFile(req.user.id, { name, mime: req.get('content-type'), buffer: Buffer.isBuffer(req.body) ? req.body : null }));
}));
app.get('/files/:id', requireUser, wrap(async (req, res) => (isUuid(req.params.id) ? sendFile(req, res) : res.status(404).end())));

mountShares(app, { publicUrl, wrap, requireUser, rateLimit, isUuid });

app.post('/api/messages/:id/stop', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const r = await stopReply(req.user, req.params.id);
  res.status(r.status).json(r.body);
}));

app.post('/api/approvals/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const r = await decideApproval(req.user, req.params.id, String(req.body?.choice || ''));
  res.status(r.status).json(r.body);
}));

app.get('/agent/yes/:id', requireAgent, wrap(async (req, res) => res.json({ yes: await ownerSaidYes(req.params.id) })));
// A job that runs alone asks here whether you said it may use a site. It gets a yes only when you did. Otherwise you get the question.
app.post('/agent/sites', requireAgent, express.json({ limit: '64kb' }), wrap(async (req, res) => res.json(await maySites(req.user.id, req.body || {}, { link: (id) => `${publicUrl(req)}/ok/${id}` }))));

// After every step in its browser your agent asks here whether something is held for you. It can't let go of it here.
app.post('/agent/computer', requireAgent, express.json({ limit: '64kb' }), wrap(async (req, res) => res.json(await afterStep(req.user.id, req.body || {}, { link: (id) => `${publicUrl(req)}/ok/${id}` }))));

// ---------- its computer ----------
app.get('/api/computer', requireUser, wrap(async (_req, res) => res.json(await computerState())));
app.post('/api/computer/control', requireUser, wrap(async (req, res) => res.json(await control(req.body || {}))));

// ---------- your OK for something in a connected app ----------
// Signed in, and from this app's own pages. There is no other way to say yes: no key, no link and no message can do it.
app.get('/api/ok/:id', requireUser, wrap(async (req, res) => { const row = isUuid(req.params.id) && await oneOk(req.user.id, req.params.id); row ? res.json(row) : res.status(404).json({ error: 'That request is gone.' }); }));
app.post('/api/ok/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id) || typeof req.body?.yes !== 'boolean') return res.status(400).json({ error: 'Say yes or no.' });
  if (!req.body.yes) await letGo(req.user.id, req.params.id);
  try { res.json(await decide(req.user, req.params.id, req.body.yes, (tool, input) => (tool === JOB_SITES ? allowSites(req.user.id, input) : tool === PRESS ? pressIt(input) : tool === NEW_VERSION ? goLive(req.user.id, input) : tool === SHARE ? goShare(req.user.id, input, publicUrl(req)) : runAppTool(req.user.id, tool, input)))); } catch (err) { if (!err.row) throw err; res.status(err.status).json({ error: err.message, ok: err.row }); }
}));

// ---------- versions of this app that your agent made ----------
app.get('/api/versions', requireUser, wrap(async (req, res) => res.json(await listVersions(req.user.id))));
app.post('/api/versions/back', requireUser, wrap(async (req, res) => res.json(await goBack(req.user.id, { all: req.body?.all === true }))));

// ---------- home ----------
app.get('/api/home', requireUser, wrap(async (req, res) => {
  const uid = req.user.id;
  const [board, cards, tasks, approvals, oks, stats, unread] = await Promise.all([
    boardNumbers(uid),
    listCards(uid),
    listTasks(uid, 'open'),
    many(`SELECT a.id, a.summary, a.choices, a.deadline_at, m.conversation_id AS chat, c.title FROM approvals a JOIN messages m ON m.id = a.message_id JOIN conversations c ON c.id = m.conversation_id
          WHERE c.user_id = $1 AND a.decision IS NULL AND m.status = 'waiting' ORDER BY a.created_at`, [uid]),
    waitingOks(uid),
    libraryStats(uid),
    one(`SELECT count(DISTINCT peer)::int AS n FROM sms_messages WHERE user_id = $1 AND direction = 'inbound' AND read_at IS NULL`, [uid]),
  ]);
  res.json({ board, cards: cards.map((c) => ({ key: c.key, ...c.data, receivedAt: c.received_at })), tasks, approvals, oks, library: stats, textsWaiting: unread.n });
}));
app.get('/api/home/apps', requireUser, wrap(async (req, res) => res.json(await boardApps(req.user.id))));
app.delete('/api/home/cards/:key', requireUser, wrap(async (req, res) => { await removeCard(req.user.id, req.params.key); res.json({ ok: true }); }));

app.get('/api/tasks', requireUser, wrap(async (req, res) => res.json(await listTasks(req.user.id, ['done', 'all'].includes(req.query.status) ? req.query.status : 'open'))));
app.post('/api/tasks', requireUser, wrap(async (req, res) => res.json(await saveTask(req.user.id, req.body || {}))));

// ---------- people ----------
app.get('/api/people', requireUser, wrap(async (req, res) => res.json(await listPeople(req.user.id))));
app.post('/api/people', requireUser, wrap(async (req, res) => res.json(await savePerson(req.user.id, req.body || {}))));
app.delete('/api/people/:id', requireUser, wrap(async (req, res) => { if (isUuid(req.params.id)) { await setAside(req.user.id, 'person', req.params.id); await archivePerson(req.user.id, req.params.id); } res.json({ ok: true }); }));

// ---------- texts ----------
app.get('/api/texts', requireUser, wrap(async (req, res) => {
  res.json({
    status: telnyxStatus(),
    threads: await many(
      `SELECT DISTINCT ON (peer) peer, body, direction, status, created_at,
         (SELECT count(*)::int FROM sms_messages u WHERE u.user_id = s.user_id AND u.peer = s.peer AND u.direction = 'inbound' AND u.read_at IS NULL) AS unread,
         EXISTS (SELECT 1 FROM sms_optouts o WHERE o.user_id = s.user_id AND o.peer = s.peer) AS opted_out
       FROM sms_messages s WHERE user_id = $1 ORDER BY peer, created_at DESC`, [req.user.id]),
  });
}));

app.get('/api/texts/:peer', requireUser, wrap(async (req, res) => {
  const peer = String(req.params.peer);
  const rows = await many(`SELECT id, direction, body, status, error, created_at FROM sms_messages WHERE user_id = $1 AND peer = $2 ORDER BY created_at`, [req.user.id, peer]);
  await q(`UPDATE sms_messages SET read_at = now() WHERE user_id = $1 AND peer = $2 AND direction = 'inbound' AND read_at IS NULL`, [req.user.id, peer]);
  const optedOut = Boolean(await one('SELECT 1 FROM sms_optouts WHERE user_id = $1 AND peer = $2', [req.user.id, peer]));
  res.json({ peer, messages: rows, optedOut, status: telnyxStatus() });
}));

app.post('/api/texts', requireUser, rateLimit({ windowMs: 60_000, max: 20 }), wrap(async (req, res) => {
  const r = await sendText(req.user.id, String(req.body?.to || ''), req.body?.text, req.body?.requestId);
  res.status(r.status).json(r.body);
}));

// ---------- the shelf: files and links ----------
app.get('/api/shelf', requireUser, wrap(async (req, res) => res.json(await listShelf(req.user.id, { group: String(req.query.group || ''), project: isUuid(req.query.project) ? req.query.project : null, find: req.query.q, from: req.query.from }))));
app.get('/api/shelf/:id', requireUser, wrap(async (req, res) => { const x = isUuid(req.params.id) && await readItem(req.user.id, req.params.id); x ? res.json(x) : res.status(404).json({ error: 'Not found.' }); }));
app.post('/api/shelf', requireUser, wrap(async (req, res) => {
  const { fileId, url, title, about, projectId } = req.body || {}; const project = isUuid(projectId) ? projectId : null;
  if (project && !(await one('SELECT 1 FROM projects WHERE id = $1 AND user_id = $2', [project, req.user.id]))) return res.status(404).json({ error: 'Project not found.' });
  const id = isUuid(fileId) ? (await shelveFiles(req.user.id, [fileId], { title, about, project }))[0] : url ? (await shelveLink(req.user.id, { url, title, about, project })).id : null;
  id ? res.status(201).json(await readItem(req.user.id, id)) : res.status(400).json({ error: 'Add a file or a link.' });
}));
app.patch('/api/shelf/:id', requireUser, wrap(async (req, res) => {
  const b = req.body || {}; if (!isUuid(req.params.id) || (b.projectId && !isUuid(b.projectId))) return res.status(404).json({ error: 'Not found.' });
  res.json(await changeItem(req.user.id, req.params.id, b));
}));

// ---------- library ----------
app.get('/api/library', requireUser, wrap(async (req, res) => {
  warmUp();
  const [stats, imports, meaning] = await Promise.all([libraryStats(req.user.id), listImports(req.user.id), embedStatus()]);
  res.json({ ...stats, imports, meaning });
}));
app.get('/api/library/recent', requireUser, wrap(async (req, res) => res.json(await many(
  `SELECT id, kind, title, project, occurred_at AS date, date_from AS "dateFrom", import_id IN (SELECT id FROM imports WHERE practice > 0) AS practice FROM sources WHERE user_id = $1 AND deleted_at IS NULL AND kind <> 'fact' AND ($2::text IS NULL AND kind <> 'chat' OR kind = $2) ORDER BY occurred_at DESC NULLS LAST LIMIT 50`,
  [req.user.id, req.query.kind || null]))));
app.get('/api/library/projects', requireUser, wrap(async (req, res) => res.json((await many(`SELECT project FROM sources WHERE user_id = $1 AND deleted_at IS NULL AND project <> '' GROUP BY project ORDER BY count(*) DESC LIMIT 200`, [req.user.id])).map((x) => x.project))));
app.get('/api/library/search', requireUser, rateLimit({ windowMs: 60_000, max: 60 }), wrap(async (req, res) => {
  const t0 = Date.now();
  const r = await searchLibrary(req.user.id, req.query.q, { limit: 20, kind: req.query.kind || null });
  res.json({ ...r, ms: Date.now() - t0 });
}));
app.get('/api/facts', requireUser, wrap(async (req, res) => res.json(await listFacts(req.user.id))));
app.post('/api/facts', requireUser, wrap(async (req, res) => res.status(201).json(await saveFact(req.user.id, req.body || {}))));
app.delete('/api/facts/:id', requireUser, wrap(async (req, res) => { if (isUuid(req.params.id)) { await setAside(req.user.id, 'fact', req.params.id); await removeFact(req.user.id, req.params.id); } res.json({ ok: true }); }));
app.get('/api/library/:id', requireUser, wrap(async (req, res) => {
  const s = isUuid(req.params.id) ? await openSource(req.user.id, req.params.id, { from: Number(req.query.from) || 0, size: 40000 }) : null;
  s ? res.json({ ...s, day: s.date ? dayOf(s.date, await zoneOf(req.user.id)) : null }) : res.status(404).json({ error: 'Not found.' });
}));
app.post('/api/library/note', requireUser, wrap(async (req, res) => {
  const { title, text } = req.body || {};
  if (!String(text || '').trim()) return res.status(400).json({ error: 'Write something first.' });
  res.status(201).json(await saveNote(req.user.id, { title: title || String(text).slice(0, 60), body: text }));
}));
app.patch('/api/library/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  const { title, date, project } = req.body || {};
  const out = await changeSource(req.user.id, req.params.id, { title, date, project });
  await audit(req.user.id, 'library.change', req.params.id);
  res.json({ ...out, day: out.date ? dayOf(out.date, await zoneOf(req.user.id)) : null });
}));
app.delete('/api/library/:id', requireUser, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Not found.' });
  await setAside(req.user.id, 'note', req.params.id);
  const ok = await removeSource(req.user.id, req.params.id);
  if (ok) await audit(req.user.id, 'library.remove', req.params.id);
  ok ? res.json({ ok: true }) : res.status(404).json({ error: 'Not found.' });
}));
app.post('/api/library/document', requireUser, express.raw({ type: () => true, limit: MAX_FILE + 1024 }), wrap(async (req, res) => {
  const name = decodeURIComponent(String(req.get('x-file-name') || 'document'));
  const importId = await importOf(req.user.id, req.get('x-import-id')); const mime = req.get('content-type') || '';
  const made = await readDocument(req.user.id, { name, mime, buffer: req.body, date: req.get('x-file-date'), importId });
  // The words are in the library. The real file goes on the shelf, so it can be opened, sent and worked on. Practice files don't.
  const practice = importId && await one('SELECT 1 FROM imports WHERE id = $1 AND practice > 0', [importId]);
  if (made.id && !practice && !(await one('SELECT 1 FROM shelf WHERE user_id = $1 AND source_id = $2', [req.user.id, made.id]))) {
    try { const f = await saveFile(req.user.id, { name, mime, buffer: req.body }); const p = req.get('x-project-id'); const project = isUuid(p) && (await one('SELECT id FROM projects WHERE id = $1 AND user_id = $2', [p, req.user.id]))?.id; await shelveFiles(req.user.id, [f.id], { source: made.id, project: project || null }); } catch (err) { console.error('[shelf] original not kept:', err.message); }
  }
  res.status(201).json(made);
}));
app.post('/api/import/start', requireUser, wrap(async (req, res) => res.json(await startImport(req.user.id, req.body || {}))));
app.post('/api/import/batch', requireUser, express.json({ limit: '24mb' }), wrap(async (req, res) => res.json(await importBatch(req.user.id, req.body || {}))));
app.post('/api/import/finish', requireUser, wrap(async (req, res) => { const r = await finishImport(req.user.id, req.body || {}); publish(req.user.id, { type: 'home' }); res.json(r); }));

// ---------- connections ----------
app.delete('/api/access/:id', requireUser, wrap(async (req, res) => {
  if (isUuid(req.params.id)) {
    const t = await one('UPDATE access_tokens SET revoked_at = now() WHERE id = $1 AND user_id = $2 RETURNING client_id, name', [req.params.id, req.user.id]);
    if (t?.client_id) await q('UPDATE access_tokens SET revoked_at = now() WHERE client_id = $1 AND user_id = $2 AND revoked_at IS NULL', [t.client_id, req.user.id]);
    if (t) await audit(req.user.id, 'access.revoke', t.name);
  }
  res.json({ ok: true });
}));
app.get('/api/connections', requireUser, wrap(async (req, res) => {
  const on = await appsOn(req.user.id);
  let list = [];
  let problem = null;
  if (req.query.fresh) lookAgain(req.user.id);
  if (on) { try { list = (await listApps(req.user.id)).map((a) => ({ ...a, name: nameOf(a.app) })); } catch (err) { problem = err.message; } }
  const tokens = await many(`SELECT id, kind, name, created_at, last_used_at, expires_at FROM access_tokens WHERE user_id = $1 AND kind IN ('mcp','builder','progress') AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()) ORDER BY created_at DESC`, [req.user.id]);
  res.json({ telnyx: telnyxStatus(), apps: { on, list, problem }, tokens, jobSites: await jobSites(req.user.id), mcpUrl: `${publicUrl(req)}/mcp` });
}));
app.delete('/api/job-sites/:job', requireUser, wrap(async (req, res) => { await takeBack(req.user.id, String(req.params.job)); res.json({ ok: true }); }));
const few = rateLimit({ windowMs: 60_000, max: 15 });
app.post('/api/apps', requireUser, few, wrap(async (req, res) => {
  await connectApps(req.user.id, req.body?.key);
  const r = await restart(req.user.id).catch(() => ({ ok: false })); // so your agent sees its new tools
  res.json({ ok: true, ready: r.ok });
}));
app.get('/api/apps/catalog', requireUser, (req, res) => res.json(browse({ q: req.query.q, from: req.query.from })));
app.get('/api/apps/logo/:app', requireUser, wrap(async (req, res) => {
  const logo = await logoOf(String(req.params.app)); if (!logo) return res.status(404).end();
  res.setHeader('Content-Type', logo.type); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox"); // a drawing, never a page
  res.setHeader('Cache-Control', 'private, max-age=604800'); res.end(logo.data);
}));
app.post('/api/apps/sign-in', requireUser, few, wrap(async (req, res) => res.json(await signInApps(req.user.id, `${publicUrl(req)}/api/apps/signed-in`))));
// Composio sends you back here. Only the sign-in you started yourself, in this browser, counts.
app.get('/api/apps/signed-in', wrap(async (req, res) => {
  if (!req.user) return res.redirect('/connections?composio=no');
  try { await signedInApps(req.user.id, req.query); } catch (err) { console.warn('[apps] sign-in:', err.message); return res.redirect('/connections?composio=no'); }
  restart(req.user.id).catch(() => {}); // so your agent sees its new tools. You don't have to wait for it
  res.redirect('/connections?composio=yes');
}));
app.delete('/api/apps', requireUser, few, wrap(async (req, res) => { await disconnectApps(req.user.id); await restart(req.user.id).catch(() => {}); res.json({ ok: true }); }));
app.delete('/api/apps/seen/:app', requireUser, few, wrap(async (req, res) => { await forgetApp(req.user.id, req.params.app); res.json({ ok: true }); }));
app.post('/api/apps/link', requireUser, few, wrap(async (req, res) => res.json(await startLink(req.user.id, req.body?.app, `${publicUrl(req)}/connections?linked=1`))));

mountSetup(app, { wrap, requireUser });
mountPractice(app, { wrap, requireUser });
mountAudit(app, { wrap, requireUser, publicUrl });
mountEmailSettings(app, { publicUrl, wrap });

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------- the web app ----------
const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const page = readFileSync(`${publicDir}/index.html`, 'utf8').replaceAll('__BUILD__', createHash('sha1').update(BUILD).digest('hex').slice(0, 10));
// The icon on your phone's home screen: your letters, in your color. A letter it can't draw, and it is the ring of your agent.
const icon = ({ accent, logoText }) => letterIcon(logoText, accent) || `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0a0a0b"/><circle cx="256" cy="256" r="132" fill="none" stroke="${accent}" stroke-width="46"/><circle cx="256" cy="256" r="42" fill="${accent}"/></svg>`;
const icons = new Map();
const look = async () => { const me = await owner(); return me ? (await getSettings(me.id)).brand : { appName: 'Total Recall', logoText: 'TR', accent: '#1D9BF0' }; };
const drawIcon = async (brand) => { const me = brand.logo && await owner(); const png = me && await savedLogo(me.id); return png ? logoIcon(png, brand.logoPlate) : icon(brand); };
app.get('/icon.svg', wrap(async (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.type('image/svg+xml').send(await drawIcon(await look())); }));
app.get(/^\/icon-(180|512)\.png$/, wrap(async (req, res) => {
  const brand = await look(); const size = Number(req.params[0]); const key = `${brand.accent}-${brand.logoText}-${brand.logo || ''}-${size}`;
  if (!icons.has(key)) { const sharp = (await import('sharp')).default; if (icons.size > 40) icons.clear(); icons.set(key, await sharp(Buffer.from(await drawIcon(brand))).resize(size, size).png().toBuffer()); }
  res.setHeader('Cache-Control', 'no-cache'); res.type('png').send(icons.get(key));
}));
app.get('/manifest.webmanifest', wrap(async (_req, res) => {
  const b = await look(); res.setHeader('Cache-Control', 'no-cache');
  res.type('application/manifest+json').send(JSON.stringify({ name: b.appName, short_name: b.appName.slice(0, 14), start_url: '/', scope: '/', display: 'standalone', background_color: '#0a0a0b', theme_color: '#0a0a0b', icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: '/icon-180.png', sizes: '180x180', type: 'image/png' }] }));
}));
app.use('/vendor/zip', express.static(fileURLToPath(new URL('../node_modules/@zip.js/zip.js/', import.meta.url)), { maxAge: '1h' }));
app.use('/vendor/novnc', express.static(fileURLToPath(new URL('../node_modules/@novnc/novnc/', import.meta.url)), { maxAge: '1h' }));
// "no-cache" means: always ask if there is a newer one. A phone never keeps running last week's app.
app.use(express.static(publicDir, { index: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.get(/^\/(?!api\/|webhooks\/|builder\/|mcp|files\/|vendor\/|\.well-known\/).*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.type('html').send(page); });

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That is too big.' });
  if (err.status && err.status < 600 && err.message) return res.status(err.status).json({ error: err.message });
  if (err.code === '53100') return res.status(507).json({ error: 'Your library’s disk is full, so nothing can be saved right now. On Railway, click Database, then its disk (volume), and make it bigger.' });
  console.error('[app] error:', err.stack || err.message);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

// A second app may only ever touch tables of its own. Some databases don't pass on which ones are meant: then it stops here.
if (SECOND && (await one('SELECT current_schema() AS mine')).mine !== SCHEMA) { console.error('This database can’t keep a second app apart from the first.'); process.exit(1); }
await migrate();
startProblem = await ensureOwner();
if (startProblem) console.warn('[app]', startProblem);
await settleOks();
await resumeOpenRuns();
if (!SECOND) { startJobs(); throwAway().catch((err) => console.error('[second app]', err.message)); } // one that a restart left behind
// No host named on purpose: it then answers on IPv4 and IPv6, and Railway uses both. A second app answers this computer only.
const server = app.listen({ port: PORT, ...(SECOND ? { host: '127.0.0.1' } : {}) }, () => { console.log(`Total Recall is running on port ${server.address().port}`); if (SECOND) process.send?.({ port: server.address().port }); });
server.on('upgrade', screenLine);
let closing = false;
const shutdown = (code = 0) => {
  if (closing) return;
  closing = true;
  stopJobs(); closeLive();
  server.close(() => pool.end().finally(() => process.exit(code)));
  setTimeout(() => process.exit(code), 8000).unref();
};
process.on('SIGTERM', () => shutdown());
process.on('SIGINT', () => shutdown());
whenChanged(() => shutdown(75)); // start.js reads this as: come back in the other version
if (SECOND || process.env.STARTED_BY === 'start') process.on('disconnect', () => process.exit(0)); // whatever started this one is gone, so nobody needs it any more
