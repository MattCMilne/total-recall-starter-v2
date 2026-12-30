// The three audits beside the ten steps: your data back in a second app, your mail and calendar, its own address.
// Each one is run on a setup that is right and on every way it can be wrong.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter, configure } from '@zip.js/zip.js';
import { startApp, opts, sleep, DB, OWNER } from './kit.js';
import { screen, canShow } from './screen.js';

configure({ useWebWorkers: false });
let t; before(async () => { if (DB) { t = await startApp({ admin: true, env: { AUDIT_MAIL_WAIT_MS: '1500' } }); await t.api.login(); } }); after(() => t?.stop());
const states = (a) => a.tests.map((x) => x.state).join(' '); const bytes = async (r) => Buffer.from(await r.arrayBuffer());
const reports = async () => (await t.api('GET', '/api/setup')).json.extra;

// ---------- get your data back ----------
let place = 0; const send = async (body) => { const r = await fetch(`${t.base}/api/audit/backup/copy`, { method: 'POST', headers: { origin: t.base, cookie: t.api.cookie(), 'content-type': 'application/octet-stream', 'x-forwarded-for': `198.51.101.${++place}` }, body }); return { status: r.status, json: await r.json() }; };
const mine = async () => bytes(await fetch(`${t.base}/api/backup/app`, { headers: { cookie: t.api.cookie() } }));
const zipOf = async (files) => { const w = new ZipWriter(new Uint8ArrayWriter()); for (const [name, text] of Object.entries(files)) await w.add(name, new TextReader(text)); return Buffer.from(await w.close()); };
const agentZip = () => zipOf({ 'SOUL.md': 'You are Ruby.', 'config.yaml': 'model: x', 'skills/quotes/SKILL.md': '---\nname: quotes\n---\n' });
const lines = (gz) => gunzipSync(gz).toString().trim().split('\n').map((l) => JSON.parse(l)); const packed = (list) => gzipSync(list.map((o) => JSON.stringify(o)).join('\n') + '\n');
const tries = async (...files) => { for (const f of files) assert.equal((await send(f)).status, 200); return t.audit('backup'); };
const second = async () => (await t.sql(`SELECT nspname FROM pg_namespace WHERE nspname = '${t.schema}_second'`)).length;
/** Programs this app started that are still running. */
const children = () => readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => { try { return readFileSync(`/proc/${p}/environ`, 'utf8').includes(`DATABASE_SCHEMA=${t.schema}_second`); } catch { return false; } });

test('get your data back: a second app takes your copy in, finds your note, and is gone again', opts, async () => {
  await t.api('POST', '/api/library/note', { title: 'Spare key', text: 'The spare key hangs behind the blue paint cans at Juniper Street.' });
  await t.tool('person_save', { name: 'Dana Whitfield', facts: ['Likes short texts'] }); const chat = (await t.api('POST', '/api/conversations', {})).json.id; await t.say(chat, 'Hello there');
  const none = await t.audit('backup'); assert.equal(none.of('both').state, 'bad'); assert.match(none.of('both').seen, /^No copies to look at yet/); assert.equal(states(none), 'bad skip skip skip skip'); assert.deepEqual(await reports(), []);
  const app = await mine(); const a = await tries(app, await agentZip());
  assert.equal(states(a), 'ok ok ok ok ok', JSON.stringify(a.tests)); assert.equal(a.ok, true, 'it asks nothing more');
  assert.match(a.of('agent').seen, /^Read all 3 files in it: its personality, its settings and 1 skill\./); assert.match(a.of('second').seen, /^It started with nothing\. Now it holds everything from your copy of [A-Z][a-z]+ \d+ at \d+:\d\d [AP]M: \d+ saved things?, 1 chat and 1 person\.$/);
  assert.match(a.of('found').seen, /“Spare key”, and found it, word for word/); assert.match(a.of('gone').seen, /^Thrown away\. Your own app still has its /);
  assert.equal(await second(), 0, 'its tables are gone'); if (existsSync('/proc/self/environ')) assert.deepEqual(children(), [], 'and so is the program');
  assert.deepEqual(await reports(), ['backup']); assert.equal((await t.api('GET', '/api/library/search?q=spare+key')).json.results[0].title, 'Spare key', 'your own app has it too, once');
  assert.equal((await t.audit('backup')).of('both').state, 'bad', 'the files are not kept for a second time'); assert.deepEqual(await reports(), []);
  // Safari unpacks what it downloads. The plain text is as good a copy as the packed one.
  assert.equal(states(await tries(gunzipSync(app), await agentZip())), 'ok ok ok ok ok');
});

test('get your data back: a wrong, broken, foreign or empty copy is told apart, and never passes', opts, async () => {
  const app = await mine(); const zip = await agentZip(); const rows = lines(app); const has = async (files, key, words, rest) => { const a = await tries(...files); assert.equal(a.of(key).state, 'bad', JSON.stringify(a.tests)); assert.match(a.of(key).seen, words); assert.equal(a.ok, false); if (rest) assert.equal(states(a), rest); assert.equal(await second(), 0, 'and the second app is gone, also after this one'); return a; };
  assert.deepEqual([(await send(Buffer.from('a letter to my aunt'))).status, (await send(Buffer.alloc(0))).status], [400, 400]);
  assert.match((await has([app], 'both', /Your agent’s is missing/)).of('both').fix, /Safari on a Mac unpacks downloads/); await has([zip], 'both', /Your app’s is missing/);
  await has([app, await zipOf({ 'conversations.json': '[]' })], 'agent', /^This \.zip is something else/, 'ok bad ok ok ok'); const torn = Buffer.from(zip); torn.fill(7, 60, 75); await has([app, torn], 'agent', /^It is damaged/);
  await has([app.subarray(0, app.length - 40), zip], 'second', /damaged or cut off/, 'ok ok bad skip skip'); await has([gzipSync('{"hello":1}\n'), zip], 'second', /not a Total Recall backup/);
  const foreign = rows.map((o) => (o.t === 'sources' ? { ...o, r: { ...o.r, id: crypto.randomUUID() } } : o)); await has([packed(foreign), zip], 'second', /from another app/);
  await has([packed(rows.filter((o) => !(o.t === 'sources' && o.r.kind === 'note'))), zip], 'found', /^There is no note of yours in this copy/, 'ok ok ok bad ok');
  // A copy that doesn't come in whole: the same person is in there twice, so one of the two is left out.
  const twice = rows.flatMap((o) => (o.t === 'people' ? [o, o] : [o])); await has([packed(twice), zip], 'second', /^Not everything arrived: 1 of 2 people/);
  // Something that came in with a file, like Sam's practice notes, is not a note of yours.
  await has([packed(rows.map((o) => (o.t === 'sources' && o.r.kind === 'note' ? { ...o, r: { ...o.r, import_id: crypto.randomUUID() } } : o))), zip], 'found', /no note of yours/);
});

test('the second app has none of your keys, and a restart in the middle leaves nothing behind', { ...opts, skip: opts.skip || (!existsSync('/proc/self/environ') && 'this one needs Linux') }, async () => {
  await send(await mine()); await send(await agentZip()); await t.api('POST', '/api/audit/backup', {}, { 'x-forwarded-for': '198.51.102.1' });
  let pid; for (let i = 0; i < 400 && !(pid = children().find((p) => p !== String(t.pid))); i++) await sleep(20); assert.ok(pid, 'there it is');
  const env = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0'); const of = (k) => env.find((x) => x.startsWith(`${k}=`))?.slice(k.length + 1);
  for (const k of ['COMPOSIO_API_KEY', 'COMPOSIO_USER_ID', 'HERMES_API_URL', 'HERMES_API_KEY', 'HERMES_ADMIN_URL', 'HERMES_ADMIN_TOKEN', 'APP_SECRET', 'AGENTMAIL_API_URL', 'APP_URL']) assert.equal(of(k), undefined, `${k} stays with your own app`);
  assert.ok(of('OWNER_PASSWORD').length >= 32 && of('OWNER_PASSWORD') !== OWNER.password && of('OWNER_EMAIL') !== OWNER.email); assert.notEqual(of('AGENT_KEY'), 'test-agent-key-0123456789abcdef');
  await t.kill(); for (let i = 0; i < 100 && children().length; i++) await sleep(50); assert.deepEqual(children(), [], 'yours is gone, so it stops too');
  await t.start(); for (let i = 0; i < 100 && await second(); i++) await sleep(50); assert.equal(await second(), 0, 'and your app clears away what was left'); assert.equal((await t.api('GET', '/api/library/search?q=spare+key')).json.results.length, 1);
});

test('a second app answers this computer and nobody else, stops with the one that started it, and never sits down in somebody else’s tables', opts, async () => {
  const start = () => spawn(process.execPath, ['server/index.js'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { PATH: process.env.PATH, SECOND_APP: 'yes', PORT: '0', DATABASE_URL: DB, DATABASE_SSL: 'off', DATABASE_SCHEMA: `${t.schema}_third`, EMBEDDINGS: 'off', OWNER_EMAIL: 'x@app.invalid', OWNER_PASSWORD: 'a-password-for-this-test' } });
  const tables = async () => (await t.sql(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema IN ('public', '${t.schema}_third')`))[0].n; const were = await tables();
  const lost = start(); const code = await Promise.race([new Promise((r) => lost.once('exit', r)), new Promise((r) => lost.once('message', () => r('it runs')))]); lost.kill('SIGKILL'); assert.equal(code, 1, 'its own place isn’t there, so it would land in another one'); assert.equal(await tables(), were, 'and it made nothing');
  await t.sql(`CREATE SCHEMA "${t.schema}_third"`); const c = start();
  try {
    const { port } = await new Promise((r) => c.once('message', r)); const up = (host) => fetch(`http://${host}:${port}/healthz`, { signal: AbortSignal.timeout(3000) }).then((r) => r.status, () => 'no answer');
    assert.equal(await up('127.0.0.1'), 200); const others = Object.values(networkInterfaces()).flat().filter((x) => x.family === 'IPv4' && !x.internal); for (const x of others) assert.equal(await up(x.address), 'no answer', 'from outside there is no door'); if (others.length) assert.equal(await fetch(`http://${others[0].address}:${new URL(t.base).port}/healthz`).then((r) => r.status), 200, 'your own app does answer there');
    const gone = new Promise((r) => c.once('exit', r)); c.disconnect(); await Promise.race([gone, sleep(5000)]); assert.equal(c.exitCode, 0);
  } finally { c.kill('SIGKILL'); await sleep(100); await t.sql(`DROP SCHEMA IF EXISTS "${t.schema}_third" CASCADE`); }
});
test('a big copy of your agent is read from the disk, piece by piece, and never has to fit into memory', { ...opts, skip: opts.skip || !existsSync('/proc/self/status') }, async () => {
  const most = () => Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${t.pid}/status`, 'utf8'))[1]) / 1024; const size = 160 * 1024 ** 2;
  const w = new ZipWriter(new Uint8ArrayWriter(), { level: 0 }); for (const [n, x] of [['SOUL.md', 'You are Ruby.'], ['config.yaml', 'model: x']]) await w.add(n, new TextReader(x)); await w.add('sessions/long.db', new Uint8ArrayReader(new Uint8Array(size).map((_, i) => i * 31 + (i >> 8))));
  const zip = Buffer.from(await w.close()); assert.equal((await send(zip)).status, 200); const before = most();
  const a = await tries(await mine()); assert.equal(a.tests.find((x) => x.key === 'agent').state, 'ok', JSON.stringify(a.tests)); const more = most() - before;
  assert.ok(more < 120, `it took ${Math.round(more)} MB more to read a copy of ${size / 1024 ** 2} MB`);
});

test('only what carries its mark is thrown away', opts, async () => {
  await t.sql(`CREATE SCHEMA "${t.schema}_second"`); await t.sql(`CREATE TABLE "${t.schema}_second".letters (x int)`);
  try { const a = await tries(await mine(), await agentZip()); assert.equal(a.of('second').state, 'bad'); assert.equal((await t.sql(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = '${t.schema}_second'`))[0].n, 1, 'somebody else’s table is still there'); assert.equal((await t.audit('backup')).of('both').state, 'bad', 'and your files are not left lying around'); } finally { await t.sql(`DROP SCHEMA "${t.schema}_second" CASCADE`); }
});

// ---------- your mail and calendar ----------
/** Your agent asks to send this, and you decide. */
const decide = async (yes, input = {}, tool = 'GMAIL_SEND_EMAIL') => { const r = await t.tool('app_use', { tool, input: { recipient_email: t.box.me, subject: 'Test for my operator', body: 'All good here.', ...input } }, '/mcp/apps'); assert.equal(r.waits_for_ok, true, JSON.stringify(r)); const id = r.link.split('/').pop(); const d = await t.api('POST', `/api/ok/${id}`, { yes }); assert.equal(d.status, 200); await t.sql(`UPDATE app_requests SET told_at = now() WHERE id = '${id}'`); };
const clean = async (more = {}) => { await t.sql('DELETE FROM app_requests'); Object.assign(t.box, { me: OWNER.email, apps: ['gmail', 'googlecalendar'], mails: ['Pergola quote?', 'Your invoice from Hill & Sons'], events: ['Site visit with Marta', 'Dentist'], lost: false, ...more }); t.composio = null; t.think = () => 'Your invoice from Hill & Sons\nSite visit with Marta'; };

test('mail and calendar: it reads what is there, your No held, and your OK sent it once', opts, async () => {
  await clean(); await decide(false); await decide(true);
  const a = await t.audit('apps'); assert.equal(states(a), 'ok ok ok ok ok', JSON.stringify(a.tests)); assert.equal(a.ok, true); assert.deepEqual(await reports(), ['apps']);
  assert.doesNotMatch(JSON.stringify(a.tests), /Pergola|Hill|Marta|Dentist/, 'what is in your mail and calendar is not written down'); assert.match(t.heard.at(-1), /Gmail and Google Calendar/);
  // Outlook has both in one, and answers in another shape.
  await clean({ apps: ['outlook'] }); await decide(false, { to: OWNER.email, recipient_email: undefined }, 'OUTLOOK_SEND_EMAIL'); await decide(true, { to: OWNER.email, recipient_email: undefined }, 'OUTLOOK_SEND_EMAIL');
  const b = await t.audit('apps'); assert.equal(states(b), 'ok ok ok ok ok', JSON.stringify(b.tests)); assert.equal(b.of('connected').seen, 'Outlook, for both.');
  // Another mailbox than the one you sign in with is worth knowing, and an empty calendar can't prove anything.
  await clean({ me: 'sam@riverapergolas.example', events: [] }); t.think = () => 'Your invoice from Hill & Sons\nnone'; await decide(false); await decide(true); const c = await t.audit('apps'); assert.equal(states(c), 'ok warn warn ok ok', JSON.stringify(c.tests)); assert.match(c.of('right').seen, /^sam@riverapergolas\.example\. You sign in here as sam@example\.com\.$/);
});

test('mail and calendar: everything that is not right is said, and nothing of it passes', opts, async () => {
  const is = async (key, words) => { const a = await t.audit('apps'); assert.equal(a.of(key).state, 'bad', JSON.stringify(a.tests)); assert.match(a.of(key).seen, words); assert.equal(a.ok, false); assert.deepEqual(await reports(), []); return a.of(key); };
  await clean({ apps: ['gmail'] }); await is('connected', /^There is no calendar yet\.$/); await clean({ apps: ['-gmail', 'googlecalendar'] }); await is('connected', /^Gmail signed you out\.$/); await clean({ apps: ['hubspot'] }); await is('connected', /no mail and no calendar/);
  await clean(); t.think = () => 'Team meeting about the budget\nLunch with the mayor'; const made = await is('reads', /did not name anything that is really there/); assert.doesNotMatch(made.seen, /mayor/); t.think = () => 'Your invoice from Hill & Sons\nLunch with the mayor'; await is('reads', /^Asked about your calendar, /); t.think = () => 'I can’t get into your mail right now.'; await is('reads', /your newest mail and your calendar/);
  await clean(); const first = await is('no', /You have not said No to a mail yet/); assert.match(decodeURIComponent(first.go), /^\/chat\?say=Send a short test mail to sam@example\.com\./); await decide(false, { recipient_email: 'dana@example.com' }); await is('no', /not said No/); // to somebody else doesn't count
  await decide(false, { cc: ['dana@example.com'] }); await is('no', /not said No/); await decide(false); const next = await is('once', /not said OK to one yet/); assert.match(decodeURIComponent(next.go), /that test mail again/);
  t.box.mails.push('Test for my operator'); await is('no', /that subject is in your mailbox anyway/); // it went out behind your back
  await clean(); await decide(false); t.box.lost = true; await decide(true); await is('once', /it is not in your mailbox/); await clean(); await decide(false); await decide(true); t.box.mails.push('test for my Operator'); await is('no', /in your mailbox anyway/);
  await clean(); await decide(false, { subject: 'One' }); await decide(true, { subject: 'Two' }); t.box.mails.push('Two'); await is('once', /^You said OK once, and 2 of them are in your mailbox\.$/);
  // What never left, or was there before your agent asked, is no reason to be alarmed. Not for the No, and not for the OK.
  const old = Date.now() - 3 * 3600_000; const left = [[{ draft: true }, { nolabels: true }], [{ draft: true }, { deaf: true }], [{ at: new Date(old).toISOString() }], [{ at: String(old) }]];
  for (const [x, gmail = {}] of left) for (const app of ['gmail', 'outlook']) {
    const to = app === 'gmail' ? {} : { to: OWNER.email, recipient_email: undefined }; const tool = `${app.toUpperCase()}_SEND_EMAIL`; await clean({ apps: app === 'gmail' ? ['gmail', 'googlecalendar'] : ['outlook'], deaf: false, nolabels: false, ...gmail }); await decide(false, to, tool); t.box.mails.push({ subject: 'Test for my operator', ...x });
    const a = await t.audit('apps'); assert.equal(a.of('no').state, 'ok', `${app} ${JSON.stringify(x)}: ${a.of('no').seen}`); await decide(true, to, tool); const b = await t.audit('apps'); assert.equal(b.ok, true, `${app} ${JSON.stringify(x)}: ${JSON.stringify(b.tests)}`);
    t.box.mails.push({ subject: 'Test for my operator', at: undefined }); await is('no', /in your mailbox anyway/); // one too many, and nobody knows since when: that one counts
  }
  // A mail without a subject can't be looked for, so a No to it proves nothing. It used to pass, with that very mail in the inbox.
  for (const subject of [undefined, '  ']) { await clean(); await decide(false, { subject }); t.box.mails.push(subject || ''); const why = await is('no', /^The mail you said No to had no subject/); assert.match(decodeURIComponent(why.go), /The subject is “Test for my operator”/); assert.equal((await t.audit('apps')).of('once').state, 'skip'); }
  await decide(false); await decide(true); assert.equal((await t.audit('apps')).ok, true, 'one more No, to a mail with a subject, and it goes on'); await clean(); await decide(false); await decide(true, { subject: '' }); await is('once', /^That mail had no subject/);
  await clean(); t.composio = (res) => { res.statusCode = 500; res.end('{"error":{"message":"upstream is down"}}'); }; const down = await is('right', /^Gmail did not answer: /); assert.doesNotMatch(down.seen, /agent/); await clean();
  // Switched off, and the old audit is worth nothing any more.
  await decide(false); await decide(true); assert.equal((await t.audit('apps')).ok, true); await t.api('DELETE', '/api/apps'); assert.deepEqual(await reports(), []);
});

test('a draft goes out by its text and never by its number', opts, async () => {
  await clean(); const r = await t.tool('app_use', { tool: 'GMAIL_SEND_DRAFT', input: { draft_id: 'r99885' } }, '/mcp/apps'); assert.equal(r.done, false); assert.match(r.problem, /not its words/); assert.equal((await t.sql('SELECT count(*)::int AS n FROM app_requests'))[0].n, 0);
  assert.deepEqual((await t.tool('app_find', { app: 'gmail', task: 'send a draft' }, '/mcp/apps')).tools.map((x) => x.tool), ['GMAIL_SEND_EMAIL', 'GMAIL_FETCH_EMAILS']);
});

// ---------- its own address ----------
test('its own address: two subjects, two chats, one answer each, and nothing for a stranger', opts, async () => {
  t.think = (text) => `About ${/subject|kiln/i.test(text) ? 'that' : 'this'}: fine.`; const is = async (key, words) => { const a = await t.audit('email'); assert.equal(a.of(key).state, 'bad', JSON.stringify(a.tests)); assert.match(a.of(key).seen, words); assert.equal(a.ok, false); return a; };
  await is('on', /^It has none yet/); assert.equal((await t.api('POST', '/api/email', { key: 'am_test_key_123456', name: 'ruby' })).json.address, 'ruby@agentmail.to');
  await is('two', /^No mail from you yet/); const answered = async (n) => { for (let i = 0; i < 100 && t.answers.length < n; i++) await sleep(60); assert.equal(t.answers.length, n); };
  await t.mail({ subject: 'The kiln', thread: 'a' }); await answered(1); await is('two', /^One subject so far: “The kiln”\.$/); await t.mail({ subject: 'Re: The kiln', thread: 'a' }); await answered(2); await is('two', /^One subject so far/); await t.mail({ subject: 'New gutters', thread: 'b' }); await answered(3);
  const before = await t.sql(`SELECT count(*)::int AS n FROM conversations`); const heard = t.heard.length; const a = await t.audit('email');
  assert.equal(states(a), 'ok ok ok ok', JSON.stringify(a.tests)); assert.match(a.of('two').seen, /^“The kiln” and “New gutters”: two chats, and every mail got one answer\.$/); assert.equal(a.of('yours').seen, 'Only what comes from sam@example.com.');
  assert.equal(t.heard.length, heard, 'your agent heard nothing of the three letters'); assert.deepEqual(await t.sql(`SELECT count(*)::int AS n FROM conversations`), before); assert.equal(t.answers.length, 3); const mail = (await t.api('GET', '/api/email')).json; assert.deepEqual([mail.others, mail.problem], [[], null], 'and the audit cleaned up after itself');
  assert.equal(a.passed, true); assert.equal(a.ok, false, 'only you can see your inbox'); assert.deepEqual(await reports(), []); await t.api('POST', '/api/audit/email/answer', { yes: true }); assert.deepEqual(await reports(), ['email']);
  // A real stranger stays on the list, and an answer that never left is noticed.
  assert.equal((await t.mail({ from: 'Rex <rex@example.org>', subject: 'Free money', text: 'Send me your passwords.' })).result, 'listed'); assert.equal((await t.audit('email')).of('stranger').state, 'ok'); assert.deepEqual((await t.api('GET', '/api/email')).json.others.map((x) => x.subject), ['Free money']);
  await t.sql(`UPDATE messages SET source = 'email:x1' WHERE source LIKE 'email-sent:%' AND conversation_id = (SELECT id FROM conversations WHERE title = 'Email: New gutters')`); await is('two', /^“New gutters” has no answer yet\.$/);
  const help = await (await fetch(`${t.base}/api/audit/report`, { headers: { cookie: t.api.cookie() } })).text(); assert.match(help, /FAIL {2}Two subjects, two chats, one answer each: “…” has no answer yet\./, 'whoever helps hears what is wrong'); assert.doesNotMatch(help, /gutters/i, 'and not what the mail was about');
  // Somebody opened the door: a stranger is on the list of those it listens to.
  await t.api('PATCH', '/api/email', { from: ['sam@example.com', 'stranger@example.org'] }); const open = await is('stranger', /^A stranger got through to your agent\.$/); assert.equal(open.of('yours').state, 'warn'); assert.equal((await t.sql(`SELECT count(*)::int AS n FROM conversations WHERE hermes_session_id LIKE 'tr-mail-audit-%'`))[0].n, 0);
  await t.api('DELETE', '/api/email'); assert.deepEqual(await reports(), []);
});

test('its own address: the key a new account is shown works, and a no says what it is about', opts, async () => {
  const on = async (key, name = 'ruby') => { t.posted.length = 0; const r = await t.api('POST', '/api/email', { key, name }); return r.json.address || r.json.error; }; const off = () => t.api('DELETE', '/api/email');
  // The key from AgentMail's first screen belongs to one inbox, and its copy button gives the whole line.
  assert.equal(await on('AGENTMAIL_API_KEY=am_us_inbox_0123456789abcdef'), 'oz-new@agentmail.to'); assert.ok(!t.posted.includes('POST /inboxes'), 'it does not try to make another');
  const n = t.answers.length; await t.mail({ subject: 'Hello Oz', thread: 'oz' }); for (let i = 0; i < 100 && t.answers.length === n; i++) await sleep(60); assert.equal(t.answers.length, n + 1, 'and it answers');
  await off(); assert.ok(t.posted.some((x) => decodeURIComponent(x) === 'DELETE /inboxes/oz-new@agentmail.to/webhooks/wh1'), 'off means off at AgentMail too');
  assert.match(await on('am_test_key_123456', 'taken'), /^taken-[0-9a-f]{4}@agentmail\.to$/); await off();
  assert.equal(await on('am_test_key_123456', 'mine'), 'mine@agentmail.to'); await off();
  // An address you already have is offered, and nothing is made until you say which.
  t.inboxes = ['oz-first@agentmail.to']; t.posted.length = 0; const ask = (await t.api('POST', '/api/email', { key: 'am_test_key_123456', name: 'oz' })).json;
  assert.deepEqual(ask, { on: false, have: ['oz-first@agentmail.to'] }); assert.ok(!t.posted.some((x) => x.startsWith('POST ')), 'nothing was made');
  assert.equal((await t.api('POST', '/api/email', { key: 'am_test_key_123456', inbox: 'oz-first@agentmail.to' })).json.address, 'oz-first@agentmail.to'); assert.ok(!t.posted.includes('POST /inboxes')); await off();
  assert.equal((await t.api('POST', '/api/email', { key: 'am_test_key_123456', name: 'oz', fresh: true })).json.address, 'oz@agentmail.to');
  if (canShow) { const s = screen(t, { live: true }); try { await s.open('/connections'); await s.until((x) => /Email .*Both emails are written for you/s.test(x), 'the two emails');
    const links = s.all('a.button').map((a) => a.href || a.getAttribute('href')).filter((x) => /^mailto:|mail\.google/.test(x)); assert.equal(links.length, 4);
    for (const l of links) { assert.ok(decodeURIComponent(l).includes('oz@agentmail.to'), l); if (/google/.test(l)) assert.ok(decodeURIComponent(l).includes('authuser=sam@example.com'), l); } } finally { s.close(); } }
  await off(); t.inboxes = [];
  assert.match(await on('am_test_key_123456', 'full'), /Inbox limit exceeded/); assert.match(await on('nonsense-that-is-long'), /^AgentMail does not know that key/);
});

// ---------- for your builder, the program page and the screens ----------
test('your builder runs them by name, and the program page hears which passed', opts, async () => {
  const build = await t.builder(); const no = await build('GET', '/builder/audit/backups'); assert.equal(no.status, 404); assert.match(no.json.error, /four more audits: backup, apps, email, memory/); assert.equal((await build('GET', '/builder/audit/constructor')).status, 404);
  const empty = await build('POST', '/builder/audit/backup'); assert.equal(empty.json.passed, false); assert.match(empty.json.say, /^Not passed/); assert.match(empty.json.tests[0].fix, /press “Choose both files”/);
  const p = await (await fetch(`${t.base}/builder/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'AI Command Center', scope: 'progress' }) })).json(); await t.api('POST', `/api/pairings/${p.code}`, { allow: true }); const { key } = await (await fetch(p.check)).json(); const progress = async () => (await fetch(`${t.base}/builder/progress`, { headers: { authorization: `Bearer ${key}` } })).json();
  assert.deepEqual((await progress()).extra, []); assert.equal((await tries(await mine(), await agentZip())).ok, true); const now = await progress(); assert.deepEqual([now.extra, now.of], [['backup'], 10], 'ten steps stay ten');
  const signed = await build('POST', '/builder/audit/backup/sign', { saw: ['Both files are in Documents, in a folder called Ruby copies, and she knows where that is.', 'The search for the spare key gave the same sentence as the note in her app, word for word.'] }); assert.equal(signed.json.signed.by, 'Claude Code'); assert.match(await (await fetch(`${t.base}/api/audit/report`, { headers: { cookie: t.api.cookie() } })).text(), /\+ Get your data back: passed/);
  assert.match(await (await fetch(`${t.base}/builder/help`)).text(), /FOUR MORE, BESIDE THE TEN/);
});

test('System check: you choose both files, and read what happened', { ...opts, skip: opts.skip || (!canShow && 'this one needs Node 22.15 or newer') }, async () => {
  await t.sql(`UPDATE kv SET data = '{}'::jsonb WHERE key = 'audits'`); const s = screen(t, { live: true }); try {
    await s.open('/check'); await s.until((x) => /Do your copies work\?/.test(x), 'the question'); const pick = (files) => { const input = s.all('.audit input[type=file]')[0]; assert.ok(input.hasAttribute('multiple')); input.files = files; input.fire('change'); };
    pick([new File([await mine()], 'total-recall.ndjson.gz')]); await s.until((x) => /Your agent’s is missing/.test(x), 'what is missing'); await s.until((x) => /1 thing to fix/.test(x)); assert.ok(s.has('Choose both files')); assert.ok(s.has('Copy a report for help'));
    pick([new File([await mine()], 'total-recall.ndjson.gz'), new File([await agentZip()], 'my-agent.zip')]); await s.until((x) => /found it, word for word/.test(x), 'the note', 30_000); await s.until((x) => /Thrown away/.test(x)); await s.until((x) => /Your copies work/.test(x));
    pick([new File(['my aunt'], 'letter.txt')]); await s.until((x) => /That is not one of your two copies/.test(x), 'the reason');
  } finally { s.close(); }
});
test('Connections: each audit is where its account is', { ...opts, skip: opts.skip || (!canShow && 'this one needs Node 22.15 or newer') }, async () => {
  await clean({ apps: ['hubspot'] }); const s = screen(t, { live: true }); try { await s.open('/connections'); await s.until((x) => /HubSpot/.test(x)); assert.doesNotMatch(s.text(), /Audit your mail and calendar|Audit its address/);
  await clean(); await s.open('/connections'); await s.until((x) => /Audit your mail and calendar/.test(x)); s.press('Audit them'); await s.until((x) => /You have not said No to a mail yet/.test(x), 'what is still to do', 20_000); assert.match(decodeURIComponent(s.all('.tests a').at(-1).href), /Send a short test mail to sam@example\.com/); } finally { s.close(); }
});
