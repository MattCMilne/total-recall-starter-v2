// Links that open without signing in: only after your OK, only that page, and off when you say so.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts, inside } from './kit.js';
import { screen, canShow } from './screen.js';
import { wontShow } from '../server/share-rules.js';

const open = []; after(async () => { for (const t of open) await t.stop(); });
const OUT = '/opt/data/outbox/';
const PAGE = '<!doctype html><title>Q4</title><style>h1{color:navy}</style><h1>Fourth quarter</h1><p>Twelve porches built.</p>';
const start = async (o = {}) => { const t = await startApp({ admin: true, ...o }); open.push(t); await t.api.login(); t.disk[`${OUT}q4.html`] = Buffer.from(PAGE); return t; };
const ask = (t, a = {}) => t.tool('share_link', { path: `${OUT}q4.html`, title: 'Q4 report', ...a }, '/mcp/apps');
const waiting = (t) => t.sql(`SELECT id, summary FROM app_requests WHERE state = 'waiting' ORDER BY created_at`);
const press = async (t, yes = true) => (await t.api('POST', `/api/ok/${(await waiting(t))[0].id}`, { yes })).json;
const visit = (t, url) => fetch(`${t.base}${new URL(url).pathname}`); // a stranger: no cookie, no key
const token = async (t) => (await t.sql('SELECT token FROM shares ORDER BY created_at DESC LIMIT 1'))[0]?.token;
const upload = async (t, name, body, type) => (await (await fetch(`${t.base}/api/files`, { method: 'POST', headers: { cookie: t.api.cookie(), origin: t.base, 'content-type': type, 'x-file-name': encodeURIComponent(name) }, body })).json()).id;

test('what a shared page can’t show is said before you are asked', () => {
  for (const x of ['<script>1</script>', '<iframe src=x>', '<form>', '<link rel="stylesheet" href="x">', '<style>@import "x"</style>', '<img src="https://a.com/x.png">', '<img alt="a" src=x.png>']) assert.ok(wontShow(x), x);
  assert.equal(wontShow(`${PAGE}<svg><path d="M0 0"/></svg><img src="data:image/png;base64,AA"><img alt="b" src = 'data:image/png;base64,AA'>`), null);
});

test('no link before your OK, and then only the page you saw', opts, async () => {
  const t = await start(); const r = await ask(t); assert.equal(r.waits_for_ok, true, JSON.stringify(r)); assert.doesNotMatch(JSON.stringify(r), /\/s\//);
  const [row] = await waiting(t); assert.match(row.summary, /Anyone who has the link can open it/); assert.match(row.summary, /Twelve porches built\./);
  const early = await token(t); assert.equal((await visit(t, `${t.base}/s/${early}`)).status, 404, 'the address is dead until you say OK'); assert.doesNotMatch(JSON.stringify(r) + JSON.stringify(row), new RegExp(early));
  const seen = await fetch(`${t.base}/api/ok/${row.id}/page`, { headers: { cookie: t.api.cookie() } }); assert.equal(await seen.text(), PAGE); assert.equal((await fetch(`${t.base}/api/ok/${row.id}/page`)).status, 401);
  // The file changes after the question was asked. What goes out is what you read.
  t.disk[`${OUT}q4.html`] = Buffer.from('<h1>Something else</h1>');
  assert.equal((await press(t)).state, 'done'); t.disk[`${OUT}q4.html`] = Buffer.from(PAGE);
  const again = await ask(t); assert.equal(again.done, true); assert.match(again.link, /\/s\/[\w-]{24}$/); assert.equal((await waiting(t)).length, 0, 'the same page never asks twice');
  const v = await visit(t, again.link); assert.equal(v.status, 200); assert.equal(await v.text(), PAGE);
  const csp = v.headers.get('content-security-policy'); assert.match(csp, /default-src 'none'/); assert.match(csp, /sandbox/); assert.doesNotMatch(csp, /allow-scripts|allow-same-origin/); assert.match(v.headers.get('x-robots-tag'), /noindex/); assert.equal(v.headers.get('cache-control'), 'no-store'); assert.equal(v.headers.get('set-cookie'), null);
  // A changed page is a new question.
  t.disk[`${OUT}q4.html`] = Buffer.from(`${PAGE}<p>New line.</p>`); assert.equal((await ask(t)).waits_for_ok, true);
});

test('No means no link, and a stranger can’t make, list or switch one', opts, async () => {
  const t = await start(); await ask(t); await press(t, false); assert.equal((await visit(t, `${t.base}/s/${await token(t)}`)).status, 404);
  for (const [method, path] of [['GET', '/api/shares'], ['POST', '/api/shares'], ['PATCH', '/api/shares/00000000-0000-4000-8000-000000000000'], ['GET', '/api/address'], ['PUT', '/api/address']]) assert.equal((await fetch(`${t.base}${path}`, { method, headers: { origin: t.base, 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) })).status, 401, path);
  const key = { authorization: `Bearer test-agent-key-0123456789abcdef`, origin: t.base, 'content-type': 'application/json' }; const file = await upload(t, 'a.txt', 'hello', 'text/plain');
  assert.equal((await fetch(`${t.base}/api/shares`, { method: 'POST', headers: key, body: JSON.stringify({ fileId: file, title: 'x' }) })).status, 401, 'the agent’s key can’t press your button');
  for (const path of ['/opt/data/.env', `${OUT}../.env`, '/etc/passwd']) assert.match((await ask(t, { path })).problem || '', /outbox/, path);
  assert.equal((await waiting(t)).length, 0); assert.match((await ask(t, { path: `${OUT}none.html` })).problem, /no file|could not|404/i);
});

test('you make one yourself, turn it off, and on again', opts, async () => {
  const t = await start(); const file = await upload(t, 'notes.md', '# Plan\n\n**Cedar** <script>alert(1)</script>', 'text/markdown');
  const r = await t.api('POST', '/api/shares', { fileId: file, title: 'The plan' }); assert.equal(r.status, 201); const html = await (await visit(t, r.json.url)).text(); assert.match(html, /<strong>Cedar<\/strong>/); assert.doesNotMatch(html, /<script/);
  assert.equal((await visit(t, `${t.base}/files/${file}`)).status, 401, 'the file itself stays behind your login');
  const off = await t.api('PATCH', `/api/shares/${r.json.id}`, { on: false }); assert.equal(off.json.on, false); const gone = await visit(t, r.json.url); assert.equal(gone.status, 404); assert.match(await gone.text(), /This link is off/);
  await t.api('PATCH', `/api/shares/${r.json.id}`, { on: true }); assert.equal((await visit(t, r.json.url)).status, 200);
  // The nightly sweep leaves a shared file alone.
  await t.sql(`UPDATE files SET created_at = now() - interval '9 days'`); inside(t, `await (await import('./server/share.js')).pruneShares(); await (await import('./server/files.js')).pruneFiles()`); assert.equal((await visit(t, r.json.url)).status, 200);
});

test('a copy never opens anything to others by itself', opts, async () => {
  const t = await start(); const file = await upload(t, 'a.txt', 'hello', 'text/plain'); await t.api('POST', '/api/shares', { fileId: file, title: 'A' });
  const said = inside(t, `const { pool, one } = await import('./server/db.js'); const { columns, putRow } = await import('./server/backup.js'); const u = (await one('SELECT id FROM users LIMIT 1')).id; const r = (await one('SELECT to_jsonb(s) AS r FROM shares s')).r; const c = await pool.connect(); const cols = await columns(c); await c.query('DELETE FROM shares'); await putRow(c, cols, { t: 'shares', r }, u); console.log(JSON.stringify((await c.query('SELECT off_at IS NOT NULL AS off FROM shares')).rows))`);
  assert.deepEqual(JSON.parse(said.trim().split('\n').at(-1)), [{ off: true }]);
});

test('your own domain: checked first, then every link uses it', opts, async () => {
  const t = await start(); const put = (host) => t.api('PUT', '/api/address', { host });
  for (const x of ['localhost', 'app.railway.internal', 'not a name', '127.0.0.1']) assert.equal((await put(x)).status, 400, x);
  const none = await put('https://app.nothing-here.invalid/x'); assert.equal(none.status, 409); assert.match(none.json.error, /Nothing answers at app\.nothing-here\.invalid yet/); assert.equal((await t.api('GET', '/api/address')).json.own, null);
  await t.sql(`INSERT INTO kv (user_id, key, data) SELECT id, 'address', '{"host":"app.example.com"}' FROM users ON CONFLICT (user_id, key) DO UPDATE SET data = EXCLUDED.data`);
  await ask(t); await press(t); assert.match((await ask(t)).link, /^https:\/\/app\.example\.com\/s\//); await put(''); assert.ok((await ask(t)).link.startsWith(`${t.base}/s/`) || !/example/.test((await ask(t)).link));
});

test('the screens: see it before OK, the off switch, and the domain step', { ...opts, skip: opts.skip || (!canShow && 'this one needs Node 22.15 or newer') }, async () => {
  const t = await start(); await ask(t); const [row] = await waiting(t); let s = screen(t); await s.open(`/ok/${row.id}`); await s.until((x) => /See exactly what they will see/.test(x), 'the page itself'); await press(t);
  s = screen(t); await s.open('/library'); await s.until((x) => /Links you shared/.test(x) && /Q4 report/.test(x), 'the list'); s.press('Turn off'); await s.until((x) => /Off\. Nobody can open it/.test(x), 'off');
  s = screen(t); await s.open('/settings'); await s.until((x) => /Your own domain/.test(x) && /Use my domain/.test(x), 'the step'); s.one('.wrap details').open = true; await s.until((x) => /Custom Domain/.test(x) && /a CNAME and a TXT/.test(x), 'what to do');
});
