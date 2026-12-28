// Does the memory audit tell a memory that works from one that only looks like it? With the real search model, the one students get.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startApp, opts } from './kit.js';

const model = existsSync(fileURLToPath(new URL('../models/arctic-embed-s/onnx/model_quantized.onnx', import.meta.url)));
const open = []; after(async () => { for (const t of open) await t.stop(); });
const start = async (o) => { const t = await startApp({ admin: true, ...o }); open.push(t); await t.api.login(); return t; };
const states = (a) => a.tests.map((x) => x.state).join(' ');
const passed = async (t) => (await t.api('GET', '/api/setup?fresh=1')).json.extra;

test('search by meaning is off: that is a fail and never a pass, here and in the step about your history', opts, async () => {
  const t = await start({ env: { EMBEDDINGS: 'off' } });
  const a = await t.audit('memory'); assert.equal(states(a), 'ok bad skip skip skip', JSON.stringify(a.tests)); assert.equal(a.ok, false); assert.match(a.of('on').fix, /EMBEDDINGS/); assert.deepEqual(await passed(t), []);
  await t.api('POST', '/api/library/note', { title: 'Porch', text: 'The rain pipes over the porch are leaking again.' }); const h = (await t.audit('history')).of('meaning'); assert.ok(['bad', 'skip'].includes(h.state), JSON.stringify(h));
});

test('it finds notes by meaning, the agent answers from one, and nothing stays behind', { ...opts, skip: opts.skip || (!model && 'the search model is not here: npm run model') }, async () => {
  const t = await start({ env: { EMBEDDINGS: 'local' } }); let how = 'well';
  t.think = async (q) => { if (how === 'guess') return 'Probably the landlord.'; const found = JSON.stringify(await t.tool('library_search', { query: q.split('?')[0] })); const body = /overnight\. ([a-z]+-\d+) brings/.exec(found)?.[1]; const title = /Audit note ([a-z]+-\d+)/.exec(found)?.[1]; return how === 'nosource' ? `That is ${body}.` : `That is ${body}. It is in “Audit note ${title}”.`; };
  await t.api('POST', '/api/library/note', { title: 'Mine', text: 'The spare key hangs behind the blue paint cans.' });
  const count = async () => (await t.sql('SELECT count(*)::int AS n FROM sources'))[0].n; const before = await count();
  const a = await t.audit('memory'); assert.equal(states(a), 'ok ok ok ok ok', JSON.stringify(a.tests)); assert.equal(a.ok, true); assert.deepEqual(await passed(t), ['memory']); assert.equal(await count(), before, 'its notes are gone, yours is there');
  how = 'guess'; const g = await t.audit('memory'); assert.equal(g.of('answers').state, 'bad'); assert.equal(g.ok, false);
  how = 'nosource'; const n = await t.audit('memory'); assert.equal(n.of('answers').state, 'bad', 'right, but from where?'); assert.deepEqual(await passed(t), []);
});
