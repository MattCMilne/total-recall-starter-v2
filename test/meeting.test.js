// The first conversation: it knows you, its name gets settled there, and only a clear pick changes it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, DB, opts as needsDb } from './kit.js';
import { screen, canShow } from './screen.js';

process.env.DATABASE_URL ||= 'postgres://x:x@127.0.0.1:1/x';
const { cleanPlan, renderSoul, LIMITS } = await import('../server/plan.js');
const { meetingNote } = await import('../server/meeting-note.js');
const opts = { skip: needsDb.skip || (canShow ? false : 'This Node is too old for the screens') };
const PLAN = { owner: { name: 'Sam', about: 'Builds decks in Ohio' }, agent: { name: 'Ruby', voice: 'Dry and quick', avoid: ['synergy'] }, rules: { never: ['Quote a price'], ask: [], alone: [] }, northStar: 'Home by six', firstJob: { title: 'Quote chaser', oneJob: 'Follow up on quotes' } };
let t;
const seen = [];
before(async () => { if (opts.skip) return; t = await startApp({ admin: true, think: (text, run) => { seen.push([text, run.instructions]); return 'Hey Sam!'; } }); await t.api.login(); });
after(() => t?.stop());
const setup = async () => (await fetch(`${t.base}/api/setup?fresh=1`, { headers: { cookie: t.api.cookie() } })).json();

test('the personality has a voice, puts the owner’s wishes on top, and always fits', () => {
  const soul = renderSoul(cleanPlan(PLAN));
  assert.match(soul, /You are Ruby\. You work for Sam\./); assert.ok(soul.indexOf('Dry and quick') < soul.indexOf('sharp friend'), 'what they asked for comes first'); assert.match(soul, /Never say: synergy/);
  assert.match(soul, /Swearing is fine when it lands, now and then, and only with Sam/); assert.match(soul, /anything you write for others[\s\S]*No swearing/);
  const clean = renderSoul(cleanPlan({ ...PLAN, agent: { ...PLAN.agent, swears: false } })); assert.match(clean, /You don’t swear\./); assert.doesNotMatch(clean, /shit/i);
  const full = renderSoul(cleanPlan({ owner: { name: 'S'.repeat(60), about: 'a'.repeat(700) }, agent: { name: 'R'.repeat(40), voice: 'v'.repeat(400), avoid: Array(8).fill('w'.repeat(120)) }, northStar: 'n'.repeat(300), examples: Array(6).fill({ them: 't'.repeat(200), agent: 'g'.repeat(300) }) }));
  assert.ok(full.length <= LIMITS.soul, `${full.length}`);
});
test('without a name it asks for one, and Ace is a name like any other', () => {
  const none = cleanPlan({ ...PLAN, agent: { name: '' } }); assert.equal(none.agent.named, false); assert.equal(cleanPlan(none).agent.named, false, 'still true after saving it again');
  assert.match(meetingNote(none), /You don’t have one yet/); assert.doesNotMatch(meetingNote(none), /Ace/);
  const ace = cleanPlan({ ...PLAN, agent: { name: 'Ace' } }); assert.equal(ace.agent.named, true); assert.match(meetingNote(ace), /Ace is the one they gave you/);
});
test('one button starts the first conversation, and every message in it knows what it is', opts, async () => {
  await t.api('POST', '/api/setup/plan', { plan: PLAN }); const s = screen(t); await s.open('/setup/hello'); await s.until((x) => /first time you two talk/.test(x), 'the step');
  s.press('Meet Ruby'); await s.until(() => /^\/chat\//.test(s.place.pathname), 'the chat'); const chat = s.place.pathname.split('/').pop(); await t.settled(chat);
  assert.match(seen.at(-1)[0], /It’s Sam\. Nice to finally meet you/); assert.match(seen.at(-1)[1], /very first conversation/); const first = seen.at(-1)[1];
  await t.api('POST', `/api/conversations/${chat}/messages`, { text: 'What else have you got?' }); await t.settled(chat); assert.equal(seen.at(-1)[1], first, 'word for word the same');
  const other = (await t.api('POST', '/api/conversations', {})).json.id; await t.api('POST', `/api/conversations/${other}/messages`, { text: 'Hello again' }); await t.settled(other); assert.doesNotMatch(seen.at(-1)[1], /very first conversation/, 'any other chat is just a chat');
  s.press('Settings'); await s.until(() => s.one('.menu-settings'), 'away from the chat, or its clock keeps running'); s.close();
});
test('a new name reaches the app and its own file, and what you wrote by hand stays', opts, async () => {
  await t.api('POST', '/api/setup/agent/soul', { content: `${t.soul}\nRuby loves a good Rubyred sunset.` });
  await t.tool('rename_me', { name: 'Scout' });
  assert.match(t.soul, /You are Scout\./); assert.match(t.soul, /Scout loves a good Rubyred sunset/); assert.doesNotMatch(t.soul, /\bRuby\b/);
  const now = await setup(); assert.equal(now.plan.agent.name, 'Scout'); assert.equal(now.agent, 'Scout'); assert.deepEqual(now.plan.rules.never, ['Quote a price']);
});
