import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set. See docs/ENV.md.');
  process.exit(1);
}

// Railway's private address needs no TLS. Public addresses do.
const needsTls = !/localhost|127\.0\.0\.1|\.railway\.internal|@(postgres|db|pg)[:/]/i.test(url) && process.env.DATABASE_SSL !== 'off';
// The app keeps its tables in its own Postgres schema, so it can share a database without name clashes.
export const SCHEMA = (process.env.DATABASE_SCHEMA || 'tr_app').replace(/[^a-z0-9_]/gi, '') || 'tr_app';
export const pool = new pg.Pool({
  connectionString: url,
  ssl: needsTls ? { rejectUnauthorized: false } : undefined,
  max: 10,
  options: `-c search_path=${SCHEMA},public`,
});
pool.on('error', (err) => console.error('[db] idle connection dropped:', err.message));

export const q = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;
export const many = async (text, params) => (await pool.query(text, params)).rows;

/** Runs several statements as one: all of them happen, or none do. */
export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn({ q: (t, p) => c.query(t, p), one: async (t, p) => (await c.query(t, p)).rows[0] || null });
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { c.release(); }
}

export const db = { vector: false, iterative: false };
const sqlFile = (name) => readFile(fileURLToPath(new URL(name, import.meta.url)), 'utf8');

async function waitForDatabase() {
  for (let i = 0; ; i++) {
    try { return await pool.query('SELECT 1'); } catch (err) {
      // On the very first deploy the database can take a minute to start.
      if (i >= 40) throw err;
      if (i % 5 === 0) console.log(`[db] waiting for the database (${err.code || err.message})`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

export async function migrate() {
  await waitForDatabase();
  const c = await pool.connect();
  try {
    // One copy at a time, even if two versions of the app start together during a deploy.
    await c.query('SELECT pg_advisory_lock(727001)');
    await c.query(`CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`);
    await c.query(`SET search_path TO "${SCHEMA}", public`);
    await c.query(await sqlFile('./schema.sql'));
    try {
      await c.query('CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public');
      db.vector = true;
      const v = (await c.query(`SELECT extversion AS v FROM pg_extension WHERE extname = 'vector'`)).rows[0].v.split('.').map(Number);
      db.iterative = v[0] > 0 || v[1] >= 8; // newer versions keep looking when a filter removes results
    } catch (err) {
      console.warn('[db] no pgvector here, so search runs on words alone:', err.message);
    }
    await c.query((await sqlFile('./schema-library.sql')).replaceAll('__VECTOR__', db.vector ? 'vector(384)' : 'text'));
    if (db.vector) await c.query('CREATE INDEX IF NOT EXISTS chunks_meaning ON chunks USING hnsw (embedding vector_cosine_ops)');
  } finally {
    await c.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    c.release();
  }
}

export async function audit(userId, action, target = '') {
  await q('INSERT INTO audit_log (user_id, action, target) VALUES ($1, $2, $3)', [userId, action, String(target).slice(0, 300)]);
}

export async function getKv(userId, key) {
  return (await one('SELECT data FROM kv WHERE user_id = $1 AND key = $2', [userId, key]))?.data ?? null;
}
export async function setKv(userId, key, data) {
  await q(`INSERT INTO kv (user_id, key, data) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [userId, key, JSON.stringify(data)]);
}
