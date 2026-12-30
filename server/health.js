// The system check. It looks at the real thing every time, and says in plain words what to do.
// Problems also show on Home, and your agent mentions them in the morning brief, so nothing breaks quietly.
import { versionTrouble } from './ownapp.js';
import { modelName } from './models.js';
import { one, getKv } from './db.js';
import { agentState } from './state.js';
import { getSoul, getRules, backupBrainUsed, whoMayText } from './agent-admin.js';
import { getSettings } from './settings.js';
import { LIMITS } from './plan.js';
import { libraryStats } from './library/search.js';
import { embedStatus } from './library/embed.js';
import { backupStatus } from './backup.js';
import { emailStatus } from './email.js';
import { memoryDoor } from './mcp.js';
import { appsTrouble } from './apps.js';
import { databaseRoom, roomWord } from './room.js';
import { undoStatus, undoWord } from './undo.js';

const hours = (d) => (d ? (Date.now() - new Date(d)) / 3600_000 : Infinity);
const ago = (d) => { const h = hours(d); return h < 1 ? 'less than an hour ago' : h < 36 ? `${Math.round(h)} hours ago` : `${Math.round(h / 24)} days ago`; };

export async function health(user, { fresh = false } = {}) {
  const [s, stats, search, backups, brain, mail, since, apps, room] = await Promise.all([
    agentState({ fresh }), libraryStats(user.id), embedStatus(), backupStatus(user.id), getKv(user.id, 'brain'), emailStatus(user.id),
    one('SELECT created_at FROM users WHERE id = $1', [user.id]), appsTrouble(user.id), databaseRoom({ fresh }).catch(() => null),
  ]);
  const young = hours(since?.created_at) < 48;
  const checks = [];
  const add = (key, title, state, detail, fix = null, go = null) => checks.push({ key, title, state, detail, fix, go });

  const online = s.api.state === 'connected';
  add('agent', 'Your agent is online', online ? 'ok' : 'bad', online ? `Hermes ${s.status?.version || ''}`.trim() : s.api.detail, online ? null : 'If you just deployed, wait two minutes. Still down? Open your project on Railway, click the agent, and press Restart.');
  if (online && !s.admin) add('settings', 'The app can change your agent’s settings', 'bad', s.adminProblem || 'HERMES_ADMIN_URL or HERMES_ADMIN_TOKEN is missing.', 'Both come with the one-click setup. If you deployed by hand, see docs/ENV.md.');
  if (online) {
    const door = memoryDoor();
    const known = door.ok ? null : await getKv(user.id, 'agent_tools');
    if (known?.boot && known.boot === s.status?.memory?.boot_id) Object.assign(door, { ok: true, detail: 'Connected.' });
    add('memory', 'Your agent can reach your library', door.ok ? 'ok' : door.waiting ? 'soon' : 'bad', door.detail, door.ok || door.waiting ? null : 'Press “Restart my agent” below. It reconnects when it starts.');
  }

  const m = s.model;
  if (!m?.model) add('brain', 'It has a brain', 'soon', 'No AI account connected yet.', 'Setup, step 2.', '/setup/brain');
  else if (brain?.model === m.model && brain.ok) add('brain', 'Its brain answers', 'ok', `${modelName(m.model, m.effort)}. Last test took ${(brain.ms / 1000).toFixed(1)} seconds.`);
  else if (brain?.model === m.model) add('brain', 'Its brain answers', 'bad', brain.error || 'The last test failed.', 'Setup, step 2: sign in again or switch accounts.', '/setup/brain');
  else add('brain', 'Its brain answers', 'warn', `${modelName(m.model, m.effort)} has not been tested.`, 'Setup, step 2: press Test.', '/setup/brain');
  if (m?.model) add('backup_brain', 'It has a backup brain', brain?.backup ? 'ok' : 'off', brain?.backup ? `${modelName(brain.backup.model)} takes over when the first one is out.` : 'Optional. Without one, your agent goes quiet when your AI account hits a limit.', brain?.backup ? null : 'Setup, step 2: add a second account.', brain?.backup ? null : '/setup/brain');

  if (online && s.admin) { const u = await undoStatus().catch(() => null); if (u) { const w = undoWord(u); add('undo', 'Lost files come back', w.state, w.detail, w.fix, w.state === 'warn' && !u.trouble ? '/chat' : null); } }

  if (s.phone) add('phone', 'It is on your phone', s.phone.state === 'connected' ? 'ok' : 'bad', s.phone.state === 'connected' ? `${s.phone.name} is connected.` : s.phone.error || `${s.phone.name} is not connected right now.`, s.phone.state === 'connected' ? null : 'Press “Restart my agent” below. If it stays red, connect it again in Setup, step 5.', s.phone.state === 'connected' ? null : '/setup/phone');
  const who = s.phone && s.admin ? await whoMayText(s.phone.id).catch(() => null) : null;
  if (who?.anyone || who?.people.length > 1) add('phone_who', 'Only you can text it', who.anyone ? 'bad' : 'warn', who.anyone ? 'Anyone who finds it can talk to it.' : `${who.people.length} people can text it.`, `${who.anyone ? 'Connect' : 'Fine if you let them in. If not, connect'} your phone again in Setup, step 5. That closes the door to everyone but you.`, '/setup/phone');

  const failing = s.jobs.filter((j) => j.on && (/error|fail/i.test(j.lastStatus || '') || j.lastError));
  const onJobs = s.jobs.filter((j) => j.on);
  if (failing.length) add('jobs', 'Its jobs are running', 'bad', failing.map((j) => `${j.name}: ${String(j.lastError || 'failed').slice(0, 160)}`).join(' '), 'Ask your agent: “Why did this job fail, and what do you need from me?”', '/chat');
  else if (onJobs.length) add('jobs', 'Its jobs are running', 'ok', `${onJobs.length} on the schedule.`);

  const sam = await one(`SELECT min(created_at) AS since FROM imports WHERE user_id = $1 AND practice > 0`, [user.id]);
  if (hours(sam?.since) > 24 && sam?.since) add('practice', 'Only your own things are in your library', 'warn', `Sam’s practice files are still in there. You put them in ${ago(sam.since)}.`, 'Open Library and press “Take it all out”.', '/library');
  const own = await versionTrouble(user.id);
  if (own) add('version', 'Your own version of the app runs', 'warn', `Version ${own.number}, “${own.title}”, was taken out by itself. ${own.note}`, own.state === 'outdated' ? 'Ask your agent: “An update took out my last change to the app. Make it again.”' : 'Ask your agent: “My last change to the app didn’t work. Find out why and fix it.”', '/chat');
  if (room) { const w = roomWord(room); add('database', 'Your library has room', w.state, w.detail, w.fix); }
  const disk = s.status?.disk?.used_percent;
  if (typeof disk === 'number') add('disk', 'Your agent has room', disk >= 85 ? 'bad' : disk >= 70 ? 'warn' : 'ok', `Its own disk is ${Math.round(disk)}% full.`, disk >= 70 ? 'Ask your agent: “What is filling up your disk? Show me before you delete anything.” Or make the volume bigger on Railway.' : null);
  if (s.status?.memory && s.status.memory.pressure !== 'ok') add('ram', 'It has enough memory to work', 'warn', `Memory is tight (${s.status.memory.pressure}).`, 'On Railway, raise the agent’s memory limit.');

  if (s.admin && brain?.backup) {
    const used = await backupBrainUsed((await getSettings(user.id)).brand.timeZone).catch(() => []);
    if (used.length) add('brain_out', 'Its first brain does the thinking', 'warn', `In the last day ${modelName(brain.backup.model)} had to take over ${used.length === 1 ? 'once' : `${used.length} times`}, last at ${used.at(-1).slice(11, 16)}.`, 'Your main AI account was at its limit or did not answer. It comes back by itself. Every day? Choose another main model in Setup, step 2.', '/setup/brain');
  }

  if (s.admin) {
    const [soul, rules] = await Promise.all([getSoul().catch(() => ''), getRules().catch(() => '')]);
    const long = soul.length > LIMITS.soul || rules.length > LIMITS.rules;
    add('short', 'Its instructions are short', long ? 'warn' : 'ok', `Personality ${soul.length.toLocaleString('en-US')} characters, rules ${rules.length.toLocaleString('en-US')}. Under ${LIMITS.soul.toLocaleString('en-US')} each is healthy.`, long ? 'All of it is reread before every answer. Trim it in Setup, step 3.' : null, long ? '/setup/you' : null);
  }

  const quiet = stats.feeds.filter((f) => f.quiet);
  if (quiet.length) add('feeds', 'Nothing has gone quiet', 'warn', quiet.map((f) => `${f.title}: ${f.last_error || `last heard from ${ago(f.last_run_at)}`}`).join('. '), 'Ask your agent to look at it, or switch the feed off in Library.', '/library');
  else if (stats.feeds.length) add('feeds', 'Nothing has gone quiet', 'ok', `${stats.feeds.length} feed${stats.feeds.length === 1 ? '' : 's'} delivering.`);
  if (search.on && search.waiting > 200) add('search', 'Everything is searchable', 'soon', `Words: all of it. Meaning: ${(search.total - search.waiting).toLocaleString('en-US')} of ${search.total.toLocaleString('en-US')} pieces, the rest is being prepared.`);
  else if (search.total) add('search', 'Everything is searchable', search.on ? 'ok' : 'warn', search.on ? 'By words and by meaning.' : 'By words only.', search.on ? null : 'Open Library and run “Does your memory work?”. It tries again and says what to do.');

  const b = backups;
  const fine = hours(b.lastGoodApp) < 50 && hours(b.lastGoodAgent) < 50;
  if (fine) add('backup', 'Backups work', 'ok', `Your app was copied ${ago(b.lastGoodApp)}, your agent ${ago(b.lastGoodAgent)}.`);
  else if (young && !b.last.some((x) => !x.ok)) add('backup', 'Backups', 'soon', 'The first one runs tonight.', 'Or press “Back up now”.');
  else add('backup', 'Backups work', 'bad', b.last.filter((x) => !x.ok).map((x) => x.detail).join(' ') || 'There has been no backup for two days.', 'Press “Back up now” below. If it fails again, send the message to your builder AI.');

  if (fine && hours(since?.created_at) > 72) {
    const old = Math.max(hours(b.mine.app), hours(b.mine.agent));
    if (old < 35 * 24) add('own_copy', 'You have a copy of your own', 'ok', `Downloaded ${ago(hours(b.mine.app) > hours(b.mine.agent) ? b.mine.app : b.mine.agent)}.`);
    else add('own_copy', 'You have a copy of your own', 'warn', old === Infinity ? 'Both backups live in your Railway project. If that goes, they go with it.' : `The last one is from ${ago(hours(b.mine.app) > hours(b.mine.agent) ? b.mine.app : b.mine.agent)}.`, 'On System check, under Backups, download both copies and keep them on your own computer. Once a month is enough.');
  }

  if (apps?.problem) add('apps', 'Your apps answer', 'warn', apps.problem, 'Open Connections and connect your apps again.', '/connections');
  else if (apps?.broken.length) add('apps', 'Your apps answer', 'warn', `${apps.broken.join(' and ')} signed you out.`, 'Open Connections and sign in again.', '/connections');
  else if (apps?.ok.length) add('apps', 'Your apps answer', 'ok', `${apps.ok.join(', ')}.`);
  if (mail.on && mail.problem) add('email', 'Email works', 'warn', mail.problem, 'Open Connections and check the email part.', '/connections');
  return { checkedAt: new Date().toISOString(), checks, problems: checks.filter((c) => ['bad', 'warn'].includes(c.state)), ok: !checks.some((c) => c.state === 'bad') };
}
