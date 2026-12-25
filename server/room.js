// How full the database's disk is. Everything you would miss is on it: your chats, your whole history, your files and
// your agent's backup. A full disk means nothing can be saved any more, so this is seen coming, and long before.
import { pool } from './db.js';

const GB = 1024 ** 3;
const gb = (n) => (n >= 10 * GB ? `${Math.round(n / GB)}` : (n / GB).toFixed(1));
let kept = null;

/** { percent, used, total, exact }. Exact when the database can look at its own disk. Otherwise its size, next to the size in
 *  DATABASE_DISK_GB, or the 5 GB a Railway disk starts with. */
export async function databaseRoom({ fresh = false } = {}) {
  if (!fresh && kept && Date.now() - kept.at < 60_000) return kept;
  const set = Number(process.env.DATABASE_DISK_GB) || 0; let out = null;
  if (!set) out = await onDisk().catch(() => null);
  if (!out) {
    const used = Number((await pool.query('SELECT pg_database_size(current_database()) AS n')).rows[0].n); const total = (set || 5) * GB;
    out = { used, total, exact: false };
  }
  kept = { ...out, percent: Math.min(100, (out.used / out.total) * 100), at: Date.now() };
  return kept;
}
/** Asks the disk itself. Works on your own Postgres, where the app is allowed to. The command is fixed: nothing from outside is in it. */
async function onDisk() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const dir = (await c.query('SHOW data_directory')).rows[0].data_directory; if (!/^[\w/.-]+$/.test(dir)) throw new Error('odd folder');
    await c.query('CREATE TEMP TABLE disk_line (line text) ON COMMIT DROP');
    await c.query(`COPY disk_line FROM PROGRAM 'df -Pk ${dir} | tail -n 1'`);
    const [, total, used, free] = (await c.query('SELECT line FROM disk_line LIMIT 1')).rows[0].line.trim().split(/\s+/).map(Number);
    if (!(total > 0) || !(free >= 0)) throw new Error('no answer');
    return { used: (total - free) * 1024 || used * 1024, total: total * 1024, exact: true };
  } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
}

/** 'warn' from 70%, 'bad' from 90%. On a big disk only when there is really little left. */
export const tightness = (r) => { const left = r.total - r.used; return r.percent >= 90 && left < 2 * GB ? 'bad' : r.percent >= 70 && left < 5 * GB ? 'warn' : 'ok'; };
/** The same words in System check and in the audit of step 1. */
export function roomWord(r) {
  const state = tightness(r);
  return { state, detail: `Your library’s disk is ${Math.round(r.percent)}% full: ${gb(r.used)} of ${gb(r.total)} GB.`,
    fix: state === 'ok' ? null : `${state === 'bad' ? 'Do this today. When it is full, nothing can be saved any more. ' : ''}On Railway, click Database, then its disk (volume), and make it bigger. It takes a minute and nothing gets lost.` };
}
/** Before something big is saved. Stops while there is still room for your chats. */
export async function needRoom(what = 'This') {
  const r = await databaseRoom().catch(() => null);
  if (r && tightness(r) === 'bad') throw Object.assign(new Error(`${what} was not saved, because your library’s disk is ${Math.round(r.percent)}% full. On Railway, click Database, then its disk (volume), make it bigger, and try again.`), { status: 409 });
  return r;
}
