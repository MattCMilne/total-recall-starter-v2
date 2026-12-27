// The right day. A file that was downloaded today is not from today, and nine in the evening in New York is not tomorrow.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts, sleep, DB } from './kit.js';
import { dayOfFile } from '../server/library/dates.js';
import { told, dawn, readMoment, dayOf } from '../server/day.js';

const NY = 'America/New_York'; const NOW = Date.parse('2026-12-26T18:00:00-05:00'); const DOWNLOADED = new Date(NOW - 60_000);
const from = (name, text = 'Nothing in here says when.', { file = DOWNLOADED, zone = NY, made } = {}) => { const r = dayOfFile({ name, text, file, zone, made, now: NOW }); return [told(r.at, zone), r.from]; };

test('a file: the day inside it wins, then the day in its name, and the day on the file comes last', () => {
  const mail = (date) => `From: Dana Whitfield <dana@example.com>\nTo: Sam\n${date}\nSubject: The second room\n\nThe second room opens on Wednesday, June 3, 2026.`;
  assert.deepEqual(from('mail.txt', mail('Date: Wed, April 22, 2026')), ['2026-04-22', '']);
  assert.deepEqual(from('mail.txt', mail('Date: Thu, 23 Apr 2026 01:14:00 +0000')), ['2026-04-22 21:14', ''], 'the evening before, where Sam lives');
  assert.deepEqual(from('mail.txt', mail('Sent: Wednesday, April 22, 2026 9:14 PM')), ['2026-04-22 21:14', '']);
  assert.deepEqual(from('mail.txt', mail('Date:\nApril 22, 2026')), ['2026-04-22', '']);
  assert.deepEqual(from('2026-04-22 Dana.txt'), ['2026-04-22', '']); assert.deepEqual(from('20260422_scan.pdf'), ['2026-04-22', '']); assert.deepEqual(from('invoice 20261399.pdf')[1], 'today', 'a number is not a day');
  assert.deepEqual(from('GMT20260513-013000_Recording.vtt'), ['2026-05-12 21:30', ''], 'Zoom writes London time in the name');
  assert.deepEqual(from('Letter.docx', 'Juniper Studio\n123 Ninth Street\n\nApril 22, 2026\n\nDear Sam,'), ['2026-04-22', '']);
  assert.deepEqual(from('Texts.txt', 'Text messages with Dana Whitfield, May 12, 2026\n\n4:02 PM Dana: 17th it is'), ['2026-05-12', '']);
  assert.deepEqual(from('Invoice.pdf', 'INVOICE 1042\nDue date: May 22, 2026\nInvoice date: April 22, 2026'), ['2026-04-22', ''], 'not the day it is due');
});
test('a file: a plan is not a date, and what is only a guess says so', () => {
  for (const line of ['The second room opens June 3, 2026', 'This agreement is effective January 1, 2020', 'Photos are due by May 27, 2026', 'Sam was born March 3, 1984']) assert.equal(from('plan.txt', `${line}\nMore words.`)[1], 'today', line);
  assert.deepEqual(from('old notes.txt', undefined, { file: new Date('2026-04-22T16:00:00Z') }), ['2026-04-22', 'file'], 'the day it was saved, and it says that is all it knows');
  assert.deepEqual(from('contract.pdf', undefined, { made: new Date('2026-04-22T14:00:00Z') }), ['2026-04-22 10:00', 'file'], 'a PDF knows when it was made, and that beats the download');
  assert.deepEqual(from('Call with Dana May 12.vtt', 'WEBVTT', { file: new Date('2026-05-12T18:00:00Z') }), ['2026-05-12', '']);
  assert.deepEqual(from('Call with Dana May 12.vtt', 'WEBVTT'), ['2026-05-12', 'file'], 'half a year later the year is a guess'); assert.deepEqual(from('Party December 28.txt'), ['2025-12-28', 'file'], 'never a day that is still to come');
  assert.deepEqual(from('prices.csv', 'item,price\nCedar,2026-01-02', { file: new Date('2026-04-22T16:00:00Z') }), ['2026-04-22', 'file'], 'a table is full of dates');
  // 4/5 is April 5 in Ohio, May 4 in London, and in Toronto nobody can tell.
  const short = 'From: Dana\nDate: 4/5/2026\nSubject: x'; assert.equal(from('m.txt', short)[0], '2026-04-05'); assert.equal(from('m.txt', short, { zone: 'Europe/London' })[0], '2026-05-04'); assert.equal(from('m.txt', short, { zone: 'America/Toronto' })[1], 'today');
});
test('a day begins and ends on the owner’s own clock', () => {
  assert.equal(dawn({ y: 2026, mo: 5, d: 12 }, NY).toISOString(), '2026-05-12T04:00:00.000Z'); assert.equal(dawn({ y: 2026, mo: 12, d: 31 }, NY, 1).toISOString(), '2027-01-01T05:00:00.000Z');
  assert.equal(readMoment('2026-05-12', NY).toISOString(), '2026-05-12T16:00:00.000Z'); assert.equal(readMoment('2026-05-12 21:30', NY).toISOString(), '2026-05-13T01:30:00.000Z', 'the way your agent hears it, it can also say it'); assert.equal(readMoment('2026-02-30', NY), null);
});

let t; before(async () => { if (DB) { t = await startApp({ admin: true }); await t.api.login(); } }); after(() => t?.stop());
const drop = async (name, text, saved = new Date()) => (await (await fetch(`${t.base}/api/library/document`, { method: 'POST', headers: { origin: t.base, cookie: t.api.cookie(), 'content-type': 'text/plain', 'x-file-name': encodeURIComponent(name), 'x-file-date': saved.toISOString() }, body: text })).json());
const find = async (q) => (await t.api('GET', `/api/library/search?q=${encodeURIComponent(q)}`)).json.results; const today = () => dayOf(Date.now(), NY);
const APRIL = 'From: Dana Whitfield <dana@example.com>\nTo: Sam\nDate: Wed, April 22, 2026\nSubject: The second room\n\nWe have a date for the pottery launch. It is Wednesday, June 3.';

test('an April email downloaded today is an April email, and does not outrank the call in May', opts, async () => {
  const mail = await drop('Email from Dana.txt', APRIL); assert.equal(mail.dateFrom, '');
  await drop('Call with Dana.txt', 'Call with Dana Whitfield, May 12, 2026\n\nDana: the pottery launch moves two weeks, to June 17.');
  const [first, second] = await find('what is the latest on the pottery launch with Dana'); assert.equal(first.title, 'Call with Dana', JSON.stringify([first, second].map((x) => [x.title, x.date, x.score])));
  const seen = (await t.tool('library_search', { query: 'pottery launch Dana' })).results.find((x) => x.title === 'Email from Dana'); assert.equal(seen.date, '2026-04-22'); assert.equal(seen.date_is, undefined);
});
test('a file that says nothing about its day is marked, on the screen and for the agent, and never counts as the newest', opts, async () => {
  await drop('Old price note.txt', 'Dana Whitfield, the price of the clay delivery is 90 dollars.'); await drop('Clay call.txt', 'Call with Dana Whitfield, May 12, 2026\n\nThe price of the clay delivery is now 120 dollars.');
  const r = await find('what is the price of the clay delivery now'); assert.equal(r[0].title, 'Clay call', JSON.stringify(r.map((x) => [x.title, x.score]))); assert.equal(r.find((x) => x.title === 'Old price note').dateFrom, 'today');
  const a = (await t.tool('library_search', { query: 'price of the clay delivery' })).results.find((x) => x.title === 'Old price note'); assert.equal(a.date_is, 'only the day it came in');
  const spring = (await t.tool('library_search', { query: 'price of the clay delivery', after: '2026-04-01', before: '2026-05-31' })).results.map((x) => x.title); assert.ok(spring.includes('Old price note'), 'nobody knows its day, so a search in a month does not hide it'); assert.ok(spring.includes('Clay call'));
});
test('half past nine in the evening is still today, for the agent as well as on the screen', opts, async () => {
  await t.tool('library_save', { title: 'Evening call with Marta', text: 'Marta wants the newsletter out on June 3, all owners.', kind: 'meeting', date: '2026-05-13T01:30:00Z' });
  const [x] = (await t.tool('library_search', { query: 'newsletter all owners Marta' })).results; assert.equal(x.date, '2026-05-12 21:30'); assert.equal((await t.tool('library_open', { id: x.id })).date, '2026-05-12 21:30');
  const row = (await t.api('GET', `/api/library/${x.id}`)).json; assert.equal(row.day, '2026-05-12', 'the same day the window shows');
  assert.match((await t.sql(`SELECT c.content FROM chunks c JOIN sources s ON s.id = c.source_id WHERE s.id = '${x.id}'`))[0].content, /^\[Meeting · Evening call with Marta · 2026-05-12\]/);
  const on = async (after, before) => (await t.tool('library_search', { query: 'newsletter all owners Marta', after, before })).results.some((r) => r.id === x.id);
  assert.equal(await on('2026-05-12', '2026-05-12'), true, 'asked for May 12, it is there'); assert.equal(await on('2026-05-13', '2026-05-13'), false, 'and not on May 13');
  await t.tool('library_save', { title: 'A day without a time', text: 'Luis picks the sign up himself.', kind: 'meeting', date: '2026-05-12' }); assert.equal((await t.tool('library_search', { query: 'Luis picks the sign up' })).results[0].date, '2026-05-12', 'and a day stays that day');
  assert.equal((await t.tool('tasks_list', {})).today, today()); assert.equal((await t.tool('fact_save', { subject: 'Luis', statement: 'Picks up after five' })).as_of, today()); assert.equal((await t.tool('person_save', { name: 'Luis Ortega', facts: ['Picks up after five'] })).facts[0].date, today());
});
test('a wrong day, title or project can be put right, and stays right', opts, async () => {
  await drop('scan0042.txt', 'The kiln repair costs 380 dollars and takes nine days.'); await drop('Kiln in May.txt', 'Kiln call, May 12, 2026\n\nThe kiln repair is done and it cost 410 dollars.');
  const asked = 'what is the latest on the kiln repair'; const scan = (await find(asked)).find((x) => x.title === 'scan0042'); assert.equal((await find(asked))[0].title, 'Kiln in May');
  const r = await t.api('PATCH', `/api/library/${scan.id}`, { title: 'Kiln repair, second quote', date: today(), project: 'Juniper Studio' }); assert.equal(r.status, 200, r.text); assert.equal(r.json.day, today()); assert.equal(r.json.dateFrom, '');
  const now = await find(asked); assert.equal(now[0].title, 'Kiln repair, second quote', 'its new day counts in the next search'); assert.equal(now[0].project, 'Juniper Studio');
  assert.match((await t.sql(`SELECT content FROM chunks WHERE source_id = '${scan.id}'`))[0].content, new RegExp(`^\\[Document · Juniper Studio · Kiln repair, second quote · ${today()}\\]`)); assert.deepEqual((await t.api('GET', '/api/library/projects')).json, ['Juniper Studio']);
  // The same file again, and a longer version of the same chat: what the owner put right stays.
  await drop('scan0042.txt', 'The kiln repair costs 380 dollars and takes nine days.'); const again = (await t.api('GET', `/api/library/${scan.id}`)).json; assert.deepEqual([again.title, again.day, again.project], ['Kiln repair, second quote', today(), 'Juniper Studio']);
  const chat = (body) => t.api('POST', '/api/import/start', { kind: 'chatgpt', label: 'x' }).then(({ json }) => t.api('POST', '/api/import/batch', { importId: json.id, items: [{ externalId: 'c1', title: 'New chat', occurredAt: '2026-03-01T15:00:00Z', body }] }));
  await chat('Me: which clay for the second room?'); const [c] = await t.sql(`SELECT id FROM sources WHERE external_id = 'c1'`); await t.api('PATCH', `/api/library/${c.id}`, { title: 'Clay for the second room', date: '2026-02-27' }); await chat('Me: which clay for the second room?\n\nChatGPT: Stoneware.');
  const later = (await t.api('GET', `/api/library/${c.id}`)).json; assert.deepEqual([later.title, later.day], ['Clay for the second room', '2026-02-27']); assert.match(later.text, /Stoneware/);
  for (const [bad, why] of [[{ date: '2099-01-01' }, /still to come/], [{ date: 'last week' }, /YYYY-MM-DD/], [{ title: '  ' }, /title/]]) { const no = await t.api('PATCH', `/api/library/${c.id}`, bad); assert.equal(no.status, 400); assert.match(no.json.error, why); }
  assert.equal((await t.browser()('PATCH', `/api/library/${c.id}`, { title: 'x' })).status, 401, 'and only you can do that');
});
test('a meeting that came in under the wrong day is put right by sending it again with the right one', opts, async () => {
  const save = (date) => t.tool('library_save', { title: 'Site walk', text: 'Walked the site with Marta, the drain sits under the porch.', kind: 'meeting', external_id: 'rec-7', ...(date ? { date } : {}) }); await save();
  const seen = async () => (await t.tool('library_search', { query: 'site walk drain under the porch' })).results[0]; assert.equal((await seen()).date_is, 'only the day it came in'); await save('2026-05-04'); const x = await seen(); assert.equal(x.date, '2026-05-04'); assert.equal(x.date_is, undefined);
  await save(); assert.equal((await seen()).date, '2026-05-04', 'and sending it without a day doesn’t undo that'); assert.equal((await t.sql(`SELECT count(*)::int AS n FROM sources WHERE external_id = 'rec-7'`))[0].n, 1);
});
test('the builder can put days and projects right from a list, and never sees the texts', opts, async () => {
  const b = await t.builder(); const list = (await b('GET', '/builder/library?project=none&limit=3')).json; assert.equal(list.items.length, 3); assert.equal(list.next, 3); assert.equal(list.total, list.with_project + list.without_project); assert.ok(!JSON.stringify(list).includes('drain sits under'));
  const { items } = (await b('GET', '/builder/library?project=none')).json; const walk = items.find((x) => x.title === 'Site walk'); assert.equal(walk.date, '2026-05-04'); const call = items.find((x) => x.title === 'Evening call with Marta'); assert.equal(call.date, '2026-05-12 21:30');
  const r = (await b('PATCH', '/builder/library', { items: [{ id: walk.id, project: 'Bayshore HOA' }, { id: call.id, project: 'Bayshore HOA' }, { id: 'nonsense', project: 'x' }] })).json; assert.equal(r.changed, 2); assert.equal(r.problems.length, 1);
  assert.equal((await b('GET', '/builder/library?project=Bayshore%20HOA')).json.items.length, 2); assert.equal((await b('GET', '/builder/library?project=Bayshore%20HOA')).json.items.find((x) => x.id === call.id).date, '2026-05-12 21:30', 'its time is still there');
});
test('the first browser says where you live, and your agent’s clock follows it', opts, async () => {
  assert.equal((await t.api('GET', '/api/me')).json.zoneChosen, false); await t.api('PUT', '/api/settings', { brand: { timeZone: 'America/Los_Angeles' } }); assert.equal((await t.api('GET', '/api/me')).json.zoneChosen, true);
  for (let i = 0; i < 50 && !t.restarts; i++) await sleep(100); assert.equal(t.config.timezone, 'America/Los_Angeles'); assert.equal(t.env.TZ, 'America/Los_Angeles', 'what `date` says in there'); assert.equal(t.restarts, 1);
  await t.api('PUT', '/api/settings', { brand: { timeZone: 'America/Los_Angeles' } }); await sleep(400); assert.equal(t.restarts, 1, 'told once is enough');
  assert.equal((await t.tool('tasks_list', {})).today, dayOf(Date.now(), 'America/Los_Angeles'));
});
test('getting your clock goes unnoticed: a finished step keeps its check, an audit waits, and a message still gets its answer', opts, async () => {
  const [me] = await t.sql('SELECT id FROM users LIMIT 1'); await t.sql(`INSERT INTO kv (user_id, key, data) VALUES ($1, 'audits', $2) ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data`, [me.id, JSON.stringify({ live: { ok: true, passed: true, at: new Date().toISOString(), by: 'you', about: null, tests: [] } })]);
  const now = async () => (await t.api('GET', '/api/setup?fresh=1')).json; assert.equal((await now()).steps[0].done, true); const n = t.restarts; t.restartTakes = 4000;
  await t.api('PUT', '/api/settings', { brand: { timeZone: 'America/Denver' } }); for (let i = 0; i < 50 && t.restarts === n; i++) await sleep(50); assert.equal(t.restarts, n + 1); await sleep(300);
  const s = await now(); assert.equal(s.waking, true); assert.equal(s.steps[0].done, true, 'the app restarts it itself, so nothing is wrong');
  const chat = (await t.api('POST', '/api/conversations', {})).json.id; const [audit, said] = await Promise.all([t.audit('live'), t.say(chat, 'are you there')]);
  assert.equal(audit.of('agent').state, 'ok', audit.of('agent').seen); assert.equal(said.status, 'done'); assert.equal((await now()).waking, false); t.restartTakes = 0;
  // And the other way round: while an audit is busy, the clock waits.
  let clocked = false; t.think = async (q) => { if (/^Who are you/.test(q)) { await t.api('PUT', '/api/settings', { brand: { timeZone: 'America/Chicago' } }); await sleep(600); clocked = t.restarts > n + 1; } return 'I am Ruby. I work for Sam.'; };
  await t.api('POST', '/api/setup/plan', { plan: { owner: { name: 'Sam' }, agent: { name: 'Ruby' }, rules: { never: ['Quote a price'], ask: [], alone: [] } } }); await t.audit('you'); assert.equal(clocked, false, 'not in the middle of an audit');
});

test('a call transcript reads like a conversation, and not a word of it is lost', async () => {
  const { asTalk } = await import('../server/library/talk.js');
  const zoom = 'WEBVTT\r\n\r\n1\r\n00:00:27.500 --> 00:00:31.000\r\nDana Whitfield: Two weeks.\r\n\r\n2\r\n00:00:31.100 --> 00:00:38.000\r\nDana Whitfield: The seventeenth instead.\r\n\r\n3\r\n01:02:03.000 --> 01:02:05.000\r\nSam Rivera: Okay.\r\n';
  assert.equal(asTalk(zoom), '0:27 Dana Whitfield: Two weeks. The seventeenth instead.\n\n1:02:03 Sam Rivera: Okay.', 'one turn for who goes on talking, with the time to find it in the recording');
  assert.equal(asTalk('WEBVTT\nKind: captions\nLanguage: en\n\n00:01.000 --> 00:03.000 align:start\n<v Dana>We push it</v>\n\n00:03.000 --> 00:05.000\n<v Dana>two weeks &amp; a day.</v>'), '0:01 Dana: We push it two weeks & a day.');
  assert.equal(asTalk('1\n00:00:01,000 --> 00:00:03,000\nso the first thing\n\n2\n00:00:03,000 --> 00:00:05,000\nis the kiln.\n\n3\n00:00:06,000 --> 00:00:09,000\nIt is late.'), '0:01 so the first thing is the kiln.\n\n0:06 It is late.', 'nobody named: a sentence stays in one piece');
  for (const text of ['Sam: call me at 4:02 PM --> maybe later', 'A plain note\n\nwith two lines', '']) assert.equal(asTalk(text), text, 'what isn’t a transcript stays as it is');
});
test('the transcript you drop in is saved that way, under its own day', opts, async () => {
  const { id } = await drop('Call with Dana Whitfield May 12, 2026.vtt', 'WEBVTT\n\n00:00:27.500 --> 00:00:38.000\nDana Whitfield: Two weeks. The seventeenth instead.\n\n00:00:38.500 --> 00:00:46.000\nSam Rivera: Then the pictures can move too.');
  const { text } = await t.tool('library_open', { id }); assert.match(text, /^0:27 Dana Whitfield: Two weeks\. The seventeenth instead\.\s+0:38 Sam Rivera: Then the pictures/); assert.doesNotMatch(text, /-->|WEBVTT/);
  assert.equal((await t.sql('SELECT occurred_at FROM sources WHERE id = $1', [id]))[0].occurred_at.toISOString().slice(0, 10), '2026-05-12');
});
