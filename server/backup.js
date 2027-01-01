// Backups you can actually restore.
// Every night your app saves itself onto your agent's disk, and your agent's settings and memory
// are saved into your app's database. If one side is lost, the other side has it.
// You can also download both, or load one into a brand new app.
import { createGzip, createGunzip } from 'node:zlib';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pool, one, many, q } from './db.js';
import { AGENT_HOME, adminConfigured, startAgentBackup, actionStatus, downloadBackup, writeAgentStream, removeAgentFile, listAgentFiles } from './agent-admin.js';
import { cutUp } from './library/store.js';
import { zoneOf } from './settings.js';
import { databaseRoom, tightness } from './room.js';

// What belongs to you. Left out on purpose: sign-ins, one-time codes, and search data that is rebuilt from the text.
const TABLES = ['settings', 'projects', 'conversations', 'messages', 'approvals', 'dashboard_cards', 'sms_messages', 'sms_optouts', 'files', 'shelf', 'shares', 'app_versions', 'kv', 'tasks', 'people', 'feeds', 'agent_file_versions', 'imports', 'sources', 'facts', 'job_runs'];
const SKIP_KV = new Set(['phone_sync', 'email', 'apps', 'more_apps', 'seen_apps', 'brain', 'agent_tools', 'nightly', 'audits', 'address']); // locked keys and markers that only make sense in the old app
const FOLDER = `${AGENT_HOME}/backups/app`;
const KEEP = 7;
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

export async function columns(client) {
  const rows = (await client.query(
    `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND is_generated = 'NEVER' AND table_name = ANY($1) ORDER BY ordinal_position`, [TABLES])).rows;
  const map = {};
  for (const r of rows) (map[r.table_name] ||= []).push(r);
  return map;
}

/** Writes everything that is yours into one packed file. Returns where it is. */
export async function exportApp(userId) {
  const dir = await mkdtemp(join(tmpdir(), 'tr-backup-'));
  const path = join(dir, `total-recall-${stamp()}.ndjson.gz`);
  const zip = createGzip({ level: 6 });
  const out = createWriteStream(path);
  zip.pipe(out);
  const write = async (o) => { if (!zip.write(JSON.stringify(o) + '\n')) await once(zip, 'drain'); };
  const c = await pool.connect();
  const counts = {};
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const cols = await columns(c);
    await write({ total_recall_backup: 2, made: new Date().toISOString() });
    for (const t of TABLES) {
      const list = cols[t].map((x) => (x.data_type === 'bytea' ? `encode("${x.column_name}", 'base64') AS "${x.column_name}"` : `"${x.column_name}"`)).join(', ');
      const mine = cols[t].some((x) => x.column_name === 'user_id') ? 'WHERE user_id = $1'
        : t === 'messages' ? 'WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id = $1)'
        : 'WHERE message_id IN (SELECT m.id FROM messages m JOIN conversations v ON v.id = m.conversation_id WHERE v.user_id = $1)';
      await c.query(`DECLARE rows_${t} CURSOR FOR SELECT row_to_json(x) AS r FROM (SELECT ${list} FROM ${t} ${mine}) x`, [userId]);
      counts[t] = 0;
      for (;;) {
        const { rows } = await c.query(`FETCH ${t === 'files' ? 5 : 200} FROM rows_${t}`);
        if (!rows.length) break;
        for (const { r } of rows) { if (t === 'kv' && SKIP_KV.has(r.key)) continue; await write({ t, r }); counts[t]++; }
      }
      await c.query(`CLOSE rows_${t}`);
    }
    await write({ end: true, counts });
    await c.query('COMMIT');
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    zip.destroy();
    await rm(dir, { recursive: true, force: true });
    throw err;
  } finally { c.release(); }
  zip.end();
  await once(out, 'close');
  return { path, name: path.split('/').pop(), size: (await stat(path)).size, counts, cleanUp: () => rm(dir, { recursive: true, force: true }) };
}

/** Unpacks a copy that still is packed. Safari on a Mac unpacks what it downloads, so the copy somebody kept can be plain text already. */
async function unpacked(stream) {
  const first = await new Promise((done, no) => { stream.once('error', no); stream.once('end', () => done(null)); stream.once('readable', () => done(stream.read())); });
  if (!first) return Readable.from([]);
  stream.unshift(first); if (first[0] !== 0x1f || first[1] !== 0x8b) return stream;
  const zip = createGunzip(); stream.on('error', (err) => zip.destroy(err)); return stream.pipe(zip);
}
/** The rows of a copy, one by one, so a big one never sits in memory. A copy that is damaged or breaks off is an error. `head` hears when it was made. */
export async function* rowsOf(stream, { head } = {}) {
  const no = (message) => Object.assign(new Error(message), { status: 400 });
  let checked = false; let ended = false;
  try {
    for await (const line of createInterface({ input: await unpacked(stream), crlfDelay: Infinity })) {
      if (!line) continue;
      const o = JSON.parse(line);
      if (!checked) { if (!o.total_recall_backup) throw no('This is not a Total Recall backup.'); checked = true; head?.(o); continue; }
      if (o.end) { ended = true; continue; }
      yield o;
    }
  } catch (err) { throw ['Z_DATA_ERROR', 'Z_BUF_ERROR'].includes(err.code) || err instanceof SyntaxError ? no('This backup is damaged or cut off, so nothing was loaded.') : err; }
  if (!ended) throw no('This backup is cut off, so nothing was loaded. Use another copy.');
}

/** What a row may point at. When that is gone, the row still comes in, only without the link. */
const LINKS = { conversations: { project_id: 'projects' }, tasks: { project_id: 'projects' }, shelf: { project_id: 'projects', conversation_id: 'conversations', file_id: 'files' }, shares: { file_id: 'files' } };

/** Puts one row of a copy into a table, under this owner. What is already here is left alone. */
export async function putRow(c, cols, { t, r }, userId) {
  const def = cols[t]?.filter((x) => r[x.column_name] !== undefined && !(t === 'agent_file_versions' && x.column_name === 'id'));
  if (!def?.length) return 0;
  const row = { ...r };
  if ('user_id' in row) row.user_id = userId;
  for (const [col, table] of Object.entries(LINKS[t] || {})) if (row[col] && !(await c.query(`SELECT 1 FROM ${table} WHERE id = $1 AND user_id = $2`, [row[col], userId])).rowCount) row[col] = null;
  // Code from a copy never starts by itself: you said OK to it in another app, or somebody put it in the copy.
  if (t === 'app_versions') { row.state = 'undone'; row.note = 'Came along with a copy, so it doesn’t run by itself.'; }
  if (t === 'shares') { if (!row.file_id) return 0; row.off_at ||= new Date().toISOString(); } // nothing in a copy opens to others by itself. You turn it on again
  if (t === 'shelf' && !row.file_id && !row.url) return 0; // its file is gone, so there is nothing to open
  const names = def.map((x) => `"${x.column_name}"`);
  const picks = def.map((x) => (x.data_type === 'bytea' ? `decode($1::jsonb->>'${x.column_name}', 'base64')` : `r."${x.column_name}"`));
  const from = def.some((x) => x.data_type === 'bytea') ? `jsonb_populate_record(NULL::${t}, $1::jsonb - 'data') r` : `jsonb_populate_record(NULL::${t}, $1::jsonb) r`;
  const res = await c.query(`INSERT INTO ${t} (${names.join(', ')}) SELECT ${picks.join(', ')} FROM ${from}${t === 'agent_file_versions' ? ' WHERE NOT EXISTS (SELECT 1 FROM agent_file_versions v WHERE v.user_id = r.user_id AND v.file = r.file AND v.created_at = r.created_at)' : ''} ON CONFLICT DO NOTHING`, [JSON.stringify(row)]);
  return res.rowCount;
}

/** Loads a backup into this app. Things that are already here are left alone, so running it twice is safe.
 *  `taken(table, row)` says what the owner removed since that copy was made. That stays out, and comes back as a list to tick (server/bringback.js).
 *  Sam's practice files that were taken out here stay out too. They come back with one press, never with a copy. */
export async function restoreApp(userId, stream, taken = () => null) {
  const { at: samLeft } = await one(`SELECT max(created_at) AS at FROM audit_log WHERE user_id = $1 AND action = 'practice.out'`, [userId]); const sams = new Set();
  const c = await pool.connect();
  const added = {}; const removed = []; const chats = new Set(); const messages = new Set();
  try {
    const cols = await columns(c);
    await c.query('BEGIN');
    for await (const { t, r } of rowsOf(stream)) {
      const gone = taken(t, r);
      if (gone) { if (!removed.some((x) => x.type === gone.type && x.id === gone.id)) removed.push(gone); if (t === 'conversations') chats.add(r.id); continue; }
      if (t === 'messages' && chats.has(r.conversation_id)) { messages.add(r.id); continue; } // the words of a chat that stays out
      if (t === 'approvals' && messages.has(r.message_id)) continue;
      if (t === 'imports' && r.practice > 0 && samLeft > new Date(r.created_at)) { sams.add(r.id); continue; }
      if (t === 'sources' && sams.has(r.import_id)) continue;
      added[t] = (added[t] || 0) + await putRow(c, cols, { t, r }, userId);
    }
    await c.query('COMMIT');
  } catch (err) { await c.query('ROLLBACK').catch(() => {}); throw err; } finally { c.release(); }
  await rebuildSearch(userId);
  return { added, removed };
}

/** Makes every saved item findable again. Used after a restore. */
export async function rebuildSearch(userId) {
  const zone = await zoneOf(userId);
  for (;;) {
    const rows = await many(`SELECT id, kind, title, project, occurred_at, body FROM sources s WHERE user_id = $1 AND deleted_at IS NULL AND body <> '' AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.source_id = s.id) LIMIT 100`, [userId]);
    if (!rows.length) return;
    for (const s of rows) await cutUp({ q }, userId, s, zone);
  }
}

const log = (userId, kind, ok, size, detail) => q('INSERT INTO backups (user_id, kind, ok, size, detail) VALUES ($1, $2, $3, $4, $5)', [userId, kind, ok, size, String(detail || '').slice(0, 300)]);

async function appToAgent(userId) {
  const f = await exportApp(userId);
  try {
    await writeAgentStream(`${FOLDER}/${f.name}`, createReadStream(f.path), f.size);
    const old = (await listAgentFiles(FOLDER)).filter((x) => /^total-recall-.*\.ndjson\.gz$/.test(x.name)).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(KEEP);
    for (const o of old) await removeAgentFile(`${FOLDER}/${o.name}`);
    await log(userId, 'app', true, f.size, `${f.counts.conversations} chats, ${f.counts.sources} saved items, ${f.counts.people} people`);
  } finally { await f.cleanUp(); }
}

async function agentToApp(userId) {
  const started = await startAgentBackup();
  if (!started?.archive) throw new Error('Your agent did not start its backup.');
  for (let i = 0; i < 150; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = await actionStatus('backup').catch(() => null);
    if (s && !s.running) { if (s.exit_code) throw new Error('Your agent’s backup failed.'); break; }
  }
  const res = await downloadBackup(started.archive);
  if (!res.ok) throw new Error('Your agent’s backup could not be read.');
  const data = Buffer.from(await res.arrayBuffer());
  await removeAgentFile(started.archive);
  if (data.length > 200 * 1024 * 1024) throw new Error(`Your agent’s files are ${Math.round(data.length / 1e6)} MB, too big to copy into the app.`);
  // Three copies, or only the newest when the disk is getting full. A backup must never be what fills it.
  const room = await databaseRoom({ fresh: true }).catch(() => null); const tight = Boolean(room) && tightness(room) !== 'ok';
  const keep = (n) => q('DELETE FROM backup_files WHERE user_id = $1 AND id NOT IN (SELECT id FROM backup_files WHERE user_id = $1 ORDER BY id DESC LIMIT $2)', [userId, n]);
  if (tight) await keep(1);
  if (room && room.total - room.used < data.length * 1.5) throw new Error('Your agent was not copied into the app, because your library’s disk is almost full. Make it bigger on Railway: click Database, then its disk (volume).');
  await q('INSERT INTO backup_files (user_id, name, data) VALUES ($1, $2, $3)', [userId, `my-agent-${stamp()}.zip`, data]);
  await keep(tight ? 1 : 3);
  await log(userId, 'agent', true, data.length, 'settings, memory, skills and jobs');
}

let running = null;
/** Both directions. One failing never stops the other, and every failure is written down. */
export function runBackup(userId) {
  running ||= (async () => {
    const out = {};
    for (const [kind, work] of [['app', appToAgent], ['agent', agentToApp]]) {
      try { if (!adminConfigured()) throw new Error('The app cannot reach your agent’s disk.'); await work(userId); out[kind] = 'ok'; } catch (err) { out[kind] = err.message; await log(userId, kind, false, 0, err.message).catch(() => {}); }
    }
    return out;
  })().finally(() => { running = null; });
  return running;
}

export async function backupStatus(userId) {
  const rows = await many(`SELECT DISTINCT ON (kind) kind, ok, size, detail, created_at FROM backups WHERE user_id = $1 ORDER BY kind, id DESC`, [userId]);
  const good = await one(`SELECT max(created_at) FILTER (WHERE kind = 'app') AS app, max(created_at) FILTER (WHERE kind = 'agent') AS agent FROM backups WHERE user_id = $1 AND ok`, [userId]);
  // The two nightly copies live in the same Railway project. Only what you downloaded survives that project.
  const mine = await one(`SELECT max(created_at) FILTER (WHERE target = 'app') AS app, max(created_at) FILTER (WHERE target = 'agent') AS agent FROM audit_log WHERE user_id = $1 AND action = 'backup.download'`, [userId]);
  return { last: rows, lastGoodApp: good.app, lastGoodAgent: good.agent, running: Boolean(running), mine };
}
export const latestAgentBackup = (userId) => one('SELECT name, data FROM backup_files WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [userId]);
