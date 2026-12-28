// The audit. A step gets its check mark when its tests pass, not when somebody says it is done.
//   You press one button on the step's own page.
//   Claude Code or Codex can run the same tests, look at what a test can't see, and sign the step off.
//   Four more audits belong to a page instead of a step (extra.js). They run and report the same way.
// Nothing here changes your setup. Whatever a test makes (a note, a file, a chat) it takes away again.
import { audit as log, getKv } from '../db.js';
import { publish } from '../live.js';
import { rateLimit } from '../auth.js';
import { zoneOf } from '../settings.js';
import { dayOf, told } from '../day.js';
import { agentState, forgetState } from '../state.js';
import { waitForAgent, adminConfigured } from '../agent-admin.js';
import { waking, settled } from '../waking.js';
import { getPlan } from '../plan.js';
import { setupStatus } from '../setup.js';
import { practiceIn, PRACTICE_FIRST } from '../practice.js';
import { redact } from '../library/redact.js';
import { getAudits, saveAudit } from './store.js';
import * as steps from './tests.js';
import { EXTRA } from './extra.js';
import { MODEL } from '../library/embed.js';
import { takeCopy } from './copies.js';

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const { fail, aboutTheMirror } = steps; const STEPS = Object.keys(steps.TESTS);
const plus = (own, what) => ({ ...own, ...Object.fromEntries(Object.entries(EXTRA).filter(([, x]) => x[what]).map(([key, x]) => [key, x[what]])) });
const TESTS = plus(steps.TESTS, 'tests'); const ASK = plus(steps.ASK, 'ask'); const LOOK = plus(steps.LOOK, 'look');
/** "5", "phone" or "step 5" all mean the same step. The extra ones only have a name. */
export function stepKey(v) {
  const t = String(v ?? '').toLowerCase().replace(/^step\s*/, '').trim();
  const key = Object.hasOwn(TESTS, t) ? t : STEPS[Number(t) - 1];
  if (!key) throw bad(`There are ten steps: ${STEPS.join(', ')}. And four more audits: ${Object.keys(EXTRA).join(', ')}.`, 404);
  return key;
}
/** The page an audit is on. */
const pageOf = (key) => EXTRA[key]?.page || `/setup/${key}`;
/** What the result is about. Change the AI model, the phone app, its address or the search model, and that one needs a new audit. */
const aboutOf = (key, s, mail) => (key === 'brain' ? s.model?.model : key === 'phone' ? s.phone?.id : key === 'email' ? mail?.address : key === 'memory' ? MODEL : null) || null;
const settle = (r, key) => { const passed = r.tests.length > 0 && r.tests.every((t) => ['ok', 'warn'].includes(t.state)); return { ...r, passed, ok: passed && (!ASK[key] || r.answer === 'yes') }; };

const AWAY = /fetch failed|ECONN|EAI_AGAIN|socket|terminated|could not be reached|took too long to answer|HTTP 50[234]/i;
/** Runs one test. An agent that is just restarting is not a broken agent: wait for it, then try once more. */
async function attempt(t, c) {
  for (let i = 0; ; i++) {
    try { return await t.run(c); } catch (err) {
      if (err.result) return err.result; // it knows itself what went wrong
      if (i || !AWAY.test(err.message) || !adminConfigured()) return fail(AWAY.test(err.message) ? 'Your agent could not be reached.' : redact(err.message).text.slice(0, 240), 'Audit again in a minute. The same thing twice? Look at System check.', '/check');
      await waitForAgent(100_000); forgetState(); c.s = await agentState({ fresh: true });
    }
  }
}

/** These look at what is in the library. With Sam's practice files in there, they would test Sam. */
const LOOKS_IN_LIBRARY = ['history', 'people', 'mirror', 'job'];
export async function startAudit(user, step, how) {
  if (LOOKS_IN_LIBRARY.includes(stepKey(step)) && await practiceIn(user.id)) throw bad(PRACTICE_FIRST, 409);
  return runAudit(user, step, how);
}

let running = null; // one at a time: { step, result, promise }
export const auditRunning = () => running?.step || null;

/** Runs every test of one step. Each result shows up on the page the moment it is there. */
function runAudit(user, step, { by = 'you', base, cameThrough = null }) {
  const key = stepKey(step);
  if (running) { if (running.step === key) return running; throw bad(`The audit of “${running.title}” is still running. One at a time.`, 409); }
  const result = { by, at: null, tests: TESTS[key].map((t) => ({ key: t.key, title: t.title, state: 'next' })) };
  const tell = () => publish(user.id, { type: 'audit', step: key, running: true, audit: view(key, { ...result, passed: false, ok: false }) });
  const job = { step: key, title: key, result, promise: null };
  running = job;
  job.promise = (async () => {
    const t0 = Date.now();
    if (waking()) { Object.assign(result.tests[0], { state: 'now', seen: 'Waiting for your agent to wake up.' }); tell(); await settled(); }
    if ((!EXTRA[key] || EXTRA[key].agent) && adminConfigured() && (await agentState({ fresh: true })).api.state !== 'connected') { Object.assign(result.tests[0], { state: 'now', seen: 'Waiting for your agent to wake up.' }); tell(); await waitForAgent(100_000); }
    forgetState();
    const [s, plan, marks, setup, before] = await Promise.all([agentState({ fresh: true }), getPlan(user.id), getKv(user.id, 'setup_marks'), setupStatus(user), getAudits(user.id)]);
    job.title = EXTRA[key]?.title || setup.steps.find((x) => x.key === key).title;
    const c = { user, base, cameThrough, s, plan, marks: marks || {}, setup };
    try {
    for (const [i, t] of TESTS[key].entries()) {
      const row = result.tests[i];
      if (t.needs && ['bad', 'skip'].includes(result.tests.find((x) => x.key === t.needs)?.state)) { Object.assign(row, { state: 'skip', seen: 'Waits until the one above passes.' }); continue; }
      Object.assign(row, { state: 'now', seen: undefined }); tell();
      const slow = new Promise((r) => { setTimeout(() => r(fail('It took too long to answer.', 'Audit again in a minute. The same thing twice? Look at System check.', '/check')), (t.max || 45_000) + 110_000).unref(); });
      Object.assign(row, await Promise.race([attempt(t, c), slow]));
      tell();
    }
    } finally { await EXTRA[key]?.after?.().catch((err) => console.error('[audit] cleaning up:', err.message)); }
    const old = before[key]; const about = aboutOf(key, c.s, setup.email);
    const done = settle({ ...result, at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), about, answer: old?.answer === 'yes' && old.about === about ? 'yes' : null, signed: null }, key);
    if (done.passed && old?.passed) done.signed = old.signed || null;
    await saveAudit(user.id, key, done);
    await log(user.id, 'audit.run', `${key}: ${done.passed ? 'passed' : 'not passed'} (${by})`);
    return done;
  })().finally(() => { running = null; forgetState(); getAudits(user.id).then((all) => { publish(user.id, { type: 'audit', step: key, running: false, audit: view(key, all[key]) }); publish(user.id, { type: 'setup' }); }).catch(() => {}); });
  job.promise.catch((err) => console.error('[audit]', key, err.message));
  return job;
}

/** Your answer to the one question only you can answer. */
export async function answerAudit(user, step, yes) {
  const key = stepKey(step); const a = (await getAudits(user.id))[key];
  if (!ASK[key]) throw bad('This step has no question.');
  if (!a?.passed) throw bad('Run the audit first.', 409);
  const next = await saveAudit(user.id, key, settle({ ...a, answer: yes ? 'yes' : 'no' }, key));
  publish(user.id, { type: 'setup' });
  return view(key, next);
}
const VAGUE = /^(?:(?:it|all|everything|this|that|they)\s+)?(?:(?:looks?|seems?|works?|is|are|was|were)\s+)?(?:all\s+|to be\s+)?(?:good|fine|ok(?:ay)?|right|great|correct|done|passed|checked|there|in order|as expected)\b[^,;:.]{0,40}\.?$/i;
/** Signed by the AI that looked at it. Only possible on top of tests that pass, and with one real sentence for each thing it had to look at. */
export async function signAudit(user, step, { by, saw }) {
  const key = stepKey(step); const a = (await getAudits(user.id))[key];
  if (!a?.passed) throw bad('The tests have to pass first. Run them with POST /builder/audit/<step>.', 409);
  const look = LOOK[key]; const list = (Array.isArray(saw) ? saw : [saw]).map((x) => redact(String(x ?? '')).text.replace(/\s+/g, ' ').trim().slice(0, 400));
  if (list.length < look.length || list.some((t) => t.length < 25 || VAGUE.test(t)) || new Set(list.map((t) => t.toLowerCase())).size < list.length) throw bad(`Say what you saw, one real sentence for each of these: ${look.map((l, i) => `(${i + 1}) ${l}`).join(' ')} Send { "saw": [${look.map(() => '"..."').join(', ')}] }.`);
  if (key === 'mirror' && !(await aboutTheMirror(user.id, list[0]))) throw bad('Say which points you looked up, in the words of the mirror.');
  const text = list.join(' ');
  const next = await saveAudit(user.id, key, { ...a, signed: { by, at: new Date().toISOString(), saw: text } });
  await log(user.id, 'audit.sign', `${key} (${by})`);
  publish(user.id, { type: 'audit', step: key, running: false, audit: view(key, next) });
  publish(user.id, { type: 'setup' });
  return view(key, next);
}

/** What the page shows. Before the first run it lists what will be tested. */
export function view(key, a) {
  const ask = ASK[key];
  return { step: key, at: a?.at || null, by: a?.by || null, seconds: a?.seconds || null, passed: Boolean(a?.passed), ok: Boolean(a?.ok), answer: a?.answer || null, signed: a?.signed || null,
    ask: ask ? { text: ask.text, no: ask.no } : null, tests: a?.tests?.length ? a.tests : TESTS[key].map((t) => ({ key: t.key, title: t.title, state: 'next' })) };
}
export async function auditOf(user, step) {
  const key = stepKey(step);
  if (running?.step === key) return { ...view(key, { ...running.result, passed: false, ok: false }), running: true };
  return { ...view(key, (await getAudits(user.id))[key]), running: false };
}

const MARK = { ok: 'ok   ', warn: 'note ', bad: 'FAIL ', skip: 'wait ', next: '-    ', now: '...  ' };
/**
 * Whoever helps you needs to know what went wrong, not what you wrote. Numbers and causes stay.
 * So in every result, what is yours stands between “ and ”: a rule, an answer, a title, the name of a file or a job. That goes, and so do addresses and phone numbers.
 */
const forHelp = (key, t) => (key === 'people' && t.key !== 'enough' ? '(names left out)' : String(t.seen || '').replace(/“.*”/s, '“…”').replace(/“(?!…”).*/s, '“…”') // the second one was cut off
  .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, '(address)').replace(/\+\d[\d ().-]{7,}\d/g, '(number)'));
/** One text to send to whoever helps you. No keys, no passwords, and nothing you or your agent wrote. */
export async function report(user) {
  const [all, s, zone] = await Promise.all([getAudits(user.id), setupStatus(user), zoneOf(user.id)]);
  const lines = s.steps.flatMap((x) => { const a = all[x.key]; return [`${x.n}. ${x.title}: ${a ? (a.ok ? (x.done ? 'passed' : 'passed before, and something changed since') : a.passed ? 'passed, waiting for the owner’s answer' : 'not passed') : 'not audited'}${a?.at ? ` (${told(new Date(a.at), zone)}, ${a.by})` : ''}`, ...(a?.tests || []).filter((t) => a && !a.ok ? true : t.state !== 'ok').map((t) => `   ${MARK[t.state] || ''} ${t.title}: ${forHelp(x.key, t)}`), ...(a?.signed ? [`   signed by ${a.signed.by}`] : [])]; });
  const more = Object.entries(EXTRA).filter(([key]) => all[key]).flatMap(([key, x]) => { const a = all[key]; return [`+ ${x.title}: ${a.ok ? 'passed' : a.passed ? 'passed, waiting for the owner’s answer' : 'not passed'} (${told(new Date(a.at), zone)}, ${a.by})`, ...a.tests.filter((t) => !a.ok || t.state !== 'ok').map((t) => `   ${MARK[t.state] || ''} ${t.title}: ${forHelp(key, t)}`), ...(a.signed ? [`   signed by ${a.signed.by}`] : [])]; });
  return redact(`Total Recall audit, ${dayOf(Date.now(), zone)}. ${s.done} of ${s.of} steps passed.\n\n${[...lines, ...more].join('\n')}`).text;
}

const through = (req) => (req.secure || req.get('x-forwarded-proto') === 'https' ? req.get('x-forwarded-host') || req.get('host') : null);
const within = (p, ms) => Promise.race([p.then(() => true, () => true), new Promise((r) => { setTimeout(() => r(false), ms).unref(); })]);

export function mountAudit(app, { wrap, requireUser, publicUrl }) {
  const slow = rateLimit({ windowMs: 60_000, max: 12 });
  app.get('/api/audit/report', requireUser, wrap(async (req, res) => { res.type('text/plain; charset=utf-8').send(await report(req.user)); }));
  // The two files from your own computer, for the audit “Get your data back”. The audit itself starts the usual way.
  app.post('/api/audit/backup/copy', requireUser, slow, wrap(async (req, res) => res.json(await takeCopy(req))));
  app.get('/api/audit/:step', requireUser, wrap(async (req, res) => res.json(await auditOf(req.user, req.params.step))));
  app.post('/api/audit/:step', requireUser, slow, wrap(async (req, res) => { await startAudit(req.user, req.params.step, { by: 'you', base: publicUrl(req), cameThrough: through(req) }); res.status(202).json(await auditOf(req.user, req.params.step)); }));
  app.post('/api/audit/:step/answer', requireUser, slow, wrap(async (req, res) => res.json(await answerAudit(req.user, req.params.step, req.body?.yes === true))));
}

/** The same, for Claude Code or Codex. It waits up to 90 seconds, so most steps come back finished. */
export function builderAudit(on, { publicUrl }) {
  const answer = async (req, step) => {
    const key = stepKey(step); const a = await auditOf(req.user, key);
    const say = a.running ? `Still running. GET ${publicUrl(req)}/builder/audit/${key} again in 20 seconds.`
      : !a.at ? 'Not run yet. POST to this same address runs it.'
      : !a.passed ? 'Not passed. Fix the ones marked "bad" (each says how), then POST again. Don’t go on to the next step.'
      : !a.ok ? `The tests pass. Now ask the owner: “${a.ask.text}” They press Yes on the page: ${publicUrl(req)}${pageOf(key)}`
      : a.signed ? 'Passed and signed off. Go on to the next one.' : 'Passed. Now do the "look_yourself" part, then sign it off.';
    return { ...a, say, look_yourself: LOOK[key], sign_off: `POST ${publicUrl(req)}/builder/audit/${key}/sign {"saw":[one sentence for each line of look_yourself: what you looked at and what you saw]}` };
  };
  on('get', '/audit', async (req) => ({ running: auditRunning(), report: await report(req.user) }));
  on('get', '/audit/:step', (req) => answer(req, req.params.step));
  on('post', '/audit/:step', async (req) => { const job = await startAudit(req.user, req.params.step, { by: req.via, base: publicUrl(req), cameThrough: through(req) }); await within(job.promise, 90_000); return answer(req, req.params.step); });
  on('post', '/audit/:step/sign', async (req) => { const a = await signAudit(req.user, req.params.step, { by: req.via, saw: req.body?.saw }); return { ...a, say: a.ok ? 'Signed off. Go on to the next one.' : `Signed. It turns green when the owner answers the question on ${publicUrl(req)}${pageOf(a.step)}` }; });
}
