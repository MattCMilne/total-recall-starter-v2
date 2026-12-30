// Search by meaning, not only by exact words. It runs inside your own app with a small free model:
// no extra key, no bill, and your history never goes to another company for this.
// Want OpenAI's instead? Set EMBEDDINGS=openai and OPENAI_API_KEY. Set EMBEDDINGS=off for words only.
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { db, many, one, q } from '../db.js';
import { countWords } from './words.js';

const MODE = process.env.EMBEDDINGS === 'off' ? 'off' : process.env.EMBEDDINGS === 'openai' && process.env.OPENAI_API_KEY ? 'openai' : 'local';
export const MODEL = MODE === 'openai' ? 'openai:text-embedding-3-small:384' : 'local:arctic-embed-s';
const QUERY_HINT = 'Represent this sentence for searching relevant passages: ';
const modelDir = fileURLToPath(new URL('../../models/', import.meta.url));

let worker = null;
let starting = null;
let idle = null;
let seq = 0;
let broken = 0; let brokenAt = 0; // five failures in a row and it rests for ten minutes. Words still find things meanwhile, and System check says so.
const failed = (err) => { broken++; brokenAt = Date.now(); console.error('[library] search by meaning:', err.message); };
const waiting = new Map();

function startWorker() {
  if (worker) return Promise.resolve(worker);
  starting ||= new Promise((resolve, reject) => {
    const local = existsSync(`${modelDir}arctic-embed-s/onnx/model_quantized.onnx`);
    // A process of its own, not a thread. On Linux the model's engine loads only once per process, so after its first rest a thread never came back.
    const w = fork(fileURLToPath(new URL('./embed-worker.js', import.meta.url)), [JSON.stringify({ modelDir, cacheDir: '/tmp/models', model: local ? 'arctic-embed-s' : 'Snowflake/snowflake-arctic-embed-s', allowDownload: !local })], {
      execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      env: Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'NODE_ENV', 'NODE_EXTRA_CA_CERTS'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])), // no keys: it only reads text
    });
    w.once('message', () => { worker = w; starting = null; resolve(w); });
    w.on('message', (m) => { const p = waiting.get(m.id); if (!p) return; waiting.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m.vectors); });
    const dead = (err) => { worker = null; starting = null; for (const p of waiting.values()) p.reject(new Error('search model stopped')); waiting.clear(); reject(err instanceof Error ? err : new Error('search model stopped')); };
    w.once('error', dead);
    w.once('exit', dead);
  });
  return starting;
}

// Give the memory back after ten quiet minutes. It costs money while it sits there.
function restLater() {
  clearTimeout(idle);
  idle = setTimeout(() => { if (!waiting.size && worker) { worker.removeAllListeners('exit'); worker.kill(); worker = null; } }, 600_000);
  idle.unref?.();
}
/** Somebody opened the library, so a search is next. Waking the model up takes a few seconds, and this gets a head start. */
export const warmUp = () => { if (MODE === 'local' && meaningOn() && !worker) startWorker().then(restLater, () => {}); };

async function embed(texts) {
  if (MODE === 'openai') {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'text-embedding-3-small', dimensions: 384, input: texts }),
    });
    if (!res.ok) throw new Error(`OpenAI embeddings answered HTTP ${res.status}`);
    return (await res.json()).data.map((d) => d.embedding);
  }
  const w = await startWorker(); restLater();
  return new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); w.send({ id, texts }, (err) => { if (err && waiting.delete(id)) reject(err); }); });
}

export const meaningOn = () => MODE !== 'off' && db.vector && (broken < 5 || Date.now() - brokenAt > 600_000);

// Somebody who searches goes first. The backlog waits for them, and never the other way around.
let looking = 0; let looked = 0;
/** Never makes a search wait for a cold start or a busy model: then words alone still answer. */
async function soon(work, ms) {
  looking++;
  try { return await Promise.race([work, new Promise((r) => setTimeout(() => r(null), ms))]); } catch { return null; } finally { looking--; looked = Date.now(); }
}

export async function embedQuery(text, patience = 4000) {
  if (!meaningOn()) return null;
  return soon(embed([(MODE === 'local' ? QUERY_HINT : '') + text.slice(0, 1000)]).then((v) => { broken = 0; return v[0]; }, failed), patience);
}

/** The audit asks for another try right away, instead of waiting out the ten minutes. True when it answers. */
export async function wakeMeaning() {
  if (MODE === 'off' || !db.vector) return false;
  broken = 0;
  const ok = Boolean(await embedQuery('Is anybody there?', 30_000));
  if (ok) embedBacklog(); else { broken = 5; brokenAt = Date.now(); }
  return ok;
}

/** Gives these pieces their meaning, and keeps it. */
async function prepare(rows) {
  const vectors = await embed(rows.map((r) => r.content.slice(0, 2000)));
  await q(`UPDATE chunks c SET embedding = v.e::vector, embed_model = $3 FROM unnest($1::bigint[], $2::text[]) AS v(id, e) WHERE c.id = v.id`,
    [rows.map((r) => r.id), vectors.map((v) => `[${v.join(',')}]`), MODEL]);
  return vectors;
}
/** Somebody is looking while an import is still being prepared: what may be the answer jumps the queue. */
export const prepareFirst = (rows) => soon(prepare(rows), 3000);

let running = false;
/** Works through everything that is not searchable by meaning yet. Newest first. */
export async function embedBacklog() {
  if (running || !meaningOn()) return;
  running = true;
  let ready = 0;
  try {
    await q('UPDATE chunks SET embed_model = NULL, embedding = NULL WHERE embed_model IS NOT NULL AND embed_model <> $1', [MODEL]);
    for (;;) {
      while (looking || Date.now() - looked < 200) await new Promise((r) => setTimeout(r, 50));
      const rows = await many('SELECT id, content FROM chunks WHERE embed_model IS NULL ORDER BY id DESC LIMIT 8');
      if (!rows.length) break;
      await prepare(rows);
      broken = 0;
      ready += rows.length;
      await new Promise((r) => setTimeout(r, 5)); // let people use the app in between
    }
  } catch (err) { failed(err); } finally { running = false; if (ready > 100) await countWords(); }
}
export async function embedStatus() {
  if (!meaningOn()) return { on: false, off: MODE === 'off', waiting: 0, total: 0 };
  const r = await one('SELECT count(*)::int AS total, count(*) FILTER (WHERE embed_model IS NULL)::int AS waiting FROM chunks');
  return { on: true, ...r, model: MODEL };
}
