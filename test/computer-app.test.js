// The app's side of your operator's computer, with a small stand-in for the box. The box itself is tested in computer.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { startApp, opts, AGENT_KEY, DB } from './kit.js';

const KEY = 'a-key-that-only-your-app-has-0123456789';
const box = { got: [], press: { pressed: true }, state: { ready: true, owner: false, tab: { title: 'Inbox', url: 'https://mail.example.com/' }, held: null } };
const mine = (req) => req.headers.authorization === `Bearer ${KEY}`;
const gate = http.createServer(async (req, res) => {
  const say = (status, o) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (!mine(req)) return say(401, { error: 'no' });
  let raw = ''; for await (const part of req) raw += part; const body = JSON.parse(raw || '{}');
  if (req.url !== '/state') box.got.push([req.url.slice(1), body]);
  if (req.url === '/control') box.state.owner = body.owner;
  return say(200, req.url === '/press' ? box.press : box.state);
});
gate.on('upgrade', (req, socket) => { socket.on('error', () => {}); if (!mine(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nthe screen'); });

let t;
before(async () => { if (!DB) return; await new Promise((ok) => { gate.listen(0, '127.0.0.1', ok); }); t = await startApp({ env: { COMPUTER_URL: `http://127.0.0.1:${gate.address().port}`, COMPUTER_KEY: KEY } }); await t.api.login(); });
after(async () => { await t?.stop(); gate.close(); gate.closeAllConnections?.(); });
const held = (more) => { box.got.length = 0; box.state.held = { id: crypto.randomUUID(), age: 300, how: 'press', name: 'Send', site: 'mail.example.com', page: 'Inbox', url: 'https://mail.example.com/', text: 'New message', lines: ['To: dana@example.com', 'Message: See you at ten.'], marks: [], ...more }; return box.state.held.id; };
const step = async (body = {}, key = AGENT_KEY) => { const r = await fetch(`${t.base}/agent/computer`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ session: 's', conversation: 'c', ms: 500, ...body }) }); return { status: r.status, ...await r.json() }; };
const waiting = async () => (await t.api('GET', '/api/home')).json.oks;
const say = (id, yes) => t.api('POST', `/api/ok/${id}`, { yes });
const ended = () => t.tool('computer_ok', {}, '/mcp/apps');

test('a held button comes to you as a question, and your OK presses it once', opts, async () => {
  assert.equal((await step()).note, undefined); const id = held();
  assert.match((await step()).note, /^HELD, not done: press “Send” on mail\.example\.com\. .*\/ok\/[0-9a-f-]{36}\. Call computer_ok/); await step();
  const list = await waiting(); assert.equal(list.length, 1, 'asked twice, one question'); assert.match(list[0].summary, /^On mail\.example\.com: press “Send”\n\n[\s\S]*To: dana@example\.com\nMessage: See you at ten\./);
  assert.deepEqual((await Promise.all([say(list[0].id, true), say(list[0].id, true)])).map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(box.got, [['press', { id }]]); assert.equal((await ended()).done, true); assert.match((await ended()).note, /Nothing on your computer/);
});

test('your No lets go of it, and what changed since is not pressed', opts, async () => {
  let id = held(); await step(); await say((await waiting())[0].id, false); assert.deepEqual(box.got, [['drop', { id }]]); assert.match((await ended()).note, /said no/);
  id = held(); box.press = { changed: true }; await step(); const r = (await say((await waiting())[0].id, true)).json; assert.equal(r.state, 'failed'); assert.match(r.note, /changed after you read it/); assert.equal((await ended()).done, false); box.press = { pressed: true };
  held({ age: 60_000 }); assert.equal((await step()).note, undefined, 'one from an earlier step is not asked again'); assert.equal((await waiting()).length, 0); box.state.held = null;
});

test('you take over, and your operator hears that it has to wait', opts, async () => {
  box.got.length = 0; assert.equal((await t.api('GET', '/api/computer')).json.tab.title, 'Inbox');
  assert.equal((await t.api('POST', '/api/computer/control', { owner: true, width: 520, height: 800 })).json.owner, true); assert.deepEqual(box.got, [['control', { owner: true, width: 520, height: 800 }]]);
  const r = await step({ before: true }); assert.equal(r.busy, true); assert.match(r.note, /owner is using your computer/);
  assert.equal((await t.api('POST', '/api/computer/control', { owner: false })).json.owner, false); assert.equal((await step({ before: true })).busy, undefined);
  assert.match((await t.tool('computer_link', {}, '/mcp/apps')).link, /\/computer$/);
});

test('nobody else gets to the screen, also not with the key of your operator', opts, async () => {
  const key = { authorization: `Bearer ${AGENT_KEY}` }; const origin = new URL(t.base).origin; const cookie = t.api.cookie();
  for (const headers of [{}, key]) { assert.equal((await fetch(`${t.base}/api/computer`, { headers })).status, 401); assert.equal((await fetch(`${t.base}/api/computer/control`, { method: 'POST', headers: { ...headers, origin, 'content-type': 'application/json' }, body: '{"owner":true}' })).status, 401); }
  assert.equal((await step({}, 'wrong')).status, 401);
  const line = (headers) => new Promise((done) => {
    const ask = http.request(`${t.base}/api/computer/screen`, { headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-version': '13', ...headers } });
    ask.on('upgrade', (_res, socket, first) => { const end = (d) => { socket.destroy(); done(String(d)); }; if (first.length) end(first); else socket.once('data', end); });
    ask.on('response', (res) => { res.resume(); done(res.statusCode); }); ask.on('error', () => done('shut')); ask.end();
  });
  assert.deepEqual([await line({ origin }), await line({ origin, ...key }), await line({ cookie }), await line({ cookie, origin: 'https://evil.example' }), await line({ cookie, origin })], [401, 401, 403, 403, 'the screen']);
});
