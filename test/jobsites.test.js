// "This job may use this site." Your agent may ask. You say it once, for one job and one site, and you can take it back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts, AGENT_KEY, DB } from './kit.js';

let t; let brief; let weekly;
before(async () => {
  if (!DB) return;
  t = await startApp({ admin: true }); await t.api.login();
  brief = (await t.api('POST', '/api/jobs', { name: 'Weather and work', when: 'every day at 6am', what: 'Look up the weather.' })).json;
  weekly = (await t.api('POST', '/api/jobs', { name: 'Permits', when: 'every monday at 9am', what: 'Look up the permits.' })).json;
});
after(() => t?.stop());
const agent = { authorization: `Bearer ${AGENT_KEY}` };
const ask = async (job, sites, headers = agent) => { const r = await fetch(`${t.base}/agent/sites`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ job, sites, command: 'curl "https://api.weather.example/v1?key=$(cat key.txt)"' }) }); return { status: r.status, ...(await r.json()) }; };
const waiting = async () => (await t.api('GET', '/api/home')).json.oks;
const listed = async () => (await t.api('GET', '/api/connections')).json.jobSites.map((j) => [j.name, j.may, j.not]);
const press = (row, yes) => t.api('POST', `/api/ok/${row.id}`, { yes });

test('a job may use a site after your OK, and nothing but your OK does it', opts, async () => {
  const first = await ask(brief.id, ['api.weather.example']); assert.equal(first.ok, false);
  const [row] = await waiting(); assert.match(first.note, new RegExp(`/ok/${row.id}`), 'the job can put the link in its report');
  assert.match(row.summary, /May “Weather and work” use api\.weather\.example by itself\?[\s\S]*Sending or changing something still waits[\s\S]*cat key\.txt/);
  await ask(brief.id, ['api.weather.example']); assert.equal((await waiting()).length, 1, 'the next night it is the same question');
  // The key your agent works with can ask. It can't answer, and nobody else can even ask.
  const stranger = t.browser(); assert.equal((await stranger('POST', `/api/ok/${row.id}`, { yes: true }, agent)).status, 401);
  assert.equal((await ask(brief.id, ['api.weather.example'], {})).status, 401); assert.equal((await ask(brief.id, ['api.weather.example'], { cookie: t.api.cookie() })).status, 401);
  assert.equal((await ask(brief.id, ['api.weather.example'])).ok, false);
  assert.equal((await press(row, true)).json.state, 'done'); assert.equal(t.left.length, 0, 'no connected app was involved');
  assert.equal((await ask(brief.id, ['api.weather.example'])).ok, true); assert.equal((await ask(brief.id, ['API.weather.example'])).ok, true);
  assert.deepEqual(await listed(), [['Weather and work', ['api.weather.example'], []]]);
});

test('it is for that job and that site, and for no other', opts, async () => {
  assert.equal((await ask(weekly.id, ['api.weather.example'])).ok, false, 'another job');
  assert.equal((await ask(brief.id, ['evil.example'])).ok, false, 'another site'); assert.equal((await ask(brief.id, ['api.weather.example', 'evil.example'])).ok, false, 'a second one next to it');
  assert.equal((await ask(brief.id, ['x.api.weather.example'])).ok, false, 'a name that only looks like it');
  const n = (await waiting()).length;
  for (const [what, job, sites] of [['no such job', 'job999', ['a.example']], ['no name', brief.id, ['']], ['half a name', brief.id, ['$X.example']], ['nothing', brief.id, []], ['a name of an object', '__proto__', ['a.example']]]) assert.equal((await ask(job, sites)).ok, false, what);
  assert.equal((await waiting()).length, n, 'none of those is a question to you');
  for (let i = 0; i < 12; i++) await ask(brief.id, [`s${i}.example`]);
  assert.ok((await waiting()).length <= 5, 'an odd job can’t fill your screen');
  for (const row of await waiting()) await t.sql(`UPDATE app_requests SET state = 'expired', finished_at = now() WHERE id = $1`, [row.id]);
});

test('no means no until you say otherwise, and a yes can be taken back', opts, async () => {
  await ask(weekly.id, ['permits.example']); await press((await waiting())[0], false);
  const after = await ask(weekly.id, ['permits.example']); assert.match(after.note, /owner said this job may not use permits\.example/); assert.equal((await waiting()).length, 0, 'it does not come back every night');
  await ask(weekly.id, ['other.example', 'permits.example']); assert.equal((await waiting()).length, 0, 'also not with another one next to it');
  assert.deepEqual(await listed(), [['Weather and work', ['api.weather.example'], []], ['Permits', [], ['permits.example']]]);
  await t.api('DELETE', `/api/job-sites/${weekly.id}`); await ask(weekly.id, ['permits.example']); await press((await waiting())[0], true); assert.equal((await ask(weekly.id, ['permits.example'])).ok, true, 'you changed your mind');
  assert.equal((await t.browser()('DELETE', `/api/job-sites/${brief.id}`, undefined, agent)).status, 401);
  await t.api('DELETE', `/api/job-sites/${brief.id}`); const again = await ask(brief.id, ['api.weather.example']); assert.equal(again.ok, false);
  const [row] = await waiting(); assert.match(again.note, new RegExp(row.id), 'and then it is a new question, with a button that works'); assert.equal((await press(row, true)).status, 200);
});

test('a job that is gone takes its sites with it', opts, async () => {
  await t.api('DELETE', `/api/jobs/${weekly.id}`); assert.deepEqual((await listed()).map(([name]) => name), ['Weather and work']);
  assert.equal((await ask(weekly.id, ['permits.example'])).ok, false);
  await ask(brief.id, ['late.example']); const row = (await waiting()).at(-1); await t.api('DELETE', `/api/jobs/${brief.id}`);
  const r = await press(row, true); assert.equal(r.json.state, 'failed'); assert.match(r.json.note, /not on the schedule/); assert.deepEqual(await listed(), []);
});
