// The gate of your operator's computer. It has two doors, and both open only inside your own project:
//   9223  your operator drives the browser through this one. It is shut while you are in control yourself.
//   6080  your app, with a key that your operator doesn't have: the screen, who is in control, and the press you said OK to.
// It also puts press.js in every page. As long as that isn't in place, the first door stays shut.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';

const { COMPUTER_KEY = '', CHROME_PORT = '9222', SCREEN_PORT = '6081', OPERATOR_DOOR = '9223', APP_DOOR = '6080', OWNER_FILE = '' } = process.env;
const CHROME = `127.0.0.1:${CHROME_PORT}`;
const ROOM = 'computer';
const INSIDE = crypto.randomUUID();
const PRESS = readFileSync(new URL('press.js', import.meta.url), 'utf8').replace('__KEY__', INSIDE);
const ask = (what, ...rest) => `computer(${[INSIDE, what, ...rest].map((x) => JSON.stringify(x)).join(', ')})`;
// A script can send a form without pressing anything, and then the browser tells nobody. With this it says so first.
const SUBMIT = `(() => { const real = HTMLFormElement.prototype.submit; HTMLFormElement.prototype.submit = function submit() { if (this.dispatchEvent(new CustomEvent('computer:submit', { bubbles: true, composed: true, cancelable: true }))) real.call(this); }; })()`;
const OWN_SHAPE = { width: 1440, height: 900 };
const AWAY = 10 * 60_000; // you took over and went away: after ten minutes your operator gets its computer back
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let browser = null; // the line to the browser. null: it is starting, or starting again
let seen = ''; // the browser we had a line to. Every one that starts has another address
let owner = false; // you are in control
let left = 0; // when your last screen closed
const rooms = new Map(); // every page and frame with press.js in it
const waiting = new Map(); // presses that wait for your OK
const operatorLines = new Set();
const screens = new Set();
const cut = (lines) => { for (const end of [...lines]) end(); };

// ---------- the browser ----------
async function run({ session, context }, expression) {
  if (!browser) throw new Error('The browser is starting.');
  const r = await browser('Runtime.evaluate', { expression, contextId: context, returnByValue: true, userGesture: true }, session);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}

/** A page that is gone takes its questions along. */
const forget = (gone) => {
  for (const key of [...rooms.keys()]) if (gone(key)) rooms.delete(key);
  for (const [id, w] of waiting) if (gone(w.key)) waiting.delete(id);
};

/** press.js says something: it is in place in a new page, or it kept hold of a button. */
function heard(session, context, what) {
  const key = `${session}/${context}`;
  if (what.here) {
    rooms.set(key, { session, context });
    if (browser) run({ session, context }, ask('open', owner)).catch(() => rooms.delete(key));
    return;
  }
  const { held: n, ...shown } = what;
  const known = [...waiting.values()].find((w) => w.key === key && w.n === n);
  if (known) { known.at = Date.now(); return; }
  const id = crypto.randomUUID();
  waiting.set(id, { id, key, n, room: { session, context }, shown, at: Date.now() });
  while (waiting.size > 20) waiting.delete(waiting.keys().next().value);
}

/** Stays on the line until the browser closes. */
async function watch() {
  const about = await fetch(`http://${CHROME}/json/version`, { signal: AbortSignal.timeout(3000) });
  const url = (await about.json()).webSocketDebuggerUrl;
  // The line broke, but the browser is still there. Its pages listen to a line that is gone, so both start again (see start).
  if (url === seen) { console.log('[computer] lost the line to the browser'); process.exit(1); }
  const line = new WebSocket(url);
  const asked = new Map(); const moving = []; let n = 0;
  const closed = new Promise((done) => { line.addEventListener('close', done); });
  await new Promise((ok, no) => { line.addEventListener('open', ok); line.addEventListener('error', () => no(new Error('not yet'))); });
  seen = url;
  const call = (method, params = {}, sessionId) => new Promise((ok, no) => {
    const id = ++n;
    asked.set(id, { ok, no, timer: setTimeout(() => { asked.delete(id); no(new Error(`${method} got no answer`)); }, 15_000) });
    line.send(JSON.stringify({ id, method, params, sessionId }));
  });
  // The tab your operator works in is the one you see. Not while you are in control: then you choose.
  const tabs = new Set();
  const front = (session, url) => { if (!owner && tabs.has(session) && /^(?:https?:|about:blank)/.test(url)) call('Page.bringToFront', {}, session).catch(() => {}); };
  // A new page waits until press.js is in it. Only then it starts to load.
  const moveIn = (session) => {
    const steps = [
      call('Runtime.enable', {}, session), // without it the browser never passes on what press.js says
      call('Runtime.addBinding', { name: 'computerTell', executionContextName: ROOM }, session), call('Page.enable', {}, session),
      call('Page.addScriptToEvaluateOnNewDocument', { source: PRESS, worldName: ROOM, runImmediately: true }, session),
      call('Page.addScriptToEvaluateOnNewDocument', { source: SUBMIT, runImmediately: true }, session),
      call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }] }, session),
      call('Emulation.setFocusEmulationEnabled', { enabled: true }, session), // a tab behind another one doesn't hear clicks without this
      call('Runtime.runIfWaitingForDebugger', {}, session),
    ];
    const done = Promise.allSettled(steps); // it can be gone again before this is done
    if (!browser) moving.push(done);
  };
  line.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const a = asked.get(m.id); if (!a) return;
      asked.delete(m.id); clearTimeout(a.timer);
      if (m.error) a.no(new Error(m.error.message)); else a.ok(m.result);
    } else if (m.method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = m.params;
      if (targetInfo.type === 'page') tabs.add(sessionId);
      moveIn(sessionId); front(sessionId, targetInfo.url);
    } else if (m.method === 'Page.frameNavigated') { if (!m.params.frame.parentId) front(m.sessionId, m.params.frame.url); }
    else if (m.method === 'Target.detachedFromTarget') forget((key) => key.startsWith(`${m.params.sessionId}/`));
    else if (m.method === 'Runtime.executionContextsCleared') forget((key) => key.startsWith(`${m.sessionId}/`));
    else if (m.method === 'Runtime.executionContextDestroyed') forget((key) => key === `${m.sessionId}/${m.params.executionContextId}`);
    else if (m.method === 'Runtime.bindingCalled' && m.params.name === 'computerTell') { try { heard(m.sessionId, m.params.executionContextId, JSON.parse(m.params.payload)); } catch { /* not ours */ } }
  });
  try {
    await call('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }, { type: 'iframe' }] });
    await Promise.all(moving);
    browser = call;
    console.log('[computer] the gate is watching the browser');
    await closed;
  } finally {
    browser = null; rooms.clear(); waiting.clear(); cut(operatorLines);
    for (const a of asked.values()) { clearTimeout(a.timer); a.no(new Error('The browser closed.')); }
    line.close();
  }
}

/** You said OK. Presses exactly that, once. Not when something in the question changed since. */
async function press(id) {
  const w = waiting.get(id);
  if (!w) return { gone: true };
  waiting.delete(id);
  const { session } = w.room;
  await browser?.('Page.bringToFront', {}, session).catch(() => {});
  const r = await run(w.room, ask('ready', w.n)).catch(() => null);
  if (!r?.ok) return r?.changed ? { changed: true } : { gone: true };
  if (r.how === 'enter') {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: r.keys };
    await browser('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key }, session);
    await browser('Input.dispatchKeyEvent', { type: 'keyUp', ...key }, session);
  } else if (r.real) {
    const at = { x: r.x, y: r.y };
    await browser('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }, session);
    await browser('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...at }, session);
    await browser('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...at }, session);
  } else await run(w.room, ask('press'));
  return { pressed: true };
}

// ---------- who is in control ----------
async function shape({ width, height }) {
  const within = (v, low, high, own) => Math.round(Math.min(high, Math.max(low, Number(v) || own)));
  const w = Math.round(within(width, 500, 1920, OWN_SHAPE.width) / 8) * 8, h = within(height, 400, 2400, OWN_SHAPE.height); const name = `own-${w}x${h}`;
  const xrandr = (...args) => new Promise((ok) => { execFile('xrandr', args.map(String), { timeout: 5000 }, () => ok()); }); // a shape it already knows is fine
  await xrandr('--newmode', name, ((w + 220) * (h + 40) * 60) / 1e6, w, w + 60, w + 120, w + 220, h, h + 3, h + 9, h + 40);
  await xrandr('--addmode', 'VNC-0', name);
  await xrandr('--output', 'VNC-0', '--mode', name);
}
/** Apps can be installed while this file is there. Only the gate can write it. */
const mark = (yours) => { if (!OWNER_FILE) return; if (yours) writeFileSync(OWNER_FILE, ''); else rmSync(OWNER_FILE, { force: true }); };
async function control(yours, screen = {}) {
  if (!yours) mark(false);
  const tell = () => Promise.all([...rooms].map(([key, room]) => run(room, ask('open', yours)).catch(() => rooms.delete(key))));
  left = Date.now();
  if (yours) { owner = true; cut(operatorLines); await tell(); await shape(screen); mark(true); } // first your operator is out, then nothing is held any more
  else { await tell(); await shape(OWN_SHAPE); owner = false; }
}
setInterval(() => { if (owner && !screens.size && Date.now() - left > AWAY) control(false); }, 5000);

async function state() {
  const tabs = await fetch(`http://${CHROME}/json/list`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => []);
  const tab = tabs.find((t) => t.type === 'page' && !/^chrome:\/\/[\w.-]+\.top-chrome\//.test(t.url)); // the browser lists parts of its own window too
  const newest = [...waiting.values()].sort((a, b) => b.at - a.at)[0];
  return { ready: Boolean(browser), owner, tab: tab ? { title: tab.title, url: tab.url } : null, held: newest ? { id: newest.id, age: Date.now() - newest.at, ...newest.shown } : null };
}

// ---------- the two doors ----------
const answer = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const refuse = (socket, status) => socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`);
const bodyOf = async (req) => { const parts = []; for await (const part of req) parts.push(part); return JSON.parse(Buffer.concat(parts).toString() || '{}'); };
/** Ties two lines together. When one ends, so does the other. */
function through(req, socket, head, port, lines, ended = () => {}) {
  const to = net.connect(Number(port), '127.0.0.1');
  const end = () => { if (!lines.delete(end)) return; socket.destroy(); to.destroy(); ended(); };
  lines.add(end);
  for (const s of [socket, to]) { s.setNoDelay(true); s.on('error', end); s.on('close', end); }
  to.on('connect', () => {
    const headers = [`Host: 127.0.0.1:${port}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) if (!/^(?:host|origin|authorization)$/i.test(req.rawHeaders[i])) headers.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    to.write(`GET ${req.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
    if (head.length) to.write(head);
    socket.pipe(to); to.pipe(socket);
  });
}

const shut = () => (owner ? 'The owner is using the computer right now.' : browser ? '' : 'The computer is starting.');
const operatorDoor = http.createServer((req, res) => {
  if (req.url === '/healthz') return answer(res, browser ? 200 : 503, { ok: Boolean(browser) });
  const why = shut();
  if (why) return answer(res, 423, { error: why });
  if (!/^\/json(?:\/|$)/.test(req.url)) return answer(res, 404, { error: 'Nothing here.' });
  const about = http.request(`http://${CHROME}${req.url}`, { method: req.method, headers: { host: CHROME } }, async (from) => {
    const parts = []; for await (const part of from) parts.push(part);
    res.writeHead(from.statusCode, { 'content-type': from.headers['content-type'] || 'application/json' });
    res.end(Buffer.concat(parts).toString().replaceAll(`ws://${CHROME}/`, `ws://${req.headers.host}/`)); // the browser names its own inside address
  });
  about.on('error', () => answer(res, 502, { error: 'The browser did not answer.' }));
  return about.end();
});
operatorDoor.on('upgrade', (req, socket, head) => { socket.on('error', () => {}); if (shut()) refuse(socket, 423); else through(req, socket, head, CHROME_PORT, operatorLines); });

const hash = (text) => crypto.createHash('sha256').update(text).digest();
const yourApp = (req) => COMPUTER_KEY.length >= 20 && crypto.timingSafeEqual(hash(String(req.headers.authorization || '')), hash(`Bearer ${COMPUTER_KEY}`));
const appDoor = http.createServer(async (req, res) => {
  try {
    if (req.url === '/healthz') return answer(res, browser ? 200 : 503, { ok: Boolean(browser) });
    if (!yourApp(req)) return answer(res, 401, { error: 'This door is for your app.' });
    const what = `${req.method} ${req.url}`;
    if (what === 'GET /state') return answer(res, 200, await state());
    const body = await bodyOf(req);
    if (what === 'POST /control') { await control(body.owner === true, body); return answer(res, 200, await state()); }
    if (what === 'POST /press') return answer(res, 200, owner ? { busy: true } : await press(String(body.id)));
    if (what === 'POST /drop') { const w = waiting.get(String(body.id)); waiting.delete(String(body.id)); if (w) await run(w.room, ask('drop', w.n)).catch(() => {}); return answer(res, 200, { ok: true }); }
    return answer(res, 404, { error: 'Nothing here.' });
  } catch (err) { return answer(res, 500, { error: err.message }); }
});
appDoor.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  if (!yourApp(req) || req.url !== '/screen') return refuse(socket, 401);
  return through(req, socket, head, SCREEN_PORT, screens, () => { left = Date.now(); });
});

// No host named on purpose: it then answers on IPv4 and IPv6, and Railway uses both.
operatorDoor.listen(Number(OPERATOR_DOOR));
appDoor.listen(Number(APP_DOOR));
for (;;) { await watch().catch(() => {}); await sleep(500); }
