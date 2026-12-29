// Your Composio account, reached with a normal sign-in. No key to find, copy or paste.
// This app holds the sign-in, never your agent: whatever sends, changes or deletes still has to pass oks.js first.
// It talks to the same address Composio gives to Claude and ChatGPT. Docs: https://docs.composio.dev/docs/composio-connect
import crypto from 'node:crypto';
import { saveLocked, readLocked } from './secrets.js';

const MCP = () => process.env.COMPOSIO_MCP_URL || 'https://connect.composio.dev/mcp';
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const AGAIN = 'Composio signed you out. Open Connections and press “Sign in to Composio”.';
const b64 = (n) => crypto.randomBytes(n).toString('base64url');

/** Only Composio's own addresses, whatever its answer says. */
function safe(url) {
  const u = new URL(String(url || '')); const home = new URL(MCP());
  if (u.host === home.host && u.protocol === home.protocol) return u.toString();
  if (u.protocol !== 'https:' || !/(^|\.)composio\.dev$/.test(u.hostname)) throw bad('Composio returned an unsafe link.', 502);
  return u.toString();
}
async function ask(url, options, ms = 20000) {
  let res;
  try { res = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(ms) }); } catch (err) { throw bad(err.name === 'TimeoutError' ? 'Composio took too long to answer. Try again.' : 'Composio cannot be reached right now.', 502); }
  return res;
}

// ---------- signing in ----------
const open = new Map(); // sign-ins that are waiting for you, by state
export async function startSignIn(userId, back) {
  const meta = await (await ask(new URL('/.well-known/oauth-authorization-server', MCP()).toString())).json().catch(() => null);
  if (!meta?.authorization_endpoint || !meta.token_endpoint || !meta.registration_endpoint) throw bad('Composio’s sign-in is not available right now. Try again in a minute.', 502);
  const res = await ask(safe(meta.registration_endpoint), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Total Recall', redirect_uris: [back], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) });
  const client = (await res.json().catch(() => null))?.client_id;
  if (!client) throw bad(`Composio did not accept this app (HTTP ${res.status}). Try again in a minute.`, 502);
  for (const [k, s] of open) if (s.userId === userId || s.until < Date.now()) open.delete(k);
  const state = b64(24); const verifier = b64(48);
  open.set(state, { userId, back, client, verifier, token: safe(meta.token_endpoint), until: Date.now() + 15 * 60_000 });
  const url = new URL(safe(meta.authorization_endpoint));
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: client, redirect_uri: back, scope: 'openid profile email offline_access', state, resource: MCP(), code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })) url.searchParams.set(k, v);
  return { url: url.toString() };
}
const form = (body) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(body).toString() });
const tokens = (t, old = {}) => ({ access: t.access_token, refresh: t.refresh_token || old.refresh, until: Date.now() + (Number(t.expires_in) || 300) * 1000 });

/** You are back from Composio's page. Counts only for the person who started it, and only once. */
export async function finishSignIn(userId, { code, state, error }) {
  const s = open.get(String(state || ''));
  if (!s || s.userId !== userId || s.until < Date.now()) throw bad('That sign-in is over. Press “Sign in to Composio” again.');
  open.delete(String(state));
  if (error || !code) throw bad(error === 'access_denied' ? 'You pressed No at Composio. Nothing was connected.' : 'Composio did not finish the sign-in. Try again.');
  const t = await (await ask(s.token, form({ grant_type: 'authorization_code', code: String(code), redirect_uri: s.back, client_id: s.client, code_verifier: s.verifier, resource: MCP() }))).json().catch(() => null);
  if (!t?.access_token || !t.refresh_token) throw bad('Composio did not finish the sign-in. Try again.', 502);
  return { signedIn: true, client: s.client, token: s.token, ...tokens(t), at: new Date().toISOString() };
}
export const keep = (userId, account) => saveLocked(userId, 'apps', account, ['access', 'refresh']);

const renewing = new Map(); // one at a time: a refresh token works once, so two at once would sign you out
async function access(userId, refused = null) {
  const a = await readLocked(userId, 'apps');
  if (!a?.signedIn || !a.refresh) throw bad(AGAIN, 409);
  if (a.access && a.access !== refused && a.until > Date.now() + 30_000) return a.access;
  if (!renewing.has(userId)) renewing.set(userId, renew(userId, refused).finally(() => renewing.delete(userId)));
  return renewing.get(userId);
}
async function renew(userId, refused) {
  const a = await readLocked(userId, 'apps'); // read again: somebody may have renewed it a moment ago
  if (!a?.signedIn || !a.refresh) throw bad(AGAIN, 409);
  if (a.access && a.access !== refused && a.until > Date.now() + 30_000) return a.access;
  const res = await ask(safe(a.token), form({ grant_type: 'refresh_token', refresh_token: a.refresh, client_id: a.client, resource: MCP() }));
  const t = await res.json().catch(() => null);
  if (!t?.access_token) throw res.status >= 500 || res.status === 429 ? bad('Composio cannot be reached right now.', 502) : bad(AGAIN, 409);
  const now = await readLocked(userId, 'apps');
  if (now?.at !== a.at) throw bad(AGAIN, 409); // switched off, or signed in again, in the meantime
  await keep(userId, { ...a, ...tokens(t, a) });
  return t.access_token;
}

// ---------- asking it something ----------
const lines = new Map(); // the open line per person
let n = 0;
async function post(token, line, body, ms) {
  const res = await ask(MCP(), { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(line ? { 'mcp-protocol-version': line.version, ...(line.id ? { 'mcp-session-id': line.id } : {}) } : {}) }, body: JSON.stringify(body) }, ms);
  let text;
  try { text = await res.text(); } catch { throw bad('Composio took too long to answer. Try again.', 502); }
  const all = /event-stream/.test(res.headers.get('content-type') || '') ? text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')).filter(Boolean) : [text];
  const out = all.map((x) => { try { return JSON.parse(x); } catch { return null; } }).find((x) => x && (body.id === undefined || x.id === body.id));
  return { status: res.status, id: res.headers.get('mcp-session-id'), out };
}
async function dial(userId, token) {
  const r = await post(token, null, { jsonrpc: '2.0', id: ++n, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Total Recall', version: '1' } } }, 20000);
  if (r.status === 401) return null;
  if (!r.out?.result) throw bad(`Composio answered with an error (${r.status}).`, 502);
  const line = { id: r.id, version: r.out.result.protocolVersion || '2025-06-18' };
  await post(token, line, { jsonrpc: '2.0', method: 'notifications/initialized' }, 20000);
  lines.set(userId, line);
  return line;
}
/** One question. It is asked again only when Composio turned it away at the door (401, 404), so nothing ever runs twice. */
export async function meta(userId, tool, args, ms = 30000) {
  let token = await access(userId);
  for (let round = 0; ; round++) {
    const line = lines.get(userId) || await dial(userId, token);
    const r = line ? await post(token, line, { jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: tool, arguments: args } }, ms) : { status: 401 };
    if ([401, 404].includes(r.status) && round < 2) { lines.delete(userId); if (r.status === 401) token = await access(userId, token); continue; }
    if (r.status === 401) throw bad(AGAIN, 409);
    if (r.status === 429) throw bad('Composio is busy. Try again in a minute.', 429);
    const said = (r.out?.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    let json = r.out?.result?.structuredContent; if (!json) { try { json = JSON.parse(said); } catch { json = null; } }
    if (!json || r.out.error || r.out.result?.isError) throw bad(String(r.out?.error?.message || json?.error || said || `Composio answered with an error (${r.status}).`).slice(0, 400), r.status >= 500 ? 502 : 400);
    if (json.successful === false && !json.data?.results) throw bad(String(json.error?.message || json.error || 'Composio refused that.').slice(0, 400));
    return json.data ?? json;
  }
}
/** The apps you are signed in to there, also ones you added at Composio itself. It says so only in the words of its search tool, so this is a hint: no names, no harm. */
export async function namedApps(userId) {
  try {
    const token = await access(userId); const line = lines.get(userId) || await dial(userId, token); if (!line) return [];
    const r = await post(token, line, { jsonrpc: '2.0', id: ++n, method: 'tools/list', params: {} }, 20000);
    const about = (r.out?.result?.tools || []).find((t) => t.name === 'COMPOSIO_SEARCH_TOOLS')?.description || '';
    return (/connected the apps:\s*([a-z0-9_,\s-]+)/i.exec(about)?.[1] || '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z0-9_-]{1,80}$/.test(x)).slice(0, 100);
  } catch { return []; }
}
export const hangUp = (userId) => { lines.delete(userId); };
