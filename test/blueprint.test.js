// The course page brings the blueprint along, so “Make it yours” is filled in before anybody looks for a link.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApp, DB, opts as needsDb } from './kit.js';
import { screen, canShow } from './screen.js';

const opts = { skip: needsDb.skip || (canShow ? false : 'This Node is too old for the screens') };
const TOKEN = 'ab12cd34ef56ab12cd34ef56';
const BLUEPRINT = { person: { name: 'Sam', oneLiner: 'Builds decks' }, northStar: 'Home by six', operator: { name: 'Ruby', voice: 'Warm and quick' }, rules: { neverHappen: ['Send a quote without me'], needsApproval: ['Emails to clients'], handlesAlone: ['Research'] }, firstHire: { name: 'Quote chaser', oneJob: 'Follow up on quotes' } };
let t; let course; let host; let up = true; let asked = 0;

before(async () => {
  if (opts.skip) return;
  course = http.createServer((req, res) => { asked++; const good = up && req.url === `/api/operator/blueprint/shared/${TOKEN}`; res.writeHead(good ? 200 : 404, { 'content-type': 'application/json' }); res.end(JSON.stringify(good ? { blueprint: BLUEPRINT } : {})); });
  await new Promise((r) => course.listen(0, '127.0.0.1', r)); host = `127.0.0.1:${course.address().port}`;
  t = await startApp({ admin: true, env: { BLUEPRINT_HOSTS: host } }); await t.api.login();
});
after(async () => { await t?.stop?.(); course?.close(); });

const post = (path, body, key) => fetch(t.base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://app.aicommandcenter.io', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
async function connect(scope = 'progress') {
  const p = await (await post('/builder/pair', { name: scope === 'progress' ? 'AI Command Center' : 'Codex', scope })).json();
  await t.api('POST', `/api/pairings/${p.code}`, { allow: true }); return (await (await fetch(p.check)).json()).key;
}
const setup = async () => (await fetch(`${t.base}/api/setup?fresh=1`, { headers: { cookie: t.api.cookie() } })).json();

test('without a key, with the wrong key or with a strange link, nothing is kept', opts, async () => {
  const link = `http://${host}/blueprint/${TOKEN}`; const key = await connect();
  assert.equal((await post('/builder/progress', { blueprint: link })).status, 401); assert.equal((await post('/builder/progress', { blueprint: link }, await connect('build'))).status, 401);
  for (const wrong of ['', 'hello', `http://evil.example.com/blueprint/${TOKEN}`, `http://${host}/something/${TOKEN}`]) assert.equal((await post('/builder/progress', { blueprint: wrong }, key)).status, 400, wrong);
  assert.equal((await setup()).blueprint, false); assert.equal(asked, 0, 'and nobody was asked for anything');
});
test('an empty page fills itself in when the course brings the blueprint, and only your Save makes it count', opts, async () => {
  const key = await connect(); const s = screen(t, { live: true });
  try {
    await s.open('/setup/you'); await s.until((x) => /I did the interview/.test(x), 'the empty page');
    const r = await post('/builder/progress', { blueprint: `http://${host}/blueprint/${TOKEN}?from=mail` }, key); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true }, 'it hears nothing back');
    await s.until((x) => /This came from your interview/.test(x), 'the filled in page');
    assert.equal(s.field('Its name').value, 'Ruby'); assert.equal(s.field('Your first name').value, 'Sam'); assert.match(s.field('Never').value, /Send a quote without me/);
    const now = await setup(); assert.equal(now.blueprint, true); assert.equal(now.plan, null, 'nothing is saved yet'); assert.ok(!JSON.stringify(now).includes(TOKEN), 'the link stays on the server');
  } finally { s.close(); }
});
test('later it is simply there, you can start empty, and a blueprint that won’t open still leaves both ways', opts, async () => {
  let s = screen(t); await s.open('/setup/you'); await s.until((x) => /This came from your interview/.test(x), 'the form'); assert.equal(s.field('Its name').value, 'Ruby');
  s.press('Start empty instead'); await s.until((x) => !/This came from your interview/.test(x), 'an empty form'); assert.notEqual(s.field('Its name').value, 'Ruby');
  up = false;
  try { s = screen(t); await s.open('/setup/you'); await s.until((x) => /could not be opened/.test(x) && /I did the interview/.test(x) && /I’ll fill it in here/.test(x), 'what went wrong, and both ways'); } finally { up = true; }
});
test('your builder reads it without a link, and once you saved, your own version stays', opts, async () => {
  const r = await (await post('/builder/blueprint', {}, await connect('build'))).json(); assert.equal(r.plan.agent.name, 'Ruby');
  r.plan.agent.name = 'Pearl'; await t.api('POST', '/api/setup/plan', { plan: r.plan });
  await post('/builder/progress', { blueprint: `http://${host}/blueprint/${TOKEN}` }, await connect());
  const s = screen(t); await s.open('/setup/you'); await s.until((x) => /Pearl works for Sam/.test(x), 'the saved one'); assert.equal((await setup()).plan.agent.name, 'Pearl');
});

test('connected to the course, the app sends you back to your lesson and never on to its own next step', opts, async () => {
  await t.sql(`UPDATE access_tokens SET revoked_at = now() WHERE kind = 'progress'`); assert.equal((await setup()).course, null, 'on its own, the app leads the way');
  let s = screen(t); await s.open('/setup/you'); await s.until((x) => /Pearl works for Sam/.test(x), 'the step'); assert.doesNotMatch(s.text(), /Open my lesson/);
  await connect(); assert.equal((await setup()).course, 'https://app.aicommandcenter.io/build');
  const [me] = await t.sql('SELECT id FROM users LIMIT 1');
  const audit = { ok: true, passed: true, at: new Date().toISOString(), by: 'app', tests: [{ key: 'x', title: 'It opens from the internet', state: 'ok', seen: 'It answered.' }] };
  await t.sql(`INSERT INTO kv (user_id, key, data) VALUES ($1, 'audits', $2) ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data`, [me.id, JSON.stringify({ live: audit })]);
  s = screen(t); await s.open('/setup/live'); await s.until((x) => /Back to your next lesson/.test(x), 'the way back'); assert.match(s.text(), /Open my lesson/); assert.doesNotMatch(s.text(), /Next: /);
  s = screen(t); await s.open('/'); await s.until((x) => /Go to your next lesson/.test(x), 'the card on Home');
});
