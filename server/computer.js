// Your operator's own computer (the folder computer/): a real browser on a screen of its own, in a box next to this app.
// This is your way in: the screen itself, taking over and giving back, and the one press you said OK to.
// The key to it is here and in that box. Your operator has another door, and that one can't say yes.
import http from 'node:http';
import { one } from './db.js';
import { loadUser } from './auth.js';
import { askOwner } from './oks.js';
import { howItEnded, plain } from './apps.js';

export const PRESS = 'COMPUTER_PRESS';
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const base = () => String(process.env.COMPUTER_URL || '').replace(/\/+$/, '');
const key = () => `Bearer ${process.env.COMPUTER_KEY}`;
export const computerOn = () => Boolean(process.env.COMPUTER_URL && process.env.COMPUTER_KEY);

async function call(what, body, ms = 20_000) {
  if (!computerOn()) throw bad('Your project has no computer yet.', 404);
  let r;
  try {
    r = await fetch(`${base()}/${what}`, { method: body ? 'POST' : 'GET', headers: { authorization: key(), 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  } catch (err) {
    throw bad('Its computer does not answer. If you just deployed, give it two minutes.', err.name === 'TimeoutError' ? 504 : 503);
  }
  const data = await r.json().catch(() => null);
  if (r.status === 401) throw bad('Your app has another key than the computer. COMPUTER_KEY has to be the same on both.', 503);
  if (!r.ok) throw bad(data?.error || 'Its computer could not do that.', 503);
  return data;
}

// ---------- what the page needs ----------
const shown = ({ ready, owner, tab }) => ({ on: true, ready, owner, tab }); // what is held comes to you as a question, not here
export const computerState = async () => (computerOn() ? shown(await call('state', null, 6000)) : { on: false });
export const control = async ({ owner, width, height }) => shown(await call('control', { owner: owner === true, width: Number(width) || undefined, height: Number(height) || undefined }));

/** The line to the screen. Only for you, signed in, and only from this app's own pages. */
export function screenLine(req, socket, head) {
  socket.on('error', () => {});
  const no = (status) => { if (!socket.destroyed) socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`); };
  if (req.url.split('?')[0] !== '/api/computer/screen' || !computerOn()) return no(404);
  let from = ''; try { from = new URL(req.headers.origin).host; } catch { /* no page of ours */ }
  if (!from || from !== (req.headers['x-forwarded-host'] || req.headers.host)) return no(403);
  return loadUser(req, null, (err) => {
    if (err || !req.user) return no(err ? 500 : 401);
    const headers = { connection: 'Upgrade', upgrade: 'websocket', authorization: key() };
    for (const k of ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']) if (req.headers[k]) headers[k] = req.headers[k];
    const ask = http.request(`${base()}/screen`, { headers });
    ask.on('response', (res) => { res.resume(); no(502); });
    ask.on('error', () => no(502));
    ask.on('upgrade', (res, far, first) => {
      const still = setInterval(() => { const again = { headers: req.headers }; loadUser(again, null, () => { if (!again.user) end(); }); }, 60_000); // you signed out somewhere: the screen goes too
      const end = () => { clearInterval(still); socket.destroy(); far.destroy(); };
      for (const s of [socket, far]) { s.setNoDelay(true); s.on('error', end); s.on('close', end); }
      const lines = []; for (let i = 0; i < res.rawHeaders.length; i += 2) lines.push(`${res.rawHeaders[i]}: ${res.rawHeaders[i + 1]}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (first.length) socket.write(first);
      if (head.length) far.write(head);
      socket.pipe(far); far.pipe(socket);
    });
    return ask.end();
  });
}

// ---------- the button that waits for you ----------
const does = (h) => (h.how === 'enter' ? `press Enter in “${h.name || 'a text box'}”` : h.name ? `press “${h.name}”` : 'send a form');
/** What you read before you say OK: what the page itself had in it at that moment, not your operator's description of it. */
const inWords = (h) => plain(`On ${h.site}: ${does(h)}\n\n${[h.page && `Page: ${h.page}`, h.url, ...h.lines].filter(Boolean).join('\n')}${h.text ? `\n\nOn the page:\n${h.text}` : ''}`);

/** Your operator did a step in its browser. Did that press something that waits for you? Then you get the question, in the chat it came from. */
export async function afterStep(userId, { session, conversation, ms, before }, { link }) {
  if (!computerOn()) return {};
  const { owner, held } = await call('state', null, 5000);
  if (owner) return { busy: true, note: 'The owner is using your computer right now, so you can’t. Say so in one line, and go on when they tell you that you have it back.' };
  if (before || !held || held.age > Number(ms || 0) + 3000) return {}; // an older one was asked about already
  const row = await askOwner(userId, { tool: PRESS, input: { id: held.id }, app: 'Its computer', title: `${does(held)} on ${held.site}`, summary: inWords(held), from: { session, conversation } });
  return { note: `HELD, not done: ${does(held)} on ${held.site}. It waits for the owner, who ${row.message_id ? 'sees it in this chat now' : `reads it here: ${link(row.id)}`}. Call computer_ok to hear how it ends. Don’t press it again and don’t try another way.` };
}
/** For your operator: how the last one ended. In a chat of this app it waits for you. */
export async function pressEnded(userId, line) {
  const row = await one(`SELECT id, message_id, conversation_id, state, note, result FROM app_requests WHERE user_id = $1 AND tool = $2 AND (state IN ('waiting', 'doing') OR (told_at IS NULL AND finished_at > now() - interval '1 day')) ORDER BY created_at DESC LIMIT 1`, [userId, PRESS]);
  return row ? howItEnded(userId, row, line) : { done: false, note: 'Nothing on your computer waits for the owner.' };
}
/** You said OK. Called by your own button and by nothing else. */
export async function pressIt({ id }) {
  const r = await call('press', { id });
  if (r.pressed) return { done: true, note: 'Pressed once, after the owner’s OK. Look at the page to see what came of it.' };
  return { done: false, error: r.changed ? 'Something in it changed after you read it, so it was not pressed. Ask for it again.' : r.busy ? 'You are using its computer yourself. Give it back first, then ask for this again.' : 'That page is not open any more, so nothing was pressed. Ask for it again.' };
}
/** You said no: the button is let go, unpressed. */
export async function letGo(userId, okId) {
  const r = await one(`SELECT input FROM app_requests WHERE id = $1 AND user_id = $2 AND tool = $3 AND state = 'waiting'`, [okId, userId, PRESS]);
  if (r) await call('drop', { id: r.input.id }).catch(() => {});
}
