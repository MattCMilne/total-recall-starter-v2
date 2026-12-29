// What you hear before it hurts: a disk filling up, a backup only Railway has, a brain that was swapped without a word.
// And the few sentences a beginner has to get right on the first try.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { startApp, opts, DB } from './kit.js';

process.env.DATABASE_URL ||= 'postgres://localhost/unused_for_unit_tests';
const { tightness, roomWord } = await import('../server/room.js').catch(() => ({}));
const GB = 1024 ** 3; const line = async (t, key) => (await t.api('GET', '/api/health?fresh=1')).json.checks.find((c) => c.key === key);

let t; before(async () => { if (DB) { t = await startApp({ admin: true, env: { DATABASE_DISK_GB: '' } }); await t.api.login(); } }); after(() => t?.stop());

test('a full disk is seen coming, on a small one and on a big one', () => {
  const disk = (total, percent) => ({ total: total * GB, used: (total * GB * percent) / 100, percent });
  for (const [total, percent, want] of [[5, 40, 'ok'], [5, 71, 'warn'], [5, 91, 'bad'], [250, 82, 'ok'], [250, 99.5, 'bad'], [50, 92, 'warn']]) assert.equal(tightness(disk(total, percent)), want, `${percent}% of ${total} GB`);
  assert.match(roomWord(disk(5, 91)).fix, /Do this today[\s\S]*Railway, click Database/); assert.equal(roomWord(disk(5, 40)).fix, null);
});

test('System check and the audit of step 1 both look at the library’s own disk', opts, async () => {
  const room = await line(t, 'database'); assert.ok(room, 'there is a line for it'); assert.match(room.detail, /^Your library’s disk is \d+% full: [\d.]+ of [\d.]+ GB\.$/);
  const a = (await t.audit('live')).of('room'); assert.match(a.seen, /Your library’s disk is \d+% full[\s\S]*Your agent’s own disk is 12% full/);
  t.agentDisk = 91; assert.equal((await t.audit('live')).of('room').state, 'bad', 'the other disk still counts too'); t.agentDisk = 0;
});

test('almost full: it says so in red, stops big imports, and your chats go on', opts, async () => {
  const c = new pg.Client({ connectionString: DB, ssl: process.env.TEST_DATABASE_SSL === 'on' ? { rejectUnauthorized: false } : false }); await c.connect(); const used = Number((await c.query('SELECT pg_database_size(current_database()) AS n')).rows[0].n); await c.end();
  const full = await startApp({ admin: true, env: { DATABASE_DISK_GB: String(used / 0.96 / GB) } });
  try {
    await full.api.login(); const room = await line(full, 'database'); assert.equal(room.state, 'bad'); assert.match(room.fix, /Do this today/);
    assert.ok((await full.api('GET', '/api/home')).json.problems !== 0); assert.equal((await full.audit('live')).of('room').state, 'bad');
    const start = await full.api('POST', '/api/import/start', { kind: 'chatgpt', label: 'export.zip' }); assert.equal(start.status, 409); assert.match(start.json.error, /not saved, because your library’s disk is \d+% full[\s\S]*Railway/);
    const chat = (await full.api('POST', '/api/conversations', {})).json.id; assert.match((await full.say(chat, 'still there?')).content, /still there/);
  } finally { await full.stop(); }
});

test('once a month it asks you to keep a copy that is not on Railway', opts, async () => {
  assert.equal(await line(t, 'own_copy'), undefined, 'not on the first days');
  const [{ id }] = await t.sql('SELECT id FROM users'); await t.sql(`UPDATE users SET created_at = now() - interval '10 days'`); for (const kind of ['app', 'agent']) await t.sql('INSERT INTO backups (user_id, kind, ok, size) VALUES ($1, $2, true, 1)', [id, kind]);
  let own = await line(t, 'own_copy'); assert.equal(own?.state, 'warn'); assert.match(own.detail, /Both backups live in your Railway project/); assert.match(own.fix, /download both/i);
  const got = async (target, days) => t.sql(`INSERT INTO audit_log (user_id, action, target, created_at) VALUES ($1, 'backup.download', $2, now() - make_interval(days => $3))`, [id, target, days]);
  await got('app', 1); assert.equal((await line(t, 'own_copy')).state, 'warn', 'one of the two is half a copy'); await got('agent', 40); assert.equal((await line(t, 'own_copy')).state, 'warn', 'and an old one is an old one'); await got('agent', 2);
  own = await line(t, 'own_copy'); assert.equal(own.state, 'ok'); assert.match(own.detail, /^Downloaded 2 days ago/);
});

test('when your agent runs without the part that asks first, System check is red', opts, async () => {
  const say = async (guard) => { t.files['/opt/data/backups/undo.json'] = JSON.stringify({ looked: Date.now() / 1000, guard, trouble: null, back: [] }); return line(t, 'undo'); };
  const red = await say(false); assert.equal(red.state, 'bad'); assert.match(red.detail, /without the part that asks you before it deletes or sends/); assert.match(red.fix, /Restart/);
  assert.equal((await say(true)).state, 'ok'); assert.equal((await say(null)).state, 'ok', 'just started is not a problem');
});

test('when somebody else can text your agent, System check says so', opts, async () => {
  const door = (users) => { t.phones = [{ id: 'telegram', name: 'Telegram', enabled: true, configured: true, state: 'connected', env_vars: [{ key: 'TELEGRAM_ALLOWED_USERS', is_set: true, value: users }] }]; };
  try {
    door('777'); assert.equal(await line(t, 'phone_who'), undefined, 'only you: nothing to say');
    door('777,888'); const two = await line(t, 'phone_who'); assert.equal(two?.state, 'warn'); assert.match(two.detail, /^2 people/); assert.match(two.fix, /connect your phone again/);
    door('777'); t.letIn = [{ platform: 'telegram', user_id: '999' }]; assert.equal((await line(t, 'phone_who'))?.state, 'warn', 'let in another way counts too');
    door('*'); assert.equal((await line(t, 'phone_who'))?.state, 'bad');
  } finally { t.phones = []; t.letIn = []; }
});

test('when the backup brain had to take over, you hear it', opts, async () => {
  const [{ id }] = await t.sql('SELECT id FROM users'); await t.sql(`INSERT INTO kv (user_id, key, data) VALUES ($1, 'brain', $2) ON CONFLICT (user_id, key) DO UPDATE SET data = $2`, [id, JSON.stringify({ model: 'model-1', ok: true, ms: 900, backup: { model: 'backup-9' } })]);
  assert.equal(await line(t, 'brain_out'), undefined, 'nothing happened, nothing said');
  const zone = (await t.api('GET', '/api/me')).json.settings.brand.timeZone; const at = (h) => new Date(Date.now() - h * 3600_000).toLocaleString('sv-SE', { timeZone: zone });
  t.logs = [`${at(50)},100 INFO Fallback activated: model-1 -> backup-9`, `${at(3)},100 INFO Fallback activated: model-1 -> backup-9`, `${at(2)},100 INFO Fallback activated: model-1 -> backup-9`];
  const out = await line(t, 'brain_out'); assert.equal(out?.state, 'warn'); assert.match(out.detail, /backup-9 had to take over 2 times, last at \d\d:\d\d/);
});

test('the sentences that stranded beginners are right', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'); const setup = read('public/pages/setup.js'); const builder = read('server/builder.js');
  for (const [where, text] of [['the page', setup], ['the guide for Claude Code and Codex', builder]]) {
    assert.match(text, /Check what your plan covers before signing in/, `${where} asks the owner to confirm plan coverage`);
    assert.doesNotMatch(text, /Verify API costs|spending limit on|sk-or-|platform\.openai\.com|platform\.claude\.com/, `${where} sends nobody to a paid key: the AI connects with a normal sign-in`);
    assert.doesNotMatch(text, /no extra bill|monthly API credit|seven days on the plan|Max (?:or|and) Ultra|gives you every model/i, `${where} avoids specific plan or model guarantees`);
    assert.match(text, /Firefox[\s\S]{0,700}Retry/, `${where}: what to do when a big export stops halfway`);
  }
  assert.doesNotMatch(setup, /claim your monthly API credit there first/); assert.doesNotMatch(setup, /`Hi \$\{name\}/, 'no “Hi your agent” when it has no name yet');
  const min = read('server/auth.js').match(/PASSWORD_MIN = (\d+)/)?.[1]; assert.equal(min, '10');
  for (const [f, re] of [['public/pages/settings.js', /new-password', minlength: (\d+)/], ['.railway/railway.ts', /Choose a password, (\d+) characters/], ['.env.example', /at-least-(\d+)-characters/]]) assert.equal(read(f).match(re)?.[1], min, `${f} asks for the same length`);
});

test('setup separates the operator AI from the one builder and hands off before practice', () => {
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const setup = read('public/pages/setup.js');
  const guide = read('server/builder.js');
  assert.match(setup, /Connect the AI your operator will use.*separate from signing in to your builder/);
  assert.doesNotMatch(read('server/setup.js'), /already pay for/, 'Home and the list of steps don’t promise that a plan covers it either'); assert.match(read('server/setup.js'), /'Choose one AI account and connect it\.'/, 'and it isn’t the sentence above it once more');
  assert.match(setup, /Choose one builder, Claude or Codex, to build and test/);
  assert.match(setup, /Build and test my first job.*two different real cases.*latest result needs no changes.*Run its audit with me/);
  assert.match(setup, /Use the saved skill.*missing.*go back to my builder/);
  assert.doesNotMatch(setup, /then it does it alone/);
  assert.match(guide, /PUT \/builder\/skills\/<name>[\s\S]+Start with my agent[\s\S]+job_run_save[\s\S]+POST \/builder\/audit\/job/);
  assert.match(read('public/pages/chat.js'), /“Give it a real job” in Setup, to build and test it with one builder/);
  assert.doesNotMatch(read('README.md'), /Rather have an AI/);
});
