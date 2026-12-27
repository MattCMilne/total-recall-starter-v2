// Talks to YOUR agent (Hermes) through its API server, from this server only.
// Contract: https://hermesagent.com/docs/user-guide/features/api-server
//   POST /v1/runs                       start a run, returns run_id
//   GET  /v1/runs/{id}/events           live events: message.delta, tool.started, approval.request, run.completed ...
//   GET  /v1/runs/{id}                  status you can poll (used after a restart or a dropped line)
//   POST /v1/runs/{id}/approval         {request_id, execution_generation, choice}. All three are required.
//   POST /v1/runs/{id}/clarify          {request_id, execution_generation, answer}. The same, for a yes-or-no question.
//   POST /v1/runs/{id}/stop
//   POST /v1/runs/{id}/resolve-unknown  frees a chat whose answer was lost in a crash
// The agent's key never leaves this server.

import { settled } from './waking.js';

const base = () => (process.env.HERMES_API_URL || '').replace(/\/+$/, '');
const key = () => process.env.HERMES_API_KEY || '';

export function hermesConfigured() {
  return Boolean(base() && key());
}

function headers(extra = {}) {
  const h = { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json', ...extra };
  // Only needed when your agent runs somewhere else, behind Cloudflare Access.
  if (process.env.HERMES_ACCESS_CLIENT_ID) {
    h['CF-Access-Client-Id'] = process.env.HERMES_ACCESS_CLIENT_ID;
    h['CF-Access-Client-Secret'] = process.env.HERMES_ACCESS_CLIENT_SECRET || '';
  }
  return h;
}

async function call(method, path, body, { timeoutMs = 15000, extraHeaders } = {}) {
  const res = await fetch(base() + path, {
    method,
    headers: headers(extraHeaders),
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, json, text };
}

/** Is the agent there, and does it speak everything this app needs? */
export async function hermesStatus() {
  if (!hermesConfigured()) return { state: 'not_connected', detail: 'HERMES_API_URL and HERMES_API_KEY are not set.' };
  try {
    const r = await call('GET', '/v1/capabilities', undefined, { timeoutMs: 6000 });
    if (r.status === 401 || r.status === 403) return { state: 'needs_attention', detail: 'Your agent refused the key. HERMES_API_KEY must match the agent’s API_SERVER_KEY.' };
    if (!r.ok) return { state: 'needs_attention', detail: `Your agent answered with an error (HTTP ${r.status}).` };
    const f = r.json?.features || {};
    if (!f.run_submission || !f.run_events_sse || !f.run_approval_response) {
      return { state: 'needs_attention', detail: 'This Hermes is too old for the app. Update it to version 1.0 or newer.' };
    }
    return { state: 'connected', detail: 'Online.', canRecover: Boolean(f.run_unknown_resolution) };
  } catch {
    return { state: 'offline', detail: 'Your agent could not be reached. If you just deployed, give it two minutes.' };
  }
}

export async function startRun({ input, sessionId, idempotencyKey, instructions }) {
  await settled(); // it is just getting your clock: half a minute, and then this goes out
  return call('POST', '/v1/runs', { input, session_id: sessionId, instructions }, {
    timeoutMs: 45000,
    // Every chat gets its own memory lane, so a new chat never drags the old ones along.
    extraHeaders: { 'X-Hermes-Session-Key': sessionId, 'Idempotency-Key': idempotencyKey },
  });
}

const run = (id) => `/v1/runs/${encodeURIComponent(id)}`;
export const getRun = (runId) => call('GET', run(runId), undefined, { timeoutMs: 8000 });
export const stopRun = (runId) => call('POST', `${run(runId)}/stop`, {});
export const answerApproval = (runId, choice, requestId, generation) =>
  call('POST', `${run(runId)}/approval`, { choice, request_id: requestId, execution_generation: generation });
/** A question with fixed answers, asked by one of the connected services in the middle of its work. */
export const answerQuestion = (runId, answer, requestId, generation) =>
  call('POST', `${run(runId)}/clarify`, { answer, request_id: requestId, execution_generation: generation });
export const resolveUnknown = (runId, admissionId, generation) =>
  call('POST', `${run(runId)}/resolve-unknown`, { admission_id: admissionId, execution_generation: generation });

/** The short name your agent already gave this chat. No extra key or model needed. */
export async function sessionTitle(sessionId) {
  try {
    const r = await call('GET', `/api/sessions/${encodeURIComponent(sessionId)}`, undefined, { timeoutMs: 6000 });
    return r.ok ? (r.json?.session?.title || r.json?.title || null) : null;
  } catch { return null; }
}

/**
 * Reads the run's live events and calls onEvent for each one.
 * Ends when the stream closes. Pass lastSeq to pick up after a dropped line.
 */
export async function streamRunEvents(runId, { lastSeq = -1, onEvent, signal }) {
  const res = await fetch(`${base()}${run(runId)}/events`, {
    headers: { ...headers(), Accept: 'text/event-stream', ...(lastSeq >= 0 ? { 'Last-Event-ID': String(lastSeq) } : {}) },
    signal,
  });
  if (!res.ok || !res.body) {
    const err = new Error(`events stream failed (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const frame = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (!data) continue; // keepalive
      let ev;
      try { ev = JSON.parse(data); } catch { continue; }
      if (typeof ev.seq === 'number' && ev.seq <= lastSeq) continue; // a replay of something already seen
      if (typeof ev.seq === 'number') lastSeq = ev.seq;
      await onEvent(ev);
    }
  }
  return lastSeq;
}

/** Asks one question outside any saved chat and waits for the answer. Used by setup and the voice test. */
export async function askOnce(input, { sessionId, instructions, timeoutMs = 180000 } = {}) {
  const id = sessionId || `tr-setup-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const t0 = Date.now();
  const started = await startRun({ input, sessionId: id, idempotencyKey: `once-${id}-${t0}`, instructions });
  if (!started.ok || !started.json?.run_id) throw new Error(`Your agent refused the request (HTTP ${started.status}).`);
  for (;;) {
    await new Promise((r) => setTimeout(r, 700));
    const r = await getRun(started.json.run_id).catch(() => null);
    const s = r?.json?.status;
    if (s === 'completed') return { answer: String(r.json.output || ''), ms: Date.now() - t0, sessionId: id, usage: r.json.usage || null };
    if (['failed', 'cancelled', 'interrupted', 'unknown'].includes(s)) throw new Error(String(r.json?.error || `The run ended as ${s}.`));
    if (Date.now() - t0 > timeoutMs) { await stopRun(started.json.run_id).catch(() => {}); throw new Error('No answer in time.'); }
  }
}
