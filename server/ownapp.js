// Your agent builds on this app: it gets the code, changes it on its own disk, and hands the change in.
//   - nothing of it runs before you press OK, signed in. What runs then is the copy kept here, and never something handed in later
//   - the files that ask for your OK, sign you in and keep your keys can't be replaced (LOCKED in versions.js). That stops accidents.
//     Code you say OK to still runs inside the app and can reach what the app can, so your OK is the real guard
//   - every version is kept, so you can always go back
import { execFile } from 'node:child_process';
import { access, readdir, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { many, one, tx, audit, getKv, setKv } from './db.js';
import { AGENT_HOME, adminConfigured, downloadAgentFile, writeAgentFile } from './agent-admin.js';
import { askOwner } from './oks.js';
import { howItEnded, plain } from './apps.js';
import { redact } from './library/redact.js';
import { build, liveVersion, mayChange, original, sha, stepBack, LOCKED } from './versions.js';

export const NEW_VERSION = 'app:version'; // no tool in a connected app can be called this
const HERE = fileURLToPath(new URL('..', import.meta.url)); // what runs now
const CAME = process.env.APP_ROOT || HERE; // the app as it came
const FOLDER = `${AGENT_HOME}/tmp/my-app`;
// Goes along with the code every time. Your agent rewrites its own copy of a skill, and an update doesn't put that back.
const HOW = 'Change files with your file tools (write_file, patch), never with a script in the terminal. Don’t run, test or check the code in the terminal, and delete nothing: each of those stops the owner with a question they can’t judge. app_update checks the code. This goes before what your skill says.';
const bad = (text, status = 400) => Object.assign(new Error(text), { status });
let restart = null; export const whenChanged = (fn) => { restart = fn; };
const canRun = () => process.env.STARTED_BY === 'start' && restart;
const again = () => setTimeout(() => restart(), 1500).unref(); // first the answer to your press goes out

async function filesIn(dir, at = '') {
  const out = []; for (const e of await readdir(join(dir, at), { withFileTypes: true })) { const p = at ? `${at}/${e.name}` : e.name; if (e.isDirectory()) out.push(...await filesIn(dir, p)); else if (e.isFile()) out.push(p); } return out;
}
/** A plain tar file, made by hand so it needs no program. */
export function tar(entries) {
  const parts = [];
  for (const [name, data] of entries) {
    if (Buffer.byteLength(name) > 100) throw new Error(`${name} has too long a name.`);
    const head = Buffer.alloc(512); head.write(name, 0, 100); head.write('0000644\0', 100); head.write('0000000\0', 108); head.write('0000000\0', 116); head.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124); head.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136);
    head.write('        ', 148); head.write('0', 156); head.write('ustar\0', 257); head.write('00', 263); head.write(`${head.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}

/** Puts the code that runs now on your agent's disk. */
export async function handOverCode(userId) {
  if (!adminConfigured()) throw bad('The app can’t reach your disk, so it can’t hand over its code. HERMES_ADMIN_URL is missing.', 409);
  const entries = [];
  for (const part of ['server', 'public']) for (const f of await filesIn(join(HERE, part))) entries.push([`${part}/${f}`, await readFile(join(HERE, part, f))]);
  entries.push(['package.json', await readFile(join(HERE, 'package.json'))]);
  const last = await one('SELECT number, title, files, state FROM app_versions WHERE user_id = $1 ORDER BY number DESC LIMIT 1', [userId]);
  const lost = last?.state === 'outdated' ? last : null; // an update came in between: your agent puts its change on top of the new code
  if (lost) for (const [path, f] of Object.entries(lost.files)) if (f.data !== null) entries.push([`before-update/${path}`, Buffer.from(f.data, 'base64')]);
  const folder = `${FOLDER}-${Date.now().toString(36)}`; // a new one each time, so there is never an old one to delete
  await writeAgentFile(`${folder}.tgz`, gzipSync(tar(entries)), 'application/gzip'); await setKv(userId, 'app_folder', folder);
  return { how: HOW, unpack: `mkdir -p ${folder} && tar xzf ${folder}.tgz -C ${folder}`, folder, files: entries.length, can_not_change: [...LOCKED],
    ...(lost ? { an_update_took_out: `Version ${lost.number}, “${lost.title}”. Its files are in before-update/. Make that change again in the new files.` } : {}) };
}

const lines = (b) => (b ? b.toString('utf8').split('\n') : []);
function differs(was, now) { const left = new Map(); for (const l of lines(was)) left.set(l, (left.get(l) || 0) + 1); let plus = 0; for (const l of lines(now)) { const n = left.get(l) || 0; if (n) left.set(l, n - 1); else plus++; } return { plus, minus: [...left.values()].reduce((a, b) => a + b, 0) }; }
const checks = (file) => new Promise((done) => { execFile(process.execPath, ['--check', file], { timeout: 20_000, env: { PATH: process.env.PATH } }, (err, _out, said) => done(err ? String(said).split('\n').slice(0, 5).join('\n').slice(0, 500) : null)); });

/** Reads what your agent changed, looks it over without running any of it, and puts it in front of you. */
export async function handIn(userId, a, line = {}) {
  if (a.undo === true) return goBack(userId);
  if (!canRun()) throw bad('This app was not started in the way that can run a version of its own. It needs the newest Dockerfile.', 409);
  const title = String(a.title || '').replace(/\s+/g, ' ').trim().slice(0, 120); const what = String(a.what || '').trim().slice(0, 1500);
  const paths = [...new Set((Array.isArray(a.files) ? a.files : []).map(String))]; const gone = [...new Set((Array.isArray(a.removed) ? a.removed : []).map(String))];
  if (!title || !what) throw bad('Give it a title, and say in plain words what the owner will notice.');
  if (!paths.length && !gone.length) throw bad('Name the files you changed, for example public/pages/home.js.');
  if (paths.length + gone.length > 60) throw bad('That is more than 60 files. Make it in smaller steps.');
  for (const p of [...paths, ...gone]) if (!mayChange(p)) throw bad(LOCKED.has(p) ? `${p} is locked: it guards the owner’s OK, sign-in and keys. Do it without that file.` : `${p} can’t be changed. Only files in server/ and public/ can.`);
  const folder = (await getKv(userId, 'app_folder')) || FOLDER; const live = await liveVersion(); const files = { ...(live?.files || {}) }; const shown = [];
  for (const path of [...paths, ...gone]) {
    const was = await original(CAME, path); const now = await original(HERE, path); let data = null;
    if (paths.includes(path)) data = (await downloadAgentFile(`${folder}/${path}`, 2 * 1024 * 1024).catch((err) => { throw bad(err.status === 404 || err.status === 502 ? `There is no ${path} in ${folder}.` : err.message); })).buffer;
    if (data && now && data.equals(now)) continue;
    if (data && redact(data.toString('utf8')).removed > (now ? redact(now.toString('utf8')).removed : 0)) throw bad(`There is a password or key in ${path}. Take it out. The owner types those into the app or into Railway.`);
    if (path.endsWith('.sql') && lines(data).some((l) => !lines(now).includes(l) && /\b(drop|truncate|delete\s+from|update\s+\w+\s+set)\b/i.test(l))) throw bad('A change to the tables may only add: CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS. The owner’s data stays as it is.');
    if (data ? was && data.equals(was) : !was) delete files[path]; else files[path] = { base: was ? sha(was) : null, data: data ? data.toString('base64') : null };
    const d = differs(now, data); shown.push(data ? `${now ? path : `${path} (new)`}: ${d.plus} lines in, ${d.minus} out` : `${path}: removed`);
  }
  if (!shown.length) throw bad('Those files are the same as what runs now, so there is nothing new.');
  if (JSON.stringify(files).length > 8 * 1024 * 1024) throw bad('Together your changes are too big. Pictures and videos belong in the library, not in the code.');

  const dir = await build({ id: 'being-checked', files }, CAME, 'check-app'); const wrong = [];
  try {
    for (const path of Object.keys(files).filter((p) => files[p].data !== null && /\.js$/.test(p))) {
      const file = join(dir, path); const said = await checks(file); if (said) { wrong.push(`${path}: ${said.replaceAll(dir, '')}`); continue; }
      for (const [, , from] of (await readFile(file, 'utf8')).matchAll(/\b(from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) if (!(await access(resolve(dirname(file), from)).then(() => true, () => false))) wrong.push(`${path}: it imports ${from}, and that file is not there.`);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
  if (wrong.length) return { done: false, problem: 'It would not run. Fix this and hand it in again. The owner has not been asked.', wrong: wrong.slice(0, 10) };

  const v = await tx(async (t) => {
    await t.q(`UPDATE app_versions SET state = 'refused', note = 'A newer one took its place before you decided.' WHERE user_id = $1 AND state = 'waiting'`, [userId]);
    return t.one(`INSERT INTO app_versions (user_id, number, title, files) SELECT $1, COALESCE(max(number), 0) + 1, $2, $3 FROM app_versions WHERE user_id = $1 RETURNING id, number`, [userId, title, JSON.stringify(files)]);
  });
  const row = await askOwner(userId, { tool: NEW_VERSION, input: { version: v.id }, app: 'This app', title, from: a.chat || null,
    summary: plain(`Change this app: ${title}\n\n${what}\n\nOnly say OK if you asked for this. New code runs inside your app and can reach everything in it.\n\nThe app restarts, which takes a few seconds. You can undo it in Settings, under “Changes to this app”.\n\nFor who wants to know, the files:\n${shown.join('\n')}`) });
  return howItEnded(userId, row, line);
}

/** Your OK. Called by your own button and by nothing else. */
export async function goLive(userId, { version }) {
  if (!canRun()) throw bad('This app can’t restart itself, so nothing was changed.', 409);
  const v = await tx(async (t) => {
    const mine = await t.one(`SELECT id, number, title FROM app_versions WHERE id = $1 AND user_id = $2 AND state = 'waiting' FOR UPDATE`, [version, userId]); if (!mine) return null;
    await t.q(`UPDATE app_versions SET state = 'old' WHERE user_id = $1 AND state = 'live'`, [userId]); await t.q(`UPDATE app_versions SET state = 'live' WHERE id = $1`, [mine.id]); return mine;
  });
  if (!v) return { done: false, error: 'A newer version took the place of this one, so nothing was changed.' };
  await audit(userId, 'app.version', `${v.number}: ${v.title}`); again();
  return { done: true, note: 'It is starting now. That takes a few seconds. If it does not start, the app goes back by itself: look with app_versions before you say it works.' };
}
/** One step back, or all the way to the app as it came. */
export async function goBack(userId, { all = false } = {}) {
  const v = await liveVersion(); if (!v) throw bad('This is the app as it came, so there is nothing to go back to.');
  if (!canRun()) throw bad('This app can’t restart itself, so nothing was changed.', 409);
  if (all) await tx((t) => t.q(`UPDATE app_versions SET state = 'undone', note = 'Taken out by you.' WHERE user_id = $1 AND state IN ('live', 'old')`, [userId]));
  const now = all ? null : await stepBack(v, 'undone', 'Taken out by you.');
  await audit(userId, 'app.version_back', `${v.number}: ${v.title}`); again();
  return { done: true, back_to: now ? `Version ${now.number}: ${now.title}` : 'The app as it came' };
}
export const listVersions = async (userId) => ({ running: Number(process.env.APP_VERSION) || 0, versions: await many('SELECT number, title, state, note, created_at FROM app_versions WHERE user_id = $1 ORDER BY number DESC LIMIT 30', [userId]) });
/** For the system check: the newest one was taken out by itself. */
export const versionTrouble = async (userId) => { const v = await one('SELECT number, title, state, note FROM app_versions WHERE user_id = $1 ORDER BY number DESC LIMIT 1', [userId]); return v && ['failed', 'outdated'].includes(v.state) ? v : null; };
