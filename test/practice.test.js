// Sam's practice files: in with one press, out with one press, and nothing of Sam's counts as yours.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { startApp, opts as needs, sleep, DB } from './kit.js';
import { screen, canShow } from './screen.js';

const opts = canShow ? needs : { skip: 'this one needs Node 22.15 or newer' };
let t; before(async () => { if (DB && canShow) { t = await startApp({ admin: true }); await t.api.login(); } }); after(() => t?.stop());
const state = async () => (await t.api('GET', '/api/practice')).json; const stats = async () => (await t.api('GET', '/api/library')).json;
const count = async (table, where = 'true') => (await t.sql(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0].n;
const load = async (s, part) => { s.press(part === 1 ? 'Load Sam’s files' : 'Add the call and the texts'); await s.until((x) => (part === 1 ? /25 new things in your library/ : /3 new things in your library/).test(x), 'the report'); await s.until((x) => /Practice is on/.test(x), 'the bar'); };

test('the pack is all there, made up, and holds nobody real', () => {
  const dir = new URL('../public/practice/', import.meta.url); const pack = JSON.parse(readFileSync(new URL('pack.json', dir), 'utf8')); assert.deepEqual(pack.files.map((f) => f.file).sort(), readdirSync(dir).filter((f) => f !== 'pack.json').sort());
  const all = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n'); for (const m of all.match(/[\w.+-]+@[\w.-]+/g) || []) assert.match(m, /\.example$|@example\.com$/, m); assert.doesNotMatch(all, /\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/, 'no phone numbers');
});
test('one press and Sam’s files are in, on their own days, with the report you get for your own', opts, async () => {
  await t.api('POST', '/api/library/note', { title: 'The porch', text: 'Marta says the rain pipes over the porch leak again.' }); const before = (await stats()).sources; assert.equal(before, 1);
  const s = screen(t); await s.open('/library'); await s.until((x) => /1 thing saved/.test(x)); s.press('Bring things in'); assert.match(s.text(), /Only want to practice\?/); await load(s, 1); s.press('Close');
  assert.match(s.text(), /25 things in here are Sam’s, made up to practice with/); assert.match(s.text(), /26 things saved, from Jan 14, 2025/); assert.deepEqual((await state()).parts, [1]);
  const [mail] = await t.sql(`SELECT occurred_at, date_from FROM sources WHERE title LIKE '3 Email%'`); assert.equal(mail.occurred_at.toISOString().slice(0, 10), '2026-04-22'); assert.equal(mail.date_from, '');
  await load(s, 2); const now = await state(); assert.deepEqual(now.parts, [1, 2]); assert.equal(now.items, 28); assert.equal(s.has('Add the call and the texts'), false); assert.equal(s.has('Take it all out'), true);
  const days = Object.fromEntries((await t.sql(`SELECT left(title, 6) AS t, occurred_at, date_from FROM sources WHERE kind = 'document'`)).map((x) => [x.t, x.occurred_at.toISOString().slice(0, 10)])); assert.deepEqual([days['4 Call'], days['5 Text'], days['6 Text']], ['2026-05-12', '2026-05-12', '2026-05-13']);
  assert.ok((await stats()).imports.every((i) => !/Sam|Export/i.test(i.label)), 'and “What you brought in” is about your own files');
});
test('your agent sees the mark, on the hit and on the open page', opts, async () => {
  const r = await t.tool('library_search', { query: 'when does the second pottery room open' }); const hit = r.results.find((x) => /Email from Dana/.test(x.title)); assert.equal(hit.practice, true); assert.match(r.note, /made up for a lesson, not the owner’s own life/); assert.equal((await t.tool('library_open', { id: hit.id })).practice, true);
  const own = await t.tool('library_search', { query: 'rain pipes over the porch' }); assert.equal(own.results[0].title, 'The porch'); assert.equal(own.results[0].practice, undefined);
  const s = screen(t); await s.open(`/library?q=${encodeURIComponent('second pottery room')}`); await s.until((x) => /Practice, Document, Apr 22, 2026/.test(x), 'the mark on the screen');
  s.all('button.item').find((b) => /Headline for the pottery room/.test(b.textContent)).click(); await s.until(() => s.one('.dialog .about'), 'the window'); assert.match(s.one('.dialog .about').textContent, /^Practice, ChatGPT, May 5, 2026$/, 'and in its own window'); assert.equal(s.has('Open the original'), false, 'Sam’s chats were never on ChatGPT’s own site');
});
test('no check mark comes from Sam: the step stays open, and its audit asks you to put him away first', opts, async () => {
  const step = async (k) => (await t.api('GET', '/api/setup?fresh=1')).json.steps.find((x) => x.key === k); assert.equal((await step('history')).works, false); assert.match((await step('history')).now, /^1 thing saved\./);
  for (const k of ['history', 'people', 'mirror', 'job']) { const r = await t.api('POST', `/api/audit/${k}`, {}, { 'x-forwarded-for': `198.51.100.${k.length}` }); assert.equal(r.status, 409, k); assert.match(r.json.error, /Take it all out/); }
  assert.equal((await (await t.builder())('POST', '/builder/audit/history')).status, 409, 'for your builder too'); assert.equal((await t.audit('live')).tests.length > 3, true, 'a step that doesn’t look in the library is fine');
});
test('one press and all of it is gone. What was written down meanwhile is yours to tick', opts, async () => {
  // Older than practice, so it is never on the list. And one that has nothing to do with Sam.
  await t.sql(`UPDATE sources SET created_at = now() - interval '1 day' WHERE title = 'The porch'`); await t.sql(`INSERT INTO tasks (user_id, title, created_at) SELECT id, 'Call Dana about the porch', now() - interval '1 day' FROM users`);
  const june3 = await t.tool('fact_save', { subject: 'Juniper Studio opening', statement: 'June 3', as_of: '2026-04-22' }); await t.tool('fact_save', { subject: 'Juniper Studio opening', statement: 'Wednesday, June 17', as_of: '2026-05-12', replaces: june3.id });
  await t.tool('fact_save', { subject: 'My truck', statement: 'Needs new tires' }); await t.tool('person_save', { name: 'Dana Whitfield', relationship: 'Client' }); await t.tool('task_save', { title: 'Page for the eight wheels at the pottery', due_on: '2026-05-20' }); await t.tool('library_save', { title: 'Dentist', text: 'Thursday at four.' });
  t.think = () => 'June 17.'; const chat = (await t.api('POST', '/api/conversations', {})).json.id; await t.say(chat, 'When does Dana Whitfield open?');
  const made = (await state()).made; const on = (sam) => made.filter((x) => x.sam === sam).map((x) => x.text.replace(/[,:].*/, '')).sort(); assert.deepEqual(on(true).filter((x) => !/^When/.test(x)), ['Dana Whitfield', 'Juniper Studio opening', 'Page for the eight wheels at the pottery']); assert.deepEqual(on(false), ['Dentist', 'My truck']); assert.deepEqual(made.map((x) => x.sam), [true, true, true, true, false, false], 'the likely ones on top');
  assert.ok(!made.some((x) => /about the porch|The porch/.test(x.text)), 'what was there before is not on the list');
  const s = screen(t); await s.open('/library'); await s.until((x) => /Practice is on/.test(x)); s.press('Take it all out'); await s.until((x) => /Tick what was only for practice\. The rest is yours and stays\./.test(x), 'the list'); const rows = s.all('.ticks label'); assert.equal(rows.length, 6); assert.deepEqual(rows.filter((l) => l.querySelector('input').checked).map((l) => l.textContent), [], 'nothing is ticked for you');
  const named = rows.filter((l) => /with a name from Sam’s files$/.test(l.textContent)); assert.equal(named.length, 4, rows.map((l) => l.textContent).join(' | ')); for (const l of named) l.querySelector('input').click();
  s.press('Take it all out'); await s.until((x) => /Practice is out, and 4 things you ticked\. What is here is yours\. Ticked a wrong one\? System check brings it back\./.test(x), 'the all clear'); await s.until((x) => /2 things saved/.test(x)); assert.doesNotMatch(s.text(), /Practice is on|Sam|Juniper/);
  assert.equal(await count('imports', 'practice > 0'), 0); assert.equal(await count('sources', `body ILIKE '%dana%' OR title ILIKE '%dana%' OR kind = 'document'`), 0, 'nothing of Sam’s is left, not even a hidden mark'); assert.equal(await count('chunks', `content ILIKE '%whitfield%'`), 0);
  assert.deepEqual((await t.api('GET', '/api/facts')).json.map((f) => f.subject), ['My truck'], 'and the date that was replaced doesn’t come back'); assert.equal(await count('people'), 0); assert.equal(await count('conversations'), 0); assert.deepEqual((await t.api('GET', '/api/tasks')).json.map((x) => x.title), ['Call Dana about the porch']);
  assert.deepEqual((await t.sql('SELECT title FROM sources WHERE deleted_at IS NULL AND kind <> \'fact\' ORDER BY title')).map((x) => x.title), ['Dentist', 'The porch']);
});
test('your own things stay, also when a name from Sam’s files is in them. And a wrong tick comes back whole, with nothing of Sam’s', opts, async () => {
  // Maz tried this: a roofer called Luis, a daughter called Nora and an accountant called Marta were ticked, went for good, and Bring back found nothing.
  const old = new Set([...(await state()).made, ...(await t.sql('SELECT id::text FROM sources'))].map((x) => x.id)); const s = screen(t); await s.open('/library'); await s.until((x) => /2 things saved/.test(x)); s.press('Bring things in'); await load(s, 1); s.press('Close');
  const note = async (title, text) => (await t.api('POST', '/api/library/note', { title, text })).json.id; const roofer = await note('Roofer', 'Luis from Hilltop Roofing wants 12,400 for the back slope.'); await note('Dance', 'Nora has dance until six on Thursday.'); await t.api('PATCH', `/api/library/${roofer}`, { date: '2026-05-04', project: 'House' });
  await t.api('POST', '/api/people', { name: 'Marta Kowalski', relationship: 'Our accountant', facts: ['Wants the receipts by the 5th'] }); await t.tool('task_save', { title: 'Call Luis about the gutters', due_on: '2026-06-01' }); await t.api('POST', '/api/facts', { subject: 'Back slope', statement: 'Luis starts June 8', as_of: '2026-05-06' });
  t.think = () => 'He said the 8th.'; const chat = (await t.api('POST', '/api/conversations', {})).json.id; await t.say(chat, 'When does Luis start on the roof?');
  await t.sql(`INSERT INTO sources (user_id, kind, external_id, title, body, content_hash) SELECT id, 'chat', 'phone-abc', 'On your phone', 'Me: Did Marta call?', 'x' FROM users`); await t.sql(`INSERT INTO job_runs (user_id, job, about, made, place) SELECT id, 'quotes', 'Luis, the back slope', 'A reply in the chat', 'chat' FROM users`);
  const mine = (await state()).made; const types = [...new Set(mine.map((x) => x.type))].sort(); assert.deepEqual(types, ['chat', 'fact', 'note', 'person', 'phone', 'run', 'task'], 'one of every kind'); assert.ok(mine.every((x) => x.sam), 'and every one of them has a name from Sam’s files in it');
  const all = async () => ({ facts: (await t.api('GET', '/api/facts')).json.length, people: await count('people', 'archived_at IS NULL'), tasks: await count('tasks'), chats: await count('conversations'), said: await count('messages'), runs: await count('job_runs'), saved: await count('sources', 'deleted_at IS NULL AND import_id IS NULL') }); const before = await all();
  s.press('Take it all out'); await s.until((x) => /The rest is yours and stays/.test(x), 'the list'); s.press('Take it all out'); await s.until((x) => /Practice is out\. What is here is yours\./.test(x)); assert.deepEqual(await all(), before, 'nothing ticked, nothing of yours gone'); assert.equal(await count('imports', 'practice > 0'), 0);
  // And now somebody ticks all of it. There is no nightly copy with it in, and it comes back all the same.
  const again = (await t.api('POST', '/api/import/start', { kind: 'chatgpt', label: 'Sam', practice: 1 })).json.id; await t.api('POST', '/api/import/batch', { importId: again, items: [{ externalId: 'sam-1', title: 'Dana launch', body: 'Dana opens on June 3.' }] }); await t.sql(`UPDATE imports SET created_at = now() - interval '1 hour' WHERE practice > 0`);
  const picks = (await state()).made.filter((x) => x.sam); assert.deepEqual(picks.map((x) => `${x.type}: ${x.text}`).sort(), mine.map((x) => `${x.type}: ${x.text}`).sort()); assert.equal((await t.api('POST', '/api/practice/out', { also: picks })).json.also, picks.length); assert.equal((await all()).saved < before.saved, true); assert.deepEqual((await t.api('GET', '/api/library/search?q=hilltop+roofing')).json.results, [], 'gone from the search');
  assert.doesNotMatch(JSON.stringify(await t.tool('library_search', { query: 'Luis Hilltop Roofing back slope' })), /12,400/, 'and your agent can’t find it either'); t.disk = {}; await t.sql(`DELETE FROM set_aside WHERE thing <> ALL('{${picks.map((x) => x.id).join(',')}}'::text[])`); // what the test above took out
  const c = screen(t); await c.open('/check'); await c.until((x) => /Load a copy/.test(x)); c.press('Bring back something I removed'); await c.until((x) => /This is what you removed in the last nine days\./.test(x), 'the list'); assert.equal(c.all('.ticks label').length, picks.length); assert.doesNotMatch(c.one('.ticks').textContent, /Dana/, 'Sam’s own files are not in it'); for (const l of c.all('.ticks input')) l.click(); c.press('Bring back what is ticked'); await c.until((x) => new RegExp(`${picks.length} things are back where they were`).test(x));
  assert.deepEqual(await all(), before, 'every one of them, and only them'); assert.equal(await count('imports', 'practice > 0'), 0); assert.equal(await count('set_aside'), 0, 'and nothing is kept twice');
  const n = (await t.api('GET', `/api/library/${roofer}`)).json; assert.deepEqual([n.day, n.project, n.text], ['2026-05-04', 'House', 'Luis from Hilltop Roofing wants 12,400 for the back slope.']); assert.equal((await t.api('GET', '/api/library/search?q=hilltop+roofing')).json.results[0].id, roofer); assert.equal((await t.api('GET', `/api/conversations/${chat}`)).json.messages.at(-1).content, 'He said the 8th.'); assert.deepEqual((await t.api('GET', '/api/people')).json.find((p) => p.name === 'Marta Kowalski').facts.map((f) => f.text), ['Wants the receipts by the 5th']);
  // Tidy up for the ones below.
  await t.sql(`DELETE FROM conversations`); await t.sql(`DELETE FROM job_runs`); await t.sql(`DELETE FROM people`); await t.sql(`DELETE FROM tasks WHERE title ILIKE '%Luis%'`); await t.sql(`DELETE FROM facts WHERE subject = 'Back slope'`); await t.sql(`DELETE FROM sources WHERE id::text <> ALL('{${[...old].join(',')}}'::text[])`);
});
test('and it can all start again', opts, async () => {
  const s = screen(t); await s.open('/library'); await s.until((x) => /2 things saved/.test(x)); s.press('Bring things in'); await load(s, 1); s.press('Close'); await t.sql(`UPDATE sources SET deleted_at = now() WHERE title LIKE '3 Email%'`);
  s.press('Take it all out'); await s.until((x) => /Practice is out\. What is here is yours\./.test(x), 'nothing was written down, so nothing is asked'); await s.until((x) => /2 things saved/.test(x)); assert.equal(await count('sources', `title LIKE '3 Email%'`), 0, 'also what was removed by hand');
});
test('somebody can’t take out more than what is on the list', opts, async () => {
  const s = screen(t); await s.open('/library'); await s.until((x) => /2 things saved/.test(x)); s.press('Bring things in'); await load(s, 1); const [old] = await t.sql(`SELECT id FROM sources WHERE title = 'The porch'`); const [task] = await t.sql('SELECT id FROM tasks');
  const r = (await t.api('POST', '/api/practice/out', { also: [{ type: 'note', id: old.id }, { type: 'task', id: task.id }, { type: 'users', id: old.id }] })).json; assert.deepEqual(r, { removed: 25, also: 0 }); assert.equal(await count('sources', `title = 'The porch'`), 1); assert.equal(await count('tasks'), 1); assert.equal((await t.browser()('POST', '/api/practice/out', {})).status, 401);
});
test('a wrong file of your own comes out again too, and only what it brought', opts, async () => {
  const start = async (label) => (await t.api('POST', '/api/import/start', { kind: 'chatgpt', label })).json.id; const put = (importId, ...ids) => t.api('POST', '/api/import/batch', { importId, items: ids.map((x) => ({ externalId: x, title: `Chat ${x}`, body: `Me: something about ${x} and the deck` })) });
  const mine = await start('mine.zip'); await put(mine, 'a', 'b'); await t.api('POST', '/api/import/finish', { importId: mine }); const wrong = await start('not mine.zip'); await put(wrong, 'b', 'x', 'y'); await t.api('POST', '/api/import/finish', { importId: wrong });
  const s = screen(t); await s.open('/library'); await s.until((x) => /What you brought in/.test(x)); s.one('details').open = true; const row = s.all('.item').find((x) => /not mine\.zip/.test(x.textContent)); row.querySelector('button').click(); await s.until((x) => /What it added goes out of your library: 2 things/.test(x)); s.press('Take it out'); await s.until((x) => /2 things taken out/.test(x));
  assert.deepEqual((await t.sql(`SELECT external_id AS x FROM sources WHERE kind = 'chatgpt' ORDER BY 1`)).map((r) => r.x), ['a', 'b']); const again = await start('not mine.zip'); assert.equal((await put(again, 'x')).json.added, 1, 'and the same file can be dropped again');
});
test('left in for a day, System check says so', opts, async () => {
  const s = screen(t); await s.open('/library'); await s.until((x) => /things saved/.test(x)); s.press('Bring things in'); await load(s, 1); const seen = async () => (await t.api('GET', '/api/health?fresh=1')).json.problems.find((p) => p.key === 'practice'); assert.equal(await seen(), undefined);
  await t.sql(`UPDATE imports SET created_at = now() - interval '3 days' WHERE practice > 0`); assert.match((await seen()).detail, /3 days ago/); await t.api('POST', '/api/practice/out', {}); assert.equal(await seen(), undefined); await sleep(50);
});
