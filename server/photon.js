// Texting your agent in the Messages app, through Photon. You sign in on Photon's own page and approve a code.
// The sign-in and the project's secret stay on the server: the page only ever sees the code and the number to text.
import { randomUUID } from 'node:crypto';

const DASH = () => (process.env.PHOTON_DASHBOARD_HOST || 'https://app.photon.codes').replace(/\/+$/, '');
const CLOUD = () => (process.env.PHOTON_SPECTRUM_HOST || 'https://spectrum.photon.codes').replace(/\/+$/, '');
const CLIENT = 'photon-cli';
const open = new Map(); // sign-ins that are waiting for you, by id
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/** "(352) 555-0101" becomes +13525550101. Outside the US and Canada it needs the + and the country code. */
export function cleanPhone(text) {
  const raw = String(text || '').trim(); const digits = raw.replace(/\D/g, '');
  const phone = raw.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+1${digits}` : digits.length === 11 && digits.startsWith('1') ? `+${digits}` : '';
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw bad('Type your mobile number with the area code. Outside the US and Canada, start with + and your country code.');
  return phone;
}

async function call(url, { method = 'GET', body, auth } = {}) {
  let res;
  try {
    res = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw bad('Photon could not be reached. Try again in a minute.', 502); }
  return { status: res.status, ok: res.ok, json: await res.json().catch(() => null) };
}
async function need(what, url, options) {
  const r = await call(url, options);
  if (!r.ok || r.json?.error || r.json?.succeed === false) throw bad(`Photon could not ${what} (HTTP ${r.status}). Try again in a minute.`, 502);
  return r.json;
}
const list = (x) => (Array.isArray(x) ? x : Object.values(x || {}).find(Array.isArray) || (x?.data ? list(x.data) : []));

export async function startPhoton(userId, number) {
  const phone = cleanPhone(number);
  for (const [id, s] of open) if (s.userId === userId || s.until < Date.now()) open.delete(id);
  const r = await need('start the sign-in', `${DASH()}/api/auth/device/code`, { method: 'POST', body: { client_id: CLIENT, scope: 'openid profile email' } });
  const link = r.verification_uri_complete || r.verification_uri;
  if (!r.device_code || !r.user_code || !/^https:\/\//.test(link || '')) throw bad('Photon sent back something this app doesn’t understand. Use Telegram for now.', 502);
  const id = randomUUID(); const until = Date.now() + (Number(r.expires_in) || 1800) * 1000;
  open.set(id, { userId, phone, device: r.device_code, every: (Number(r.interval) || 5) * 1000, next: 0, until, busy: false });
  return { id, link, code: r.user_code, expiresAt: new Date(until).toISOString() };
}

/** One look. `save` gets the project and its secret, and is called once. */
export async function pollPhoton(userId, id, name, save) {
  const s = open.get(id);
  if (!s || s.userId !== userId) throw bad('That sign-in is over. Start again.', 404);
  if (s.done) return s.done;
  if (s.until < Date.now()) { open.delete(id); throw bad('That code ran out. Start again to get a new one.', 410); }
  if (s.busy || Date.now() < s.next) return { status: s.token ? 'working' : 'waiting' };
  s.busy = true;
  try {
    if (!s.token) {
      const r = await call(`${DASH()}/api/auth/device/token`, { method: 'POST', body: { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: s.device, client_id: CLIENT } });
      const said = r.json?.error || r.json?.message || '';
      if (r.status === 429 || said === 'slow_down') s.every += 5000;
      s.next = Date.now() + s.every;
      if (['access_denied', 'expired_token'].includes(said)) { open.delete(id); throw bad(said === 'access_denied' ? 'Photon says you pressed No. Start again if that was a mistake.' : 'That code ran out. Start again to get a new one.', 410); }
      const token = r.ok ? r.json?.access_token || r.json?.data?.access_token || r.json?.accessToken || r.json?.session?.access_token : null;
      if (!token) return { status: 'waiting' };
      s.token = String(token).replace(/^bearer /i, '');
    }
    const project = await makeProject(s, name);
    await save({ ...project, phone: s.phone });
    s.done = { status: 'ready', number: project.number, phone: s.phone }; delete s.token; delete s.secret;
    return s.done;
  } finally { s.busy = false; }
}

/** A project of its own, never one that another Hermes of yours already uses: a new secret would cut that one off. */
async function makeProject(s, name) {
  const auth = `Bearer ${s.token}`;
  if (!s.project) {
    const mine = list(await need('list your projects', `${DASH()}/api/projects`, { auth })).find((p) => p.name === name);
    const made = mine || await need('make your project', `${DASH()}/api/projects`, { method: 'POST', auth, body: { name, location: 'United States', template: false, observability: false } });
    s.project = mine?.id || made?.data?.id || made?.id;
    if (!s.project) throw bad('Photon did not make a project. Start again.', 502);
  }
  const at = encodeURIComponent(s.project);
  if (!s.secret) s.secret = (await need('make a key for your agent', `${DASH()}/api/projects/${at}/regenerate-secret`, { method: 'POST', auth, body: {} }))?.projectSecret;
  if (!s.secret) throw bad('Photon did not give your agent a key. Start again.', 502);
  const basic = `Basic ${Buffer.from(`${s.project}:${s.secret}`).toString('base64')}`; const users = `${CLOUD()}/projects/${at}/users/`;
  let me = list(await need('look up your number', users, { auth: basic })).find((u) => String(u.phoneNumber || '').replace(/[^\d+]/g, '') === s.phone);
  if (!me) { const r = await need('add your number', users, { method: 'POST', auth: basic, body: { type: 'shared', phoneNumber: s.phone } }); me = r?.user || r?.data || r; }
  const number = me?.assignedPhoneNumber || list(await need('look up the number to text', `${DASH()}/api/projects/${at}/lines`, { auth })).find((l) => /imessage/i.test(l.platform || ''))?.phoneNumber;
  if (!number) throw bad('Photon has not picked a number for you yet. Wait a minute and try again.', 503);
  return { projectId: s.project, secret: s.secret, number: String(number) };
}
