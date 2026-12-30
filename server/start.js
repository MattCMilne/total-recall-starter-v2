// Starts your app: your own version when there is one, and otherwise the app as it came.
// A version of your own that doesn't start, or falls over in its first minutes, is taken out by itself, so a mistake never locks you out.
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build, liveVersion, stepBack } from './versions.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AGAIN = 75; // the app stopped on purpose, to come back in another version
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let child = null; let closing = false;
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { closing = true; if (child) child.kill(s); else process.exit(0); });

async function pick() {
  for (let i = 0; ; i++) {
    try { return await liveVersion(); } catch (err) {
      if (['42P01', '3F000'].includes(err.code)) return null; // the very first start: there are no tables yet
      if (i >= 30) { console.error('[start] no answer from the database, starting the app as it came:', err.message); return null; }
      await nap(2000);
    }
  }
}
function run(dir, v) {
  child = spawn(process.execPath, ['server/index.js'], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, STARTED_BY: 'start', APP_ROOT: ROOT, APP_VERSION: v ? String(v.number) : '' } });
  return new Promise((gone) => { child.once('exit', (code) => gone({ code })); child.once('error', () => gone({ code: 1 })); });
}
async function answers(state, ms) {
  for (const end = Date.now() + ms; !state.gone && Date.now() < end; await nap(300)) {
    try { if ((await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/healthz`, { signal: AbortSignal.timeout(5000) })).ok) return true; } catch { /* still starting */ }
  }
  return false;
}
const out = async (v, state, note) => { console.error(`[start] version ${v.number} is taken out: ${note}`); await stepBack(v, state, note); };

for (;;) {
  const v = await pick(); let dir = ROOT;
  if (v) try { dir = await build(v, ROOT); } catch (err) { await out(v, err.outdated ? 'outdated' : 'failed', err.message); continue; }
  if (closing) process.exit(0);
  const began = Date.now(); const state = { gone: false }; const gone = run(dir, v).then((x) => { state.gone = true; return x; });
  if (v && !(await answers(state, 120_000)) && !closing) { if (!state.gone) child.kill('SIGKILL'); await gone; child = null; await out(v, 'failed', 'It did not start.'); continue; }
  const { code } = await gone; child = null;
  if (closing) process.exit(0);
  if (v) await rm(dir, { recursive: true, force: true }).catch(() => {});
  if (code === AGAIN) continue;
  if (v && Date.now() - began < 5 * 60_000) { await out(v, 'failed', 'It stopped by itself within five minutes.'); continue; }
  process.exit(code ?? 1);
}
