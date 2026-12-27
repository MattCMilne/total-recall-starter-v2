// The jobs your agent did on a real case, written down when you had seen the result. The audit of “Give it a real job” counts these.
// Saying "done twice" is easy. So a run only counts when there was a talk around it: you asked for the job, saw the result,
// and only then it was written down. The case has to come up in that chat, two in the same breath are one, and the same case
// twice is one. Next to its question the audit shows you the chats, because only you know if it was real.
import { one, many } from './db.js';
import { sessionMessages } from './agent-admin.js';
import { redact } from './library/redact.js';
import { stems } from './audit/judge.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const clean = (v, max) => redact(String(v ?? '')).text.replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (v) => clean(v, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const NOTHING = /^(?:nothing|none|no|no changes?|nothing changed|n\/?a|-|–)?\.?$/i;

/** `chat` is filled in by the ask-first plugin on the agent's side. The model can't choose it. */
export async function saveRun(userId, { job, about, made, changed, chat }, via = 'my agent') {
  const run = { job: slug(job), about: clean(about, 200), made: clean(made, 500), changed: clean(changed, 500) };
  if (NOTHING.test(run.changed)) run.changed = '';
  if (!run.job || run.about.length < 4 || run.made.length < 4) throw bad('Say which job, which real case it was, and what came out.');
  const ids = [chat?.session, chat?.conversation].filter(Boolean).map(String);
  const own = ids.length ? await one('SELECT id FROM conversations WHERE user_id = $1 AND hermes_session_id = ANY($2) LIMIT 1', [userId, ids]) : null;
  const talk = own ? await many('SELECT role, content FROM messages WHERE conversation_id = $1 ORDER BY created_at', [own.id]) : ids[0] ? await turns(ids[0]).catch(() => []) : null;
  const seen = talk && { place: own ? `chat:${own.id}` : `session:${ids[0]}`, said: talk.filter((m) => m.role === 'user').length };
  if (!seen) throw bad('This run can’t be tied to a chat, so it would not count. Write it down from the chat where the job was done.');
  if (!cameUp(talk, run.about)) return { saved: false, real_cases: real((await listRuns(userId)).filter((r) => r.job === run.job)).length, note: 'This case never came up in this chat. Name the real one, in the words you and the owner used for it here.' };
  const before = (await listRuns(userId)).filter((r) => r.job === run.job); const all = real([...before, { ...run, ...seen, id: 'new' }]);
  if (all.at(-1)?.id !== 'new') return { saved: false, real_cases: all.length, note: 'This is not a real case yet. It takes a new case, done in this chat, and a word from the owner after they saw the result.' };
  await one('INSERT INTO job_runs (user_id, job, about, made, changed, place, said, via) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [userId, run.job, run.about, run.made, run.changed, seen.place, seen.said, via]);
  return { saved: true, real_cases: all.length, note: all.length < 2 ? 'Now a second real case, and let the owner look at the result.' : run.changed ? 'The owner still changed something. Do one more.' : 'Two real cases, and nothing to change in the last one. The job is ready.' };
}
/** What was said in a chat that isn't in this app: on the phone, or through the AI that helps them build. */
async function turns(session) {
  const all = [];
  for (let from = 0; from < 5000; from += 500) { const page = (await sessionMessages(session, from)).messages || []; all.push(...page.map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '') }))); if (page.length < 500) break; }
  return all;
}
/** Did they talk about this case? Half of the words that name it are enough. */
export function cameUp(talk, about) {
  const said = new Set(stems(talk.filter((m) => ['user', 'assistant'].includes(m.role)).map((m) => m.content).join('\n'))); const names = [...new Set(stems(about))];
  return !names.length || names.filter((w) => said.has(w)).length >= Math.ceil(names.length / 2);
}
export const listRuns = (userId) => many('SELECT id, job, about, made, changed, place, said, created_at AS at FROM job_runs WHERE user_id = $1 ORDER BY created_at, id', [userId]);

/** Of these runs, oldest first, the ones that count. */
export function real(runs) {
  const said = new Map(); const cases = new Set(); const out = [];
  for (const r of runs) {
    const key = r.about.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (cases.has(key) || r.said < (said.get(r.place) || 0) + 2) continue;
    cases.add(key); said.set(r.place, r.said); out.push(r);
  }
  return out;
}
