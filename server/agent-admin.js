// Sets your agent up from inside the app, so nobody has to open a terminal.
// Hermes ships an admin address for exactly this. It is only reachable inside your own project,
// and only with HERMES_ADMIN_TOKEN, which was generated for you when you deployed.
import { Readable } from 'node:stream';
import { hermesStatus } from './hermes.js';
const base = () => (process.env.HERMES_ADMIN_URL || '').replace(/\/+$/, '');
const token = () => process.env.HERMES_ADMIN_TOKEN || '';
export const adminConfigured = () => Boolean(base() && token());

export const AGENT_HOME = (process.env.AGENT_HOME || '/opt/data').replace(/\/+$/, '');
export const WORKSPACE = `${AGENT_HOME}/workspace`;

export async function admin(method, path, body, { timeoutMs = 20000, raw = false } = {}) {
  if (!adminConfigured()) throw Object.assign(new Error('The app cannot reach your agent’s settings yet.'), { status: 503 });
  let res;
  try {
    res = await fetch(base() + path, {
      method,
      headers: { Authorization: `Bearer ${token()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw Object.assign(new Error(err.name === 'TimeoutError' ? 'Your agent took too long to answer.' : 'Your agent could not be reached. Give it a minute and try again.'), { status: 502 });
  }
  if (raw) return res;
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const d = json?.detail;
    const msg = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg).join('. ') : d?.message || `Your agent refused that (HTTP ${res.status}).`;
    throw Object.assign(new Error(msg), { status: res.status === 401 ? 502 : res.status });
  }
  return json;
}

export async function agentStatus() {
  const s = await admin('GET', '/api/status', undefined, { timeoutMs: 8000 });
  return {
    version: s.version,
    running: Boolean(s.gateway_running),
    state: s.gateway_state,
    busy: Boolean(s.gateway_busy),
    working: Number(s.active_agents) || 0, // answers being written, or waiting for an OK
    platforms: s.gateway_platforms || {},
    memory: s.memory || null,
    disk: s.disk || null,
    installId: s.install_id,
  };
}
export const systemStats = () => admin('GET', '/api/system/stats', undefined, { timeoutMs: 8000 });

// ---------- files on the agent's own disk ----------
export async function readAgentFile(path) {
  try {
    const r = await admin('GET', `/api/files/read?path=${encodeURIComponent(path)}`);
    const b64 = String(r.data_url || '').split(',')[1] || '';
    return Buffer.from(b64, 'base64');
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
export async function writeAgentFile(path, buffer, mime = 'application/octet-stream') {
  const dir = path.slice(0, path.lastIndexOf('/'));
  await admin('POST', '/api/files/mkdir', { path: dir }).catch(() => {});
  return admin('POST', '/api/files/upload', { path, data_url: `data:${mime};base64,${Buffer.from(buffer).toString('base64')}`, overwrite: true }, { timeoutMs: 60000 });
}
/** For big files. Sent as it is read, so nothing large sits in memory. */
export async function writeAgentStream(path, stream, size) {
  const edge = `----tr${Date.now()}${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="path"\r\n\r\n${path}\r\n--${edge}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--${edge}\r\nContent-Disposition: form-data; name="file"; filename="${path.split('/').pop()}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${edge}--\r\n`);
  const res = await fetch(`${base()}/api/files/upload-stream`, {
    method: 'POST', duplex: 'half', signal: AbortSignal.timeout(300000),
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': `multipart/form-data; boundary=${edge}`, 'Content-Length': String(head.length + size + tail.length) },
    body: (async function* () { yield head; yield* stream; yield tail; }()),
  });
  if (!res.ok) throw Object.assign(new Error(`Your agent did not take the file (HTTP ${res.status}).`), { status: 502 });
}
export const listAgentFiles = async (dir) => {
  const r = await admin('GET', `/api/files?path=${encodeURIComponent(dir)}`).catch((err) => { if (err.status === 404) return {}; throw err; });
  return r.entries || r.files || r.items || [];
};
export async function downloadAgentFile(path, maxBytes) {
  const res = await admin('GET', `/api/files/download?path=${encodeURIComponent(path)}`, undefined, { raw: true, timeoutMs: 60000 });
  if (!res.ok) throw Object.assign(new Error('That file is not there any more.'), { status: res.status });
  const size = Number(res.headers.get('content-length') || 0);
  if (size > maxBytes) throw Object.assign(new Error('That file is too big to show here.'), { status: 413 });
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw Object.assign(new Error('That file is too big to show here.'), { status: 413 });
  return { buffer: buf, mime: res.headers.get('content-type') || 'application/octet-stream' };
}
/** For big files on its disk. Read as it comes in, so nothing large sits in memory. */
export async function openAgentFile(path) {
  const res = await admin('GET', `/api/files/download?path=${encodeURIComponent(path)}`, undefined, { raw: true, timeoutMs: 300000 });
  if (!res.ok || !res.body) throw Object.assign(new Error('That file is not there any more.'), { status: 404 });
  return Readable.fromWeb(res.body);
}

// ---------- who the agent is ----------
export const getSoul = async () => (await admin('GET', '/api/profiles/default/soul')).content || '';
export const putSoul = (content) => admin('PUT', '/api/profiles/default/soul', { content });
export const getRules = async () => (await readAgentFile(`${WORKSPACE}/HERMES.md`))?.toString('utf8') || '';
export const putRules = (content) => writeAgentFile(`${WORKSPACE}/HERMES.md`, Buffer.from(content), 'text/markdown');

// ---------- the model it thinks with ----------
export async function modelInfo() {
  const [info, oauth, config] = await Promise.all([
    admin('GET', '/api/model/info').catch(() => ({})),
    admin('GET', '/api/providers/oauth').catch(() => ({ providers: [] })),
    getConfig().catch(() => ({})),
  ]);
  const chatgpt = (oauth.providers || []).find((p) => p.id === 'openai-codex');
  return { provider: info.provider || '', model: info.model || '', effort: (config.config || config).agent?.reasoning_overrides?.[info.model] || null, contextLength: info.effective_context_length || 0, chatgptSignedIn: Boolean(chatgpt?.status?.logged_in) };
}
export const modelOptions = (refresh = false) => admin('GET', `/api/model/options${refresh ? '?refresh=true' : ''}`, undefined, { timeoutMs: 45000 });
/** A sensible model for an account, chosen by Hermes. Never the priciest one by surprise. */
export const recommendedModel = async (provider) => (await admin('GET', `/api/model/recommended-default?provider=${encodeURIComponent(provider)}`, undefined, { timeoutMs: 45000 })).model || '';
export const setModel = (provider, model, extra = {}) => admin('POST', '/api/model/set', { scope: 'main', provider, model, confirm_expensive_model: true, ...extra }, { timeoutMs: 40000 });
/** How hard one model thinks. Kept per model, so another one doesn't change along. */
export const setEffort = (model, effort) => patchConfig({ agent: { reasoning_overrides: { [model]: effort } } });
export const startSignIn = (provider) => admin('POST', `/api/providers/oauth/${encodeURIComponent(provider)}/start`, {}, { timeoutMs: 30000 });
export const pollSignIn = (provider, id) => admin('GET', `/api/providers/oauth/${encodeURIComponent(provider)}/poll/${encodeURIComponent(id)}`);
/** Claude shows you a code after you sign in. This hands it to the sign-in that is waiting for it. */
export const submitSignIn = (provider, id, code) => admin('POST', `/api/providers/oauth/${encodeURIComponent(provider)}/submit`, { session_id: id, code }, { timeoutMs: 30000 });
export const setEnv = (key, value, extra = {}) => admin('PUT', '/api/env', { key, value, ...extra }, { timeoutMs: 40000 });
export const removeEnv = (key) => admin('DELETE', '/api/env', { key }).catch((err) => { if (err.status !== 404) throw err; });
export const checkKey = (key, value) => admin('POST', '/api/providers/validate', { key, value }, { timeoutMs: 20000 });
export const getConfig = () => admin('GET', '/api/config');
/** Changes only what you pass. Everything else in the agent's settings stays as it is. */
export const patchConfig = (config, unset = []) => admin('PUT', '/api/config', { config, unset });

/** The clock your agent goes by: the day it thinks it is, and what \`date\` tells it. It takes both. The first counts from its next start. */
export const agentZone = async () => { const c = await getConfig(); return (c.config || c).timezone || ''; };
export const setAgentZone = async (zone) => { await setEnv('TZ', zone); await patchConfig({ timezone: zone }); };

// ---------- phone and other channels ----------
export const platforms = async () => {
  const r = await admin('GET', '/api/messaging/platforms', undefined, { timeoutMs: 30000 });
  return r.platforms || r || [];
};
export const updatePlatform = (id, body) => admin('PUT', `/api/messaging/platforms/${encodeURIComponent(id)}`, body, { timeoutMs: 40000 });
export const startTelegram = (botName) => admin('POST', '/api/messaging/telegram/onboarding/start', { bot_name: botName }, { timeoutMs: 30000 });
export const pollTelegram = (id) => admin('GET', `/api/messaging/telegram/onboarding/${encodeURIComponent(id)}`);
/** People who wrote to the bot before being let in. */
export const doorRequests = async () => (await admin('GET', '/api/pairing')).pending || [];
export const letIn = (platform, requestId) => admin('POST', '/api/pairing/approve', { platform, request_id: requestId });
const letInEarlier = async (platform) => ((await admin('GET', '/api/pairing').catch(() => null))?.approved || []).filter((x) => x.platform === platform).map((x) => String(x.user_id));
/** Everybody your agent answers there. `anyone`: that door has no lock. */
export async function whoMayText(platform) {
  const vars = ((await platforms()).find((x) => x.id === platform)?.env_vars || []).filter((v) => v.is_set);
  const named = vars.filter((v) => /_ALLOWED_(USERS|NUMBERS|CONTACTS)$/.test(v.key)).flatMap((v) => String(v.value || '').split(','));
  const people = [...new Set([...named, ...(await letInEarlier(platform))].map((x) => x.trim()).filter(Boolean))];
  return { people, anyone: people.includes('*') || vars.some((v) => /ALLOW_ALL/.test(v.key) && /true|1|yes/i.test(String(v.value))) };
}
/** Whoever was let in before has to knock again. */
export async function onlyThisPerson(platform, userId) {
  for (const id of await letInEarlier(platform)) if (id !== String(userId)) await admin('POST', '/api/pairing/revoke', { platform, user_id: id }).catch(() => {});
}
export const applyTelegram = (id, userIds) => admin('POST', `/api/messaging/telegram/onboarding/${encodeURIComponent(id)}/apply`, { allowed_user_ids: userIds }, { timeoutMs: 40000 });

// ---------- jobs that run on a schedule ----------
export const listJobs = async () => {
  const r = await admin('GET', '/api/cron/jobs');
  return Array.isArray(r) ? r : r.jobs || [];
};
export const createJob = (job) => admin('POST', '/api/cron/jobs', job);
export const updateJob = (id, updates) => admin('PUT', `/api/cron/jobs/${encodeURIComponent(id)}`, { updates });
export const deleteJob = (id) => admin('DELETE', `/api/cron/jobs/${encodeURIComponent(id)}`);
export const triggerJob = (id) => admin('POST', `/api/cron/jobs/${encodeURIComponent(id)}/trigger`, {});

// ---------- skills: short pages that teach your agent one job ----------
export const listSkills = async () => { const r = await admin('GET', '/api/skills'); return Array.isArray(r) ? r : r.skills || []; };
export const readSkill = async (name) => (await admin('GET', `/api/skills/content?name=${encodeURIComponent(name)}`)).content || '';
export async function saveSkill(name, content) {
  try { return await admin('PUT', '/api/skills/content', { name, content }); } catch (err) { if (err.status !== 404) throw err; }
  return admin('POST', '/api/skills', { name, content, category: 'mine' });
}

export const restartAgent = () => admin('POST', '/api/gateway/restart', {}, { timeoutMs: 40000 });

// ---------- is it healthy ----------
/** Asks the agent to connect to this app and list what it can use here. */
export const testMemoryDoor = () => admin('POST', '/api/mcp/servers/total_recall/test?refresh=true', {}, { timeoutMs: 30000 });
export const agentLog = async ({ file = 'errors', lines = 60, search = '' } = {}) =>
  (await admin('GET', `/api/logs?file=${encodeURIComponent(file)}&lines=${lines}${search ? `&search=${encodeURIComponent(search)}` : ''}`)).lines || [];

/** When the backup brain had to step in during the last day, oldest first: ["2026-12-24 01:05:41"], in your agent's own time. */
export async function backupBrainUsed(zone) {
  const from = new Date(Date.now() - 86400_000).toLocaleString('sv-SE', { timeZone: zone });
  return (await agentLog({ file: 'agent', lines: 200, search: 'Fallback activated' })).map((l) => String(l).slice(0, 19)).filter((t) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t) && t >= from);
}

// ---------- chats that happened on the phone ----------
export const phoneSessions = async (sources, limit = 50) =>
  (await admin('GET', `/api/sessions?order=recent&limit=${limit}&min_messages=1&sources=${encodeURIComponent(sources.join(','))}`)).sessions || [];
export const sessionMessages = async (id, offset = 0) =>
  admin('GET', `/api/sessions/${encodeURIComponent(id)}/messages?limit=500&offset=${offset}&order=oldest&inline_images=false`, undefined, { timeoutMs: 40000 });

// ---------- backup and restore of the agent itself ----------
export const startAgentBackup = () => admin('POST', '/api/ops/backup', {}, { timeoutMs: 60000 });
export const actionStatus = (name) => admin('GET', `/api/actions/${name}/status?lines=30`);
export const downloadBackup = (archive) => admin('GET', `/api/ops/backup/download?archive=${encodeURIComponent(archive)}`, undefined, { raw: true, timeoutMs: 300000 });
/** Moves an existing Hermes in: its memory, skills, chats and jobs. This project's own keys and addresses stay. */
export async function restoreAgent(stream, size) {
  if (!size) throw Object.assign(new Error('Choose the backup file first.'), { status: 400 });
  const archive = `${AGENT_HOME}/backups/moved-in-${Date.now()}.zip`;
  await writeAgentStream(archive, stream, size);
  try {
    // It refuses to move in while an answer is being written or an OK is still open. A restart clears that.
    if ((await agentStatus().catch(() => null))?.working) await restartAndWait(150000);
    for (let attempt = 0; ; attempt++) {
      const st = await runImport(archive);
      if (!st.exit_code) return { ok: true, back: await restartAndWait() };
      const said = (st.lines || []).filter(Boolean).slice(-3).join(' ').slice(0, 300);
      if (attempt === 0 && /still finishing|retry shortly/i.test(said)) { await restartAndWait(150000); continue; }
      throw Object.assign(new Error(`Your agent could not use that backup. Nothing was changed. ${said}`), { status: 422 });
    }
  } finally { await removeAgentFile(archive); }
}
async function runImport(archive) {
  await admin('POST', '/api/ops/import', { archive, force: true, keep_host: true }, { timeoutMs: 60000 });
  for (let i = 0; i < 300; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = await actionStatus('import').catch(() => null);
    if (st && !st.running) return st;
  }
  throw Object.assign(new Error('That took longer than ten minutes. Look at System check in a moment.'), { status: 504 });
}
export const removeAgentFile = (path) => admin('DELETE', '/api/files', { path }).catch(() => {});

/** Waits until the agent is back after a restart. */
export async function waitForAgent(ms = 90000, { not = null } = {}) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const s = await agentStatus(); if (s.running && s.state === 'running' && (!not || s.memory?.boot_id !== not) && (await hermesStatus()).state === 'connected') return true; } catch { /* still starting */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}
/** Restarts and waits for the NEW one. The old one keeps answering for a few seconds, which looks like "back already". */
export async function restartAndWait(ms = 120000) {
  const before = (await agentStatus().catch(() => null))?.memory?.boot_id || null;
  await restartAgent();
  return waitForAgent(ms, { not: before });
}
