// Your agent changes the app it lives in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts } from './kit.js';

let t; after(async () => { await t?.stop(); });
const now = async () => (await t.api('GET', '/api/me')).json.settings;
test('colors, name and theme change when you ask, and one step back is kept', opts, async () => {
  let told; t = await startApp({ think: (s, run) => { told = run.instructions; return 'ok'; } }); await t.api.login();
  const before = await now(); const r = await t.tool('app_change', { main_color: 'c8201c', second_color: '#19f', theme: 'dark', app_name: 'Riley HQ' }); assert.equal(r.changed, true);
  let s = await now(); assert.deepEqual([s.brand.accent, s.brand.second, s.brand.theme, s.brand.appName, s.brand.logoText], ['#C8201C', '#1199FF', 'dark', 'Riley HQ', 'RH']);
  assert.equal((await t.tool('app_change', {})).changed, false); await t.tool('app_change', { undo: true }); assert.deepEqual((await now()).brand, before.brand); await t.tool('app_change', { undo: true }); assert.equal((await now()).brand.accent, '#C8201C');
  const c = (await t.api('POST', '/api/conversations', {})).json.id; await t.say(c, 'Can you change the colors?'); assert.match(told, /app_change/);
});
test('a wrong value says why and changes nothing', opts, async () => {
  const before = await now();
  for (const a of [{ main_color: 'red' }, { main_color: '#112233', theme: 'pink' }, { time_zone: 'Mars/Base' }, { menu: [{ page: 'Nope' }] }, { opens_first: 'Nope' }, { page: { title: 'Bad', link: 'javascript:alert(1)' } }, { page: { title: 'Nope', remove: true } }]) { const r = await t.tool('app_change', a); assert.equal(r.done, false, JSON.stringify(a)); assert.ok(r.problem); }
  assert.deepEqual(await now(), before);
});
test('the menu and pages of your own', opts, async () => {
  await t.tool('app_change', { page: { title: 'My links', text: '# Links' } }); await t.tool('app_change', { menu: [{ page: 'Projects', title: 'Jobs' }, { page: 'My links' }, { page: 'people', hidden: true }], opens_first: 'Jobs' });
  let s = await now(); assert.deepEqual(s.menu.slice(0, 3).map((m) => [m.key, m.title, m.hidden]), [['projects', 'Jobs', false], ['my-my-links', 'My links', false], ['people', 'People', true]]); assert.equal(s.home, 'projects');
  await t.tool('app_change', { menu: [{ page: 'chat' }] }); s = await now(); assert.equal(s.menu[0].key, 'chat'); assert.equal(s.menu[1].title, 'Jobs', 'a page you renamed keeps its name');
  await t.tool('app_change', { page: { title: 'my links', text: 'New' } }); s = await now(); assert.equal(s.customPages.length, 1); assert.equal(s.customPages[0].body, 'New');
  await t.tool('app_change', { page: { title: 'My links', remove: true } }); s = await now(); assert.equal(s.customPages.length, 0); assert.ok(!s.menu.some((m) => m.key === 'my-my-links'));
});
test('only your own agent has it', opts, async () => {
  const list = (await t.rpc('/mcp', 'tools/list', {})).json.result.tools.map((x) => x.name); assert.ok(list.includes('app_change')); assert.equal((await t.rpc('/mcp', 'tools/list', {}, { key: 'wrong' })).status, 401);
});
