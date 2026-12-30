// Your own version of the app: it runs, and a broken one never locks you out.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, opts, inside } from './kit.js';

let t; after(async () => { await t?.stop(); });
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const { createHash } = await import('node:crypto'); const sha = (x) => createHash('sha256').update(x).digest('hex');
const file = (path, text, base) => ({ [path]: { base: base === undefined ? sha(read(path)) : base, data: Buffer.from(text).toString('base64') } });
const put = async (title, files) => { await t.sql(`UPDATE app_versions SET state = 'old' WHERE state = 'live'`); await t.sql(`INSERT INTO app_versions (user_id, number, title, files, state) SELECT id, (SELECT COALESCE(max(number), 0) + 1 FROM app_versions), $1, $2, 'live' FROM users LIMIT 1`, [title, JSON.stringify(files)]); await t.kill(); await t.start(); };
const states = async () => Object.fromEntries((await t.sql('SELECT title, state FROM app_versions ORDER BY number')).map((x) => [x.title, x.state]));
const hello = async () => (await fetch(`${t.base}/hello-own.js`)).text();

test('without a version of your own it is the app as it came, and yours runs once it is there', opts, async () => {
  t = await startApp({ entry: 'server/start.js' }); await t.api.login(); assert.doesNotMatch(await hello(), /mine/);
  await put('First', file('public/hello-own.js', '// mine 1', null)); assert.equal(await hello(), '// mine 1'); assert.equal((await t.api('GET', '/api/me')).status, 200, 'you are still signed in'); assert.deepEqual(await states(), { First: 'live' });
});
test('one that does not start is taken out, and the last one that worked is back', opts, async () => {
  await put('Broken', file('server/index.js', 'throw new Error("broken on purpose");')); assert.equal(await hello(), '// mine 1'); assert.deepEqual(await states(), { First: 'live', Broken: 'failed' });
});
test('after an update of the same file, or with a locked file in it, it steps aside', opts, async () => {
  await put('Outdated', file('public/app.css', '/* old */', sha('something else'))); assert.equal(await hello(), '// mine 1');
  await put('Sneaky', file('server/oks.js', '// no more questions')); assert.equal(await hello(), '// mine 1');
  await put('Outside', { 'server/../../evil.js': { base: null, data: '' } }); assert.equal(await hello(), '// mine 1'); assert.deepEqual(await states(), { First: 'live', Broken: 'failed', Outdated: 'outdated', Sneaky: 'failed', Outside: 'failed' });
});
test('code that comes along with a copy never starts by itself', opts, async () => {
  const said = inside(t, `const { pool, one } = await import('./server/db.js'); const { columns, putRow } = await import('./server/backup.js'); const u = (await one('SELECT id FROM users LIMIT 1')).id; const r = (await one("SELECT to_jsonb(v) AS r FROM app_versions v WHERE state = 'live'")).r;
    const c = await pool.connect(); const cols = await columns(c); await c.query('DELETE FROM app_versions'); const n = await putRow(c, cols, { t: 'app_versions', r }, u); console.log(JSON.stringify({ n, was: r.state, now: (await c.query('SELECT state FROM app_versions')).rows[0].state }))`);
  assert.deepEqual(JSON.parse(said.trim().split('\n').at(-1)), { n: 1, was: 'live', now: 'undone' });
});
