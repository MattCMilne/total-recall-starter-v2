// One look at your agent, shared by Setup, the system check, Home and your builder AI.
// Kept for a few seconds, so opening three screens does not ask the agent three times.
import { hermesStatus } from './hermes.js';
import { adminConfigured, agentStatus, modelInfo } from './agent-admin.js';
import { jobs, phoneChannel } from './schedule.js';
import { waking } from './waking.js';

let kept = null;
let good = null; // the last time it was all there. That is what counts while the app restarts it by itself.
let asking = null;
export const forgetState = () => { kept = null; };

export async function agentState({ fresh = false } = {}) {
  if (waking() && good) return good;
  if (!fresh && kept && Date.now() - kept.at < 8000) return kept;
  asking ||= look().finally(() => { asking = null; });
  return asking;
}

async function look() {
  // A sleepy agent may never hold up a page: after nine seconds we say what we know.
  const safe = (p) => Promise.race([p, new Promise((r) => { setTimeout(() => r({ problem: 'Your agent is slow to answer right now. It may be starting.' }), 9000).unref(); })]).catch((err) => ({ problem: err.message }));
  const api = await hermesStatus();
  if (!adminConfigured()) return (kept = { at: Date.now(), api, admin: false, status: null, model: null, phone: null, jobs: [] });
  const [status, model, phone, list] = await Promise.all([safe(agentStatus()), safe(modelInfo()), safe(phoneChannel()), safe(jobs())]);
  kept = {
    at: Date.now(), api, admin: !status.problem, adminProblem: status.problem || null,
    status: status.problem ? null : status,
    model: model.problem ? null : model,
    phone: phone?.problem ? null : phone,
    jobs: Array.isArray(list) ? list : [],
  };
  if (api.state === 'connected' && !status.problem && !model.problem) good = kept;
  return kept;
}
