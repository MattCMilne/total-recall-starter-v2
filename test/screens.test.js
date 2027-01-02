// What somebody really sees. The screens' own code, on the real app, in a stand-in browser (screen.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, opts as needs, sleep, DB } from './kit.js';
import { screen, canShow } from './screen.js';

const opts = canShow ? needs : { skip: 'this one needs Node 22.15 or newer' };
let t; before(async () => { if (DB && canShow) { t = await startApp({ admin: true }); await t.api.login(); } }); after(() => t?.stop());
const gpt = (id, text) => ({ id, title: `Chat ${id}`, create_time: 1746000000, current_node: 'b', mapping: { a: { id: 'a', parent: null, message: { author: { role: 'user' }, content: { content_type: 'text', parts: [text] }, create_time: 1746000000 } }, b: { id: 'b', parent: 'a', message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['Noted.'] }, create_time: 1746000010 } } } });
const file = (name, data, lastModified = Date.now()) => new File([typeof data === 'string' ? data : JSON.stringify(data)], name, { lastModified });
/** Drops files on the box that is on the screen right now. */
const drop = (s, ...files) => { const p = s.all('input[type=file]').at(-1); p.files = files; p.fire('change'); };
const empty = () => t.sql('DELETE FROM sources; DELETE FROM imports; DELETE FROM facts; DELETE FROM conversations');

test('the app’s script has one name, or it runs twice', () => {
  const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'); assert.equal(/<script type="module" src="([^"]+)"/.exec(page)[1], '/app.js', 'the pages import "../app.js", which is /app.js');
});
test('the report of the very first import stays on the screen, with the library underneath', opts, async () => {
  await empty(); const s = screen(t); await s.open('/library'); await s.until((x) => /Drop your files here/.test(x), 'the box');
  drop(s, file('conversations.json', [gpt('a', 'How long do cedar decks last?'), gpt('b', 'Dana wants eight wheels')]), file('scan0042.txt', 'The kiln repair costs 380 dollars.'));
  await s.until((x) => /3 new things in your library/.test(x), 'the report'); await sleep(1500); const now = s.text();
  assert.match(now, /3 new things in your library/, 'still there'); assert.match(now, /3 things saved, from/, 'and the library is there too'); assert.match(now, /One file has no day in it, so it carries today’s: “scan0042\.txt”/); assert.doesNotMatch(now, /Drop your files here/);
  // The next file goes into the same box, and the report is about that one.
  drop(s, file('conversations.json', [gpt('a', 'How long do cedar decks last?'), gpt('c', 'One more')])); await s.until((x) => /1 new thing in your library/.test(x), 'the second report'); await s.until((x) => /4 things saved/.test(x));
});
test('a wrong day is put right in the window of the item itself', opts, async () => {
  const s = screen(t); await s.open('/library'); await s.until((x) => /came in/.test(x), 'the file without a day'); s.all('button.item').find((b) => /scan0042/.test(b.textContent)).click();
  await s.until((x) => /doesn’t say which day it is from/.test(x)); s.press('Change'); s.type('Title', 'Kiln repair, first quote'); s.type('Day', '2026-05-04'); s.type('Project', 'Juniper Studio'); s.press('Save');
  await s.until((x) => /Document, Juniper Studio, May 4, 2026/.test(x), 'the new day'); assert.doesNotMatch(s.text(), /doesn’t say which day/); assert.match(s.one('.dialog h2').textContent, /^Kiln repair, first quote$/); await s.until(() => s.all('main .item').some((b) => /Kiln repair, first quote.*May 4, 2026/s.test(b.textContent)), 'the list behind it, changed too');
  const [row] = await t.sql(`SELECT title, date_from, fixed FROM sources WHERE title LIKE 'Kiln%'`); assert.equal(row.date_from, ''); assert.deepEqual([...row.fixed].sort(), ['date', 'project', 'title']);
});
test('a new title alone doesn’t turn a guessed day into a sure one', opts, async () => {
  const s = screen(t); await s.open('/library'); await s.until((x) => /things saved/.test(x)); s.press('Bring things in'); drop(s, file('receipt.txt', 'Paid 412 dollars for 1,250 brochures.')); await s.until((x) => /1 new thing/.test(x)); s.press('Close');
  await s.until(() => s.all('button.item').some((b) => /receipt/.test(b.textContent))); s.all('button.item').find((b) => /receipt/.test(b.textContent)).click(); await s.until((x) => /doesn’t say which day/.test(x)); s.press('Change'); s.type('Title', 'Brochures, receipt'); s.press('Save'); await s.until(() => s.one('.dialog h2').textContent === 'Brochures, receipt');
  assert.match(s.text(), /doesn’t say which day/); s.press('This day is right'); await s.until((x) => !/doesn’t say which day/.test(x)); assert.equal((await t.sql(`SELECT date_from FROM sources WHERE title LIKE 'Brochures%'`))[0].date_from, '');
});
test('your app’s own name and letters are in the app: on top of the menu, on a phone on top of Home, and where you sign in', opts, async () => {
  const s = screen(t); await s.open('/settings'); assert.match(s.one('.side .brand').textContent, /^TRTotal Recall$/); s.type('Name of your app', 'Rivera Local'); await s.until(() => s.one('.side .brand').textContent === 'RLRivera Local', 'the new name, with its letters'); assert.equal(s.field('Its letters').value, 'RL');
  s.type('Its letters', 'sam'); await s.until(() => s.one('.side .brand .tile').textContent === 'SAM', 'letters of your own'); s.type('Name of your app', 'Rivera Works'); await s.until(() => /Rivera Works/.test(s.one('.side .brand').textContent)); assert.equal(s.one('.side .brand .tile').textContent, 'SAM', 'and those stay when the name changes'); s.type('Its letters', ''); await s.until(() => s.one('.side .brand .tile').textContent === 'RW', 'empty means: follow the name again');
  const phone = screen(t, { phone: true }); await phone.open('/'); await phone.until((x) => /Good (morning|afternoon|evening)|Still up/.test(x)); const bar = phone.one('.own'); assert.equal(bar.textContent, 'RWRivera Works'); assert.equal(bar.hidden, false); await phone.open('/library'); await phone.until((x) => /Library/.test(x)); assert.equal(phone.one('.own').hidden, true, 'other pages keep their own title on top');
  const out = screen(t, { cookie: () => '' }); await out.open('/'); await out.until((x) => /Forgot your password/.test(x), 'the page to sign in'); assert.equal(out.one('.tile').textContent, 'RW'); assert.equal(out.one('h1').textContent, 'Rivera Works');
});
test('the letters are on the icon, in your color, and a letter it can’t draw gives the ring', opts, async () => {
  const old = JSON.stringify({ brand: { appName: 'Rivera Local', logoText: 'TR', accent: '#1D9BF0' } }); await t.sql('UPDATE settings SET data = $1', [old]); assert.equal((await t.api('GET', '/api/me')).json.settings.brand.logoText, 'RL', 'an app that got its name before the letters showed up');
  const icon = async () => (await t.api('GET', '/icon.svg')).text; await t.api('PUT', '/api/settings', { brand: { appName: 'Rivera Local', logoText: 'RL', accent: '#0E8A6A' } }); const rl = await icon(); assert.equal((rl.match(/<path /g) || []).length, 2); assert.match(rl, /fill="#0E8A6A"/); assert.match(rl, /fill="#ffffff"/); assert.doesNotMatch(rl, /<text/, 'a server has no fonts');
  const png = async () => Buffer.from(await (await fetch(`${t.base}/icon-180.png`)).arrayBuffer()); const a = await png(); await t.api('PUT', '/api/settings', { brand: { logoText: 'RV' } }); assert.notDeepEqual(await png(), a, 'new letters, new icon'); await t.api('PUT', '/api/settings', { brand: { logoText: 'É' } }); assert.match(await icon(), /<circle/); await t.api('PUT', '/api/settings', { brand: { logoText: 'YY', accent: '#F0C400' } }); assert.match(await icon(), /fill="#0d1514"/, 'dark letters on a light color');
});
test('the menu buttons work on the first press, also right after a new name or a new color', opts, async () => {
  const old = (await t.api('GET', '/api/me')).json.settings; const s = screen(t); await s.open('/settings');
  const names = () => s.all('.side nav a').map((a) => a.textContent.trim()); const row = (title) => s.all('.menu-settings .item').find((x) => x.querySelector('.grow').textContent.startsWith(title));
  await s.until(() => row('Library'), 'the list of pages'); s.type('Name of your app', 'Rivera Studio'); await s.until(() => /Rivera Studio/.test(s.one('.side .brand').textContent), 'the new name');
  const before = names(); const at = before.indexOf('Library'); assert.ok(at > 0); row('Library').querySelector('button').click();
  await s.until(() => names().indexOf('Library') === at - 1, 'Library, one place up'); assert.deepEqual([...names()].sort(), [...before].sort(), 'and nothing else got lost');
  s.press('Color #0E8A6A'); await s.until(() => s.find('Color #0E8A6A').getAttribute('aria-pressed') === 'true', 'the new color');
  row('People').querySelectorAll('button').find((b) => b.textContent === 'Archive').click(); await s.until(() => !names().includes('People'), 'People, out of the menu');
  await t.api('PUT', '/api/settings', { brand: old.brand, menu: old.menu });
});
test('somebody who came far in the old order keeps every step: the job stays done, the Mirror stays open, and old links open the right page', opts, async () => {
  const [me] = await t.sql('SELECT id FROM users LIMIT 1'); const ok = (over = {}) => ({ ok: true, passed: true, at: new Date().toISOString(), by: 'app', tests: [{ key: 'x', title: 'x', state: 'ok', seen: 'x' }], ...over });
  const keep = (key, value) => t.sql('INSERT INTO kv (user_id, key, data) VALUES ($1, $2, $3) ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data', [me.id, key, JSON.stringify(value)]);
  await keep('setup_marks', { job: { at: new Date().toISOString(), note: 'Quotes, ready to send' } }); await keep('audits', { live: ok(), job: ok() });
  const { steps, next } = (await t.api('GET', '/api/setup?fresh=1')).json; const at = (key) => steps.find((x) => x.key === key);
  assert.deepEqual([at('job').n, at('job').done, at('job').now], [10, true, 'Quotes, ready to send']); assert.deepEqual([at('mirror').n, at('mirror').done], [8, false]); assert.equal(at('live').done, true); assert.equal(next, 'brain', 'the first one that is open');
  const s = screen(t); for (const [key, n, title] of [['job', 10, 'Give it a real job'], ['mirror', 8, 'Look in the Mirror'], ['mornings', 9, 'Set up your mornings']]) { await s.open(`/setup/${key}`); await s.until((x) => x.includes(`Step ${n} of 10`), `step ${n}`); assert.equal(s.one('.setup h1').textContent, title); }
  await s.open('/setup/job'); await s.until((x) => /First, hand the job to your builder/.test(x)); assert.match(s.text(), /Build and test my first job with me in Step 10, “Give it a real job”/); assert.doesNotMatch(s.text(), /my first job works/, 'it is done already'); await s.open('/setup/mirror'); await s.until((x) => /I have seen mine/.test(x), 'the Mirror is still open');
});
test('the first fact can be written down: the place for it is there before there is one, and it comes first in the next search', opts, async () => {
  await empty(); const s = screen(t); await s.open('/library'); await s.until((x) => /Drop your files here/.test(x)); drop(s, file('Email from Dana, April 22 2026.txt', 'The second room opens on June 3.')); await s.until((x) => /1 new thing/.test(x));
  await s.until((x) => /True right now/.test(x), 'the place for facts'); s.press('Add the first one'); await s.until(() => s.one('.dialog'), 'the window'); s.type('About', 'Juniper Studio opening'); s.type('What is true', 'Wednesday, June 17'); s.type('Since', '2026-05-12'); s.press('Save');
  await s.until((x) => /Juniper Studio opening/.test(x) && /May 12, 2026/.test(x), 'the fact in the list'); assert.doesNotMatch(s.text(), /Add the first one/); const { facts, results } = (await t.api('GET', '/api/library/search?q=when+does+the+room+open')).json; assert.equal(facts[0]?.statement, 'Wednesday, June 17'); assert.ok(results.length, 'and June 3 is still under it');
});
test('the menu says what your agent is doing: two questions in a row keep it busy until the last answer, and something that waits for your OK says so', opts, async () => {
  const chat = (await t.api('POST', '/api/conversations', {})).json.id; const s = screen(t, { live: true }); const doing = () => s.one('.side .who-text small').textContent;
  t.think = async (q) => { await sleep(/first/.test(q) ? 500 : 2500); return 'Done.'; }; const answered = async (n) => (await t.sql(`SELECT count(*)::int AS n FROM messages WHERE conversation_id = '${chat}' AND role = 'assistant' AND status = 'done'`))[0].n === n;
  try {
    await s.open('/people'); await s.until(() => doing() === 'At the desk', 'a quiet start'); for (const text of ['the first one', 'the second one']) await t.api('POST', `/api/conversations/${chat}/messages`, { text });
    await s.until(() => doing() !== 'At the desk', 'it is busy'); for (let i = 0; i < 100 && !(await answered(1)); i++) await sleep(50); await sleep(400); assert.equal(await answered(1), true, 'the second one is still to come'); assert.notEqual(doing(), 'At the desk');
    await s.until(() => doing() === 'At the desk', 'both are answered'); assert.equal(await answered(2), true);
    await t.tool('app_use', { tool: 'GMAIL_SEND_EMAIL', input: { recipient_email: 'dana@example.com', body: 'March 3 works.' } }, '/mcp/apps'); await s.until(() => doing() === 'Waiting for your OK', 'the menu says that it waits');
    const [row] = (await t.api('GET', '/api/home')).json.oks; await t.api('POST', `/api/ok/${row.id}`, { yes: false }); await s.until(() => doing() === 'At the desk', 'and not a moment longer');
  } finally { s.close(); t.think = (text) => `You said: ${text}`; }
});
test('an audit that passes says so in its own box, and no note lies on the button for the next step', opts, async () => {
  const [me] = await t.sql('SELECT id FROM users LIMIT 1'); await t.sql(`DELETE FROM kv WHERE key = 'audits'`); const s = screen(t); await s.open('/setup/live'); await s.until((x) => /Audit this step/.test(x));
  const audit = { ok: true, passed: true, at: new Date().toISOString(), by: 'app', tests: [{ key: 'x', title: 'It opens from the internet', state: 'ok', seen: 'It answered.' }] };
  s.hear({ type: 'audit', step: 'live', running: true, audit: { tests: [{ ...audit.tests[0], state: 'now' }] } }); await s.until((x) => /Every line is a real test/.test(x), 'it runs');
  await t.sql(`INSERT INTO kv (user_id, key, data) VALUES ($1, 'audits', $2) ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data`, [me.id, JSON.stringify({ live: audit })]); s.hear({ type: 'audit', step: 'live', running: false, audit });
  await s.until((x) => /Next: Give it a brain/.test(x), 'the button for the next step'); assert.match(s.text(), /Audit passed/); assert.deepEqual(s.all('.toast').map((x) => x.textContent), []);
});
test('your history: it can take a week, the link works for a day, and a business account has no button for it', opts, async () => {
  const s = screen(t); await s.open('/setup/history'); await s.until((x) => /Get your ChatGPT history/.test(x)); const x = s.text();
  assert.match(x, /up to a week/); assert.match(x, /The link works for one day, so download the zip right away/); assert.match(x, /ChatGPT Business and Enterprise don’t have one/); assert.doesNotMatch(x, /or a day\./);
  assert.match(s.all('details').find((d) => /^Get your Claude history/.test(d.textContent)).textContent, /On a team account, the owner has to allow it first/);
});
test('while search is still waking up, the page says so above the results, because the first one may change', opts, async () => {
  await t.api('POST', '/api/library/note', { title: 'The porch', text: 'Marta says the rain pipes over the porch leak again.' }); const s = screen(t); const real = globalThis.fetch; let looks = 0;
  globalThis.fetch = async (path, o) => { const res = await real(path, o); if (!/library\/search/.test(path) || looks++) return res; return new Response(JSON.stringify({ ...(await res.json()), waking: true })); };
  await s.open('/library?q=rain%20pipes'); const early = await s.until((x) => /Search by meaning is waking up/.test(x) && x, 'the note'); assert.ok(early.indexOf('waking up') < early.indexOf('The porch') && early.includes('The porch'), 'on top'); await s.until((x) => /The porch/.test(x) && !/waking up/.test(x), 'and then the real list');
});

test('Claude connects with your normal sign-in: its page, the code it shows you, and a wrong code says so', opts, async () => {
  const s = screen(t); await s.open('/setup/brain'); await s.until((x) => /Connect another account/.test(x), 'the step');
  const pick = (words) => s.all('button.choice').find((b) => b.textContent.includes(words));
  assert.ok(pick('I pay for ChatGPT') && pick('I pay for Grok')); pick('I pay for Claude').click();
  await s.until((x) => /Open the Claude sign-in page/.test(x), 'the sign-in page'); assert.equal(s.all('a.button').find((b) => /Claude sign-in page/.test(b.textContent)).href, 'https://claude.example.com/sign-in');
  const slug = 'claude-subscription-directsdk-experimental';
  s.type('Paste the code here', 'wrong-code'); s.press('Connect'); await s.until((x) => /That code was not accepted/.test(x), 'what was wrong');
  s.type('Paste the code here', ' right-code '); s.press('Connect'); await s.until((x) => /Claude is connected/.test(x), 'the end of it');
  assert.deepEqual(t.signIns[slug].codes, [['s1', 'wrong-code'], ['s1', 'right-code']]); assert.doesNotMatch(t.log, /right-code/, 'the code is in no log');
});
test('Grok shows a code to take along, and the other accounts have no door for a pasted one', opts, async () => {
  const s = screen(t); await s.open('/setup/brain'); await s.until((x) => /Connect another account/.test(x), 'the step');
  s.all('button.choice').find((b) => b.textContent.includes('I pay for Grok')).click(); await s.until((x) => /ABCD-1234/.test(x) && /Open the Grok sign-in page/.test(x), 'the code');
  t.signIns['xai-oauth'].status = 'approved'; await s.until((x) => /Grok is connected/.test(x), 'the end of it');
});
test('the first time, it says to pick one, Claude is on top, and Claude starts on the newest Opus', opts, async () => {
  const slug = 'claude-subscription-directsdk-experimental'; t.brainless = true; t.chosen = null;
  t.offers = [{ slug, name: 'Claude', models: ['claude-sonnet-5-6[1m]', 'claude-opus-5-5[1m]', 'claude-opus-5-6[1m]', 'claude-haiku-4-5-20251001'] }];
  try {
    const look = await fetch(`${t.base}/api/setup?fresh=1`, { headers: { cookie: t.api.cookie() } }); assert.equal((await look.json()).brain.model, null, 'a new install has no model yet');
    const s = screen(t); await s.open('/setup/brain'); await s.until((x) => /Pick one/.test(x) && /You only need one, even if you pay for all of them/.test(x), 'what to do');
    assert.deepEqual(s.all('button.choice strong').slice(0, 3).map((b) => b.textContent), ['I pay for Claude (our pick)', 'I pay for ChatGPT', 'I pay for Grok']);
    s.all('button.choice')[0].click(); await s.until((x) => /Open the Claude sign-in page/.test(x), 'the sign-in page');
    s.type('Paste the code here', 'right-code'); s.press('Connect'); await s.until(() => t.chosen, 'a model');
    assert.equal(t.chosen.provider, slug); assert.equal(t.chosen.model, 'claude-opus-5-6[1m]', 'not the smaller one that Hermes suggests');
  } finally { t.brainless = false; t.chosen = null; t.offers = null; }
});
test('a backup is one of the other two sign-ins, never a key, and the main AI stays what it was', opts, async () => {
  const claude = 'claude-subscription-directsdk-experimental'; const main = { provider: claude, model: 'claude-opus-5-6[1m]' }; t.chosen = { ...main };
  const inBox = () => s.all('.dialog button.choice strong').map((b) => b.textContent); const s = screen(t);
  try {
    await s.open('/setup/brain'); await s.until((x) => /A backup brain/.test(x), 'the step');
    assert.doesNotMatch(s.body.textContent, /OpenRouter|\bkey\b/i, 'nobody is sent to a key');
    s.press('Add a backup'); await s.until(() => inBox().length, 'the choices'); assert.deepEqual(inBox(), ['I pay for ChatGPT', 'I pay for Grok']);
    s.all('.dialog button.choice')[0].click(); await s.until((x) => /Open the ChatGPT sign-in page/.test(x) && /ABCD-1234/.test(x), 'the sign-in');
    t.signIns['openai-codex'].status = 'approved'; await s.until((x) => /ChatGPT is your backup/.test(x), 'the end of it', 20000);
    assert.equal(t.config.fallback_providers[0].provider, 'openai-codex'); assert.ok(t.config.fallback_providers[0].model);
    assert.deepEqual({ provider: t.chosen.provider, model: t.chosen.model }, main, 'the main one did not move');
    await s.until(() => s.has('Done'), 'the box says how it ended'); s.press('Done'); await s.until(() => !s.all('.dialog').length, 'the box is gone');
    await s.until((x) => /takes over/.test(x) && s.has('Remove the backup'), 'the page says so');
    // Connected before: one press, no second sign-in.
    delete t.signIns['xai-oauth']; t.offers = [{ slug: 'xai-oauth', name: 'Grok', models: ['grok-5'] }];
    s.press('Change it'); await s.until(() => inBox().length, 'the choices again'); assert.deepEqual(inBox(), ['I pay for ChatGPT', 'Use Grok as backup']); assert.match(s.one('.dialog').textContent, /Already connected\. No second sign-in/);
    t.restartTakes = 1500; s.all('.dialog button.choice')[1].click(); await s.until((x) => /Saving your backup\. This can take up to a minute/.test(x), 'it says what it is doing'); await s.until((x) => /Grok is your backup/.test(x), 'Grok', 20000); t.restartTakes = 0;
    assert.equal(t.signIns['xai-oauth'], undefined, 'no sign-in was started'); assert.equal(t.config.fallback_providers[0].provider, 'xai-oauth'); assert.equal(t.chosen.provider, claude);
    s.press('Done'); await s.until(() => s.has('Remove the backup'), 'the way back'); s.press('Remove the backup'); await s.until(() => s.has('Add a backup') && !s.has('Remove the backup'), 'no backup any more', 20000); assert.deepEqual(t.config.fallback_providers, []);
  } finally { t.chosen = null; t.offers = null; }
});
test('the app has no door for a key any more, and a backup can only be one of the three', opts, async () => {
  const post = (path, body) => fetch(t.base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: t.base, cookie: t.api.cookie() }, body: JSON.stringify(body) });
  const before = JSON.stringify(t.config.fallback_providers);
  assert.equal((await post('/api/setup/brain/backup', { provider: 'openrouter' })).status, 400); assert.equal(JSON.stringify(t.config.fallback_providers), before, 'nothing changed');
  assert.equal((await post('/api/setup/brain/key', { provider: 'openrouter', key: 'sk-or-example' })).status, 404); assert.equal(t.env.OPENROUTER_API_KEY, undefined);
});
test('an account that doesn’t answer has its sign-in button right there', opts, async () => {
  const slug = 'claude-subscription-directsdk-experimental'; const think = t.think; t.chosen = { provider: slug, model: 'claude-opus-5-6[1m]' };
  try {
    t.think = () => { throw new Error('no answer'); }; await t.api('POST', '/api/setup/brain/test', {});
    const s = screen(t); await s.open('/setup/brain'); await s.until((x) => /Sign in to Claude again/.test(x), 'the button, without opening anything');
    t.think = think; s.press('Sign in to Claude again'); await s.until((x) => /Open the Claude sign-in page/.test(x), 'the sign-in page');
    s.type('Paste the code here', 'right-code'); s.press('Connect'); await s.until((x) => /Claude is connected/.test(x), 'connected');
    await s.until((x) => /Answered in/.test(x) && !/Sign in to Claude again/.test(x), 'a green card, and the button gone');
  } finally { t.think = think; t.chosen = null; }
});
test('an audit that is over before the page hears that it started still shows how it ended', opts, async () => {
  const s = screen(t); await s.open('/setup/phone'); await s.until(() => s.all('section.audit button').length > 0, 'the audit'); s.press('Audit this step');
  await s.until(() => /to fix/.test(s.one('section.audit h2')?.textContent || ''), 'how it ended', 20000); assert.doesNotMatch(s.one('section.audit').textContent, /Every line is a real test/);
});
