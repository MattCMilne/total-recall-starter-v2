// The OK. Whatever your agent wants to send, change or delete in a connected app is kept here, word for word, and waits.
// Only you can press OK: signed in, in this app. Your agent can ask, from anywhere it runs. It holds no key that says yes.
//   - what runs after your OK is the copy kept here, the one you read, and never something handed in later
//   - it runs once. Two taps, two phones or a restart in the middle can't send it twice
//   - nothing waits forever: after three days it is dropped
import crypto from 'node:crypto';
import { one, many, q, audit } from './db.js';
import { publish } from './live.js';
import { setStatus } from './chat.js';

const DAYS = 3;
const MOST = 25; // more than this waiting at once is a program running wild, not a busy day
const ROW = 'id, conversation_id, message_id, app, title, summary, state, note, created_at, decided_at, finished_at, expires_at';
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const listening = new Map(); // id -> functions of calls that are still on the line

/** The same thing asked for twice is one question, not two. */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
export const fingerprint = (tool, input) => crypto.createHash('sha256').update(JSON.stringify([tool, sorted(input || {})])).digest('hex');

const dropOld = (userId) => q(`UPDATE app_requests SET state = 'expired', note = 'Nobody answered for three days, so it was dropped.', finished_at = now() WHERE user_id = $1 AND state = 'waiting' AND expires_at < now()`, [userId]);
const show = (userId, row) => { publish(userId, { type: 'ok', chat: row.conversation_id, ok: row }); publish(userId, { type: 'home' }); };

/** Puts something in front of the owner. `from` says which chat it came from, when it came from one. */
export async function askOwner(userId, { tool, input, app, title, summary, from = null }) {
  await dropOld(userId);
  const print = fingerprint(tool, input);
  const chat = from?.session || from?.conversation ? await one('SELECT id FROM conversations WHERE user_id = $1 AND hermes_session_id = ANY($2) LIMIT 1', [userId, [from.session, from.conversation].map((x) => String(x || ''))]) : null;
  const message = chat && await one(`SELECT id FROM messages WHERE conversation_id = $1 AND role = 'assistant' AND status IN ('running', 'queued', 'waiting') ORDER BY created_at DESC LIMIT 1`, [chat.id]);
  // The agent lost the line and comes back with the same thing: it gets the answer, not a second question.
  const same = await one(`SELECT ${ROW}, result, told_at FROM app_requests WHERE user_id = $1 AND fingerprint = $2 AND (state IN ('waiting', 'doing') OR (told_at IS NULL AND finished_at > now() - interval '1 day')) ORDER BY created_at DESC LIMIT 1`, [userId, print]);
  if (same?.state === 'waiting' && message && same.message_id !== message.id) { // you asked for it again somewhere else, so that is where you are looking
    const moved = await one(`UPDATE app_requests SET conversation_id = $2, message_id = $3 WHERE id = $1 AND state = 'waiting' RETURNING ${ROW}`, [same.id, chat.id, message.id]);
    if (moved) { show(userId, moved); return moved; }
  }
  if (same) return same;
  const open = await one(`SELECT count(*)::int AS n FROM app_requests WHERE user_id = $1 AND state = 'waiting'`, [userId]);
  if (open.n >= MOST) throw bad(`${open.n} things already wait for the owner’s OK. They decide those first.`, 429);
  const row = await one(`INSERT INTO app_requests (user_id, conversation_id, message_id, tool, input, fingerprint, app, title, summary, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(days => ${DAYS})) RETURNING ${ROW}`,
  [userId, chat?.id || null, message?.id || null, tool, JSON.stringify(input || {}), print, app, title, summary]);
  show(userId, row);
  return row;
}

/** Waits a while for the owner. Comes back early with the end of the story, or with the row as it still is. */
export async function waitFor(userId, id, ms, gone) {
  const now = () => one(`SELECT ${ROW}, result FROM app_requests WHERE id = $1 AND user_id = $2`, [id, userId]);
  let row = await now();
  if (!row || !['waiting', 'doing'].includes(row.state)) return row;
  if (row.message_id) await setStatus(userId, row.conversation_id, row.message_id, 'waiting', 'Waiting for your OK');
  await new Promise((done) => {
    const set = listening.get(id) || new Set();
    listening.set(id, set);
    const end = () => { clearTimeout(timer); set.delete(end); if (!set.size) listening.delete(id); done(); };
    const timer = setTimeout(end, ms);
    set.add(end);
    gone?.(end);
  });
  row = await now();
  if (row?.message_id) await setStatus(userId, row.conversation_id, row.message_id, 'running', 'Working');
  return row;
}
/** The agent has heard how these ended, so it isn't told again. */
export const told = (ids) => (ids.length ? q('UPDATE app_requests SET told_at = now() WHERE id = ANY($1)', [ids]) : null);

/** The one place where a yes is given. Called by the owner's own button and by nothing else. */
export async function decide(user, id, yes, run) {
  await dropOld(user.id);
  // Only one press gets through: the row moves on in the same moment it is read.
  const row = await one(`UPDATE app_requests SET state = $3, decided_at = now(), finished_at = CASE WHEN $4 THEN NULL ELSE now() END, note = CASE WHEN $4 THEN NULL ELSE 'You said no.' END
    WHERE id = $1 AND user_id = $2 AND state = 'waiting' RETURNING ${ROW}, tool, input`, [id, user.id, yes ? 'doing' : 'refused', yes]);
  if (!row) {
    const is = await one(`SELECT ${ROW} FROM app_requests WHERE id = $1 AND user_id = $2`, [id, user.id]);
    throw Object.assign(bad(is ? 'This one is already decided.' : 'That request is gone.', is ? 409 : 404), { row: is });
  }
  await audit(user.id, yes ? 'app.ok' : 'app.no', `${row.tool}: ${row.summary.replace(/\s+/g, ' ').slice(0, 200)}`);
  if (!yes) return finish(user.id, id, 'refused', { note: 'You said no.' });
  const { tool, input, ...open } = row;
  show(user.id, open);
  let end;
  try {
    const r = await run(tool, input);
    end = r.done ? ['done', { note: 'It went through.', result: r }] : ['failed', { note: String(r.error || 'The app refused it.').slice(0, 600), result: r }];
  } catch (err) {
    // No answer is not the same as "it failed": the app may have done it just before the line broke.
    end = [502, 504, undefined].includes(err.status) ? ['unsure', { note: `${row.app} did not answer. Look there first, before you do this again.` }] : ['failed', { note: err.message.slice(0, 600) }];
  }
  return finish(user.id, id, ...end);
}
async function finish(userId, id, state, { note, result = null }) {
  const row = await one(`UPDATE app_requests SET state = $2, note = $3, result = $4, finished_at = now() WHERE id = $1 RETURNING ${ROW}`, [id, state, note, result && JSON.stringify(result)]);
  show(userId, row);
  for (const end of [...(listening.get(id) || [])]) end();
  return row;
}

export const oneOk = async (userId, id) => { await dropOld(userId); return one(`SELECT ${ROW} FROM app_requests WHERE id = $1 AND user_id = $2`, [id, userId]); };
export const waitingOks = async (userId) => { await dropOld(userId); return many(`SELECT r.id, r.app, r.title, r.summary, r.state, r.note, r.created_at, r.conversation_id AS chat, c.title AS chat_title FROM app_requests r LEFT JOIN conversations c ON c.id = r.conversation_id WHERE r.user_id = $1 AND r.state = 'waiting' ORDER BY r.created_at`, [userId]); };
export const chatOks = (chat) => many(`SELECT ${ROW} FROM app_requests WHERE conversation_id = $1 ORDER BY created_at`, [chat]);
/** For the agent: what waits, and how the last ones ended. */
export async function okList(userId) {
  await dropOld(userId);
  const rows = await many(`SELECT id, app, title, left(summary, 300) AS what, state, note, created_at, finished_at FROM app_requests WHERE user_id = $1 AND (state = 'waiting' OR created_at > now() - interval '3 days') ORDER BY created_at DESC LIMIT 20`, [userId]);
  return rows.map(({ id, state, ...r }) => ({ ...r, state: { waiting: 'waits for the owner’s OK', doing: 'being done', done: 'done, after the owner’s OK', refused: 'the owner said no', failed: 'the owner said OK, but it did not work', unsure: 'unclear whether it went through', expired: 'dropped, nobody answered', stopped: 'withdrawn' }[state] || state }));
}

/** What the agent hasn't heard yet: you pressed OK after it had stopped waiting. Goes in front of your next message. */
export async function newsFor(chat) {
  const rows = await many(`SELECT id, app, title, state, note FROM app_requests WHERE conversation_id = $1 AND told_at IS NULL AND state IN ('done', 'refused', 'failed', 'unsure', 'expired') ORDER BY finished_at`, [chat]);
  if (!rows.length) return { text: '', ids: [] };
  const words = { done: 'the owner pressed OK and it went through', refused: 'the owner said no, so leave it', failed: 'the owner pressed OK, but it did not work', unsure: 'the owner pressed OK, and it is unclear whether it went through', expired: 'nobody answered in time, so it was dropped' };
  return { ids: rows.map((r) => r.id), text: `(Since your last message: ${rows.map((r) => `${r.app}, ${r.title.toLowerCase()}: ${words[r.state]}${['failed', 'unsure'].includes(r.state) ? ` (${r.note})` : ''}`).join('. ')}.)` };
}

/** You pressed Stop: what this answer was asking for isn't open any more. */
export async function withdraw(userId, messageId) {
  for (const row of await many(`UPDATE app_requests SET state = 'stopped', note = 'You stopped this one.', finished_at = now(), told_at = now() WHERE message_id = $1 AND state = 'waiting' RETURNING ${ROW}`, [messageId])) {
    show(userId, row);
    for (const end of [...(listening.get(row.id) || [])]) end();
  }
}

/** Takes one back without a yes or a no. Only the audit does this, with the test it made itself. */
export async function drop(userId, id) {
  const row = await one(`UPDATE app_requests SET state = 'stopped', note = 'This was a test.', finished_at = now(), told_at = now() WHERE id = $1 AND user_id = $2 AND state = 'waiting' RETURNING ${ROW}`, [id, userId]);
  if (row) show(userId, row);
  return Boolean(row);
}

/** The app went down between your OK and the answer. It can't know how that ended, so it says so and never does it again. */
export const settleOks = () => q(`UPDATE app_requests SET state = 'unsure', note = 'The app restarted at that very moment. Look there first, before you do this again.', finished_at = now() WHERE state = 'doing'`);
export const pruneOks = () => q(`DELETE FROM app_requests WHERE created_at < now() - interval '90 days'`);
