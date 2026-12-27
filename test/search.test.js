// Finding things while a big import is still getting ready. Real Postgres; a stand-in gives the meaning, so no model is needed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { opts, DB } from './kit.js';

const schema = `search_${process.pid}_${Date.now().toString(36)}`;
Object.assign(process.env, { DATABASE_URL: DB || 'postgres://localhost/unused', DATABASE_SSL: process.env.TEST_DATABASE_SSL || 'off', DATABASE_SCHEMA: schema, DATABASE_DISK_GB: '100', EMBEDDINGS: 'openai', OPENAI_API_KEY: 'stand-in' });
// Two texts that share most of their words are close to each other, the way a real model sees look-alikes. And it knows a few words that mean the same.
const SAME = { pipes: 'drainage', porch: 'roof', leak: 'problem', trouble: 'problem' };
const vector = (text) => { const v = new Array(384).fill(0); for (const w of text.toLowerCase().match(/[a-z]{3,}/g) || []) v[[...(SAME[w] || w)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 383, 7)] += 1; return v; };
let slow = 0; // how long the model takes to answer, in ms
globalThis.fetch = async (url, { body }) => { if (slow) await new Promise((r) => setTimeout(r, slow)); return { ok: true, json: async () => ({ data: JSON.parse(body).input.map((text) => ({ embedding: vector(text) })) }) }; };
const { q, one, pool, migrate, db } = await import('../server/db.js'); const { saveSources, saveNote } = await import('../server/library/store.js');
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

test('a note is found the moment it is saved, in words it does not have', opts, async (t) => {
  await migrate(); if (!db.vector) return t.skip('this Postgres has no pgvector'); await embedBacklog();
  const { id } = await one(`SELECT id FROM users LIMIT 1`); const ask = 'drainage problem roof';
  for (let i = 0; i < 5; i++) {
    const n = await saveNote(id, { title: `Note ${i}`, body: `Rain pipes, porch, leak. Number ${i}.` }); const r = await searchLibrary(id, ask, { limit: 3 });
    assert.equal(r.waking, undefined); assert.ok(r.results.slice(0, i + 1).some((x) => x.id === n.id), `look ${i + 1}: ${r.results.map((x) => x.title).join(', ')}`);
  }
});
test('while search is waking up it says so, and does not call it “nothing”', opts, async (t) => {
  if (!db.vector) return t.skip('this Postgres has no pgvector'); await embedBacklog();
  const { id } = await one(`SELECT id FROM users LIMIT 1`); slow = 700;
  const first = await searchLibrary(id, 'trouble with the drainage', { patience: 100 }); assert.equal(first.waking, true, 'it only looked at the words, and says that'); assert.ok(!first.results.some((x) => /^Note/.test(x.title)));
  const patient = await searchLibrary(id, 'trouble with the drainage', { patience: 5000 }); slow = 0; assert.equal(patient.waking, undefined, 'your agent waits for it'); assert.ok(patient.results.some((x) => /^Note/.test(x.title)));
});
