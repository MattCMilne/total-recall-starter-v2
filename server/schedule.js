// Jobs your agent does on a schedule. Your agent, your builder AI and the app all use this one list.
import { listJobs, createJob, updateJob, deleteJob, triggerJob, platforms } from './agent-admin.js';
import { getSettings } from './settings.js';
import { readWhen, sayJob } from './when.js';

const PHONES = ['telegram', 'photon', 'whatsapp', 'signal', 'slack', 'discord', 'bluebubbles'];

/** Which phone door is open right now, best one first. */
export async function phoneChannel() {
  const list = await platforms().catch(() => []);
  const open = list.filter((p) => PHONES.includes(p.id) && p.enabled && p.configured).sort((a, b) => PHONES.indexOf(a.id) - PHONES.indexOf(b.id));
  const live = open.find((p) => p.state === 'connected') || open[0];
  return live ? { id: live.id, name: live.name, state: live.state, error: live.error_message, home: Boolean(live.home_channel) } : null;
}

const slim = (j) => ({ id: j.id, name: j.name, when: sayJob(j, j.timezone || undefined), once: j.schedule?.kind === 'once', done: j.state === 'completed', next: j.next_run_at, last: j.last_run_at, lastStatus: j.last_status, lastError: j.last_error || j.last_delivery_error || null, on: j.enabled !== false && j.state !== 'paused', deliver: j.deliver, prompt: j.prompt, skills: j.skills || [] });
export const jobs = async () => (await listJobs()).map(slim);

/** Adds a job, or changes the one with the same name. Nothing is ever scheduled twice.
 *  Read `when` and `next` in the answer: that is what was really saved. */
export async function saveJob(userId, { name, when, what, skill, on = true, to }) {
  const title = String(name || '').trim().slice(0, 80);
  if (!title) throw Object.assign(new Error('Give the job a name.'), { status: 400 });
  const same = (await listJobs()).filter((j) => (j.name || '').toLowerCase() === title.toLowerCase());
  // A reminder that already went off can't be moved. The same name is a new one.
  const over = same.filter((j) => j.state === 'completed'); const existing = same.filter((j) => j.state !== 'completed');
  const zone = (await getSettings(userId)).brand.timeZone;
  const plan = when === undefined && existing[0] ? null : readWhen(when, { zone });
  if (!existing[0] && !what) throw Object.assign(new Error('Say what the job should do.'), { status: 400 });
  const phone = to === 'app' ? null : await phoneChannel();
  const deliver = phone ? phone.id : 'local'; let id = existing[0]?.id;
  if (id) await updateJob(id, { deliver, enabled: on, ...(plan ? { schedule: plan.schedule, timezone: zone } : {}), ...(what ? { prompt: String(what).slice(0, 6000) } : {}), ...(skill ? { skills: [skill] } : {}) });
  else id = (await createJob({ name: title, schedule: plan.schedule, prompt: String(what).slice(0, 6000), deliver, skills: skill ? [skill] : undefined, timezone: zone })).id;
  for (const old of [...existing.slice(1), ...over]) await deleteJob(old.id).catch(() => {});
  const saved = (await listJobs()).find((j) => j.id === id);
  if (!saved) throw Object.assign(new Error('Your agent did not keep that job. Try once more, then look at System check.'), { status: 502 });
  return slim(saved);
}
export async function removeJob(name) {
  const found = (await listJobs()).filter((j) => j.id === name || (j.name || '').toLowerCase() === String(name || '').toLowerCase());
  for (const j of found) await deleteJob(j.id);
  return found.length;
}
export const runJobNow = (id) => triggerJob(id);
