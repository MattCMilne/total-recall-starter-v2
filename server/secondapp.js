// A second, empty app, for as long as one audit takes. The same program as yours, with tables of its own and nothing in them.
// The audit loads your copy there, the way you would load it after a bad day, and then throws the second app away.
//   - only this server can reach it, and its password is made up on the spot and told to nobody
//   - it gets no key: not to your agent, your phone, your mail or your apps
//   - what is thrown away has to carry the mark that only this file puts there. Your own tables never do
import { spawn } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pool, SCHEMA } from './db.js';
import { redact } from './library/redact.js';

const NAME = `${SCHEMA.slice(0, 50)}_second`;
const MARK = 'Total Recall: the second app of an audit. It can be thrown away.';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEEP = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'NODE_ENV', 'NODE_EXTRA_CA_CERTS', 'DATABASE_URL', 'DATABASE_SSL', 'DATABASE_DISK_GB'];
let child = null;

/** Is there one in the database right now? */
export const secondApp = async () => (await pool.query(`SELECT obj_description(oid, 'pg_namespace') AS mark FROM pg_namespace WHERE nspname = $1`, [NAME])).rows[0] || null;

/** Stops it and takes its tables away. Safe to call at any time. */
export async function throwAway() {
  if (child) { const c = child; child = null; if (c.exitCode === null && !c.signalCode) await new Promise((gone) => { c.once('exit', gone); c.kill('SIGKILL'); }); }
  const there = await secondApp(); if (!there) return;
  if (there.mark !== MARK) throw new Error(`Something else is called ${NAME} in your database, so the audit leaves it alone.`);
  await pool.query(`DROP SCHEMA "${NAME}" CASCADE`);
}

/** How many rows are in these tables of the second app. */
export async function countSecond(tables) {
  const r = await pool.query(`SELECT ${tables.map((t) => `(SELECT count(*)::int FROM "${NAME}"."${t}") AS "${t}"`).join(', ')}`);
  return r.rows[0];
}

/** Room for a second copy of everything, with some to spare. */
export async function roomForSecond(room) {
  const { n } = (await pool.query(`SELECT COALESCE(sum(pg_total_relation_size(c.oid)), 0)::float8 AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = $1 AND c.relkind = 'r'`, [SCHEMA])).rows[0];
  return room.total - room.used > n * 2.5 + 200 * 1024 ** 2;
}

/** Starts it, signs in, and gives back the few things an audit does with it. */
export async function openSecondApp() {
  await throwAway();
  await pool.query(`CREATE SCHEMA "${NAME}"`); await pool.query(`COMMENT ON SCHEMA "${NAME}" IS '${MARK}'`);
  const who = { email: 'second@app.invalid', password: crypto.randomBytes(24).toString('base64url') };
  const env = { ...Object.fromEntries(KEEP.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), SECOND_APP: 'yes', PORT: '0', DATABASE_SCHEMA: NAME, EMBEDDINGS: 'off', AGENT_KEY: crypto.randomUUID(), OWNER_EMAIL: who.email, OWNER_PASSWORD: who.password };
  const c = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); child = c;
  let log = ''; for (const out of [c.stdout, c.stderr]) out.on('data', (d) => { log = (log + d).slice(-3000); });
  const port = await new Promise((ready, no) => {
    const end = (fn, x) => { clearTimeout(slow); c.off('exit', died); c.off('error', no); fn(x); };
    const died = () => { console.error('[second app]', redact(log).text); end(no, new Error('The second app did not start.')); };
    const slow = setTimeout(() => end(no, new Error('The second app took too long to start.')), 90_000);
    c.once('error', no); c.once('exit', died); c.once('message', (m) => end(ready, m.port));
  });
  const base = `http://127.0.0.1:${port}`; let cookie = '';
  const ask = (method, path, { body, stream, ms = 60_000 } = {}) => new Promise((done, no) => {
    const text = body ? JSON.stringify(body) : undefined;
    const req = http.request(base + path, { method, agent: false, headers: { origin: base, cookie, 'content-type': stream ? 'application/octet-stream' : 'application/json', ...(text ? { 'content-length': Buffer.byteLength(text) } : {}) } }, (res) => {
      const parts = []; res.on('error', no).on('data', (d) => parts.push(d)).on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(parts).toString()); } catch { /* not for us */ } done({ status: res.statusCode, headers: res.headers, json }); });
    });
    req.setTimeout(ms, () => req.destroy(new Error('it took too long'))).on('error', no);
    if (stream) stream.on('error', (err) => req.destroy(err)).pipe(req); else req.end(text);
  });
  const inside = await ask('POST', '/api/login', { body: who });
  cookie = (inside.headers['set-cookie'] || []).map((x) => x.split(';')[0]).join('; ');
  if (inside.status !== 200 || !cookie) throw new Error('The second app did not let the audit in.');
  return { get: (path) => ask('GET', path), load: (stream) => ask('POST', '/api/backup/restore', { stream, ms: 14 * 60_000 }) };
}
