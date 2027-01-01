// Your own versions of this app: the files your agent changed, kept in your database, on top of the ones it came with.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { one, tx } from './db.js';

/** What asks for your OK, signs you in, keeps your keys and starts the app. A version of your own can't replace these. */
export const LOCKED = new Set(['start', 'versions', 'oks', 'auth', 'secrets', 'db', 'apps', 'jobsites', 'computer', 'ownapp', 'share', 'share-rules'].map((f) => `server/${f}.js`).concat('public/index.html', 'public/way-back.js'));
export const mayChange = (path) => /^(server|public)\/[\w./-]+$/.test(path) && !path.split('/').some((x) => x === '' || x.startsWith('.')) && !LOCKED.has(path);
export const sha = (data) => createHash('sha256').update(data).digest('hex');
export const original = (root, path) => readFile(join(root, path)).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });

export const liveVersion = () => one(`SELECT id, user_id, number, title, files FROM app_versions WHERE state = 'live' ORDER BY number DESC LIMIT 1`);
/** Takes this version out. The last one that worked is live again, or the app as it came when there is none. */
export const stepBack = (v, state, note) => tx(async (t) => {
  const out = await t.one(`UPDATE app_versions SET state = $2, note = $3 WHERE id = $1 AND state = 'live' RETURNING id`, [v.id, state, String(note).slice(0, 600)]); if (!out) return null;
  return t.one(`UPDATE app_versions SET state = 'live' WHERE id = (SELECT id FROM app_versions WHERE user_id = $1 AND state = 'old' ORDER BY number DESC LIMIT 1) RETURNING number, title`, [v.user_id]);
});

/** Puts the whole app together in a folder of its own: as it came, with your files on top. `files` is { path: { base, data } }, data in base64, or null for a file that goes. */
export async function build(v, root, name = 'own-app') {
  const dir = join(tmpdir(), `${name}-${v.id}`); await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true });
  for (const part of ['server', 'public', 'package.json']) await cp(join(root, part), join(dir, part), { recursive: true });
  for (const part of ['node_modules', 'models']) { const real = await realpath(join(root, part)).catch(() => null); if (real) await symlink(real, join(dir, part)); }
  for (const [path, f] of Object.entries(v.files)) {
    if (!mayChange(path)) throw new Error(`${path} can’t be replaced.`);
    const was = await original(root, path);
    if ((was ? sha(was) : null) !== (f.base ?? null)) throw Object.assign(new Error(`An update changed ${path} too, so this version has to be made again on top of it.`), { outdated: true });
    if (f.data === null) await rm(join(dir, path), { force: true }); else { await mkdir(dirname(join(dir, path)), { recursive: true }); await writeFile(join(dir, path), Buffer.from(f.data, 'base64')); }
  }
  return dir;
}
