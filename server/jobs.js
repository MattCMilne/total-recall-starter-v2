// Quiet work the app does by itself: preparing search, saving phone chats, nightly backups, cleaning up,
// and making sure your agent and your library found each other.
import { q, many, getKv, setKv } from './db.js';
import { owner } from './auth.js';
import { getSettings, chosenZone } from './settings.js';
import { embedBacklog } from './library/embed.js';
import { indexConversation } from './library/chats.js';
import { syncPhoneChats } from './sync.js';
import { runBackup } from './backup.js';
import { pruneFiles } from './files.js';
import { pruneShares } from './share.js';
import { pruneOks } from './oks.js';
import { pruneAside } from './aside.js';
import { adminConfigured, agentStatus, restartAndWait, agentZone, setAgentZone } from './agent-admin.js';
import { quietly } from './waking.js';
import { forgetState } from './state.js';
import { auditRunning } from './audit/index.js';
import { publish } from './live.js';
import { memoryDoor, toolsMark } from './mcp.js';

const timers = [];
const every = (ms, name, fn, first = ms) => {
  let busy = false;
  const go = async () => { if (busy) return; busy = true; try { await fn(); } catch (err) { console.error(`[jobs] ${name}:`, err.message); } finally { busy = false; } };
  timers.push(setTimeout(() => { go(); timers.push(setInterval(go, ms)); }, first));
};
const nowIn = (timeZone) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date()).map((p) => [p.type, p.value]));

/** Once a night, at three in the morning where you live. A night that was missed is made up for later the same day. */
async function nightly() {
  const me = await owner();
  if (!me || !adminConfigured()) return;
  const t = nowIn((await getSettings(me.id)).brand.timeZone);
  const today = `${t.year}-${t.month}-${t.day}`;
  const last = await getKv(me.id, 'nightly');
  if (Number(t.hour) % 24 < 3 || last?.day === today) return;
  await setKv(me.id, 'nightly', { day: today });
  await runBackup(me.id);
  await tidy();
}
/** What has had its time goes for good: old sign-ins, old log lines, and what you removed more than nine days ago. */
export async function tidy() {
  await pruneShares();
  await pruneFiles();
  await q(`DELETE FROM sessions WHERE expires_at < now()`);
  await q(`DELETE FROM webhook_events WHERE received_at < now() - interval '60 days'`);
  await q(`DELETE FROM backups WHERE created_at < now() - interval '90 days'`);
  await pruneOks();
  await pruneAside();
  await q(`DELETE FROM access_tokens WHERE (expires_at < now() - interval '30 days') OR (revoked_at < now() - interval '30 days')`);
}

/**
 * Hermes looks for your library when it starts. If the app was not up yet, it gives up after a few tries.
 * It also remembers the old list of tools after the app is updated. Both are fixed by one restart,
 * which this does by itself when your agent is not in the middle of something.
 */
/** Restarts your agent without anybody noticing. Whatever needs it in the meantime waits (waking.js). */
async function restartQuietly(userId) { try { await quietly(() => restartAndWait()); } finally { forgetState(); publish(userId, { type: 'setup' }); } }

const bootedAt = Date.now();
let nudges = 0;
let nudgedAt = 0;
async function reconnect() {
  if (!adminConfigured() || nudges >= 3 || Date.now() - nudgedAt < 180_000) return;
  const me = await owner();
  const s = me && await agentStatus().catch(() => null);
  if (!s?.running || s.state !== 'running') return;
  const known = await getKv(me.id, 'agent_tools');
  const boot = s.memory?.boot_id || null;
  const current = known?.mark === toolsMark();
  if (current && memoryDoor().ok && known.boot !== boot) await setKv(me.id, 'agent_tools', { ...known, boot });
  if (current && (memoryDoor().ok || known.boot === boot)) return; // all is well
  if (s.busy || auditRunning() || (!memoryDoor().ok && Date.now() - bootedAt < 45_000)) return;
  nudges++;
  nudgedAt = Date.now();
  console.log('[jobs] restarting your agent once so it picks up the library');
  await restartQuietly(me.id);
}

/**
 * Your agent's clock shows your time. A new server keeps London time, so from eight in the evening in New York
 * your agent thought it was tomorrow already. Told once, and restarted once, when it is not in the middle of something.
 */
let clock = null;
export async function agentClock() {
  const me = await owner();
  const zone = me && adminConfigured() ? await chosenZone(me.id) : null;
  const s = zone && await agentStatus().catch(() => null);
  if (!s?.running || s.state !== 'running') return;
  const now = `${zone} ${s.memory?.boot_id || ''}`; // a new start can be a new disk, so then it looks again
  if (clock === now || s.busy || auditRunning()) return; // in the middle of something: the next minute will do
  if ((await agentZone()) !== zone) { await setAgentZone(zone); await restartQuietly(me.id); } else clock = now;
}

async function catchUpChats() {
  const me = await owner();
  if (!me) return;
  const rows = await many(`SELECT id FROM conversations WHERE user_id = $1 AND (indexed_at IS NULL OR indexed_at < updated_at - interval '2 minutes') AND updated_at < now() - interval '2 minutes' ORDER BY updated_at DESC LIMIT 300`, [me.id]);
  for (const r of rows) await indexConversation(me.id, r.id).catch((err) => console.error('[jobs] chat', r.id, err.message)); // one bad chat never holds up the rest
}

export function startJobs() {
  every(60_000, 'search', embedBacklog, 5_000);
  every(3 * 60_000, 'phone chats', async () => { const me = await owner(); if (me) await syncPhoneChats(me.id); }, 45_000);
  every(5 * 60_000, 'app chats', catchUpChats, 90_000);
  every(15 * 60_000, 'nightly', nightly, 120_000);
  every(60_000, 'agent connection', reconnect, 60_000);
  every(60_000, 'agent clock', agentClock, 30_000);
}
export function stopJobs() { for (const t of timers) { clearTimeout(t); clearInterval(t); } }
