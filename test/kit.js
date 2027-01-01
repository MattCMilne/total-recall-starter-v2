// Starts the real app on a real Postgres, with small stand-ins for the agent, its settings door and Composio.
// Each test file gets an app and a set of tables of its own, and takes them away again.
//   docker run -d -p 5433:5432 -e POSTGRES_PASSWORD=test pgvector/pgvector:pg17
//   TEST_DATABASE_URL=postgres://postgres:test@localhost:5433/postgres npm test
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const DB = process.env.TEST_DATABASE_URL;
export const opts = { skip: DB ? false : 'TEST_DATABASE_URL is not set' };
export const AGENT_KEY = 'test-agent-key-0123456789abcdef';
export const OWNER = { email: 'sam@example.com', password: 'correct-horse-battery' };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (handler) => new Promise((r) => { const s = http.createServer((q, a) => handler(q, a).catch((e) => { a.statusCode = 500; a.end(e.message); })); s.listen(0, '127.0.0.1', () => r(s)); });
const at = (s) => `http://127.0.0.1:${s.address().port}`;
const read = async (req) => { const b = []; for await (const c of req) b.push(c); return Buffer.concat(b); };
const json = (res, status, o) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };

/** A piece of the app by itself, on the tables of `t`. One that waits for itself is stopped after twenty seconds. */
export const inside = (t, code) => execFileSync(process.execPath, ['--input-type=module', '-e', `${code}; process.exit(0);`], { cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, DATABASE_URL: DB, DATABASE_SCHEMA: t.schema }, timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
const words = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}@]+/gu) || [];
const row = (w, n) => w.slice(n - 1).map((_, i) => w.slice(i, i + n).join(' ')); // every n words in a row
const texts = (o) => (typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(texts) : []);
let ours; // every one, two and three words in a row that the app says by itself

/** think(text, run) is the agent's brain: it returns what it says. `run` holds session_id and instructions. */
export async function startApp({ env = {}, think = (t) => `You said: ${t}`, admin = false, entry = 'server/index.js' } = {}) {
  const schema = `tr_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const t = { log: '', heard: [], told: [], checked: [], left: [], jobs: [], phones: [], letIn: [], skills: {}, files: {}, sessions: {}, logs: [], config: {}, env: {}, restarts: 0, restartTakes: 0, awayUntil: 0, disk: {}, schema, think }; let n = 0; const runs = new Map();

  // The agent: takes a message, thinks, answers.
  const agent = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://x'); if (Date.now() < t.awayUntil) return json(res, 503, {});
    if (u.pathname === '/v1/capabilities') return json(res, 200, { features: { run_submission: true, run_events_sse: true, run_approval_response: true, run_unknown_resolution: true } });
    if (u.pathname === '/v1/runs' && req.method === 'POST') {
      const b = JSON.parse(await read(req)); const id = `run_${++n}`; const said = typeof b.input === 'string' ? b.input : b.input.filter((x) => x.type === 'text' || x.type === 'input_text').map((x) => x.text).join('\n') || JSON.stringify(b.input);
      t.heard.push(said); runs.set(id, Promise.resolve(t.think(said, b)).then((x) => { t.told.push(String(x)); return String(x); })); return json(res, 202, { run_id: id, status: 'started' });
    }
    // Your answer to a question. The real one asks the app back before it believes a yes, and so does this one.
    if (/^\/v1\/runs\/[^/]+\/approval$/.test(u.pathname)) { const { request_id } = JSON.parse(await read(req)); t.checked.push(await (await fetch(`${t.base}/agent/yes/${request_id}`, { headers: { authorization: `Bearer ${AGENT_KEY}` } })).json()); return json(res, 200, { status: 'resolved' }); }
    const m = u.pathname.match(/^\/v1\/runs\/(run_\d+)(\/events)?$/);
    if (m && m[2]) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const out = await runs.get(m[1]);
      const events = t.events ? t.events(out, req.headers['last-event-id']) : [{ event: 'message.delta', delta: out }, { event: 'run.completed', output: out }];
      let seq = 0;
      for await (const e of events) res.write(`data: ${JSON.stringify({ seq: ++seq, ...e })}\n\n`);
      return res.end();
    }
    if (u.pathname.startsWith('/api/sessions/') && t.sessionTitle) return json(res, 200, { title: await t.sessionTitle(u.pathname) });
    if (m) { const out = await Promise.race([runs.get(m[1]), sleep(200)]); return json(res, 200, out === undefined ? { run_id: m[1], status: 'running' } : { run_id: m[1], status: 'completed', output: out }); }
    json(res, 404, {});
  });

  // Its settings door: jobs, skills, files, logs. Only what the app uses.
  const door = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://x'); const p = u.pathname; const raw = await read(req); const body = () => JSON.parse(raw.toString() || '{}'); const job = p.match(/^\/api\/cron\/jobs\/([^/]+)(\/trigger)?$/);
    if (Date.now() < t.awayUntil) return json(res, 503, {});
    if (p === '/api/status') return json(res, 200, { gateway_running: true, gateway_state: 'running', version: '1.0.8', disk: { used_percent: t.agentDisk || 12 }, memory: { boot_id: `b${t.restarts}`, pressure: 'ok' } });
    if (p === '/api/cron/jobs' && req.method === 'GET') return json(res, 200, t.jobs);
    if (p === '/api/cron/jobs') { const b = body(); const once = /^\d{4}-/.test(b.schedule); const every = b.schedule.match(/^(?:every )?(\d+)m$/); const j = { id: `job${++n}`, ...b, enabled: true, state: 'scheduled', schedule: once ? { kind: 'once', run_at: b.schedule } : every ? { kind: 'interval', minutes: Number(every[1]) } : { kind: 'cron', expr: b.schedule }, asked: b.schedule, next_run_at: new Date(Date.now() + 3600_000).toISOString() }; t.jobs.push(j); return json(res, 200, j); }
    if (job) { const j = t.jobs.find((x) => x.id === job[1]); if (!j) return json(res, 404, {}); if (req.method === 'DELETE') { t.jobs.splice(t.jobs.indexOf(j), 1); return json(res, 200, { ok: true }); } if (job[2]) { j.last_run_at = new Date().toISOString(); j.last_status = 'ok'; return json(res, 200, { ok: true }); }
      const b = body().updates; if (j.state === 'completed') return json(res, 400, { detail: 'Cannot activate terminal cron job' }); Object.assign(j, b, b.schedule ? { asked: b.schedule, schedule: { kind: 'cron', expr: b.schedule } } : {}); return json(res, 200, j); }
    if (p === '/api/skills') return json(res, 200, Object.keys(t.skills).map((name) => ({ name, enabled: true, provenance: 'user', category: 'mine' })));
    if (p === '/api/skills/content') return json(res, 200, { content: t.skills[u.searchParams.get('name')] || '' });
    if (p === '/api/files/upload') { const b = body(); t.files[b.path] = Buffer.from(b.data_url.split(',')[1], 'base64').toString(); return json(res, 200, { ok: true }); }
    if (p === '/api/files' && req.method === 'DELETE') { delete t.files[body().path]; return json(res, 200, { ok: true }); }
    if (p === '/api/files' && req.method === 'GET') { const dir = `${u.searchParams.get('path')}/`; return json(res, 200, { entries: Object.keys(t.disk).filter((f) => f.startsWith(dir)).map((f) => ({ name: f.slice(dir.length), size: t.disk[f].length })) }); }
    if (p === '/api/files/download') { const f = t.disk[u.searchParams.get('path')]; if (!f) return json(res, 404, {}); res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': f.length }); return res.end(f); }
    if (p === '/api/files/read') { const f = t.files[u.searchParams.get('path')]; return f === undefined ? json(res, 404, {}) : json(res, 200, { data_url: `data:text/plain;base64,${Buffer.from(f).toString('base64')}` }); }
    if (/^\/api\/sessions\/[^/]+\/messages$/.test(p)) return json(res, 200, { messages: t.sessions[decodeURIComponent(p.split('/')[3])] || [] });
    if (p === '/api/logs') return json(res, 200, { lines: t.logs.filter((l) => l.includes(u.searchParams.get('search') || '')) });
    if (p === '/api/messaging/platforms') return json(res, 200, { platforms: t.phones });
    if (p === '/api/pairing') return json(res, 200, { pending: t.knocks || [], approved: t.letIn });
    if (p === '/api/pairing/approve') { const b = body(); const k = (t.knocks || []).find((x) => x.request_id === b.request_id); if (!k) return json(res, 404, {}); t.knocks = t.knocks.filter((x) => x !== k); t.letIn.push({ platform: k.platform, user_id: k.user_id }); return json(res, 200, { ok: true }); }
    if (/^\/bot[^/]+\/getMe$/.test(p)) return t.noSuchBot ? json(res, 401, { ok: false }) : json(res, 200, { ok: true, result: { username: 'ruby_test_bot' } });
    // Telegram's quick way: t.telegram(what) says what the code is doing, as [status, answer].
    if (p === '/api/messaging/telegram/onboarding/start') return json(res, 200, { pairing_id: 'p1', deep_link: 'https://t.me/newbot/x', qr_payload: 'https://t.me/newbot/x', suggested_username: 'x_bot', expires_at: new Date(Date.now() + 600_000).toISOString() });
    if (p === '/api/messaging/telegram/onboarding/p1') { const [code, out] = await t.telegram('poll'); return json(res, code, out); }
    if (p === '/api/messaging/telegram/onboarding/p1/apply') { t.phones = [{ id: 'telegram', name: 'Telegram', enabled: true, configured: true, state: 'connected', env_vars: [{ key: 'TELEGRAM_ALLOWED_USERS', is_set: true, value: body().allowed_user_ids.join() }] }]; return json(res, 200, { ok: true, bot_username: 'x_bot' }); }
    if (p === '/api/messaging/platforms/telegram' && req.method === 'PUT') { const e = body().env || {}; if (e.TELEGRAM_BOT_TOKEN) t.phones = [{ id: 'telegram', name: 'Telegram', enabled: true, configured: true, state: 'connected', env_vars: [] }]; if (e.TELEGRAM_ALLOWED_USERS) t.phones[0].env_vars = [{ key: 'TELEGRAM_ALLOWED_USERS', is_set: true, value: e.TELEGRAM_ALLOWED_USERS }]; return json(res, 200, { ok: true }); }
    // Photon: t.photon.ok says you approved the code, t.photon.asked keeps what it was sent.
    if (p === '/api/auth/device/code') return json(res, 200, { device_code: 'd1', user_code: 'WXYZ-1234', verification_uri: 'https://photon.example.com/device', expires_in: 1800, interval: 1 });
    if (p === '/api/auth/device/token') return t.photon.ok ? json(res, 200, { access_token: 'photon-sign-in' }) : json(res, 400, { error: t.photon.said || 'authorization_pending' });
    if (p === '/api/projects') { if (req.method === 'GET') return json(res, 200, { data: [{ id: 'other', name: 'Hermes Agent' }] }); t.photon.made = body().name; return json(res, 200, { data: { id: 'pr1' } }); }
    if (/^\/api\/projects\/[^/]+\/regenerate-secret$/.test(p)) { (t.photon.keys ||= []).push(p.split('/')[3]); return json(res, 200, { projectSecret: 'photon-secret' }); }
    if (p === '/projects/pr1/users/') { if (req.method === 'GET') return json(res, 200, { users: [] }); t.photon.user = body(); return json(res, 200, { user: { id: 'u1', assignedPhoneNumber: '+15555550199' } }); }
    if (p === '/api/messaging/platforms/photon' && req.method === 'PUT') { const e = body().env || {}; t.photon.env = e; t.phones = [...t.phones.filter((x) => x.id !== 'photon'), { id: 'photon', name: 'iMessage via Photon', enabled: true, configured: true, state: 'connected', env_vars: [{ key: 'PHOTON_ALLOWED_USERS', is_set: true, value: e.PHOTON_ALLOWED_USERS }] }]; return json(res, 200, { ok: true }); }
    if (p === '/api/sessions' && t.photon?.talked && (u.searchParams.get('sources') || '').includes('photon')) return json(res, 200, { sessions: [{ id: 'ph1', source: 'photon', message_count: 2 }] });
    if (p === '/api/config') { if (req.method === 'PUT' && body().unset?.length) return json(res, 422, { detail: 'cannot unset that' }); if (req.method === 'PUT') Object.assign(t.config, body().config); return json(res, 200, { ok: true, config: t.config }); }
    if (p === '/api/env' && req.method === 'PUT') { const b = body(); t.env[b.key] = b.value; if (b.key === 'TELEGRAM_HOME_CHANNEL' && t.phones[0]) t.phones[0].home_channel = { chat_id: b.value }; return json(res, 200, { ok: true }); }
    if (p === '/api/gateway/restart') { t.restarts++; t.awayUntil = Date.now() + t.restartTakes; return json(res, 200, { ok: true }); } // the real one is gone for half a minute
    // Signing in. Claude gives a page and waits for the code it shows you. The others give you a code to take there.
    const sign = p.match(/^\/api\/providers\/oauth\/([^/]+)\/(start|submit|poll)(?:\/([^/]+))?$/);
    if (sign) {
      const [, who, what] = sign; const claude = who.startsWith('claude-'); const s = (t.signIns ||= {})[who] ||= { status: 'pending', codes: [] };
      if (what === 'start') { t.signIns[who] = { status: 'pending', codes: [] }; return json(res, 200, claude ? { session_id: 's1', flow: 'cli_login', expires_in: 900 } : { session_id: 's1', user_code: 'ABCD-1234', verification_url: 'https://example.com/device', expires_in: 900 }); }
      if (what === 'submit') { const b = body(); s.codes.push([b.session_id, b.code]); if (b.code === 'right-code') s.status = 'approved'; else s.said = 'That code was not accepted.'; return json(res, 200, { ok: true, status: 'pending' }); }
      return json(res, 200, { status: s.status, auth_url: claude ? 'https://claude.example.com/sign-in' : null, cli_message: s.said || null });
    }
    if (p === '/api/model/options' && t.offers) return json(res, 200, { providers: t.offers });
    if (p === '/api/model/recommended-default') return json(res, 200, { model: 'claude-sonnet-5-6[1m]' });
    if (p === '/api/model/set') { t.chosen = body(); return json(res, 200, { ok: true }); }
    if (p === '/api/model/info') return json(res, 200, t.chosen ? { provider: t.chosen.provider, model: t.chosen.model } : t.brainless ? {} : { provider: 'custom', model: 'model-1' });
    if (p === '/api/profiles/default/soul') { if (req.method === 'PUT') t.soul = body().content; return json(res, 200, { content: t.soul || '' }); }
    json(res, 404, {});
  });

  // Connected apps. t.box is what is really there: whose mailbox, which mails, which events. A mail to that address lands in it.
  t.box = { me: OWNER.email, apps: ['gmail'], mails: [], events: [] };
  const tool = (slug, name, input = {}, required = []) => ({ slug, name, toolkit: { slug: slug.split('_')[0].toLowerCase() }, tags: [], input_parameters: { type: 'object', required, properties: input } });
  const TOOLS = [tool('GMAIL_SEND_EMAIL', 'Send email', { recipient_email: { type: 'string' }, body: { type: 'string' } }, ['recipient_email']), tool('GMAIL_FETCH_EMAILS', 'Fetch emails', { query: { type: 'string' } }), tool('GMAIL_SEND_DRAFT', 'Send draft', { draft_id: { type: 'string' } }, ['draft_id'])];
  const composio = await listen(async (req, res) => {
    const b = JSON.parse((await read(req)).toString() || '{}'); const u = new URL(req.url, 'http://x'); const p = u.pathname.replace('/api/v3.1', ''); const a = b.arguments || {}; const good = (data) => json(res, 200, { successful: true, data });
    if (p.startsWith('/connected_accounts')) return json(res, 200, { items: t.box.apps.map((x, i) => ({ id: `ca${i}`, status: x.startsWith('-') ? 'EXPIRED' : 'ACTIVE', toolkit: { slug: x.replace('-', '') }, updated_at: new Date().toISOString() })) });
    if (p.startsWith('/tools/execute/')) {
      const slug = p.split('/').pop(); t.left.push([slug, a]); if (t.composio) return t.composio(res, slug, a);
      const at = (list, name) => list.map((x) => ({ [name]: x }));
      if (slug === 'GMAIL_GET_PROFILE') return good({ emailAddress: t.box.me }); if (slug === 'OUTLOOK_GET_PROFILE') return good({ response_data: { mail: null, userPrincipalName: t.box.me } }); // Outlook wraps it once more now and then
      // A mail is its subject, or { subject, at, draft }. Drafts are in Gmail's search like any other mail, unless you say -in:draft. t.box.deaf: it doesn't listen to that. t.box.nolabels: it doesn't say what is a draft.
      const mails = [...t.box.mails].reverse().map((x) => (typeof x === 'string' ? { subject: x } : x)); const time = (x) => ('at' in x ? x.at : new Date().toISOString());
      if (slug === 'GMAIL_FETCH_EMAILS' && a.max_results) { const want = /subject:"([^"]*)"/.exec(a.query || '')?.[1]; const real = a.label_ids?.includes('INBOX') || (/ -in:draft /.test(a.query) && !t.box.deaf); return good({ messages: mails.filter((x) => (!want || x.subject.toLowerCase().includes(want.toLowerCase())) && !(real && x.draft)).slice(0, a.max_results).map((x) => ({ subject: x.subject, labelIds: t.box.nolabels ? undefined : [x.draft ? 'DRAFT' : 'INBOX'], messageTimestamp: time(x) })) }); }
      if (slug === 'OUTLOOK_LIST_MESSAGES') return good({ value: mails.filter((x) => !x.draft && (!a.subject || x.subject === a.subject)).slice(0, a.top).map((x) => ({ subject: x.subject, receivedDateTime: time(x) })) });
      if (slug === 'GOOGLECALENDAR_EVENTS_LIST') return good({ items: at(new Date(a.timeMax) > Date.now() + 1000 ? t.box.events : [], 'summary') }); if (slug === 'OUTLOOK_GET_CALENDAR_VIEW') return good({ value: at(new Date(a.end_datetime) > Date.now() + 1000 ? t.box.events : [], 'subject') });
      if (/SEND_EMAIL$/.test(slug) && (a.recipient_email || a.to) === t.box.me && !t.box.lost) t.box.mails.push(a.subject || '');
      return good({ id: 'm1' });
    }
    if (p === '/tools') return json(res, 200, { items: TOOLS.filter((x) => x.toolkit.slug === u.searchParams.get('toolkit_slug')) });
    const one = TOOLS.find((x) => p === `/tools/${x.slug}`) || (p === '/tools/OUTLOOK_SEND_EMAIL' && tool('OUTLOOK_SEND_EMAIL', 'Send email', { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } }, ['to'])); return one ? json(res, 200, one) : json(res, 404, {});
  });

  // Composio the way you sign in to it: its sign-in page, and the one address where everything is asked. t.connect is what is there.
  t.connect = { access: 'none', refresh: 'none', ttl: 300, asked: [], ran: [], back: null, challenge: null, turn: 0, apps: { gmail: [{ id: 'gmail_one', status: 'ACTIVE', is_default: true, user_info: { email: OWNER.email } }] } };
  const connect = await listen(async (req, res) => {
    const c = t.connect; const raw = (await read(req)).toString(); const path = new URL(req.url, 'http://x').pathname; const home = `http://${req.headers.host}`;
    if (path.startsWith('/logo/')) { (c.logos ||= []).push(path.slice(6)); if (path === '/logo/notion') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<script>1</script>'); } res.writeHead(200, { 'content-type': 'image/svg+xml' }); return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1D9BF0"/></svg>'); }
    if (path === '/.well-known/oauth-authorization-server') return json(res, 200, { authorization_endpoint: `${home}/authorize`, token_endpoint: `${home}/token`, registration_endpoint: `${home}/register` });
    if (path === '/register') { c.back = JSON.parse(raw).redirect_uris; return json(res, 201, { client_id: 'client-1' }); }
    if (path === '/token') {
      const f = Object.fromEntries(new URLSearchParams(raw)); c.asked.push(f); await new Promise((r) => setTimeout(r, 60));
      const good = f.grant_type === 'authorization_code' ? f.code === 'good-code' && crypto.createHash('sha256').update(f.code_verifier || '').digest('base64url') === c.challenge : f.refresh_token === c.refresh;
      if (!good) return json(res, 400, { error: 'invalid_grant' });
      c.turn++; c.access = `access-secret-${c.turn}`; c.refresh = `refresh-secret-${c.turn}`; return json(res, 200, { access_token: c.access, refresh_token: c.refresh, expires_in: c.ttl });
    }
    if (path !== '/mcp') return json(res, 404, {});
    if (req.headers.authorization !== `Bearer ${c.access}`) return json(res, 401, {});
    const b = JSON.parse(raw); if (b.method === 'initialize') { res.setHeader('mcp-session-id', 's1'); return json(res, 200, { jsonrpc: '2.0', id: b.id, result: { protocolVersion: '2025-06-18' } }); }
    if (b.id === undefined) { res.writeHead(202); return res.end(); }
    if (b.method === 'tools/list') { c.listed = (c.listed || 0) + 1; return json(res, 200, { jsonrpc: '2.0', id: b.id, result: { tools: [{ name: 'COMPOSIO_SEARCH_TOOLS', description: `Finds tools.\n- User has manually connected the apps: ${Object.keys(c.apps).join(', ')}. Prefer these apps when intent is unclear.` }] } }); }
    const a = b.params.arguments; const tools = Object.fromEntries(TOOLS.map((x) => [x.slug, { toolkit: 'GMAIL', tool_slug: x.slug, description: x.name, input_schema: x.input_parameters }])); let data = {};
    if (b.params.name === 'COMPOSIO_MANAGE_CONNECTIONS') data = { results: Object.fromEntries(a.toolkits.map((x) => [x.name, x.action === 'add' ? { status: 'initiated', redirect_url: `https://connect.composio.dev/link/${x.name}` } : { status: c.apps[x.name] ? 'active' : 'initiated', accounts: c.apps[x.name] || [] }])) };
    if (b.params.name === 'COMPOSIO_SEARCH_TOOLS') data = { tool_schemas: tools };
    if (b.params.name === 'COMPOSIO_GET_TOOL_SCHEMAS') data = { tool_schemas: Object.fromEntries(a.tool_slugs.filter((x) => tools[x]).map((x) => [x, tools[x]])) };
    if (b.params.name === 'COMPOSIO_MULTI_EXECUTE_TOOL') { c.ran.push(...a.tools); data = { results: a.tools.map((x) => ({ tool_slug: x.tool_slug, response: { successful: true, data: { id: 'm1' } } })) }; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: JSON.stringify({ successful: true, data }) }] } })}\n\n`);
  });

  // The post office: makes an address, tells the app about mail, and takes the answers. t.mail(...) is somebody writing to it.
  t.answers = []; t.posted = []; t.inboxes = []; const stamp = `whsec_${Buffer.from('a stamp for the test post office').toString('base64')}`;
  const post = await listen(async (req, res) => {
    const b = JSON.parse((await read(req)).toString() || '{}');
    // Answers as the real one does (checked Dec 30, 2026): a key for one inbox can't make another, and a no about a name is a 403 too.
    const key = String(req.headers.authorization || '').replace('Bearer ', ''); const no = (code, message) => json(res, 403, { ...(code ? { code } : {}), message }); t.posted.push(`${req.method} ${req.url}`);
    if (!/^am_(us_inbox_|narrow_|test_)[a-z0-9_]+$/.test(key)) return no(null, 'Forbidden'); const one = key.startsWith('am_us_inbox_') ? 'oz-new@agentmail.to' : null; const at = decodeURIComponent(req.url);
    if (at === '/auth/me') return json(res, 200, one ? { scope_type: 'inbox', scope_id: one, inbox_id: one } : { scope_type: 'organization', scope_id: 'org1' });
    if (req.method === 'POST' && (at === '/inboxes' || at === '/webhooks') && (one || key.startsWith('am_narrow_'))) return no('missing_permission', 'Forbidden');
    if (at.startsWith('/inboxes?')) return json(res, 200, { inboxes: t.inboxes.map((x) => ({ inbox_id: x, email: x })) });
    if (at === '/inboxes') return b.username === 'taken' ? no('resource_taken', 'Inbox is taken') : b.username === 'mine' ? no('already_exists', 'Inbox already exists') : b.username === 'full' ? no('limit_exceeded', 'Inbox limit exceeded') : json(res, 200, { inbox_id: `${b.username}@agentmail.to`, email: `${b.username}@agentmail.to` });
    if (req.method === 'GET' && /^\/inboxes\/[^/]+$/.test(at)) return json(res, 200, { inbox_id: at.slice(9), email: at.slice(9) });
    if (req.method === 'POST' && (at === '/webhooks' || at === `/inboxes/${one}/webhooks`)) return one && b.inbox_ids ? json(res, 400, { code: 'validation_error', message: 'inbox_ids is not allowed' }) : json(res, 200, { webhook_id: 'wh1', secret: stamp });
    if (/\/reply$/.test(req.url)) t.answers.push({ to: decodeURIComponent(req.url.split('/messages/')[1].replace(/\/reply$/, '')), text: b.text }); return json(res, 200, {});
  });
  t.mail = async ({ from = OWNER.email, subject = 'Hello', text = 'Hi', thread = `th${++n}`, id = `m${++n}`, checks = { dmarc: 'pass' } }) => {
    const raw = JSON.stringify({ event_type: 'message.received', event_id: id, message: { message_id: id, thread_id: thread, inbox_id: 'ruby@agentmail.to', from, subject, text, authentication_results: checks } }); const at = Math.floor(Date.now() / 1000);
    const mark = crypto.createHmac('sha256', Buffer.from(stamp.slice(6), 'base64')).update(`${id}.${at}.${raw}`).digest('base64');
    return (await fetch(`${t.base}/webhooks/email`, { method: 'POST', headers: { 'svix-id': id, 'svix-timestamp': String(at), 'svix-signature': `v1,${mark}` }, body: raw })).json();
  };

  // Below the ports the system hands out by itself, so no other test, browser or connection takes it while the app is down for a moment.
  const free = (p) => new Promise((ok) => { const s = http.createServer(); s.once('error', () => ok(false)); s.listen(p, () => s.close(() => ok(true))); });
  let port; do port = 20000 + Math.floor(Math.random() * 12000); while (!(await free(port)));
  t.base = `http://127.0.0.1:${port}`; t.agentUrl = at(agent);
  // Nothing from your own shell gets in, except what Node and Postgres need.
  const mine = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'NODE_EXTRA_CA_CERTS'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const all = { ...mine, PORT: port, DATABASE_URL: DB, DATABASE_SSL: process.env.TEST_DATABASE_SSL || 'off', DATABASE_SCHEMA: schema, EMBEDDINGS: 'off', AGENT_KEY, HERMES_API_URL: at(agent), HERMES_API_KEY: 'k', HERMES_ADMIN_URL: admin ? at(door) : '', HERMES_ADMIN_TOKEN: admin ? 'door-token' : '',
    OWNER_EMAIL: OWNER.email, OWNER_PASSWORD: OWNER.password, COMPOSIO_API_URL: at(composio), COMPOSIO_MCP_URL: `${at(connect)}/mcp`, COMPOSIO_CATALOG_URL: `${at(connect)}/none`, COMPOSIO_LOGO_URL: `${at(connect)}/logo/`, COMPOSIO_API_KEY: 'ak_test_key_123456', COMPOSIO_USER_ID: 'owner', AGENTMAIL_API_URL: at(post), TELEGRAM_API_URL: at(door), PHOTON_DASHBOARD_HOST: at(door), PHOTON_SPECTRUM_HOST: at(door), DATABASE_DISK_GB: '100', ...env };
  let app;
  t.start = async () => {
    app = spawn(process.execPath, [entry], { env: all }); t.pid = app.pid; app.stdout.on('data', (d) => { t.log += d; }); app.stderr.on('data', (d) => { t.log += d; });
    for (let i = 0; i < 80; i++) { try { if ((await fetch(`${t.base}/healthz`)).ok) return; } catch { /* starting */ } await sleep(250); }
    throw new Error(`The app did not start:\n${t.log}`);
  };
  t.kill = async () => { if (app.exitCode === null && !app.signalCode) { const gone = new Promise((r) => app.once('exit', r)); app.kill('SIGKILL'); await gone; } };

  /** A browser of its own: it keeps its own cookie. */
  t.browser = () => {
    const jar = new Map(); const all = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const go = async (method, path, body, headers = {}) => {
      const res = await fetch(t.base + path, { method, headers: { origin: t.base, cookie: all(), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
      for (const set of res.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(set); jar.set(k, v); }
      const text = await res.text(); let out; try { out = JSON.parse(text); } catch { out = text; }
      return { status: res.status, json: out, text };
    };
    go.login = (password = OWNER.password, headers) => go('POST', '/api/login', { email: OWNER.email, password }, headers); go.cookie = all;
    return go;
  };
  t.api = t.browser();
  /** What your agent sends to one of its two doors. */
  t.rpc = async (path, method, params, { key = AGENT_KEY, headers = {}, id = 1 } = {}) => {
    const res = await fetch(t.base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
    const text = await res.text(); let out = null; try { out = JSON.parse(text); } catch { /* a stream or nothing */ } return { status: res.status, json: out, text };
  };
  t.tool = async (name, args, path = '/mcp') => { const r = (await t.rpc(path, 'tools/call', { name, arguments: args })).json.result; return { ...JSON.parse(r.content[0].text), ...(r.isError ? { isError: true } : {}) }; };
  t.builder = async (name = 'Claude Code') => {
    const p = await (await fetch(`${t.base}/builder/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json(); await t.api('POST', `/api/pairings/${p.code}`, { allow: true });
    const { key } = await (await fetch(p.check)).json();
    return async (method, path, body) => { const r = await fetch(t.base + path, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
  };
  // Twelve audits a minute is the most from one place. A test run needs more, so each one comes from a place of its own.
  // And after every one of them, the report for help holds nothing of the owner's.
  t.audit = async (step) => { const a = await run(step); const out = await t.leaks(); if (out.length) throw new Error(`After “${step}”, the report for help gives away: ${out.slice(0, 12).join(' | ')}`); return a; };
  const run = async (step) => { const r = await t.api('POST', `/api/audit/${step}`, {}, { 'x-forwarded-for': `198.51.100.${++n % 250}` }); if (r.status !== 202) throw new Error(JSON.stringify(r.json)); for (let i = 0; i < 200; i++) { const a = (await t.api('GET', `/api/audit/${step}`)).json; if (!a.running) return Object.assign(a, { of: (key) => a.tests.find((x) => x.key === key) }); await sleep(120); } throw new Error('the audit never ended'); };
  /** What the report for help says that also stands in this app: a whole name or title, or three words in a row of anything longer. Has to be nothing. */
  t.leaks = async () => {
    ours ||= new Set([1, 2, 3].flatMap((n) => row(words(readdirSync(new URL('../server', import.meta.url), { recursive: true }).filter((f) => /\.js$/.test(f)).map((f) => readFileSync(new URL(`../server/${f}`, import.meta.url), 'utf8')).join('\n')), n)));
    const mine = new Set(); const add = (s) => { const w = words(s); for (const x of w.length < 3 ? [w.join(' ')] : row(w, 3)) mine.add(x); };
    for (const table of ['users', 'projects', 'conversations', 'messages', 'job_runs', 'dashboard_cards', 'files', 'shelf', 'shares', 'tasks', 'people', 'facts', 'app_requests', 'set_aside', 'sources']) for (const r of await t.sql(`SELECT to_jsonb(x) - 'password_hash' AS r FROM ${table} x LIMIT 400`)) texts(r.r).forEach(add);
    for (const r of await t.sql(`SELECT title FROM app_versions`)) texts(r).forEach(add);
    for (const r of await t.sql(`SELECT label, missing FROM imports`)) texts(r).forEach(add); for (const r of await t.sql(`SELECT data FROM kv WHERE key = 'plan'`)) texts(r).forEach(add); for (const r of await t.sql(`SELECT data FROM kv WHERE key = 'audits'`)) Object.values(r.data || {}).forEach((a) => add(a?.signed?.saw));
    texts([Object.keys(t.skills), t.skills, t.jobs.map((j) => [j.name, j.prompt]), t.box, t.told]).forEach(add);
    const said = words(await (await fetch(`${t.base}/api/audit/report`, { headers: { cookie: t.api.cookie() } })).text());
    return [...new Set([1, 2, 3].flatMap((n) => row(said, n)))].filter((x) => /\p{L}{4}/u.test(x) && mine.has(x) && !ours.has(x));
  };
  t.settled = async (chat) => { for (let i = 0; i < 100; i++) { const m = (await t.api('GET', `/api/conversations/${chat}`)).json.messages.at(-1); if (m && m.role === 'assistant' && ['done', 'failed', 'stopped'].includes(m.status)) return m; await sleep(80); } throw new Error('no answer'); };
  t.say = async (chat, text) => { const r = await t.api('POST', `/api/conversations/${chat}/messages`, { text }); if (r.status !== 202) throw new Error(JSON.stringify(r.json)); return t.settled(chat); };
  t.sql = async (text, params) => { const c = new pg.Client({ connectionString: DB, ssl: process.env.TEST_DATABASE_SSL === 'on' ? { rejectUnauthorized: false } : false, options: `-c search_path=${schema},public` }); await c.connect(); try { return (await c.query(text, params)).rows; } finally { await c.end(); } };
  t.stop = async () => { await t.kill(); for (const s of [agent, door, composio, connect, post]) { s.close(); s.closeAllConnections?.(); } await t.sql(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); };
  await t.start(); return t;
}
