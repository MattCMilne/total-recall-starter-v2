// Finding things while a big import is still getting ready. Real Postgres; a stand-in gives the meaning, so no model is needed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { opts, DB } from './kit.js';

const schema = `search_${process.pid}_${Date.now().toString(36)}`;
Object.assign(process.env, { DATABASE_URL: DB || 'postgres://localhost/unused', DATABASE_SSL: process.env.TEST_DATABASE_SSL || 'off', DATABASE_SCHEMA: schema, DATABASE_DISK_GB: '100', EMBEDDINGS: 'openai', OPENAI_API_KEY: 'stand-in' });
// Two texts that share most of their words are close to each other, the way a real model sees look-alikes.
const vector = (text) => { const v = new Array(384).fill(0); for (const w of text.toLowerCase().match(/[a-z]{3,}/g) || []) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 383, 7)] += 1; return v; };
globalThis.fetch = async (url, { body }) => ({ ok: true, json: async () => ({ data: JSON.parse(body).input.map((text) => ({ embedding: vector(text) })) }) });
const { q, one, pool, migrate, db } = await import('../server/db.js'); const { saveSources } = await import('../server/library/store.js');
const { embedBacklog } = await import('../server/library/embed.js'); const { searchLibrary } = await import('../server/library/search.js');
after(async () => { if (DB) await q(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {}); await pool.end(); });

test('what came in a minute ago is found, also while the rest is still being prepared', opts, async (t) => {
  await migrate(); if (!db.vector) return t.skip('this Postgres has no pgvector');
  const { id } = await one(`INSERT INTO users (email, name, password_hash) VALUES ('sam@example.com', 'Sam', 'x') RETURNING id`);
  const say = (name) => `Me: Check the cedar price list for ${name} before Friday and tell me what is missing in it.`;
  const chats = (names) => names.map((name) => ({ externalId: name, kind: 'chatgpt', title: `About ${name}`, body: say(name), occurredAt: '2026-01-05T10:00:00Z' }));
  await saveSources(id, chats(['Tom', 'Maria', 'Kevin', 'Aisha', 'Bob', 'Lena', 'Chris', 'Dana', 'Omar', 'Julie'])); await embedBacklog(); // these are ready
  await saveSources(id, chats(['Walt', 'Rosa', 'Hank', 'Nora'])); // and these came in just now
  const found = (await searchLibrary(id, say('Walt').slice(4), { limit: 5 })).results.map((r) => r.title);
  assert.equal(found[0], 'About Walt', `the exact words come first, not a look-alike that happened to be ready: ${found.join(', ')}`);
  const left = await one(`SELECT count(*)::int AS n FROM chunks c JOIN sources s ON s.id = c.source_id WHERE s.external_id = 'Walt' AND c.embed_model IS NULL`);
  assert.equal(left.n, 0, 'what you looked for jumped the queue, so the next search is quick');
});
