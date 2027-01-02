// Setup, inside the app. Every step is checked against the real thing, and done only when its audit passed (server/audit).
// The Setup page, and the AI that helps you build (Claude or Codex), both use exactly this.
import { one, getKv, setKv, audit } from './db.js';
import { rateLimit } from './auth.js';
import { getSettings } from './settings.js';
import * as agent from './agent-admin.js';
import { askOnce } from './hermes.js';
import { agentState, forgetState } from './state.js';
import { savePlan, getPlan, cleanPlan, fetchBlueprint, savedBlueprint, writeAgentText, versions, LIMITS } from './plan.js';
import { saveJob, removeJob, phoneChannel, runJobNow, jobs } from './schedule.js';
import { waking } from './waking.js';
import { libraryStats } from './library/search.js';
import { embedStatus } from './library/embed.js';
import { accountFor } from './library/import.js';
import { health } from './health.js';
import { runBackup, backupStatus, exportApp, restoreApp, latestAgentBackup } from './backup.js';
import { hold, takenAway, wasTaken, withNewer, removedLately, bringBack } from './bringback.js';
import { emailStatus } from './email.js';
import { publish } from './live.js';
import { randomBytes } from 'node:crypto';
import { startPhoton, pollPhoton } from './photon.js';
import { getAudits, stands } from './audit/store.js';
import { choices, modelName, newestOpus, startEffort, EFFORTS } from './models.js';

export const BRIEF = 'Morning brief';
export const WEEKLY = 'Weekly checkup';
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

// ---------- where you are ----------
export async function setupStatus(user, { fresh = false } = {}) {
  const [s, plan, brain, marks, stats, search, mail, facts, backups, audits, files, blueprint, photon] = await Promise.all([
    agentState({ fresh }), getPlan(user.id), getKv(user.id, 'brain'), getKv(user.id, 'setup_marks'), libraryStats(user.id), embedStatus(), emailStatus(user.id),
    one(`SELECT EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = $1 AND m.role = 'assistant' AND m.status = 'done') AS chatted,
         (SELECT count(*)::int FROM people WHERE user_id = $1 AND archived_at IS NULL) AS people,
         (SELECT count(*)::int FROM imports WHERE user_id = $1 AND status = 'done' AND practice = 0 AND added + skipped + updated > 0) AS imports,
         (SELECT count(*)::int FROM sources s JOIN imports p ON p.id = s.import_id WHERE s.user_id = $1 AND s.deleted_at IS NULL AND p.practice > 0) AS practice,
         EXISTS (SELECT 1 FROM sources WHERE user_id = $1 AND deleted_at IS NULL AND project = 'Mirror') AS mirror,
         EXISTS (SELECT 1 FROM access_tokens WHERE user_id = $1 AND kind = 'progress' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())) AS course`, [user.id]),
    backupStatus(user.id), getAudits(user.id), accountFor(user.id), savedBlueprint(user.id), getKv(user.id, 'photon'),
  ]);
  const name = plan?.agent?.name || 'your agent';
  const back = waking(); // the app restarts it on its own account and it is back in half a minute: that is not "away"
  const online = (s.api.state === 'connected' && s.admin) || back;
  const saved = stats.sources - (stats.kinds.find((k) => k.kind === 'chat')?.n || 0) - facts.practice; // Sam's things are not yours
  const job = (n) => s.jobs.find((j) => j.name === n);
  const brief = job(BRIEF);
  const own = s.jobs.filter((j) => ![BRIEF, WEEKLY].includes(j.name) && j.on);
  const m = marks || {};
  const brainOk = Boolean(s.model?.model && brain?.ok && brain.model === s.model.model);
  const steps = [
    { key: 'live', title: 'Put it online', done: online, now: online ? 'Your app, your agent and your library are running.' : s.api.state === 'connected' ? s.adminProblem : s.api.detail },
    { key: 'brain', title: 'Give it a brain', done: brainOk, now: brainOk ? `Thinking with ${modelName(s.model.model, s.model.effort)}.` : s.model?.model ? (brain?.error || `${modelName(s.model.model, s.model.effort)} is chosen but not tested yet.`) : 'Choose one AI account and connect it.' },
    { key: 'you', title: 'Make it yours', done: Boolean(plan), now: plan ? `${name} knows who you are and what your rules are.` : 'Give it a name, a voice and your rules.' },
    { key: 'hello', title: 'Say hello', done: facts.chatted, now: facts.chatted ? 'You have talked.' : `Send ${name} its first message.` },
    { key: 'phone', title: 'Put it on your phone', done: Boolean(s.phone?.state === 'connected' && m.phone_tested), now: s.phone?.id === 'telegram' && !s.phone.home && !m.phone_tested ? 'Your bot is on. Now show it who you are.' : s.phone ? (s.phone.state === 'connected' ? (m.phone_tested ? `${s.phone.name} works.` : `${s.phone.name} is connected. Say hi to it on your phone first, then send the test message.`) : `${s.phone.name} is not connected yet.`) : 'Text it like you text anyone else.' },
    { key: 'history', title: 'Bring your history', done: (facts.imports > 0 || saved >= 20) && !files.serious, now: files.serious ? `${saved.toLocaleString('en-US')} things saved, but not everything in your files came in. The audit says what to do.` : saved ? `${saved.toLocaleString('en-US')} ${saved === 1 ? 'thing' : 'things'} saved.${search.on && search.waiting > 50 ? ` Search by meaning is ${Math.round((1 - search.waiting / search.total) * 100)}% ready.` : ''}` : facts.practice ? 'Only Sam’s practice files so far. They don’t count here.' : 'Your ChatGPT and Claude history, and any documents.' },
    { key: 'people', title: 'Tell it about your people', done: facts.people >= 3, now: facts.people ? `${facts.people} ${facts.people === 1 ? 'person' : 'people'}.${facts.people < 3 ? ' Add at least three.' : ''}` : 'The ten people you talk to most.' },
    { key: 'mirror', title: 'Look in the Mirror', done: facts.mirror || Boolean(m.mirror), now: facts.mirror || m.mirror ? 'Your first mirror is saved.' : 'What your own history says about you.' },
    { key: 'mornings', title: 'Set up your mornings', done: Boolean(brief?.on), now: brief?.on ? `Morning brief: ${brief.when.replace(/^W/, 'w').replace(/^E/, 'e')}.` : 'A short brief on your phone before the day starts.' },
    { key: 'job', title: 'Give it a real job', done: own.length > 0 || Boolean(m.job), now: own.length ? own.map((j) => j.name).slice(0, 3).join(', ') : m.job?.note || (plan?.firstJob ? `From your blueprint: ${plan.firstJob.title || plan.firstJob.oneJob}` : 'One thing you never want to do again.') },
  ].map(({ key, title, done: works, now }, i) => {
    // "Works" is what the app can see from here. "Done" takes the audit: the same thing, tested for real.
    const a = audits[key]; const passed = stands(a, key === 'brain' ? s.model?.model : key === 'phone' ? s.phone?.id : null);
    const left = !a ? 'Not audited yet.' : a.ok ? 'It changed since its audit.' : a.passed ? 'One question left for you.' : 'The audit found something.';
    return { n: i + 1, key, title, works, done: works && passed, now: works && !passed ? `${now} ${left}` : now, audit: a ? { ok: passed, at: a.at, by: a.by, failed: a.tests.filter((t) => t.state === 'bad').length, asks: a.passed && !a.ok, signed: a.signed?.by || null } : null };
  });
  const next = steps.find((x) => !x.done && !m.skipped?.includes(x.key));
  // Audits that belong to a page instead of a step (audit/extra.js). Another address of its own is another audit.
  const extra = ['backup', 'apps', 'email', 'memory'].filter((key) => stands(audits[key], key === 'email' ? mail.address : key === 'memory' ? search.model : null)); // search switched off has no model, so that check mark goes
  return {
    agent: name, waking: back, owner: plan?.owner?.name || user.name || '', steps, next: next?.key || null, done: steps.filter((x) => x.done).length, of: steps.length, extra, skipped: m.skipped || [],
    brain: { provider: s.model?.provider || null, model: s.model?.model || null, label: modelName(s.model?.model, s.model?.effort) || null, chatgpt: Boolean(s.model?.chatgptSignedIn), test: brain ? { ok: brain.ok, ms: brain.ms, at: brain.at, error: brain.error || null } : null, backup: brain?.backup ? { ...brain.backup, label: modelName(brain.backup.model) } : null },
    course: facts.course ? 'https://app.aicommandcenter.io/build' : null, // connected to the lessons: those say what comes next
    phone: s.phone, photon: photon?.number || null, email: mail, jobs: s.jobs.map(({ prompt, ...j }) => j), plan, blueprint: Boolean(blueprint), backups: { app: backups.lastGoodApp, agent: backups.lastGoodAgent },
  };
}

export async function mark(userId, step, value) {
  const m = (await getKv(userId, 'setup_marks')) || {};
  if (value === null) delete m[step]; else m[step] = value;
  await setKv(userId, 'setup_marks', m);
  publish(userId, { type: 'setup' });
}
export async function skipStep(userId, step, skip = true) {
  const m = (await getKv(userId, 'setup_marks')) || {};
  m.skipped = [...new Set([...(m.skipped || []), step])].filter((x) => skip || x !== step);
  await setKv(userId, 'setup_marks', m);
}

// ---------- the brain ----------
/** Names for an account somebody connected with a key before. The app itself only offers the three sign-ins below. */
const KEY_NAMES = { anthropic: 'Claude', openrouter: 'OpenRouter', 'openai-api': 'OpenAI' };

/** Accounts you connect with your normal sign-in and a short code. They use your plan and its limits, not a key. */
const SIGN_INS = { claude: { slug: 'claude-subscription-directsdk-experimental', name: 'Claude' }, chatgpt: { slug: 'openai-codex', name: 'ChatGPT' }, grok: { slug: 'xai-oauth', name: 'Grok' } };
const signInName = (slug) => Object.values(SIGN_INS).find((x) => x.slug === slug)?.name;

/** Every model the connected accounts offer. What you choose from is shorter: models.js. */
export async function brainOptions(refresh = false) {
  const r = await agent.modelOptions(refresh);
  return (r.providers || []).filter((p) => p.models?.length && p.slug !== 'moa').map((p) => ({ slug: p.slug, name: signInName(p.slug) || KEY_NAMES[p.slug] || p.name || p.slug, models: p.models.map((x) => (typeof x === 'string' ? x : x.id || x.name)).filter(Boolean).slice(0, 60) }));
}

/** Claude starts on the newest Opus. Hermes itself would start on a smaller model, and most people never notice. */
async function startModel(provider) {
  const opus = provider === SIGN_INS.claude.slug ? newestOpus((await brainOptions(true).catch(() => [])).find((p) => p.slug === provider)?.models || []) : '';
  return opus || agent.recommendedModel(provider);
}
async function useAccount(userId, provider, by) {
  const model = await startModel(provider);
  if (!model) throw bad('The account is connected, but it offers no models. Check that your plan is active.', 409);
  return chooseBrain(userId, provider, model, { by, effort: startEffort(model) });
}
export async function chooseBrain(userId, provider, model, { by = 'owner', effort = null } = {}) {
  if (effort && !EFFORTS.includes(effort)) throw bad('Choose one from the list.');
  if (effort) await agent.setEffort(model, effort); // first, so it never answers once at the wrong strength
  const r = await agent.setModel(provider, model);
  if (r?.ok === false) throw bad(r.confirm_message || 'Your agent did not accept that model.');
  forgetState();
  await audit(userId, 'brain.choose', `${provider}: ${model}${effort ? ` ${effort}` : ''} (${by})`);
  return testBrain(userId);
}

/** Asks one tiny question and times the answer. This is what makes step 2 green. */
export async function testBrain(userId) {
  forgetState();
  const s = await agentState({ fresh: true });
  if (!s.model?.model) throw bad('Connect an AI account first.', 409);
  const before = (await getKv(userId, 'brain')) || {};
  const result = { ...before, provider: s.model.provider, model: s.model.model, at: new Date().toISOString() };
  try {
    const r = await askOnce('This is a connection test. Reply with exactly one word: ready', { timeoutMs: 120000 });
    Object.assign(result, { ok: Boolean(r.answer.trim()), ms: r.ms, error: r.answer.trim() ? null : 'It answered with nothing.' });
  } catch (err) { Object.assign(result, { ok: false, ms: 0, error: plainError(err.message) }); }
  await setKv(userId, 'brain', result);
  publish(userId, { type: 'setup' });
  return result;
}
function plainError(m) {
  if (/^The run ended as/.test(m)) return 'This AI account didn’t answer. Sign in to it again, and your app tests it for you.';
  if (/isn.t signed in|not logged in|401|invalid.*(key|token)|unauthori|authentication/i.test(m)) return 'The AI account refused the sign-in. Connect it again.';
  if (/insufficient|credit|billing|payment|402/i.test(m)) return 'The AI account has no credit left. Add some, or connect another account.';
  if (/429|rate.?limit|quota|usage limit/i.test(m)) return 'The AI account hit its limit. Try later, or connect another account.';
  return String(m).slice(0, 300);
}

export async function pollSignIn(userId, who, id) {
  const { slug } = SIGN_INS[who];
  const r = await agent.pollSignIn(slug, id);
  const status = r.status === 'approved' || r.status === 'success' || r.logged_in ? 'done' : ['pending', 'waiting', 'starting'].includes(r.status) ? 'waiting' : r.status;
  if (status !== 'done') return { status, error: r.error_message || r.error || null, url: r.auth_url || null, note: r.cli_message || null };
  forgetState();
  const current = (await agentState({ fresh: true })).model;
  if (current?.model && current.provider !== slug) return { status, brain: null }; // a second account: keep the first one as it is
  return { status, brain: await useAccount(userId, slug, 'owner') };
}
export async function setBackupBrain(userId, provider, model, effort = null) {
  if (effort && !EFFORTS.includes(effort)) throw bad('Choose one from the list.');
  if (provider && !signInName(provider)) throw bad('Choose Claude, ChatGPT or Grok.');
  if (provider && !model) { model = await startModel(provider); effort ||= startEffort(model); }
  if (provider && !model) throw bad('The account is connected, but it offers no models. Check that your plan is active.', 409);
  const main = (await agentState()).model?.model;
  if (provider && effort && model !== main) await agent.setEffort(model, effort);
  await agent.patchConfig({ fallback_providers: provider ? [{ provider, model }] : [] }); // empty is how Hermes wants it cleared. It refuses to drop the key
  const b = (await getKv(userId, 'brain')) || {};
  await setKv(userId, 'brain', { ...b, backup: provider ? { provider, model } : null });
  await agent.restartAndWait().catch(() => {});
  forgetState();
  return { backup: provider ? { provider, model } : null };
}

// ---------- the phone ----------
const botName = async (userId) => `${(await getSettings(userId)).brand.agentName}`.slice(0, 40);

async function finishPhone(userId, platform, ownerId) {
  // Scheduled messages (the morning brief) go to this chat.
  if (ownerId) { await agent.setEnv(`${platform.toUpperCase()}_HOME_CHANNEL`, String(ownerId)); await agent.onlyThisPerson(platform, ownerId); }
  // No "Gateway online" text every time it restarts.
  await agent.patchConfig({ platforms: { [platform]: { enabled: true, gateway_restart_notification: false } } }).catch(() => {});
  await agent.restartAndWait().catch(() => {});
  forgetState();
  publish(userId, { type: 'setup' });
}
export async function applyTelegram(userId, id, ownerId) {
  if (!/^\d{4,20}$/.test(String(ownerId || ''))) throw bad('Telegram did not say who you are. Start again.');
  const r = await agent.applyTelegram(id, [String(ownerId)]);
  await setKv(userId, 'telegram_bot', { name: r.bot_username || null });
  await finishPhone(userId, 'telegram', ownerId);
  return { ok: true, bot: r.bot_username || null };
}
/** Which bot this token belongs to, so the page can link to the right one. Null: Telegram didn't answer, and that stops nobody. */
async function whichBot(token) {
  const res = await fetch(`${process.env.TELEGRAM_API_URL || 'https://api.telegram.org'}/bot${token}/getMe`, { signal: AbortSignal.timeout(10_000), redirect: 'error' }).catch(() => null);
  if (res && [401, 404].includes(res.status)) throw bad('Telegram doesn’t know that token. Copy the whole line from @BotFather again.');
  const name = res?.ok ? (await res.json().catch(() => null))?.result?.username : null;
  return /^\w{4,40}$/.test(name || '') ? name : null;
}
/** The second way in: a bot token from @BotFather. */
export async function telegramToken(userId, token) {
  const t = String(token || '').trim();
  if (!/^\d{6,12}:[A-Za-z0-9_-]{30,}$/.test(t)) throw bad('That is not a bot token. In Telegram, open @BotFather, send /newbot, and copy the long line it gives you.');
  const name = await whichBot(t);
  await agent.updatePlatform('telegram', { enabled: true, env: { TELEGRAM_BOT_TOKEN: t } });
  await setKv(userId, 'telegram_bot', { name });
  await agent.restartAndWait().catch(() => {});
  forgetState();
  return { ok: true };
}
/** Its own project at Photon, with a name no other install of yours has. A second one with the same name would cut the first one off. */
async function photonProject(userId) {
  const kept = await getKv(userId, 'photon_project'); if (kept?.name) return kept.name;
  const name = `${await botName(userId)} ${randomBytes(3).toString('hex')}`;
  await setKv(userId, 'photon_project', { name });
  return name;
}
const lookPhoton = async (userId, id) => pollPhoton(userId, id, await photonProject(userId), async ({ projectId, secret, number, phone }) => {
  await agent.updatePlatform('photon', { enabled: true, env: { PHOTON_PROJECT_ID: projectId, PHOTON_PROJECT_SECRET: secret, PHOTON_ALLOWED_USERS: phone } });
  await setKv(userId, 'photon', { number });
  await finishPhone(userId, 'photon', phone);
});
/** The number to text, and whether you have. It can't write first: the first text has to come from you. */
async function photonNow(userId) {
  const kept = await getKv(userId, 'photon');
  const chats = kept?.number ? await agent.phoneSessions(['photon']).catch(() => []) : [];
  return { number: kept?.number || null, talked: chats.some((x) => (x.message_count || 0) >= 2) };
}
export async function phoneRequests() {
  return (await agent.doorRequests()).map((r) => ({ id: r.request_id || r.id, platform: r.platform, name: r.user_name || r.name || r.user_id, userId: r.user_id }));
}
/** Did you say which one is you? Until then a bot of your own answers nobody. */
export async function phoneDoor(userId) {
  const [who, all, bot] = await Promise.all([agent.whoMayText('telegram'), phoneRequests(), getKv(userId, 'telegram_bot')]);
  const requests = [...new Map(all.map((r) => [`${r.platform} ${r.userId}`, r])).values()]; // wrote twice? Still one person
  return { someone: who.anyone || who.people.length > 0, bot: bot?.name || null, requests: requests.filter((r) => r.platform === 'telegram') };
}
export async function letMeIn(userId, id) {
  const r = (await phoneRequests()).find((x) => x.id === id);
  if (!r) throw bad('That request is gone. Send your bot another message.', 404);
  await agent.letIn(r.platform, r.id);
  if (r.platform === 'telegram') await agent.updatePlatform('telegram', { enabled: true, env: { TELEGRAM_ALLOWED_USERS: String(r.userId) } }).catch(() => {});
  await finishPhone(userId, r.platform, r.userId);
  return { ok: true };
}

/** Sends one real message to your phone, the same way the morning brief will travel. */
export async function testPhone(userId) {
  const phone = await phoneChannel();
  if (!phone) throw bad('No phone is connected yet.', 409);
  const plan = await getPlan(userId);
  const text = `${plan?.owner?.name ? `${plan.owner.name}, it` : 'It'}’s ${plan?.agent?.name || 'me'}. This is where I’ll text you.`;
  const name = `Phone test ${Date.now().toString(36)}`;
  await saveJob(userId, { name, when: 'in 60 minutes', what: `Reply with exactly this one line and nothing else: ${text}` });
  const job = (await jobs()).find((j) => j.name === name);
  if (!job) throw bad('Your agent did not take the test job.', 502);
  try {
    await runJobNow(job.id);
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const j = (await jobs()).find((x) => x.id === job.id);
      if (!j) break;
      if (j.lastError) throw bad(`The message did not arrive: ${j.lastError}`, 502);
      if (j.last) break;
      if (i === 59) throw bad('No answer after two minutes. Check that the brain test passes, then try again.', 504);
    }
  } finally { await removeJob(name).catch(() => {}); }
  await mark(userId, 'phone_tested', new Date().toISOString());
  return { ok: true, sent: text, to: phone.name };
}

// ---------- mornings ----------
export async function setMornings(userId, { brief, weekly } = {}) {
  if (brief) {
    if (brief.on === false) await removeJob(BRIEF);
    else await saveJob(userId, { name: BRIEF, when: brief.when || 'weekdays at 7:30', what: 'Use the morning-brief skill. Your last message is what lands on the owner’s phone.', skill: 'morning-brief' });
  }
  if (weekly) {
    if (weekly.on === false) await removeJob(WEEKLY);
    else await saveJob(userId, { name: WEEKLY, when: weekly.when || 'every sunday at 17:00', what: 'Use the weekly-checkup skill. Your last message is what lands on the owner’s phone.', skill: 'weekly-checkup' });
  }
  forgetState();
  publish(userId, { type: 'setup' });
  return (await jobs()).filter((j) => [BRIEF, WEEKLY].includes(j.name));
}

export async function restart(userId) {
  const back = await agent.restartAndWait();
  forgetState();
  await audit(userId, 'agent.restart');
  return { ok: back };
}

// ---------- the app's own buttons ----------
export function mountSetup(app, { wrap, requireUser }) {
  const get = (path, fn) => app.get(path, requireUser, wrap(async (req, res) => res.json(await fn(req, res))));
  const slow = rateLimit({ windowMs: 60_000, max: 20 });
  const post = (path, fn) => app.post(path, requireUser, slow, wrap(async (req, res) => { const out = await fn(req, res); if (!res.headersSent) res.json(out ?? { ok: true }); }));

  get('/api/setup', (req) => setupStatus(req.user, { fresh: req.query.fresh === '1' }));
  get('/api/health', (req) => health(req.user, { fresh: req.query.fresh === '1' }));
  post('/api/setup/mark', async (req) => { const { step, done, note } = req.body || {}; if (!['job', 'mirror'].includes(step)) throw bad('That step checks itself.'); await mark(req.user.id, step, done === false ? null : { at: new Date().toISOString(), note: String(note || '').slice(0, 200) }); return setupStatus(req.user); });
  post('/api/setup/skip', async (req) => { await skipStep(req.user.id, String(req.body?.step || '').slice(0, 20), req.body?.skip !== false); return setupStatus(req.user); });

  get('/api/setup/brain/options', async (req) => { const [all, s] = await Promise.all([brainOptions(req.query.refresh === '1'), agentState()]); return choices(all, s.model || {}); });
  post('/api/setup/brain/:who(claude|chatgpt|grok)', async (req) => { const r = await agent.startSignIn(SIGN_INS[req.params.who].slug); return { id: r.session_id, code: r.user_code || null, url: r.verification_url || r.auth_url || r.url, expiresIn: r.expires_in || 900 }; });
  get('/api/setup/brain/:who(claude|chatgpt|grok)/:id', (req) => pollSignIn(req.user.id, req.params.who, req.params.id));
  post('/api/setup/brain/claude/:id/code', async (req) => { const code = String(req.body?.code || '').trim(); if (!code || code.length > 2000 || /\s/.test(code)) throw bad('Copy the whole code from the Claude page and paste it here.'); await agent.submitSignIn(SIGN_INS.claude.slug, req.params.id, code); return { ok: true }; });
  post('/api/setup/brain/model', (req) => chooseBrain(req.user.id, String(req.body?.provider || ''), String(req.body?.model || ''), { effort: req.body?.effort || null }));
  post('/api/setup/brain/test', (req) => testBrain(req.user.id));
  post('/api/setup/brain/backup', (req) => setBackupBrain(req.user.id, req.body?.provider || null, req.body?.model || null, req.body?.effort || null));

  get('/api/setup/plan', async (req) => ({ plan: await getPlan(req.user.id) }));
  post('/api/setup/blueprint', async (req) => ({ plan: await fetchBlueprint(req.body?.link || await savedBlueprint(req.user.id)) }));
  post('/api/setup/plan', async (req) => { const plan = await savePlan(req.user.id, req.body?.plan || {}); forgetState(); publish(req.user.id, { type: 'settings' }); publish(req.user.id, { type: 'setup' }); return { plan }; });
  post('/api/setup/plan/preview', async (req) => { const { renderSoul, renderRules } = await import('./plan.js'); const p = cleanPlan(req.body?.plan || {}); return { soul: renderSoul(p), rules: renderRules(p) }; });
  get('/api/setup/agent/:file', async (req) => {
    if (!['soul', 'rules'].includes(req.params.file)) throw bad('Unknown file.', 404);
    const content = req.params.file === 'soul' ? await agent.getSoul() : await agent.getRules();
    return { content, limit: LIMITS[req.params.file], versions: (await versions(req.user.id, req.params.file)).map((v) => ({ id: v.id, by: v.changed_by, at: v.created_at, content: v.content })) };
  });
  post('/api/setup/agent/:file', (req) => writeAgentText(req.user.id, req.params.file, req.body?.content, 'owner'));

  post('/api/setup/phone/telegram', async (req) => { const r = await agent.startTelegram(await botName(req.user.id)); return { id: r.pairing_id, link: r.deep_link, qr: r.qr_payload, name: r.suggested_username, expiresAt: r.expires_at }; });
  get('/api/setup/phone/telegram/:id', async (req) => { const r = await agent.pollTelegram(req.params.id); return { status: r.status, bot: r.bot_username || null, ownerId: r.owner_user_id || null }; });
  post('/api/setup/phone/telegram/:id/finish', (req) => applyTelegram(req.user.id, req.params.id, req.body?.ownerId));
  post('/api/setup/phone/photon', (req) => startPhoton(req.user.id, req.body?.phone));
  get('/api/setup/phone/photon', (req) => photonNow(req.user.id));
  get('/api/setup/phone/photon/:id', (req) => lookPhoton(req.user.id, req.params.id));
  post('/api/setup/phone/token', (req) => telegramToken(req.user.id, req.body?.token));
  app.get('/api/qr', requireUser, wrap(async (req, res) => {
    const QR = (await import('qrcode')).default;
    res.type('image/svg+xml').send(await QR.toString(String(req.query.text || '').slice(0, 600), { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }));
  }));
  get('/api/setup/phone/requests', () => phoneRequests());
  get('/api/setup/phone/door', (req) => phoneDoor(req.user.id));
  post('/api/setup/phone/requests/:id', (req) => letMeIn(req.user.id, req.params.id));
  post('/api/setup/phone/test', (req) => testPhone(req.user.id));

  post('/api/setup/mornings', (req) => setMornings(req.user.id, req.body || {}));
  get('/api/jobs', async () => (await jobs()));
  post('/api/jobs', async (req) => { const j = await saveJob(req.user.id, req.body || {}); forgetState(); return j; });
  post('/api/jobs/:id/run', async (req) => { await runJobNow(req.params.id); return { ok: true }; });
  app.delete('/api/jobs/:id', requireUser, wrap(async (req, res) => { await removeJob(req.params.id); forgetState(); res.json({ ok: true }); }));

  post('/api/setup/restart', (req) => restart(req.user.id));

  // backups
  post('/api/backup', async (req) => { const r = await runBackup(req.user.id); return { result: r, status: await backupStatus(req.user.id) }; });
  get('/api/backup', (req) => backupStatus(req.user.id));
  app.get('/api/backup/app', requireUser, wrap(async (req, res) => {
    const f = await exportApp(req.user.id);
    await audit(req.user.id, 'backup.download', 'app');
    res.download(f.path, f.name, () => f.cleanUp());
  }));
  app.get('/api/backup/agent', requireUser, wrap(async (req, res) => {
    const f = await latestAgentBackup(req.user.id);
    if (!f) return res.status(404).json({ error: 'There is no copy of your agent yet. Press “Back up now” first.' });
    await audit(req.user.id, 'backup.download', 'agent');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.end(f.data);
  }));
  app.post('/api/backup/restore', requireUser, rateLimit({ windowMs: 60_000, max: 4 }), wrap(async (req, res) => {
    const copy = await hold(req); let keep = false;
    try {
      const away = await takenAway(req.user.id);
      const { added, removed } = await restoreApp(req.user.id, copy.open(), (t, r) => wasTaken(away, t, r)); keep = removed.length > 0;
      await audit(req.user.id, 'backup.restore', JSON.stringify(added).slice(0, 250));
      res.json({ ok: true, added, removed: (await withNewer(req.user.id, removed.slice(0, 500))).map((x) => ({ ...x, copy: copy.id })) });
    } finally { if (!keep) await copy.drop(); }
  }));
  // What you removed, and getting it back from a copy.
  get('/api/backup/removed', (req) => removedLately(req.user.id));
  post('/api/backup/bring-back', (req) => bringBack(req.user.id, req.body?.items));
  app.post('/api/agent/restore', requireUser, rateLimit({ windowMs: 60_000, max: 4 }), wrap(async (req, res) => {
    const out = await agent.restoreAgent(req, Number(req.get('content-length') || 0));
    forgetState();
    await audit(req.user.id, 'agent.restore');
    res.json(out);
  }));
}
