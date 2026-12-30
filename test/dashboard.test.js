// The dashboard on Home: real numbers, empty spots that say so, and one button to design your own.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts as needs, DB } from './kit.js';
import { screen, canShow } from './screen.js';

const opts = canShow ? needs : { skip: 'this one needs Node 22.15 or newer' };
let t; before(async () => { if (DB && canShow) { t = await startApp({ admin: true }); await t.api.login(); } }); after(() => t?.stop());

test('a new app counts nothing it doesn’t have, and says what is missing', opts, async () => {
  const r = (await t.api('GET', '/api/home')).json; assert.equal(r.board.people, 0); assert.equal(r.board.week.length, 7); assert.equal(r.board.week.reduce((n, d) => n + d.n, 0), 0);
  const apps = (await t.api('GET', '/api/home/apps')).json; assert.deepEqual(Object.keys(apps), ['calendar', 'inbox', 'money']); assert.equal(apps.calendar, null); assert.equal(apps.money, null); assert.equal(apps.inbox, 'Gmail', 'the stand-in Composio has that one signed in'); assert.equal((await fetch(`${t.base}/api/home/apps`)).status, 401);
  const s = screen(t); await s.open('/'); await s.until((x) => /Ready to set up/.test(x), 'the dashboard, with Gmail ready'); assert.match(s.text(), /This is your dashboard for now/); assert.equal(s.text().match(/Not connected yet/g).length, 2); assert.doesNotMatch(s.text(), /Your week/, 'no empty chart'); assert.equal(s.all('.stat b').map((b) => b.textContent).join(), '0,0,0,0');
  const say = decodeURIComponent(s.all('.for-now a')[0].href.split('say=')[1]); assert.match(say, /^Help me design my dashboard/); assert.match(say, /one question at a time/); assert.match(say, /Never make up a number/);
});
test('the numbers are the ones in the app, and a card fills its own spot', opts, async () => {
  await t.sql(`INSERT INTO people (user_id, name) SELECT id, 'Dana' FROM users`); await t.sql(`INSERT INTO tasks (user_id, title, due_on) SELECT id, 'Call Dana', current_date - 3 FROM users`);
  await t.sql(`INSERT INTO conversations (user_id, title, hermes_session_id) SELECT id, 'Porch', 'tr-app-x' FROM users`); await t.sql(`INSERT INTO messages (conversation_id, role, content, status) SELECT c.id, 'user', 'hi', 'done' FROM conversations c, generate_series(1, 4)`);
  await t.tool('home_card', { key: 'calendar', title: 'Today', detail: 'Dana at 3.' });
  const r = (await t.api('GET', '/api/home')).json; assert.equal(r.board.people, 1); assert.equal(r.board.week.at(-1).n, 4, 'today is the last one');
  const s = screen(t); await s.open('/'); await s.until((x) => /1 late/.test(x) && /Ready to set up/.test(x), 'the late one'); assert.match(s.text(), /Your week/); assert.equal(s.all('.stat b').map((b) => b.textContent).join(), '1,4,0,1'); assert.match(s.text(), /Dana at 3\./); assert.doesNotMatch(s.text(), /Today’s calendar/); assert.equal(s.text().match(/Not connected yet/g).length, 1, 'money');
});
