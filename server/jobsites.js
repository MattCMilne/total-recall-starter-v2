// "This job may use this site." You say it once, and from then on that job can look something up there while you sleep, also with
// something of yours in the address: a key, or a list from your settings. It is for that one job and that one site.
// Your agent asks here before every such command (agent/plugins/ask-first/owner.py). It can ask. Only your own button says yes.
// Sending or changing something is never in it: that waits for you every time.
import { many, q, getKv, setKv, audit } from './db.js';
import { askOwner, fingerprint } from './oks.js';
import { jobs } from './schedule.js';
import { publish } from './live.js';

export const JOB_SITES = 'job:sites'; // no tool in a connected app can be called this
const KEY = 'job_sites';
const SITE = /^(?=.{3,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,30}$/;
const MOST = 40;
const AT_ONCE = 5; // so one odd job can't fill your screen with questions
const no = (note) => ({ ok: false, note });
const some = (sites) => (sites.length > 3 ? `${sites.slice(0, 3).join(', ')} and ${sites.length - 3} more` : sites.join(', ').replace(/, ([^,]*)$/, ' and $1'));
/** What you said no to, per job. That stays a no until you take it back under Connections. */
const refused = async (userId) => (await many(`SELECT input FROM app_requests WHERE user_id = $1 AND tool = $2 AND state = 'refused'`, [userId, JOB_SITES])).reduce((all, { input }) => ({ ...all, [input.job]: [...new Set([...(all[input.job] || []), ...input.sites])].sort() }), {});

/** Asked by your agent, in the middle of a job. */
export async function maySites(userId, { job, sites, command }, { link } = {}) {
  const list = [...new Set((Array.isArray(sites) ? sites : []).map((s) => String(s).toLowerCase()))].sort();
  if (!list.length || list.length > MOST || !list.every((s) => SITE.test(s))) return no('Write the whole address in the command itself, https://name/..., so the owner can allow that site for this job.');
  const all = (await getKv(userId, KEY)) || {};
  const open = list.filter((s) => !(Object.hasOwn(all, job) && Object.hasOwn(all[job].sites, s)));
  if (!open.length) return { ok: true };
  const mine = (await jobs()).find((j) => j.id === job);
  if (!mine) return no('This job is not on the schedule any more.');
  const saidNo = (await refused(userId))[job] || [];
  const never = open.filter((s) => saidNo.includes(s));
  if (never.length) return no(`The owner said this job may not use ${some(never)}. Do it without.`);
  const input = { job, sites: open };
  const [{ n }] = await many(`SELECT count(*)::int AS n FROM app_requests WHERE user_id = $1 AND tool = $2 AND state = 'waiting' AND expires_at > now() AND fingerprint <> $3`, [userId, JOB_SITES, fingerprint(JOB_SITES, input)]);
  if (n >= AT_ONCE) return no(`${n} questions about sites already wait for the owner. Go on without this one.`);
  // An older question that ended is told already, so this one is new.
  await q(`UPDATE app_requests SET told_at = now() WHERE user_id = $1 AND tool = $2 AND told_at IS NULL AND state NOT IN ('waiting', 'doing')`, [userId, JOB_SITES]);
  const row = await askOwner(userId, { tool: JOB_SITES, input, app: 'Your jobs', title: `May “${mine.name}” use ${some(open)}?`,
    summary: `May “${mine.name}” use ${some(open)} by itself?\n\n${open.length > 3 ? `All of them: ${open.join(', ')}\n\n` : ''}This job runs while you are away, so it can’t ask you at that moment. With your OK it may look things up there from now on, also with something of yours in the address, like a key. Sending or changing something still waits for you every time.\n\nWhat it wanted to run:\n${String(command || '').slice(0, 3000)}` });
  return no(`The owner can allow ${some(open)} for this job with one press${link ? `: ${link(row.id)}` : ', in the app'}. Go on without it now, and put that in your report in one line, with the link.`);
}

/** Your OK. The button calls this, and nothing else does. */
export async function allowSites(userId, { job, sites }) {
  const mine = (await jobs()).find((j) => j.id === job);
  if (!mine) return { done: false, error: 'That job is not on the schedule any more.' };
  const all = (await getKv(userId, KEY)) || {};
  await setKv(userId, KEY, { ...all, [job]: { name: mine.name, sites: { ...all[job]?.sites, ...Object.fromEntries(sites.map((s) => [s, new Date().toISOString()])) } } });
  return { done: true };
}

/** For Connections: what you said about which job. A job that is gone takes its sites with it. */
export async function jobSites(userId) {
  const [all, never, now] = await Promise.all([getKv(userId, KEY).then((x) => x || {}), refused(userId), jobs().catch(() => null)]);
  const gone = now ? Object.keys(all).filter((id) => !now.some((j) => j.id === id)) : [];
  if (gone.length) { for (const id of gone) delete all[id]; await setKv(userId, KEY, all); }
  return [...new Set([...Object.keys(all), ...Object.keys(never)])].map((id) => ({ id, name: now?.find((j) => j.id === id)?.name || all[id]?.name, may: Object.keys(all[id]?.sites || {}).sort(), not: never[id] || [] })).filter((j) => j.name);
}
/** Back to how it was before you said anything. The job asks again. */
export async function takeBack(userId, job) {
  const { [job]: was, ...rest } = (await getKv(userId, KEY)) || {};
  await setKv(userId, KEY, rest);
  await q(`UPDATE app_requests SET state = 'stopped', note = 'You took your no back.' WHERE user_id = $1 AND tool = $2 AND state = 'refused' AND input->>'job' = $3`, [userId, JOB_SITES, job]);
  await audit(userId, 'job.sites.back', `${was?.name || job}: ${Object.keys(was?.sites || {}).join(', ')}`.slice(0, 300));
  publish(userId, { type: 'home' });
}
