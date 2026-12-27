// The whole app against a real Postgres, with a small stand-in for the agent (see kit.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts, DB, OWNER, AGENT_KEY } from './kit.js';

let t; before(async () => { if (DB) t = await startApp(); }); after(() => t?.stop());
const pair = async (body, headers = {}) => (await fetch(`${t.base}/builder/pair`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })).json();

test('only the owner gets in', opts, async () => {
  assert.equal((await t.api('GET', '/api/home')).status, 401);
  assert.equal((await t.api('POST', '/api/login', { email: OWNER.email, password: 'wrong' })).status, 401);
  assert.equal((await t.api.login()).status, 200);
  assert.equal((await t.api('GET', '/api/home')).status, 200);
  assert.equal((await t.api('POST', '/api/conversations', {}, { origin: 'https://evil.example' })).status, 403, 'another website cannot press buttons for you');
});

test('a message gets its answer', opts, async () => {
  const chat = (await t.api('POST', '/api/conversations', {})).json.id;
  assert.match((await t.say(chat, 'hello there')).content, /hello there/);
});

test('your agent finds people, and asks when there are two', opts, async () => {
  assert.equal((await fetch(`${t.base}/mcp`, { method: 'POST', body: '{}' })).status, 401);
  await t.tool('person_save', { name: 'Dana Whitfield', emails: ['dana@example.com'] });
  assert.equal((await t.tool('person_find', { who: 'dana' })).match, 'one');
  await t.tool('person_save', { name: 'Dana Ortiz' });
  assert.equal((await t.tool('person_find', { who: 'dana' })).match, 'several');
  assert.equal((await t.tool('person_find', { who: 'dana@example.com' })).person.name, 'Dana Whitfield');
});

test('the newest fact wins', opts, async () => {
  const old = await t.tool('fact_save', { subject: 'Hourly rate', statement: 'The hourly rate is $85.', as_of: '2025-01-01' });
  await t.tool('fact_save', { subject: 'Hourly rate', statement: 'The hourly rate is $95.', as_of: '2026-01-01', replaces: old.id });
  const facts = (await t.tool('library_search', { query: 'what is the hourly rate' })).facts.map((f) => f.statement).join(' ');
  assert.match(facts, /\$95/); assert.doesNotMatch(facts, /\$85/);
});

test('the newest wins when you ask about now, and a deadline on the list is found', opts, async () => {
  const ago = (d) => new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);
  await t.tool('library_save', { title: 'Service plan', text: 'We charge 290 a year for the service plan.', date: ago(300) });
  await t.tool('library_save', { title: 'Service plan', text: 'The service plan is 340 a year, we charge everyone the same.', date: ago(3) });
  await t.tool('task_save', { title: 'Send the city the footing depth', due_on: ago(-2) });
  assert.match((await t.tool('library_search', { query: 'what do we charge for the service plan now' })).results[0].snippet, /340/);
  assert.equal((await t.tool('library_search', { query: 'when does the city need the footing depth' })).still_owed[0].due_on, ago(-2));
});

test('an AI that helps you build gets its own key, and only its own door', opts, async () => {
  const p = await pair({ name: 'Claude Code' });
  assert.equal((await (await fetch(p.check)).json()).status, 'pending');
  await t.api('POST', `/api/pairings/${p.code}`, { allow: true });
  const { key } = await (await fetch(p.check)).json();
  assert.ok(key); assert.equal((await fetch(p.check)).status, 404, 'the key is given out once');
  const as = (path, k = key) => fetch(t.base + path, { headers: { authorization: `Bearer ${k}` } });
  assert.equal((await as('/builder/status')).status, 200);
  assert.equal((await as('/api/home')).status, 401);
  assert.equal((await as('/builder/status', AGENT_KEY)).status, 401);
  await fetch(`${t.base}/builder/pair`, { method: 'DELETE', headers: { authorization: `Bearer ${key}` } });
  assert.equal((await as('/builder/status')).status, 401);
});

test('the program page sees which steps are done, and nothing else', opts, async () => {
  const p = await pair({ name: 'AI Command Center', scope: 'progress' }, { origin: 'https://app.aicommandcenter.io' });
  await t.api('POST', `/api/pairings/${p.code}`, { allow: true });
  const { key } = await (await fetch(p.check)).json();
  const as = (path) => fetch(t.base + path, { headers: { authorization: `Bearer ${key}`, origin: 'https://app.aicommandcenter.io' } });
  const seen = await as('/builder/progress');
  assert.equal(seen.headers.get('access-control-allow-origin'), '*');
  const says = await seen.json(); assert.deepEqual(Object.keys(says).sort(), ['agent', 'done', 'extra', 'next', 'of']); assert.deepEqual([...says.done, ...says.extra].filter((x) => !/^[a-z]{2,9}$/.test(x)), [], 'names of audits, and nothing they saw');
  for (const door of ['/builder/status', '/builder/people', '/builder/plan', '/mcp', '/api/home', '/api/ok/00000000-0000-4000-8000-000000000000']) assert.ok([401, 405].includes((await as(door)).status), door);
  assert.equal((await fetch(`${t.base}/builder/progress`)).status, 401);
});
