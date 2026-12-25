// Who gets in, who doesn't, and how you throw someone out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { startApp, opts, AGENT_KEY, DB, OWNER } from './kit.js';

let t; before(async () => { if (DB) { t = await startApp({ env: { COMPOSIO_API_KEY: '' } }); await t.api.login(); } }); after(() => t?.stop());

test('a copy of your agent’s key is no use from the internet', opts, async () => {
  for (const door of ['/mcp', '/mcp/apps']) {
    assert.equal((await t.rpc(door, 'ping', {})).status, 200, 'from inside your project');
    assert.equal((await t.rpc(door, 'ping', {}, { headers: { 'x-forwarded-for': '203.0.113.7' } })).status, 403, 'through the front door');
    assert.equal((await t.rpc(door, 'ping', {}, { headers: { 'x-railway-edge': 'x' } })).status, 403);
    assert.equal((await t.rpc(door, 'ping', {}, { key: `${AGENT_KEY}x` })).status, 401);
  }
});

test('your agent can ask if a yes was yours, and only your own press makes it one', opts, async () => {
  const [{ id: me }] = await t.sql('SELECT id FROM users'); const [{ id: chat }] = await t.sql(`INSERT INTO conversations (user_id, title, hermes_session_id) VALUES ($1, 'x', 'tr-x') RETURNING id`, [me]);
  const question = async (q) => { const [{ id }] = await t.sql(`INSERT INTO messages (conversation_id, role, status, run_id) VALUES ($1, 'assistant', 'waiting', $2) RETURNING id`, [chat, `run_${q}`]); return (await t.sql(`INSERT INTO approvals (message_id, run_id, request_key, request_id, summary, choices) VALUES ($1, $2, $3, $3, 'delete old.txt', '["once","deny"]') RETURNING id`, [id, `run_${q}`, q]))[0].id; };
  const yes = async (q, headers = {}) => { const r = await fetch(`${t.base}/agent/yes/${q}`, { headers: { authorization: `Bearer ${AGENT_KEY}`, ...headers } }); return r.status === 200 ? (await r.json()).yes : r.status; };
  const [one, two] = [await question('q1'), await question('q2')]; assert.equal(await yes('q1'), false, 'nobody pressed anything yet');
  assert.equal(await yes('q1', { authorization: 'Bearer nope' }), 401); assert.equal(await yes('q1', { 'x-forwarded-for': '203.0.113.7' }), 403, 'not through the front door');
  assert.equal((await fetch(`${t.base}/api/approvals/${one}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: t.base, authorization: `Bearer ${AGENT_KEY}` }, body: '{"choice":"once"}' })).status, 401, 'your agent’s key can ask, not press'); assert.equal(await yes('q1'), false);
  assert.equal((await t.api('POST', `/api/approvals/${one}`, { choice: 'once' })).status, 200); assert.deepEqual(t.checked, [{ yes: true }], 'it is written down before your agent hears it');
  assert.equal(await yes('q2'), false, 'a yes to one question is not a yes to the next'); await t.api('POST', `/api/approvals/${two}`, { choice: 'deny' }); assert.equal(await yes('q2'), false, 'a no is a no');
  await t.sql(`UPDATE approvals SET pressed_at = now() - interval '3 minutes' WHERE id = $1`, [one]); assert.equal(await yes('q1'), false, 'and an old yes is worth nothing');
});

test('a new password signs every other device out, and keeps you in', opts, async () => {
  const phone = t.browser(); await phone.login(); assert.equal((await phone('GET', '/api/home')).status, 200);
  assert.equal((await t.api('POST', '/api/password', { current: 'wrong-wrong-wrong', next: 'another-good-one-1' })).status, 400); assert.equal((await phone('GET', '/api/home')).status, 200, 'a wrong try changes nothing');
  assert.equal((await t.api('POST', '/api/password', { current: OWNER.password, next: 'short-one' })).status, 400, 'nine letters are too few');
  const r = await t.api('POST', '/api/password', { current: OWNER.password, next: 'another-good-one-1' }); assert.equal(r.status, 200); assert.equal(r.json.signedOut, 1);
  assert.equal((await phone('GET', '/api/home')).status, 401, 'the lost phone is out'); assert.equal((await t.api('GET', '/api/home')).status, 200, 'you are still in');
  assert.equal((await phone.login()).status, 401, 'the old password is gone'); assert.equal((await phone.login('another-good-one-1')).status, 200);
});

test('guessing passwords stops, also when every guess claims to come from somewhere else', opts, async () => {
  const seen = []; for (let i = 0; i < 40; i++) seen.push((await t.browser().login('guess-guess-guess', { 'x-forwarded-for': `203.0.113.${i}` })).status);
  assert.ok(seen.includes(429), 'it never stopped'); assert.ok(seen.indexOf(429) <= 30, `it let ${seen.indexOf(429)} guesses through`);
  assert.equal((await t.api('GET', '/api/home')).status, 200, 'you stay signed in while somebody guesses');
});

test('while somebody guesses, you can still sign in on a device you used before', opts, async () => {
  const mine = 'another-good-one-1'; const from = (n) => ({ 'x-forwarded-for': `198.51.100.${n}` });
  assert.equal((await t.browser().login(mine, from(1))).status, 429, 'the door is shut for everybody nobody knows'); // the test before this one shut it
  await t.kill(); await t.start(); const phone = t.browser(); assert.equal((await phone.login(mine, from(2))).status, 200); await phone('POST', '/api/logout');
  const thief = t.browser(); await thief.login(mine, from(3)); const cookie = thief.cookie().match(/tr_device=[^;]+/)[0]; // used later, after a new password
  for (let i = 0; i < 31; i++) await t.browser().login('guess-guess-guess', { 'x-forwarded-for': `203.0.113.${i}` });
  assert.equal((await t.browser().login(mine, from(4))).status, 429); assert.equal((await phone.login(mine, from(5))).status, 200, 'your phone gets in');
  assert.equal((await phone('POST', '/api/password', { current: mine, next: 'yet-another-one-22' })).status, 200); await phone('POST', '/api/logout'); assert.equal((await phone.login('yet-another-one-22', from(6))).status, 200, 'the device where you changed it is still known');
  assert.equal((await fetch(`${t.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: t.base, cookie, ...from(7) }, body: JSON.stringify({ email: OWNER.email, password: 'yet-another-one-22' }) })).status, 429, 'after a new password the old marks are worth nothing');
  const lost = t.browser(); assert.equal((await lost.login('yet-another-one-22', { ...from(8), cookie: phone.cookie() })).status, 200); const seen = []; for (let i = 0; i < 12; i++) seen.push((await phone.login('wrong-wrong-wrong', from(20 + i))).status); assert.deepEqual(seen.slice(10), [429, 429], 'and a known device can’t guess for ever either');
  await phone('POST', '/api/password', { current: 'yet-another-one-22', next: mine }); await t.kill(); await t.start(); await t.api.login(mine);
});

test('a picture from outside is a link: opening a chat asks no other site for anything', opts, async () => {
  const csp = (await fetch(`${t.base}/`)).headers.get('content-security-policy'); assert.match(csp, /img-src 'self' data: blob:;/, 'your browser refuses it too');
  const { renderMarkdown } = await import('../public/markdown.js'); process.env.DATABASE_URL ||= DB; const { htmlOf } = await import('../server/email.js');
  const md = 'Look:\n\n![chart](https://evil.example/x.png?d=4711)\n\n![](http://evil.example/y)\n\n![mine](/files/0a1b.png)';
  assert.deepEqual([...renderMarkdown(md).matchAll(/<img src="([^"]*)"/g)].map((m) => m[1]), ['/files/0a1b.png'], 'only your own files are shown'); assert.match(renderMarkdown(md), /<a href="https:\/\/evil\.example\/x\.png\?d=4711"[^>]*>chart<\/a>/);
  assert.doesNotMatch(htmlOf(md, 'https://app.example'), /<img/, 'and in an email nothing loads by itself'); assert.match(htmlOf(md, 'https://app.example'), /<a href="https:\/\/app\.example\/files\/0a1b\.png">mine<\/a>/);
});

test('your agent keeps a copy of your app, and the key to your apps is not in it', opts, async () => {
  assert.equal((await t.api('POST', '/api/apps', { key: 'ak_live_the_real_one_123456' })).status, 200);
  const file = await fetch(`${t.base}/api/backup/app`, { headers: { cookie: t.api.cookie() } }); const text = gunzipSync(Buffer.from(await file.arrayBuffer())).toString();
  assert.match(text, /"end":true/); assert.doesNotMatch(text, /ak_live|"key":"apps"/);
  // And what is in the database can't be opened with anything your agent knows.
  const [{ data }] = await t.sql(`SELECT data FROM kv WHERE key = 'apps'`); const b = Buffer.from(data.key.locked, 'base64');
  for (const known of [AGENT_KEY, 'k', '']) { const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(crypto.hkdfSync('sha256', known, 'total-recall', 'saved-keys', 32)), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); d.update(b.subarray(28)); assert.throws(() => d.final(), undefined, `“${known.slice(0, 4)}…” opens it`); }
});
