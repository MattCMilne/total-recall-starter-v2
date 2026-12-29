// Signing in to Composio: no key, only for the person who started it, and nothing goes out without the owner's OK.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts, DB } from './kit.js';
import { screen, canShow } from './screen.js';

let t; before(async () => { if (DB) { t = await startApp({ env: { COMPOSIO_API_KEY: '' } }); await t.api.login(); } }); after(() => t?.stop());
const start = async () => { const r = await t.api('POST', '/api/apps/sign-in', {}); assert.equal(r.status, 200, r.text); const u = new URL(r.json.url); t.connect.challenge = u.searchParams.get('code_challenge'); return u; };
const back = async (query, cookie = t.api.cookie()) => (await fetch(`${t.base}/api/apps/signed-in?${new URLSearchParams(query)}`, { headers: { cookie }, redirect: 'manual' })).headers.get('location');
const apps = async () => (await t.api('GET', '/api/connections')).json.apps;
const waiting = async () => (await t.api('GET', '/api/home')).json.oks || [];
const mail = { tool: 'GMAIL_SEND_EMAIL', input: { recipient_email: 'dana@example.com', body: 'March 3 works.' } };

test('the page has a sign-in button and no box for a key', { ...opts, skip: opts.skip || (canShow ? false : 'needs a newer Node') }, async () => {
  const s = screen(t); await s.open('/connections'); await s.until((x) => /There is no key to copy/.test(x), 'the words'); assert.ok(s.has('Sign in to Composio')); assert.equal(s.all('input[type=password]').length, 0);
});
test('only the sign-in you started counts, from your own browser, and once', opts, async () => {
  const u = await start(); const state = u.searchParams.get('state');
  assert.deepEqual(t.connect.back, [`${t.base}/api/apps/signed-in`]); assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.match(await back({ code: 'good-code', state }, ''), /composio=no/, 'somebody who is not signed in here'); assert.match(await back({ code: 'good-code', state: 'made-up' }), /composio=no/); assert.equal((await apps()).on, false);
  assert.match(await back({ code: 'good-code', state }), /composio=yes/); assert.equal((await apps()).on, true); assert.match(await back({ code: 'good-code', state }), /composio=no/, 'the same answer twice');
  const list = (await apps()).list; assert.deepEqual(list.map((a) => [a.app, a.state]), [['gmail', 'connected']]);
});
test('the sign-in is locked, never shown, and not in a copy of the app', opts, async () => {
  const [{ data }] = await t.sql(`SELECT data FROM kv WHERE key = 'apps'`); assert.doesNotMatch(JSON.stringify(data), /(access|refresh)-secret/); assert.ok(data.access.locked && data.refresh.locked);
  assert.doesNotMatch((await t.api('GET', '/api/connections')).text, /-secret|locked/); assert.doesNotMatch(t.log, /-secret/);
});
test('many questions at once renew it one time, because a refresh token works once', opts, async () => {
  await t.sql(`UPDATE kv SET data = jsonb_set(data::jsonb, '{until}', '1') WHERE key = 'apps'`); const n = t.connect.asked.length;
  const all = await Promise.all(Array.from({ length: 6 }, () => apps())); assert.ok(all.every((a) => !a.problem && a.list.length === 1), JSON.stringify(all.map((a) => a.problem))); assert.equal(t.connect.asked.length, n + 1);
  t.connect.access = 'thrown-away'; assert.equal((await apps()).problem, null, 'refused at the door: it renews and asks again');
});
test('every account shows, also of an app you added at Composio itself', opts, async () => {
  const before = t.connect.apps; t.connect.apps = { ...before, beehiiv: [{ id: 'b1', status: 'EXPIRED' }], paypal: [{ id: 'p1', status: 'ACTIVE', alias: 'shop' }, { id: 'p2', status: 'FAILED' }] };
  const { list, problem } = (await t.api('GET', '/api/connections?fresh=1')).json.apps; assert.equal(problem, null);
  assert.deepEqual(list.map((a) => [a.app, a.name, a.state, a.accounts.map((x) => x.state).join()]).sort(), [['beehiiv', 'Beehiiv', 'needs_reconnect', 'needs_reconnect'], ['gmail', 'Gmail', 'connected', 'connected'], ['paypal', 'Paypal', 'connected', 'connected,needs_reconnect']]);
  const n = t.connect.listed; await apps(); assert.equal(t.connect.listed, n, 'it does not ask that every time');
  if (canShow) {
    const s = screen(t); await s.open('/connections'); await s.until((x) => /Needs attention/.test(x) && /Browse all apps/.test(x), 'the cards'); const page = s.text();
    assert.match(page, /1 account connected · 1 needs attention/); assert.match(page, /No active accounts · 1 needs attention/); assert.match(page, /60 of 2,\d\d\d/); assert.ok(!s.has('Another app'));
    s.all('button.app-card').find((b) => /Beehiiv/.test(b.textContent)).click(); await s.until((x) => /Signed out/.test(x)); assert.ok(s.has('Sign in again')); assert.ok(!s.has('Try it'));
    s.one('input.search').value = 'highlevel'; s.one('input.search').fire('input'); await s.until((x) => /Search results/.test(x) && /HighLevel MCP/.test(x), 'what you searched for'); assert.doesNotMatch(s.text(), /Needs attention/);
  }
  // Composio stops naming a sign-in that broke. You still hear about it, until you say you don't use it.
  t.connect.apps = before; const later = (await t.api('GET', '/api/connections?fresh=1')).json.apps.list; assert.deepEqual(later.map((a) => [a.app, a.state]).sort(), [['gmail', 'connected'], ['paypal', 'needs_reconnect']]); assert.equal(later.find((a) => a.app === 'paypal').who, 'shop');
  await t.api('DELETE', '/api/apps/seen/paypal'); assert.deepEqual((await apps()).list.map((a) => a.app), ['gmail']);
});
test('the list of all apps is for you alone, and a logo is only ever a picture from here', opts, async () => {
  for (const path of ['/api/apps/catalog', '/api/apps/logo/gmail']) assert.equal((await fetch(t.base + path)).status, 401, path);
  const first = (await t.api('GET', '/api/apps/catalog')).json; assert.equal(first.apps.length, 60); assert.ok(first.total > 2000); const second = (await t.api('GET', `/api/apps/catalog?from=${first.next}`)).json; assert.ok(!second.apps.some((a) => first.apps.some((b) => b.slug === a.slug)));
  assert.match((await t.api('GET', '/api/apps/catalog?q=Google%20Cal')).json.apps[0].name, /^Google Calendar/); assert.equal((await t.api('GET', '/api/apps/catalog?q=zzzzzz')).json.total, 0);
  const get = (app) => fetch(`${t.base}/api/apps/logo/${app}`, { headers: { cookie: t.api.cookie() } }); const logo = await get('slack'); assert.equal(logo.headers.get('content-type'), 'image/svg+xml'); assert.match(logo.headers.get('content-security-policy'), /default-src 'none'.*sandbox/);
  assert.equal((await get('notion')).status, 404, 'a page instead of a picture'); assert.equal((await get('..%2Fmcp')).status, 404); assert.ok(!t.connect.logos.some((x) => /mcp/.test(x)));
});
test('looking runs, sending waits, No sends nothing and OK sends it once, from the account you read', opts, async () => {
  const found = await t.tool('app_find', { app: 'gmail', task: 'send a mail' }, '/mcp/apps'); assert.equal(found.tools.find((x) => x.tool === 'GMAIL_SEND_EMAIL').owner_must_ok, true); assert.ok(!found.tools.some((x) => x.tool === 'GMAIL_SEND_DRAFT'));
  assert.equal((await t.tool('app_use', { tool: 'GMAIL_FETCH_EMAILS', input: { query: 'x' } }, '/mcp/apps')).done, true); assert.equal(t.connect.ran.length, 1);
  for (const tool of ['COMPOSIO_MULTI_EXECUTE_TOOL', 'COMPOSIO_REMOTE_BASH_TOOL', 'COMPOSIO_MANAGE_CONNECTIONS']) { const no = await t.tool('app_use', { tool, input: {} }, '/mcp/apps'); assert.equal(no.done, false, tool); assert.match(no.problem, /not for you/, tool); }
  assert.equal(t.connect.ran.length, 1, 'and none of them reached Composio');
  assert.equal((await t.tool('app_use', mail, '/mcp/apps')).waits_for_ok, true); assert.equal(t.connect.ran.length, 1, 'nothing left');
  let [row] = await waiting(); assert.match(row.summary, /March 3 works\./); assert.match(row.summary, /With your account: /); await t.api('POST', `/api/ok/${row.id}`, { yes: false }); assert.equal(t.connect.ran.length, 1, 'no means no');
  await t.tool('app_use', { ...mail, input: { ...mail.input, body: 'March 4 then.', __account: 'gmail_other' } }, '/mcp/apps'); [row] = await waiting();
  t.connect.apps.gmail = [{ id: 'gmail_two', status: 'ACTIVE', is_default: true }, { ...t.connect.apps.gmail[0], is_default: false }]; // another mailbox became the usual one meanwhile
  await Promise.all([1, 2, 3].map(() => t.api('POST', `/api/ok/${row.id}`, { yes: true }))); assert.equal(t.connect.ran.length, 2, 'three presses, one mail');
  assert.deepEqual(t.connect.ran[1], { tool_slug: 'GMAIL_SEND_EMAIL', arguments: { recipient_email: 'dana@example.com', body: 'March 4 then.' }, account: 'gmail_one' });
});
test('an app is signed in to at Composio, and signed out there it says what to press', opts, async () => {
  assert.equal((await t.api('POST', '/api/apps/link', { app: 'slack' })).json.url, 'https://connect.composio.dev/link/slack');
  t.connect.access = 'gone'; t.connect.refresh = 'gone'; assert.match((await apps()).problem, /signed you out.*Sign in to Composio/);
  await t.api('DELETE', '/api/apps'); assert.equal((await apps()).on, false);
  assert.match((await t.api('POST', '/api/apps', { key: 'ck_1234567890abcdef' })).json.error, /don’t need a key/);
});
