// What you removed: it stays out when an old copy is loaded, you hear about it, and it comes back when you say so.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startApp, opts as needs, sleep, DB } from './kit.js';
import { screen, canShow } from './screen.js';

const opts = canShow ? needs : { skip: 'this one needs Node 22.15 or newer' }; const DIR = '/opt/data/backups/app/';
let t; before(async () => { if (DB && canShow) { t = await startApp({ admin: true }); await t.api.login(); } }); after(() => t?.stop());
const copyOf = async (a = t) => Buffer.from(await (await fetch(`${a.base}/api/backup/app`, { headers: { cookie: a.api.cookie() } })).arrayBuffer());
let place = 0; const load = async (copy, a = t) => (await fetch(`${a.base}/api/backup/restore`, { method: 'POST', headers: { origin: a.base, cookie: a.api.cookie(), 'content-type': 'application/octet-stream', 'x-forwarded-for': `198.51.100.${++place}` }, body: copy })).json(); // four a minute from one place is the most
const note = async (title, text) => (await t.api('POST', '/api/library/note', { title, text })).json.id; const titles = async (q) => (await t.api('GET', `/api/library/search?q=${encodeURIComponent(q)}`)).json.results.map((x) => x.title);
const back = async (items) => (await t.api('POST', '/api/backup/bring-back', { items })).json;
/** A chat goes into the library by itself, a moment after the answer. */
const indexed = async (chat) => { for (let i = 0; i < 100; i++) { if ((await t.sql(`SELECT 1 FROM sources WHERE kind = 'chat' AND external_id = '${chat}' AND deleted_at IS NULL`)).length) return; await sleep(50); } throw new Error('the chat never got into the library'); };
/** A piece of the app by itself, on the same tables. One that waits for itself is stopped after twenty seconds. */
const inside = (code) => execFileSync(process.execPath, ['--input-type=module', '-e', `${code}; process.exit(0);`], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, DATABASE_URL: DB, DATABASE_SCHEMA: t.schema }, timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
let copy; let id;

test('a copy is loaded: what was removed since stays out, is named, and comes back as it was when it is ticked', opts, async () => {
  id = await note('Marta’s porch', 'Marta says the rain pipes over the porch leak again.'); await t.api('PATCH', `/api/library/${id}`, { date: '2026-05-04', project: 'Bayshore HOA' }); await note('The kiln', 'The kiln is late, says Dana.'); copy = await copyOf();
  await t.api('DELETE', `/api/library/${id}`); assert.deepEqual(await titles('rain pipes porch'), []);
  const s = screen(t); await s.open('/check'); await s.until((x) => /Load a copy/.test(x)); s.all('details').at(-1).open = true; const input = s.all('input[type=file]')[0]; input.files = [new File([copy], 'total-recall.ndjson.gz')]; input.fire('change'); await s.until((x) => /what you removed since stays out until you tick it/.test(x), 'the question first'); s.press('Load it');
  await s.until((x) => /You removed 1 thing since that copy was made\. It stays out, unless you tick it\./.test(x), 'the list'); assert.match(s.text(), /Marta’s porch\nNote, May 4, 2026, removed just now/); assert.deepEqual(await titles('rain pipes porch'), [], 'nothing came back by itself');
  s.press('Bring back what is ticked'); await s.until((x) => /Tick what should come back first/.test(x)); s.one('.ticks input').click(); s.press('Bring back what is ticked'); await s.until((x) => /It is back where it was/.test(x));
  assert.deepEqual(await titles('rain pipes porch'), ['Marta’s porch']); const n = (await t.api('GET', `/api/library/${id}`)).json; assert.deepEqual([n.day, n.project, n.text], ['2026-05-04', 'Bayshore HOA', 'Marta says the rain pipes over the porch leak again.']);
  assert.equal((await load(copy)).removed.length, 0, 'and now there is nothing to ask');
});
test('a fact, a person and a chat work the same way, and what is not ticked stays out', opts, async () => {
  const june3 = await t.tool('fact_save', { subject: 'Juniper opening', statement: 'June 3', as_of: '2026-04-22' }); const june17 = await t.tool('fact_save', { subject: 'Juniper opening', statement: 'June 17', as_of: '2026-05-12', replaces: june3.id }); const truck = await t.tool('fact_save', { subject: 'My truck', statement: 'Needs new tires' });
  const dana = await t.tool('person_save', { name: 'Dana Whitfield', facts: ['Likes short texts'] }); t.think = () => 'Cedar lasts twenty years.'; const chat = (await t.api('POST', '/api/conversations', {})).json.id; await t.say(chat, 'How long does a cedar deck last?');
  await indexed(chat); copy = await copyOf();
  for (const f of [june17, truck]) await t.api('DELETE', `/api/facts/${f.id}`); await t.api('DELETE', `/api/people/${dana.id}`); await t.api('PATCH', `/api/conversations/${chat}`, { archived: true }); await t.api('DELETE', `/api/conversations/${chat}`);
  assert.deepEqual((await t.api('GET', '/api/facts')).json.map((f) => f.statement), ['June 3'], 'the older one counts again'); assert.equal((await t.sql(`SELECT count(*)::int AS n FROM sources WHERE kind = 'fact' AND deleted_at IS NULL AND body LIKE '%June 3'`))[0].n, 1, 'and can be found again');
  const r = await load(copy); assert.deepEqual(r.removed.map((x) => `${x.type}: ${x.title}`).sort(), ['chat: How long does a cedar deck last?', 'fact: Juniper opening: June 17', 'fact: My truck: Needs new tires', 'person: Dana Whitfield']);
  assert.equal((await t.api('GET', '/api/facts')).json.length, 1, 'a removed fact used to walk back in with the copy'); assert.equal((await t.api('GET', '/api/conversations')).json.length, 0, 'and so did a chat that was deleted for good');
  assert.deepEqual(await back(r.removed.filter((x) => !/truck/.test(x.title))), { back: 3 }); assert.deepEqual((await t.api('GET', '/api/facts')).json.map((f) => f.statement), ['June 17'], 'only one of the two is true, and the truck stays out');
  const p = (await t.api('GET', '/api/people')).json; assert.deepEqual(p.map((x) => [x.name, x.facts[0].text]), [['Dana Whitfield', 'Likes short texts']]); const c = (await t.api('GET', `/api/conversations/${chat}`)).json; assert.deepEqual(c.messages.map((m) => m.content), ['How long does a cedar deck last?', 'Cedar lasts twenty years.']);
  assert.ok((await titles('cedar deck last')).length >= 1, 'and the chat can be found again');
});
test('a chat that is deleted for good is gone from the library too', opts, async () => {
  const chat = (await t.api('POST', '/api/conversations', {})).json.id; await t.say(chat, 'My locker is number 4471.'); await indexed(chat); assert.equal((await titles('locker 4471')).length, 1); await t.api('PATCH', `/api/conversations/${chat}`, { archived: true }); await t.api('DELETE', `/api/conversations/${chat}`); assert.deepEqual(await titles('locker 4471'), []); assert.equal((await t.sql(`SELECT count(*)::int AS n FROM sources WHERE body LIKE '%4471%'`))[0].n, 0);
});
test('what you remove can come back for nine days, also when no copy ever had it', opts, async () => {
  t.disk = {}; const x = await note('Paint colors', 'Harbor blue for the door, bone white for the trim.'); await t.api('PATCH', `/api/library/${x}`, { date: '2026-05-04' }); await t.api('DELETE', `/api/library/${x}`); assert.deepEqual(await titles('harbor blue door'), []);
  assert.doesNotMatch(gunzipSync(await copyOf()).toString(), /bone white for the trim/, 'removed means it is in no new copy'); assert.doesNotMatch(JSON.stringify(await t.tool('library_search', { query: 'harbor blue door' })), /bone white/, 'and your agent can’t find it');
  const f = await t.tool('fact_save', { subject: 'Gate code', statement: '4471' }); const p = await t.tool('person_save', { name: 'Marta Lind', relationship: 'Neighbor' }); await t.api('DELETE', `/api/facts/${f.id}`); await t.api('DELETE', `/api/people/${p.id}`);
  const s = screen(t); await s.open('/check'); await s.until((y) => /Load a copy/.test(y)); s.press('Bring back something I removed'); await s.until((y) => /This is what you removed in the last nine days/.test(y), 'the list'); assert.match(s.text(), /Paint colors\nNote, May 4, 2026, removed just now/);
  for (const w of [/Paint colors/, /Gate code: 4471/, /Marta Lind/]) s.all('.ticks label').find((l) => w.test(l.textContent)).querySelector('input').click(); s.press('Bring back what is ticked'); await s.until((y) => /3 things are back where they were/.test(y));
  assert.deepEqual(await titles('harbor blue door'), ['Paint colors']); assert.equal((await t.api('GET', `/api/library/${x}`)).json.day, '2026-05-04'); assert.ok((await t.api('GET', '/api/facts')).json.some((y) => y.statement === '4471')); assert.ok((await t.api('GET', '/api/people')).json.some((y) => y.name === 'Marta Lind'));
  // After nine days it is gone, and nothing pretends otherwise.
  await t.api('DELETE', `/api/library/${x}`); await t.sql(`UPDATE set_aside SET removed_at = now() - interval '10 days'`); await t.sql(`UPDATE sources SET deleted_at = now() - interval '10 days' WHERE id = '${x}'`); assert.ok(!(await t.api('GET', '/api/backup/removed')).json.items.some((y) => y.id === x));
  const today = await note('Removed today', 'The mailbox key hangs by the door.'); await t.api('DELETE', `/api/library/${today}`); inside(`const { tidy } = await import('./server/jobs.js'); await tidy()`); assert.deepEqual((await t.sql('SELECT thing FROM set_aside')).map((y) => y.thing), [today], 'the night takes what is older, and nothing else');
});
test('bringing something back gets by on one connection, so the app never waits for itself', opts, async () => {
  const x = await note('Side gate', 'The side gate sticks when it rains.'); await t.api('DELETE', `/api/library/${x}`); const [{ id: me }] = await t.sql('SELECT id FROM users LIMIT 1');
  assert.match(inside(`import { pool } from './server/db.js'; pool.options.max = 1; const { bringBack } = await import('./server/bringback.js'); console.log(JSON.stringify(await bringBack('${me}', [{ type: 'note', id: '${x}', copy: 'aside' }])));`), /\{"back":1\}/); assert.deepEqual(await titles('side gate sticks'), ['Side gate']);
});
test('a fact that comes back says so when you wrote down a newer one since', opts, async () => {
  const old = (await t.api('POST', '/api/facts', { subject: 'Kiln delivery', statement: 'June 3', as_of: '2026-04-22' })).json; await t.api('DELETE', `/api/facts/${old.id}`); await t.api('POST', '/api/facts', { subject: 'kiln delivery', statement: 'June 17', as_of: '2026-05-12' });
  const s = screen(t); await s.open('/check'); await s.until((y) => /Load a copy/.test(y)); s.press('Bring back something I removed'); await s.until((y) => /This is what you removed/.test(y), 'the list'); const row = s.all('.ticks label').find((l) => /Kiln delivery: June 3/.test(l.textContent)); assert.match(row.textContent, /Now it says: June 17, since May 12, 2026\. Bring this back and both count as true\./);
  assert.equal((await t.api('GET', '/api/backup/removed')).json.items.filter((y) => y.now).length, 1, 'and only that one'); s.press('Leave it out');
});
test('what was removed before this app kept things aside comes from last night’s copy, and a broken copy doesn’t hide the good one', opts, async () => {
  const x = await note('Trim colors', 'Moss green for the shutters.'); t.disk[`${DIR}total-recall-2026-12-24-03-04.ndjson.gz`] = await copyOf(); t.disk[`${DIR}total-recall-2026-12-25-03-04.ndjson.gz`] = (await copyOf()).subarray(0, 900); t.disk[`${DIR}notes.txt`] = Buffer.from('not a copy');
  const today = await note('Made and removed today', 'The new gate opens outward.'); await t.api('DELETE', `/api/library/${x}`); await t.api('DELETE', `/api/library/${today}`); await t.sql('DELETE FROM set_aside');
  const s = screen(t); await s.open('/check'); await s.until((y) => /Load a copy/.test(y)); s.press('Bring back something I removed'); await s.until((y) => /This is what you removed/.test(y), 'the list'); const row = s.all('.ticks label').find((l) => /Trim colors/.test(l.textContent)); assert.ok(row); assert.ok(!s.all('.ticks label').some((l) => /removed today/.test(l.textContent))); assert.match(s.text(), /more things? (is|are) gone for good: (it is|they are) in none of the 2 nightly copies/);
  row.querySelector('input').click(); s.press('Bring back what is ticked'); await s.until((y) => /It is back where it was/.test(y)); assert.deepEqual(await titles('moss green shutters'), ['Trim colors']);
});
test('only a real copy, and only the owner', opts, async () => {
  const [paint] = await t.sql(`SELECT id FROM sources WHERE title = 'Trim colors'`); await t.api('DELETE', `/api/library/${paint.id}`); const gone = (await t.api('GET', '/api/backup/removed')).json.items.find((x) => x.id === paint.id); assert.ok(gone);
  for (const name of ['../../../etc/passwd', 'up-00000000-0000-4000-8000-000000000000', 'total-recall-2026-12-24-03-04.ndjson.gz/../../x']) assert.equal((await t.api('POST', '/api/backup/bring-back', { items: [{ ...gone, copy: name }] })).status, 404, name);
  assert.deepEqual(await back([{ type: 'note', id: '00000000-0000-4000-8000-000000000000', copy: gone.copy }]), { back: 0 }, 'something that was never removed'); assert.equal((await t.browser()('GET', '/api/backup/removed')).status, 401); assert.equal((await t.browser()('POST', '/api/backup/bring-back', { items: [gone] })).status, 401);
  const cut = await load(copy.subarray(0, copy.length - 40)); assert.match(cut.error, /cut off|damaged/); assert.match((await load(Buffer.from('hello'))).error, /damaged/);
});
test('a copy moves into a brand new app whole, and nothing is asked there', opts, async () => {
  const other = await startApp({ admin: true }); try { await other.api.login(); const r = await load(copy, other); assert.deepEqual(r.removed, []); assert.equal((await other.api('GET', `/api/library/${id}`)).json.day, '2026-05-04', 'with the day you put right'); assert.equal((await other.api('GET', '/api/facts')).json.length, 2); } finally { await other.stop(); }
});
