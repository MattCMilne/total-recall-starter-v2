// Your agent's own email address, through your free AgentMail account.
// You write to it, it answers in the same thread, and the conversation shows up in the app as a chat.
// It only acts on mail that really comes from you. Everyone else's mail is listed, never obeyed.
// Docs: https://docs.agentmail.to/webhook-verification  https://docs.agentmail.to/api-reference/inboxes/messages/reply
import crypto from 'node:crypto';
import express from 'express';
import { one, q, getKv, setKv, audit } from './db.js';
import { owner, requireUser, rateLimit } from './auth.js';
import { readLocked, saveLocked } from './secrets.js';
import { getSettings } from './settings.js';
import { sendMessage, onReply } from './chat.js';
import { saveFile, MAX_FILE } from './files.js';
import { publish } from './live.js';
import { saveAudit } from './audit/store.js';
import { renderMarkdown } from '../public/markdown.js';

const API = () => (process.env.AGENTMAIL_API_URL || 'https://api.agentmail.to/v0').replace(/\/+$/, '');
const EVENTS = ['message.received', 'message.received.unauthenticated'];
const addressOf = (v) => (String(v || '').match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] || String(v || '').match(/[^\s<>,;"]+@[^\s<>,;"]+/)?.[0] || '').toLowerCase();

async function call(key, method, path, body, { raw = false } = {}) {
  let res;
  try {
    res = await fetch(API() + path, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  } catch { throw Object.assign(new Error('AgentMail could not be reached.'), { unknown: true, status: 502 }); }
  if (raw && res.ok) return res;
  const json = await res.json().catch(() => ({}));
  // A no with a reason is about the request. Only a no without one is about the key.
  const code = json?.code || null; const said = String(json?.message || json?.error || `AgentMail answered HTTP ${res.status}.`);
  if (!res.ok && code) console.error('[email] AgentMail said no:', method, path.split('/').at(-1).replace(/.*(@|%40).*/, 'inbox'), code, /'([a-z_]+)' permission/.exec(json?.fix || '')?.[1] || ''); // which step and which permission, never the key
  if (!res.ok) throw Object.assign(new Error((!code || code === 'api_key_expired') && (res.status === 401 || res.status === 403) ? 'AgentMail does not know that key. Copy the whole key again, or make a new one there and paste that.'
    : code === 'missing_permission' || code === 'forbidden' ? 'That key works, but it is not allowed to do this. In AgentMail, open API Keys, make a new one without limits and paste that.'
      : code === 'limit_exceeded' ? `AgentMail says: ${said}. Delete an inbox you do not use there, or paste a key that belongs to the one you want.` : said.slice(0, 300)), { code, status: res.status < 500 ? 400 : 502 });
  return json;
}

export async function emailStatus(userId) {
  const c = await getKv(userId, 'email');
  return c ? { on: true, address: c.address, from: c.from || [], problem: c.problem || null, others: (await getKv(userId, 'email_others')) || [] } : { on: false };
}
const note = async (userId, problem) => { const c = await getKv(userId, 'email'); if (c && c.problem !== problem) await setKv(userId, 'email', { ...c, problem }); };

/** Checks that a message really came from AgentMail and is not an old one sent again. */
export function goodSignature(secret, headers, raw) {
  const id = headers['svix-id']; const at = headers['svix-timestamp'];
  if (!secret || !id || !at || Math.abs(Date.now() / 1000 - Number(at)) > 300) return false;
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  const want = crypto.createHmac('sha256', key).update(`${id}.${at}.${raw}`).digest();
  return String(headers['svix-signature'] || '').split(' ').some((s) => {
    const [v, sig] = s.split(',');
    const got = Buffer.from(sig || '', 'base64');
    return v === 'v1' && got.length === want.length && crypto.timingSafeEqual(got, want);
  });
}

/** Anyone can type your address in the "from" line. This asks whether the mail server agrees. */
export function reallyFrom(message, allowed) {
  const from = addressOf(message.from);
  if (!allowed.includes(from)) return { ok: false, from, why: 'not on the list' };
  const a = message.authentication_results || {};
  const domain = from.split('@')[1];
  const same = (d) => { const x = String(d || '').toLowerCase(); return x === domain || x.endsWith(`.${domain}`) || domain.endsWith(`.${x}`); };
  const good = a.dmarc === 'pass' || (a.dkim === 'pass' && same(a.dkim_domain)) || (a.spf === 'pass' && same(a.spf_domain));
  return good ? { ok: true, from } : { ok: false, from, why: 'the sender could not be verified' };
}

async function handleMail(user, c, event) {
  const m = event.message;
  if (!m?.message_id || !EVENTS.includes(event.event_type)) return 'ignored';
  if (addressOf(m.from) === c.address.toLowerCase()) return 'ignored';
  const fresh = await one(`INSERT INTO webhook_events (provider, event_id) VALUES ('agentmail', $1) ON CONFLICT DO NOTHING RETURNING event_id`, [String(event.event_id || m.message_id).slice(0, 300)]);
  if (!fresh) return 'duplicate';
  const who = reallyFrom(m, c.from || []);
  if (!who.ok) {
    const others = (await getKv(user.id, 'email_others')) || [];
    await setKv(user.id, 'email_others', [{ from: String(m.from || '').slice(0, 200), subject: String(m.subject || '').slice(0, 200), at: new Date().toISOString(), why: who.why }, ...others].slice(0, 20));
    if (who.why !== 'not on the list') await note(user.id, `An email that said it was from ${who.from} could not be verified, so it was ignored.`);
    return 'listed';
  }
  let text = m.extracted_text || m.text;
  if (!text && m.body_url) text = (await call(c.key, 'GET', `/inboxes/${encodeURIComponent(m.inbox_id)}/messages/${encodeURIComponent(m.message_id)}`).catch(() => ({}))).text;
  const files = [];
  for (const a of (m.attachments || []).filter((x) => x.content_disposition !== 'inline' && x.size <= MAX_FILE).slice(0, 8)) {
    try {
      let res = await call(c.key, 'GET', `/inboxes/${encodeURIComponent(m.inbox_id)}/messages/${encodeURIComponent(m.message_id)}/attachments/${encodeURIComponent(a.attachment_id)}`, undefined, { raw: true });
      if (/json/.test(res.headers.get('content-type') || '') && !/json/.test(a.content_type || '')) res = await fetch((await res.json()).download_url, { signal: AbortSignal.timeout(60000) });
      files.push((await saveFile(user.id, { name: a.filename || 'attachment', mime: a.content_type, buffer: Buffer.from(await res.arrayBuffer()) })).id);
    } catch (err) { text = `${text || ''}\n\n(The attachment ${a.filename || ''} could not be opened: ${err.message})`; }
  }
  const subject = String(m.subject || '').replace(/^\s*((re|fwd?|aw|wg)\s*:\s*)+/i, '').trim().slice(0, 100) || 'Email';
  let conv = await one('SELECT id FROM conversations WHERE user_id = $1 AND hermes_session_id = $2 AND archived_at IS NULL', [user.id, `tr-mail-${m.thread_id}`]);
  conv ||= await one(`INSERT INTO conversations (user_id, title, title_set_by_owner, hermes_session_id) VALUES ($1, $2, true, $3) RETURNING id`, [user.id, `Email: ${subject}`, `tr-mail-${m.thread_id}`]);
  const r = await sendMessage(user, conv.id, {
    text: `${text || '(no text)'}`.trim(), fileIds: files, requestId: `mail-${crypto.createHash('sha256').update(m.message_id).digest('hex').slice(0, 32)}`,
    source: `email:${m.message_id}`, context: `This came by email, subject "${subject}". Your answer goes back as an email in the same thread, so write it as one.`,
  });
  if (r.status >= 400) { await q(`DELETE FROM webhook_events WHERE provider = 'agentmail' AND event_id = $1`, [String(event.event_id || m.message_id).slice(0, 300)]); throw new Error(r.body?.error || 'not delivered to the agent'); }
  return 'sent to the agent';
}

/** Your answer as an email. A picture of yours needs your login, so there it is a link too. */
export const htmlOf = (md, base) => `<div style="font:15px/1.55 -apple-system,'Segoe UI',Roboto,sans-serif">${renderMarkdown(md).replace(/<img src="(\/files\/[^"]*)" alt="([^"]*)"[^>]*>/g, (_, src, alt) => `<a href="${src}">${alt || 'Picture'}</a>`).replace(/href="\/files\//g, `href="${base}/files/`)}</div>`;

/** When your agent finishes an answer to an email, the answer goes back by email. Once, never twice. */
onReply(async ({ userId, message, kind, approvalText }) => {
  const id = /^email:(.+)$/.exec(message.source || '')?.[1];
  if (!id) return;
  const c = await readLocked(userId, 'email');
  if (!c?.key) return;
  const base = appUrl();
  if (kind === 'approval') {
    const s = await getSettings(userId);
    await call(c.key, 'POST', `/inboxes/${encodeURIComponent(c.inbox)}/messages/${encodeURIComponent(id)}/reply`, { text: `I need your OK first:\n\n${approvalText}\n\nOpen ${s.brand.appName} and tap OK or No: ${base}/chat/${message.conversation_id}` }).catch((err) => note(userId, err.message));
    return;
  }
  const mine = await one(`UPDATE messages SET source = $2 WHERE id = $1 AND source = $3 RETURNING id`, [message.id, `email-sent:${id}`, `email:${id}`]);
  if (!mine) return;
  const text = message.status === 'done' ? message.content : `I could not finish this one. ${message.error || ''}`.trim();
  for (let i = 0; i < 3; i++) {
    try {
      await call(c.key, 'POST', `/inboxes/${encodeURIComponent(c.inbox)}/messages/${encodeURIComponent(id)}/reply`, { text: text.replace(/\*\*|__|^#+\s*/gm, ''), html: htmlOf(text, base) });
      await note(userId, null);
      return;
    } catch (err) {
      if (err.unknown || i === 2) { await note(userId, `The last answer may not have gone out by email: ${err.message} It is in the app.`); return; }
      await new Promise((r) => setTimeout(r, 4000 * (i + 1)));
    }
  }
});

const appUrl = () => (process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '')).replace(/\/+$/, '');

/** Incoming mail. Mounted before anything reads the body, because the signature covers the exact bytes. */
export function mountEmail(app) {
  app.post('/webhooks/email', express.text({ type: '*/*', limit: '5mb' }), async (req, res) => {
    try {
      const me = await owner();
      const c = me && await readLocked(me.id, 'email');
      if (!c?.secret || !goodSignature(c.secret, req.headers, req.body)) return res.status(401).json({ error: 'bad signature' });
      const event = JSON.parse(req.body);
      res.json({ ok: true, result: await handleMail(me, c, event) });
    } catch (err) {
      console.error('[email]', err.message);
      res.status(500).json({ error: 'try again' }); // AgentMail sends it again
    }
  });
}

/** Switching it on and off, from the app. */
export function mountEmailSettings(app, { publicUrl, wrap }) {
  app.get('/api/email', requireUser, wrap(async (req, res) => res.json(await emailStatus(req.user.id))));
  app.post('/api/email', requireUser, rateLimit({ windowMs: 60_000, max: 20 }), wrap(async (req, res) => {
    // AgentMail's copy button can give the whole line, AGENTMAIL_API_KEY=am_..., so only the key is taken from it.
    const pasted = String(req.body?.key || '').trim(); const key = pasted.match(/\bam_[A-Za-z0-9_-]+/)?.[0] || pasted;
    if (key.length < 12) return res.status(400).json({ error: 'Paste your AgentMail key.' });
    const url = publicUrl(req);
    if (!/^https:/.test(url) && !process.env.AGENTMAIL_API_URL) return res.status(409).json({ error: 'Email needs the app to be on its public https address.' });
    const s = await getSettings(req.user.id);
    const wish = String(req.body?.name || s.brand.agentName).toLowerCase().replace(/[^a-z0-9.-]+/g, '').slice(0, 30);
    const tag = crypto.createHash('sha256').update(url).digest('hex').slice(0, 10);
    // The key AgentMail shows a new account belongs to one inbox. It can't make another, so that inbox is the address.
    const me = await call(key, 'GET', '/auth/me'); const mine = me.scope_type === 'inbox' ? me.inbox_id || me.scope_id : null;
    const make = (username) => call(key, 'POST', '/inboxes', { username, display_name: s.brand.agentName, client_id: `total-recall-${tag}-${username || 'any'}` });
    // Addresses this account already has are shown first, so nobody ends up with a second one by accident.
    const pick = addressOf(req.body?.inbox);
    if (!mine && !pick && req.body?.fresh !== true) {
      const have = ((await call(key, 'GET', '/inboxes?limit=50')).inboxes || []).map((x) => addressOf(x.email || x.inbox_id)).filter(Boolean);
      if (have.length) return res.json({ on: false, have });
    }
    const inbox = mine || pick ? await call(key, 'GET', `/inboxes/${encodeURIComponent(mine || pick)}`) : await make(wish || undefined).catch((err) => {
      if (wish && err.code === 'already_exists') return call(key, 'GET', `/inboxes/${encodeURIComponent(`${wish}@agentmail.to`)}`); // yours already
      if (wish && err.code === 'resource_taken') return make(`${wish}-${tag.slice(0, 4)}`); // somebody else's
      throw err;
    });
    const inboxId = inbox.inbox_id; const hooks = mine ? `/inboxes/${encodeURIComponent(inboxId)}/webhooks` : '/webhooks';
    const hookTag = crypto.createHash('sha256').update(`${url} ${inboxId}`).digest('hex').slice(0, 10);
    const hook = await call(key, 'POST', hooks, { url: `${url}/webhooks/email`, event_types: EVENTS, ...(mine ? {} : { inbox_ids: [inboxId] }), client_id: `total-recall-${hookTag}` });
    const secret = hook.secret || (await call(key, 'GET', `${hooks}/${encodeURIComponent(hook.webhook_id)}`)).secret;
    const from = [...new Set([req.user.email, ...(Array.isArray(req.body?.from) ? req.body.from : [])].map(addressOf).filter(Boolean))].slice(0, 5);
    await saveLocked(req.user.id, 'email', { key, secret, inbox: inboxId, address: addressOf(inbox.email || inboxId), hook: hook.webhook_id, hooks, from }, ['key', 'secret']);
    await audit(req.user.id, 'email.on', inboxId);
    res.json(await emailStatus(req.user.id));
  }));
  app.patch('/api/email', requireUser, wrap(async (req, res) => {
    const c = await getKv(req.user.id, 'email');
    if (!c) return res.status(404).json({ error: 'Email is not set up.' });
    const from = [...new Set((Array.isArray(req.body?.from) ? req.body.from : []).map(addressOf).filter(Boolean))].slice(0, 5);
    if (!from.length) return res.status(400).json({ error: 'Keep at least one address of your own.' });
    await setKv(req.user.id, 'email', { ...c, from, problem: null });
    publish(req.user.id, { type: 'home' });
    res.json(await emailStatus(req.user.id));
  }));
  app.delete('/api/email', requireUser, wrap(async (req, res) => {
    const c = await readLocked(req.user.id, 'email');
    if (c?.key && c.hook) await call(c.key, 'DELETE', `${c.hooks || '/webhooks'}/${encodeURIComponent(c.hook)}`).catch(() => {});
    await q(`DELETE FROM kv WHERE user_id = $1 AND key IN ('email', 'email_others')`, [req.user.id]);
    await saveAudit(req.user.id, 'email', null);
    await audit(req.user.id, 'email.off');
    res.json({ on: false });
  }));
}
