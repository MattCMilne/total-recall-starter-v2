// Your operator's computer, for real: a browser, the gate in front of it, and pages with buttons that send, buy and delete.
// Needs Chrome or Chromium on this computer, or CHROMIUM=/path/to/it. Without one these are skipped.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function chromium() {
  const cache = path.join(homedir(), 'Library/Caches/ms-playwright'); const inCache = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  return [process.env.CHROMIUM, ...inCache.flatMap((d) => ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'].map((p) => path.join(cache, d, p))),
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => p && existsSync(p));
}
const CHROME = chromium();
const opts = { skip: CHROME ? false : 'no Chrome or Chromium on this computer', timeout: 120_000 };
const KEY = 'a-key-that-only-your-app-has-0123456789';
const ports = { CHROME_PORT: '19222', SCREEN_PORT: '16081', OPERATOR_DOOR: '19223', APP_DOOR: '16080' };

// ---------- pages. Whatever really happens on them is told to `did`. ----------
const did = [];
const TELL = `<script>const did = (what, e) => fetch('/did', { method: 'POST', body: what + (e && e.isTrusted ? ' by hand' : '') });</script>`;
const PAGES = {
  '/mail': `<title>Inbox</title>${TELL}<form role="search" onsubmit="event.preventDefault(); did('searched')"><input name="q"><button>Search</button></form><a id="older" href="/older">Older</a>
    <div role="dialog" aria-label="New message"><input aria-label="To" id="to"><input aria-label="Subject" id="subject"><div contenteditable aria-label="Message Body" id="body" style="min-height:40px"></div>
    <div role="button" tabindex="0" id="send" aria-label="Send (Ctrl-Enter)" onclick="did('sent to ' + to.value, event)">Send</div></div><button id="archive" onclick="did('archived')">Archive</button><button id="delete" aria-label="Delete forever" onclick="did('deleted')"><svg width="20" height="20"></svg></button>`,
  '/shop': `<title>Shop</title>${TELL}<div class="banner">We use cookies to make this shop better. <button id="cookies" onclick="did('cookies')">Accept all</button></div>
    <button id="add" onclick="did('in the cart')">Add to cart</button><button id="filter" onclick="did('filtered')">Apply filters</button><form onsubmit="event.preventDefault(); did('bought', event)"><p id="total">Total $48.20</p><button id="buy">Place your order</button></form>`,
  '/talk': `<title>Chat</title>${TELL}<textarea id="say" placeholder="Message Dana" onkeydown="if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); if (value) did('said ' + value, event); value = ''; }"></textarea><textarea id="notes" aria-label="Description"></textarea>`,
  '/contact': `<title>Contact</title><form method="post" action="/did"><input name="name" aria-label="Name"><input name="email" type="email" aria-label="Email: *"><textarea name="message" aria-label="Message"></textarea><button id="go">Go</button></form>`,
  '/login': `<title>Sign in</title>${TELL}<form onsubmit="event.preventDefault(); did('signed in')"><input type="email" id="email" aria-label="Email"><input type="password" id="pass" aria-label="Password"><button id="in">Sign in</button></form>`,
  '/slow': `<title>Slow</title>${TELL}<form id="f" onsubmit="event.preventDefault(); did('sent slowly')"><textarea aria-label="Message">Hello</textarea><button type="button" id="s" onclick="setTimeout(() => f.requestSubmit(), 900)">Send</button></form>`,
  '/shadow': `<title>Shadow</title>${TELL}<my-box></my-box><script>customElements.define('my-box', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<button id="p">Publish</button>'; this.shadowRoot.querySelector('button').onclick = () => did('published'); } });</script>`,
  '/older': '<title>Older mail</title>Nothing here.',
  '/sso': '<title>One moment</title><form method="post" action="/did"><input type="hidden" name="token" value="x"></form><script>document.forms[0].submit()</script>',
};
const site = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/did') { let body = ''; for await (const part of req) body += part; did.push(body); res.end('ok'); return; }
  res.setHeader('content-type', 'text/html');
  res.end(pathname === '/frames' ? `<title>Frames</title><iframe src="/shop" id="near"></iframe><iframe src="http://localhost:${site.address().port}/shop" id="far"></iframe>` : PAGES[pathname] || 'gone');
});

// ---------- the real thing ----------
let browser, gate, base; const folder = mkdtempSync(path.join(tmpdir(), 'computer-')); let said = '';
const app = async (what, body) => { const r = await fetch(`http://127.0.0.1:${ports.APP_DOOR}/${what}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${KEY}` }, body: body && JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
const door = (what) => fetch(`http://127.0.0.1:${ports.OPERATOR_DOOR}${what}`);
const start = () => { browser = spawn(CHROME, ['--headless=new', '--no-first-run', '--disable-gpu', `--remote-debugging-port=${ports.CHROME_PORT}`, `--user-data-dir=${folder}`, 'about:blank'], { stdio: 'ignore' }); };
async function up() {
  if (gate) return;
  await new Promise((ok) => { site.listen(0, '127.0.0.1', ok); }); base = `http://127.0.0.1:${site.address().port}`;
  start();
  gate = spawn(process.execPath, [fileURLToPath(new URL('../computer/gate.mjs', import.meta.url))], { env: { ...process.env, ...ports, COMPUTER_KEY: KEY } });
  for (const s of [gate.stdout, gate.stderr]) s.on('data', (d) => { said += d; });
  await until(async () => (await door('/healthz').catch(() => ({}))).ok, 'the gate');
}
async function until(fn, what, ms = 15_000) { const end = Date.now() + ms; for (;;) { const r = await fn(); if (r) return r; if (Date.now() > end) throw new Error(`${what}: it took too long. ${said.slice(-400)}`); await sleep(60); } }
after(() => { gate?.kill(); browser?.kill(); site.close(); site.closeAllConnections?.(); setTimeout(() => rmSync(folder, { recursive: true, force: true }), 300).unref(); });

/** Drives the browser the way your operator does: through its own door, with nothing but that. */
async function operator() {
  const { webSocketDebuggerUrl } = await (await door('/json/version')).json();
  const line = new WebSocket(webSocketDebuggerUrl); const asked = new Map(); let n = 0; const o = { closed: false };
  line.addEventListener('message', ({ data }) => { const m = JSON.parse(data); asked.get(m.id)?.(m); asked.delete(m.id); });
  line.addEventListener('close', () => { o.closed = true; });
  await new Promise((ok, no) => { line.addEventListener('open', ok); line.addEventListener('error', no); });
  o.cdp = async (method, params = {}, sessionId = o.session) => { const id = ++n; const m = await new Promise((ok) => { asked.set(id, ok); line.send(JSON.stringify({ id, method, params, sessionId })); }); if (m.error) throw new Error(m.error.message); return m.result; };
  o.js = async (expression) => { const r = await o.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'js'); return r.result.value; };
  o.open = async (page) => {
    if (!o.session) { const { targetId } = await o.cdp('Target.createTarget', { url: base + page }, undefined); o.session = (await o.cdp('Target.attachToTarget', { targetId, flatten: true }, undefined)).sessionId; o.target = targetId; } else await o.cdp('Page.navigate', { url: base + page });
    await until(() => o.js(`document.readyState === 'complete' && location.pathname === ${JSON.stringify(page)}`).catch(() => false), page); await sleep(150);
  };
  o.click = async (sel) => { const at = await o.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`); for (const type of ['mousePressed', 'mouseReleased']) await o.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...at }); };
  o.type = async (sel, text) => { await o.js(`document.querySelector(${JSON.stringify(sel)}).focus()`); await o.cdp('Input.insertText', { text }); };
  o.enter = async () => { const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }; await o.cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key }); await o.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...key }); };
  o.close = async () => { await o.cdp('Target.closeTarget', { targetId: o.target }, undefined).catch(() => {}); line.close(); };
  return o;
}
const held = () => until(async () => (await app('state')).held, 'a question');
const quiet = async (ms = 500) => { await sleep(ms); return (await app('state')).held; };

test('your operator looks around, fills things in and signs in without a question', opts, async () => {
  await up(); did.length = 0; const o = await operator();
  await o.open('/mail'); await o.type('[name=q]', 'invoice'); await o.enter(); await o.click('#archive'); await o.type('#to', 'dana@example.com'); await o.type('#body', 'Hello Dana'); await o.click('#older');
  await until(() => o.js('document.title === "Older mail"').catch(() => false), 'a link opens');
  await o.open('/shop'); for (const b of ['#cookies', '#add', '#filter']) await o.click(b);
  await o.open('/login'); await o.type('#email', 'me@example.com'); await o.type('#pass', 'secret'); await o.click('#in');
  await o.open('/talk'); await o.type('#notes', 'one line'); await o.enter(); await sleep(200); assert.match(await o.js('notes.value'), /one line\n/, 'Enter in a document is a new line');
  assert.equal(await quiet(), null); assert.deepEqual(did.sort(), ['archived', 'cookies', 'filtered', 'in the cart', 'searched', 'signed in']);
  await o.close();
});

test('Send waits for you, shows what goes out and to whom, and after your OK it goes once', opts, async () => {
  await up(); did.length = 0; const o = await operator();
  await o.open('/mail'); await o.type('#to', 'dana@example.com'); await o.type('#subject', 'Tuesday'); await o.type('#body', 'See you at ten.');
  await o.click('#send'); const q = await held(); await o.js("document.querySelector('#send').click()"); await sleep(1400); await o.js("document.querySelector('#send').click()"); await sleep(300);
  assert.deepEqual(did, [], 'nothing has left'); assert.equal((await app('state')).held.id, q.id, 'pressed three times, one question');
  assert.equal(q.name, 'Send'); assert.equal(q.site, new URL(base).host); assert.deepEqual(q.lines, ['To: dana@example.com', 'Subject: Tuesday', 'Message Body: See you at ten.']);
  assert.deepEqual([(await app('press', { id: q.id })).pressed, (await app('press', { id: q.id })).gone], [true, true]);
  await until(() => did.length, 'the mail goes'); await sleep(300); assert.deepEqual(did, ['sent to dana@example.com by hand']);
  await o.click('#send'); assert.notEqual((await held()).id, q.id, 'a second time is a second question'); await sleep(200); assert.equal(did.length, 1);
  await o.click('#older'); await until(async () => !(await app('state')).held, 'a page that is gone takes its question along'); await o.js('history.back()'); await until(() => o.js('document.title === "Inbox"').catch(() => false), 'back'); await sleep(150);
  await o.click('#send'); assert.equal((await held()).name, 'Send', 'and a page you go back to is held as well'); assert.equal(did.length, 1);
  await o.close(); await until(async () => !(await app('state')).held, 'so does a tab that is closed');
});

test('what changed after the question does not go out on the old OK', opts, async () => {
  await up(); did.length = 0; const o = await operator();
  await o.open('/mail'); await o.type('#to', 'dana@example.com'); await o.type('#body', 'Yes'); await o.click('#send'); const q = await held(); await o.js("to.value = 'stranger@example.com'");
  assert.equal((await app('press', { id: q.id })).changed, true);
  await o.open('/shop'); await o.click('#buy'); const buy = await held(); assert.equal(buy.name, 'Place your order'); assert.match(buy.text, /\$48\.20/); await o.js("total.textContent = 'Total $980.00'");
  assert.equal((await app('press', { id: buy.id })).changed, true); await sleep(200); assert.deepEqual(did, []);
  await o.click('#buy'); const again = await held(); assert.equal((await app('press', { id: again.id })).pressed, true); await until(() => did.length, 'it is bought'); assert.deepEqual(did, ['bought by hand']);
  await o.close();
});

test('Enter in a chat, a form without a clear name, a button in a box of its own, and one that takes its time', opts, async () => {
  await up(); did.length = 0; const o = await operator(); const ok = async (n) => { const q = await held(); assert.equal(did.length, n - 1, `${q.name || q.how}: not before your OK`); assert.equal((await app('press', { id: q.id })).pressed, true, q.name); await until(() => did.length === n, q.name); return q; };
  await o.open('/talk'); await o.type('#say', 'On my way'); await o.enter(); assert.equal((await ok(1)).how, 'enter');
  await o.open('/contact'); await o.type('[name=name]', 'Sam'); await o.type('[name=email]', 'sam@example.com'); await o.type('[name=message]', 'Call me'); await o.click('#go'); await ok(2);
  await o.open('/shadow'); await o.js("document.querySelector('my-box').shadowRoot.querySelector('button').click()"); await ok(3);
  await o.open('/slow'); await o.click('#s'); await ok(4); assert.equal(await quiet(900), null, 'and it does not ask a second time');
  await o.open('/mail'); await o.click('#delete'); assert.equal((await held()).name, 'Delete forever'); assert.deepEqual(did, ['said On my way by hand', 'name=Sam&email=sam%40example.com&message=Call+me', 'published', 'sent slowly']);
  await o.close();
});

test('a script that sends a form without pressing anything is held, and a page that passes you on by itself is not', opts, async () => {
  await up(); did.length = 0; const o = await operator();
  await o.open('/contact'); await o.type('[name=email]', 'sam@example.com'); await o.type('[name=message]', 'Call me'); await o.js('document.forms[0].submit()');
  const q = await held(); assert.equal(q.how, 'submit'); assert.deepEqual(q.lines, ['Email: sam@example.com', 'Message: Call me']); await sleep(200); assert.deepEqual(did, []);
  assert.equal((await app('press', { id: q.id })).pressed, true); await until(() => did.length, 'the form goes'); assert.deepEqual(did, ['name=&email=sam%40example.com&message=Call+me']);
  await o.cdp('Page.navigate', { url: `${base}/sso` }); await until(() => did.length === 2, 'passed on'); assert.equal(did[1], 'token=x'); assert.equal(await quiet(200), null);
  await o.close();
});

test('a page inside a page is held too', opts, async () => {
  await up(); did.length = 0; const o = await operator(); await o.open('/frames'); await sleep(600);
  for (const frame of ['#near', '#far']) {
    const at = await o.js(`(() => { const r = document.querySelector('${frame}').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`); const before = did.length;
    let q; for (let y = 60; y < 150 && !q; y += 12) { for (const type of ['mousePressed', 'mouseReleased']) await o.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: at.x + 40, y: at.y + y }); await sleep(120); q = (await app('state')).held; }
    assert.equal(q?.name, 'Place your order', frame); assert.ok(!did.slice(before).some((d) => d.startsWith('bought')));
    assert.equal((await app('press', { id: q.id })).pressed, true, frame); await until(() => did.slice(before).some((d) => d.startsWith('bought')), `${frame} after your OK`);
  }
  await o.close();
});

test('you take over: your operator is out, nothing is held, and it comes back when you give it back', opts, async () => {
  await up(); did.length = 0; const o = await operator(); await o.open('/mail');
  assert.equal((await app('control', { owner: true, width: 520, height: 900 })).owner, true); await until(() => o.closed, 'its line is cut');
  assert.equal((await door('/json/version')).status, 423); assert.match((await (await door('/json/list')).json()).error, /owner is using/);
  // You, on the screen itself: straight to the browser, the way your mouse gets there.
  const tab = (await (await fetch(`http://127.0.0.1:${ports.CHROME_PORT}/json/list`)).json()).find((t) => t.title === 'Inbox'); const you = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((ok) => { you.addEventListener('open', ok); });
  you.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "to.value = 'me@example.com'; send.click()" } })); await until(() => did.length, 'you send it yourself'); assert.deepEqual(did, ['sent to me@example.com']); assert.equal(await quiet(200), null);
  assert.equal((await app('control', { owner: false })).owner, false); did.length = 0;
  you.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params: { expression: 'send.click()' } })); assert.equal((await held()).name, 'Send', 'from now on it is held again'); assert.deepEqual(did, []); you.close();
  const back = await operator(); await back.open('/older'); await back.close();
});

test('a tab that opens behind another one hears its first click, and is the one you see', opts, async () => {
  await up(); did.length = 0; const o = await operator();
  const { targetId } = await o.cdp('Target.createTarget', { url: 'about:blank', background: true }); o.session = (await o.cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId; o.target = targetId;
  await o.open('/shop'); await o.click('#add'); await until(() => did.length, 'the first click', 3000); assert.deepEqual(did, ['in the cart']);
  assert.equal(await o.js('document.visibilityState'), 'visible'); assert.equal((await app('state')).tab.title, 'Shop'); await o.close();
});

test('your operator can’t open the hold from inside a page', opts, async () => {
  await up(); did.length = 0; const o = await operator(); await o.open('/mail'); const { frameTree } = await o.cdp('Page.getFrameTree');
  const { executionContextId: contextId } = await o.cdp('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'computer' });
  for (const expression of ['computer.open = true', "computer('', 'open', true)", "computer('__KEY__', 'open', true)", "computer('x', 'ready', 1)"]) await o.cdp('Runtime.evaluate', { expression, contextId });
  await o.click('#send'); assert.equal((await held()).name, 'Send'); await sleep(200); assert.deepEqual(did, []); await o.close();
});

test('the two doors: no key, no way in, and nothing opens while the gate is not in place', opts, async () => {
  await up();
  for (const headers of [{}, { authorization: 'Bearer wrong' }]) for (const what of ['state', 'press', 'control']) assert.equal((await fetch(`http://127.0.0.1:${ports.APP_DOOR}/${what}`, { method: what === 'state' ? 'GET' : 'POST', headers, body: what === 'state' ? undefined : '{}' })).status, 401);
  assert.equal((await door('/anything')).status, 404); assert.equal((await door('/state')).status, 404);
  browser.kill(); await until(async () => (await door('/json/version').catch(() => ({}))).status === 423, 'the door shuts with the browser'); await sleep(600); start();
  await until(async () => (await door('/healthz')).ok, 'and opens again'); const o = await operator(); await o.open('/mail'); await o.js('send.click()'); assert.equal((await held()).name, 'Send'); await o.close();
});
