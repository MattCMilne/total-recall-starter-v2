// Your agent changes the code of the app, and only your OK makes it run.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startApp, opts, inside } from './kit.js';

let t; after(async () => { await t?.stop(); });
let F = ''; const door = (name, args = {}) => t.tool(name, args, '/mcp/apps');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (files) => { for (const [p, s] of Object.entries(files)) t.disk[F + p] = Buffer.from(s); };
const waiting = async () => (await t.api('GET', '/api/home')).json.oks;
const press = async (yes = true) => { const [r] = await waiting(); return (await t.api('POST', `/api/ok/${r.id}`, { yes })).json; };
const get = async (p) => (await fetch(t.base + p)).text();
const until = async (fn, what) => { for (let i = 0; i < 200; i++) { try { if (await fn()) return; } catch { /* restarting */ } await sleep(150); } throw new Error(`never happened: ${what}\n${t.log.slice(-1500)}`); };
const state = async () => (await t.sql('SELECT number, state FROM app_versions ORDER BY number')).map((x) => `${x.number} ${x.state}`);

test('it gets the code, and what it hands in runs only after your OK', opts, async () => {
  t = await startApp({ admin: true, entry: 'server/start.js' }); await t.api.login();
  const before = await door('app_code'); const code = await door('app_code'); assert.match(code.folder, /^\/opt\/data\/tmp\/my-app-\w+$/); assert.notEqual(code.folder, before.folder, 'nothing to clear first'); assert.doesNotMatch(code.unpack, /\brm\b/); assert.match(code.how, /file tools/); F = `${code.folder}/`; assert.ok(code.can_not_change.includes('server/oks.js')); assert.ok(t.files[`${code.folder}.tgz`], 'the code is on its disk');
  write({ 'public/hello-own.js': '// one' }); const r = await door('app_update', { title: 'Say hello', what: 'A greeting.', files: ['public/hello-own.js'] }); assert.equal(r.waits_for_ok, true, JSON.stringify(r)); assert.notEqual(await get('/hello-own.js'), '// one', 'nothing runs yet');
  const [ask] = await waiting(); assert.match(ask.summary, /Say hello[\s\S]*A greeting\.[\s\S]*can reach everything in it[\s\S]*hello-own\.js \(new\)/); write({ 'public/hello-own.js': '// swapped after you read it' });
  assert.equal((await press()).state, 'done'); await until(async () => (await get('/hello-own.js')) === '// one', 'version one'); assert.equal((await t.api('GET', '/api/versions')).json.running, 1);
});
test('a second change keeps the first, no means no, and back is one press', opts, async () => {
  write({ 'public/second.js': '// two' }); await door('app_update', { title: 'Second', what: 'More.', files: ['public/second.js'] }); await press(false); await sleep(2500); assert.notEqual(await get('/second.js'), '// two');
  await door('app_update', { title: 'Second again', what: 'More.', files: ['public/second.js'] }); await press(); await until(async () => (await get('/second.js')) === '// two', 'the second'); assert.equal(await get('/hello-own.js'), '// one');
  await t.api('POST', '/api/versions/back', {}); await until(async () => (await get('/second.js')) !== '// two' && (await get('/hello-own.js')) === '// one', 'back'); assert.equal(await get('/hello-own.js'), '// one'); assert.deepEqual(await state(), ['1 live', '2 refused', '3 undone']);
});
test('what is locked, broken, secret or destructive never reaches you', opts, async () => {
  const no = async (files, extra, why) => { write(files); const r = await door('app_update', { title: 'x', what: 'y', files: Object.keys(files), ...extra }); assert.equal(r.done, false, JSON.stringify(r)); assert.match(JSON.stringify(r), why); };
  const sql = execFileSync('cat', ['server/schema.sql']).toString();
  await no({ 'server/oks.js': '1' }, {}, /locked/); await no({ 'agent/plugins/x.py': '1' }, {}, /Only files in/); await no({ 'server/../start.js': '1' }, {}, /can’t be changed/); await no({ 'public/bad.js': 'const = 1;' }, {}, /would not run/); await no({ 'public/lost.js': "import './nowhere.js';" }, {}, /nowhere/);
  await no({ 'server/schema.sql': `${sql}\nDROP TABLE tasks;` }, {}, /may only add/); await no({ 'public/key.js': `const k = 'sk-ant-api03-${'a1B2c3D4'.repeat(8)}';` }, {}, /password or key/); assert.equal((await waiting()).length, 0);
});
test('one that falls over goes back by itself, and System check says so', opts, async () => {
  write({ 'server/index.js': 'throw new Error("on purpose");' }); await door('app_update', { title: 'Falls over', what: 'z', files: ['server/index.js'] }); await press(); await until(async () => (await state()).includes('4 failed'), 'taken out'); await until(async () => (await get('/hello-own.js')) === '// one', 'the last good one');
  assert.match((await t.api('GET', '/api/health?fresh=1')).json.problems.find((p) => p.key === 'version')?.detail || '', /Falls over/);
  await t.api('POST', '/api/versions/back', { all: true }); await until(async () => (await t.api('GET', '/api/versions')).json.running === 0, 'as it came'); assert.equal((await fetch(`${t.base}/api/versions`)).status, 401);
});
test('the code that lands on its disk unpacks into exactly the app that runs', opts, async () => {
  const said = inside(t, `const { tar } = await import('./server/ownapp.js'); const fs = await import('node:fs'); const os = await import('node:os'); const { execFileSync } = await import('node:child_process'); const { gzipSync } = await import('node:zlib');
    const list = ['server', 'public'].flatMap((d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => (e.parentPath || e.path) + '/' + e.name)); const dir = fs.mkdtempSync(os.tmpdir() + '/unpack-');
    fs.writeFileSync(dir + '/a.tgz', gzipSync(tar(list.map((f) => [f, fs.readFileSync(f)])))); fs.mkdirSync(dir + '/x'); execFileSync('tar', ['xzf', dir + '/a.tgz', '-C', dir + '/x']);
    const same = list.filter((f) => fs.readFileSync(dir + '/x/' + f).equals(fs.readFileSync(f))).length; fs.rmSync(dir, { recursive: true }); console.log(JSON.stringify([list.length, same]))`);
  const [all, same] = JSON.parse(said.trim().split('\n').at(-1)); assert.ok(all > 100); assert.equal(same, all);
});
