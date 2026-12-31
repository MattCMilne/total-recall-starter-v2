// "Tomorrow at 9" has to mean tomorrow, once. A reminder on the wrong day is worse than a question.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts, DB } from './kit.js';

const { readWhen, sayCron, sayJob } = await import('../server/when.js').catch(() => ({}));
// A Thursday afternoon in Florida.
const NOW = new Date('2026-12-24T20:15:00Z'); const zone = 'America/New_York';
const read = (when) => { try { const r = readWhen(when, { zone, now: NOW }); return r.schedule; } catch (err) { if (!err.status) throw err; return `refused: ${err.message}`; } };

test('once means once, on the day you said, on your own clock', () => {
  for (const [when, want] of [['tomorrow at 9am', '2026-12-25T09:00'], ['march 3 at 9am', '2027-03-03T09:00'], ['on 3 March at 14:30', '2027-03-03T14:30'], ['friday december 25 at 8am', '2026-12-25T08:00'], ['tonight at 8', '2026-12-24T20:00'], ['today at 5pm', '2026-12-24T17:00'], ['2027-01-05 07:15', '2027-01-05T07:15'], ['in 3 days at 9am', '2026-12-27T09:00']]) assert.equal(read(when), want, when);
  const soon = readWhen('in 2 hours', { zone, now: NOW }); assert.equal(soon.once, true); assert.equal(soon.schedule, '2026-12-24T22:15:00.000Z', 'not every two hours, for ever');
  assert.match(read('today at 9am'), /already over/); assert.match(read('february 30 at 9am'), /There is no February 30/); assert.match(read('thursday december 25 at 8am'), /is a Friday, not a Thursday/);
});

test('what repeats, repeats the way you said it', () => {
  const table = { 'On the 1st of every month at 9am': '0 9 1 * *', 'every Friday at 4pm': '0 16 * * 5' /* the course asks for these two, word for word */, 'weekdays at 7:30': '30 7 * * 1-5', 'every day at 9am': '0 9 * * *', 'every sunday at 5pm': '0 17 * * 0', 'every monday and thursday at 8am': '0 8 * * 1,4', 'the 1st of every month at 9am': '0 9 1 * *', 'monthly on the 1st at 9am': '0 9 1 * *', 'quarterly at 9am': '0 9 1 1,4,7,10 *', 'last day of every month at 5pm': '0 17 L * *', 'every 15 minutes': '*/15 * * * *', 'every 15 minutes between 8am and 6pm on weekdays': '*/15 8-17 * * 1-5', 'every january 1 at 9am': '0 9 1 1 *', '30 7 * * 1-5': '30 7 * * 1-5' };
  for (const [when, want] of Object.entries(table)) assert.ok([want, want === '*/15 * * * *' ? 'every 15m' : want].includes(read(when)), `${when}: ${read(when)}`);
});

test('what the scheduler can’t do is refused, with something that works', () => {
  for (const when of ['every other friday at 9am', 'first monday of the month at 9am', 'biweekly on friday at 9am', 'every 2 weeks on monday at 9am', 'every 31st at 9am', 'every minute', 'someday', 'soon', 'at noon', 'monday 9:00', 'at 5', 'every full moon at 9am', '']) {
    const said = read(when); assert.match(said, /^refused: /, `${when} became ${said}`); assert.match(said, /“[^”]+”|\d/, when);
  }
});

test('the words you read back say when it really goes', () => {
  assert.equal(sayCron('30 7 * * 1-5'), 'Weekdays at 7:30 AM'); assert.equal(sayCron('0 17 * * 0'), 'Every Sunday at 5:00 PM');
  assert.equal(sayJob({ schedule: { kind: 'once', run_at: '2026-12-25T09:00' } }, zone), 'Once, Friday, December 25, 2026 at 9:00 AM');
});

// And through the doors your agent and Claude Code or Codex really use.
let t; let as; before(async () => { if (DB) { t = await startApp({ admin: true }); await t.api.login(); as = await t.builder(); } }); after(() => t?.stop());
const make = async (when, name = `Test ${when}`) => { const r = await as('POST', '/builder/jobs', { name, when, what: 'Say hello.', to: 'app' }); return { ...r, job: t.jobs.find((j) => j.name === name) }; };

test('every phrase that went wrong before is now right or refused, all the way into the scheduler', opts, async () => {
  const years = [0, 1, 2].map((d) => new Date(Date.now() + d * 86400_000 - 43200_000).getUTCFullYear()); // tomorrow there can still be this year when it is already the next one in UTC
  const once = await make('tomorrow at 9am'); assert.equal(once.status, 200, JSON.stringify(once.json)); assert.match(once.job.asked, new RegExp(`^(?:${years.join('|')})-\\d\\d-\\d\\dT09:00`)); assert.match(JSON.stringify(once.json), /Once, /);
  assert.match((await make('march 3 at 9am')).job.asked, /^\d{4}-03-03T09:00/);
  assert.equal((await make('quarterly at 9am')).job.asked, '0 9 1 1,4,7,10 *'); assert.equal((await make('monthly on the 1st at 9am')).job.asked, '0 9 1 * *');
  assert.ok((await make('every 15 minutes')).job, 'that is a fair thing to ask');
  for (const when of ['every other friday at 9am', 'first monday of the month at 9am', 'at noon']) { const r = await make(when); assert.equal(r.status, 400, `${when} was taken as ${r.job?.asked}`); assert.equal(r.job, undefined); assert.match(r.json.error, /Say|say|like|can’t/); }
});

test('your agent gets a refusal as an answer it can act on, not as an error that locks it out', opts, async () => {
  for (let i = 0; i < 3; i++) { const r = await t.tool('job_save', { name: 'Payday', when: 'every other friday at 9am', what: 'Remind me.' }); assert.equal(r.isError, undefined, 'three errors in a row and Hermes shuts this door for a minute'); assert.equal(r.done, false); assert.match(r.problem, /can’t skip weeks/); }
  const ok = await t.tool('job_save', { name: 'Payday', when: 'every friday at 9am', what: 'Remind me.' }); assert.match(JSON.stringify(ok), /Every Friday at 9:00 AM/);
});

test('a reminder that already went off can be made again under the same name', opts, async () => {
  await make('in 20 minutes', 'Call Dana'); const old = t.jobs.find((j) => j.name === 'Call Dana'); old.state = 'completed'; old.enabled = false; old.last_run_at = new Date().toISOString();
  const again = await make('tomorrow at 10am', 'Call Dana'); assert.equal(again.status, 200, JSON.stringify(again.json));
  const now = t.jobs.filter((j) => j.name === 'Call Dana'); assert.equal(now.length, 1); assert.match(now[0].asked, /T10:00$/);
});
