// The search model rests when it is quiet. It has to come back afterwards, every time.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startApp, opts, sleep } from './kit.js';

const read = (f) => readFileSync(new URL(`../server/library/${f}`, import.meta.url), 'utf8');
const model = existsSync(fileURLToPath(new URL('../models/arctic-embed-s/onnx/model_quantized.onnx', import.meta.url)));
const open = []; after(async () => { for (const t of open) await t.stop(); });

test('the model runs in a process of its own: on Linux a thread could load it only once', () => {
  for (const f of ['embed.js', 'embed-worker.js']) assert.doesNotMatch(read(f), /worker_threads/, f);
});

test('the model stops, and the memory audit gets it going again', { ...opts, skip: opts.skip || (!model && 'the search model is not here: npm run model') }, async () => {
  const t = await startApp({ admin: true, env: { EMBEDDINGS: 'local' } }); open.push(t); await t.api.login();
  const running = () => execFileSync('ps', ['-axo', 'pid=,ppid=,command=']).toString().split('\n').map((l) => l.trim().split(/\s+/)).filter((x) => x[1] === String(t.pid) && x.join(' ').includes('embed-worker.js')).map((x) => Number(x[0]));
  for (let i = 0; i < 2; i++) {
    const a = await t.audit('memory'); assert.equal(a.of('on').state, 'ok', JSON.stringify(a.tests)); assert.equal(a.of('meaning').state, 'ok', JSON.stringify(a.tests));
    const mine = running(); assert.equal(mine.length, 1, 'one model, not two'); process.kill(mine[0], 'SIGKILL'); await sleep(500); assert.equal(running().length, 0);
  }
});
