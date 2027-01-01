import { redact } from './library/redact.js';
import { nameChat } from './chat-names.js';
import { narration } from './steps.js';
// Chat with your agent. The browser talks to this server; this server talks to Hermes.
// Built so that these cannot happen:
//   - an answer thrown away because it took too long (it is kept, however long it takes)
//   - "connection error" because a phone locked (the answer is saved here, not in the phone)
//   - an OK button that does nothing (every approval is sent with the id and number Hermes needs)
//   - a chat that is stuck forever after a crash (lost answers are released, and you are told)
//   - every new chat dragging all the old ones along (each chat has its own lane)
import crypto from 'node:crypto';
import { one, many, q, getKv } from './db.js';
import { startRun, streamRunEvents, getRun, stopRun, answerApproval, answerQuestion, resolveUnknown, hermesConfigured } from './hermes.js';
import { buildInput, collectAgentFiles } from './files.js';
import { shelveFiles } from './shelf.js';
import { projectNote } from './projects.js';
import { publish } from './live.js';
import { plainReason } from './plain.js';
import { getSettings } from './settings.js';
import { indexConversation } from './library/chats.js';
import { chatOks, newsFor, told, withdraw } from './oks.js';

// Other doors (email) can ask to hear when an answer is finished or needs an OK.
const listeners = [];
export const onReply = (fn) => listeners.push(fn);
const tell = (event) => { for (const fn of listeners) Promise.resolve(fn(event)).catch((err) => console.error('[chat] after-answer step failed:', err.message)); };

const following = new Set();      // run ids this process is following
const drafts = new Map();         // message id -> the words written since the last step

const TOOL_WORDS = [
  [/^terminal$|execute_code|process_manage/, 'Running a command'],
  [/web_search|x_search/, 'Searching the web'],
  [/web_extract/, 'Reading a web page'],
  [/browser/, 'Using the browser'],
  [/read_file|search_files/, 'Reading files'],
  [/write_file|patch/, 'Writing a file'],
  [/vision|image_analy/, 'Looking at a picture'],
  [/image_gen/, 'Making a picture'],
  [/library_|total_recall.*(search|open)/, 'Checking your library'],
  [/person_|people/, 'Checking who this is'],
  [/task_/, 'Updating your list'],
  [/memory/, 'Checking its notes'],
  [/skill/, 'Opening its instructions'],
  [/delegate/, 'Working with a helper'],
  [/cron/, 'Checking the schedule'],
  [/send_message/, 'Sending a message'],
];
const LABELS = new Set([...TOOL_WORDS.map(([, words]) => words), 'Working']);
/** The last thing your agent said itself, not the name of a tool. */
export const lastSaid = (steps) => [...(steps || [])].reverse().find((s) => !LABELS.has(s)) || null;
export const toolWords = (tool) => (TOOL_WORDS.find(([re]) => re.test(String(tool || ''))) || [null, 'Working'])[1];

// This text never changes within a chat. If it did (a clock, for example), the model would have to
// reread everything from scratch on every message, which is slower and costs more.
function standingNote(settings) {
  return [
    `This chat is the owner's own app (${settings.brand.appName}). It shows Markdown, and it is often read on a phone.`,
    `Their time zone is ${settings.brand.timeZone}. Run \`date\` when the exact time matters.`,
    'You can change this app yourself: app_change for its colors, name, menu and simple pages, and your skill change-my-app for new features and fixes.',
    'To hand over a file, save it in /opt/data/outbox and put MEDIA:/opt/data/outbox/name.ext on its own line.',
    'Somebody else has to open it? share_link makes a link that works without signing in, after the owner’s OK. Your skill share-a-page says how.',
  ].join(' ');
}

export function firstMessageTitle(text) {
  const words = redact(text || '').text.replace(/\s+/g, ' ').trim().split(' ').slice(0, 7).join(' ');
  return (words.length > 48 ? words.slice(0, 48).trim() + '…' : words) || 'New chat';
}

export async function readChat(user, conversationId) {
  const conv = await one('SELECT id, title, starred, unread_message_id, project_id, (SELECT name FROM projects WHERE id = conversations.project_id) AS project_name, archived_at, created_at, updated_at FROM conversations WHERE id = $1 AND user_id = $2', [conversationId, user.id]);
  if (!conv) return null;
  const messages = await many(
    'SELECT id, role, content, status, error, progress, steps, attachments, created_at, finished_at FROM messages WHERE conversation_id = $1 ORDER BY created_at, role DESC', [conv.id]);
  for (const m of messages) if (drafts.has(m.id)) m.content = drafts.get(m.id);
  const approvals = await many(
    `SELECT a.id, a.message_id, a.summary, a.choices, a.decision, a.decided_at, a.deadline_at FROM approvals a
     JOIN messages m ON m.id = a.message_id WHERE m.conversation_id = $1 ORDER BY a.created_at`, [conv.id]);
  return { conversation: conv, messages, approvals, oks: await chatOks(conv.id) };
}

export async function sendMessage(user, conversationId, { text, requestId, fileIds = [], source = null, context = '' }) {
  const conv = await one('SELECT * FROM conversations WHERE id = $1 AND user_id = $2', [conversationId, user.id]);
  if (!conv) return { status: 404, body: { error: 'Chat not found.' } };
  if (conv.archived_at) return { status: 409, body: { error: 'Restore this chat before sending.' } };
  if (!hermesConfigured()) return { status: 503, body: { error: 'Your agent is not connected yet. Open Setup.' } };

  const reqId = /^[A-Za-z0-9_-]{8,80}$/.test(requestId || '') ? requestId : crypto.randomUUID();
  let built;
  const news = await newsFor(conv.id); // an OK you gave after your agent had stopped waiting for it
  try { built = await buildInput(user.id, text, fileIds, news.text); } catch (err) { return { status: err.status || 502, body: { error: err.message } }; }

  if (conv.hermes_session_id.startsWith('tr-meet-')) context ||= (await getKv(user.id, `meeting_${conv.id}`))?.note || ''; // the first meeting (meeting.js)
  if (conv.project_id) context = [context, await projectNote(user.id, conv.project_id)].filter(Boolean).join(' ');
  const settings = await getSettings(user.id);
  let started;
  try {
    started = await startRun({ input: built.input, sessionId: conv.hermes_session_id, idempotencyKey: `tr-${reqId}`, instructions: context ? `${context} ${standingNote(settings)}` : standingNote(settings) });
  } catch {
    return { status: 502, body: { error: 'Your agent could not be reached, so nothing was sent. Try again in a minute.', keepDraft: true } };
  }
  const runId = started.json?.run_id;
  if (!started.ok || !runId) {
    const reason = started.status === 429 ? 'Your agent is busy with other work. Try again in a minute.'
      : started.status === 503 ? 'Your agent is restarting. Try again in a minute.'
      : started.status === 409 ? 'This message was already sent. Refresh to see it.'
      : `Your agent refused the message (HTTP ${started.status}). ${String(started.json?.error?.message || '').slice(0, 200)}`.trim();
    return { status: 502, body: { error: reason, keepDraft: true } };
  }
  await told(news.ids);
  const already = await one('SELECT id FROM messages WHERE run_id = $1', [runId]);
  if (already) return { status: 200, body: { duplicate: true } };

  const busy = await one(`SELECT 1 FROM messages WHERE conversation_id = $1 AND status IN ('running','waiting','queued')`, [conv.id]);
  const userMsg = await one(
    `INSERT INTO messages (conversation_id, role, content, status, attachments) VALUES ($1, 'user', $2, 'done', $3) RETURNING *`,
    [conv.id, text, JSON.stringify(built.attachments)]);
  if (built.attachments.length) await shelveFiles(user.id, built.attachments.map((f) => f.id), { chat: conv.id }).catch((err) => console.error('[shelf]', err.message));
  const reply = await one(
    `INSERT INTO messages (conversation_id, role, content, status, run_id, source, created_at) VALUES ($1, 'assistant', '', $2, $3, $4, now() + interval '1 millisecond') RETURNING *`,
    [conv.id, busy ? 'queued' : 'running', runId, source]);
  const { title } = await one(
    `UPDATE conversations SET updated_at = now(), title = CASE WHEN NOT title_set_by_owner AND title = 'New chat'
     THEN $2 ELSE title END WHERE id = $1 RETURNING title`, [conv.id, firstMessageTitle(text || built.attachments[0]?.name || 'Photo')]);
  publish(user.id, { type: 'message', chat: conv.id, message: userMsg });
  publish(user.id, { type: 'message', chat: conv.id, message: reply });
  publish(user.id, { type: 'title', chat: conv.id, title });
  followRun(user.id, conv.id, reply.id, runId);
  return { status: 202, body: { userMessage: userMsg, reply, title } };
}

export async function setStatus(userId, chat, id, status, progress = null) {
  const row = await one(
    `UPDATE messages SET status = $2, progress = $3, updated_at = now() WHERE id = $1 AND status IN ('queued','running','waiting') RETURNING id`, [id, status, progress]);
  if (row) publish(userId, { type: 'status', chat, id, status, progress });
}

async function finish(userId, chat, id, status, content, error) {
  let text = content; let made = [];
  if (status === 'done' && text) ({ content: text, files: made } = await collectAgentFiles(userId, text));
  const row = await one(
    `UPDATE messages SET status = $2, content = COALESCE($3, content), error = $4, progress = NULL, updated_at = now(), finished_at = now()
     WHERE id = $1 AND status IN ('queued','running','waiting') RETURNING id, conversation_id, role, content, status, error, steps, attachments, source, created_at, finished_at`,
    [id, status, text, error || null]);
  drafts.delete(id);
  if (!row) return; // already settled
  if (made.length) await shelveFiles(userId, made.map((f) => f.id), { chat, origin: 'agent' }).catch((err) => console.error('[shelf]', err.message));
  const late = await many(
    `UPDATE approvals SET decision = 'expired', decided_at = now() WHERE message_id = $1 AND decision IS NULL RETURNING id, message_id, summary, choices, decision`, [id]);
  for (const a of late) publish(userId, { type: 'approval', chat, approval: a });
  if (status !== 'done') await withdraw(userId, id);
  await q(`UPDATE conversations SET updated_at = now(), unread_message_id = COALESCE($2, unread_message_id)
    WHERE id = $1`, [chat, status === 'done' ? id : null]);
  publish(userId, { type: 'message', chat, message: row });
  tell({ kind: 'done', userId, message: row });
  if (status === 'done') {
    nameChat(userId, chat).catch(() => {});
    indexConversation(userId, chat).catch((err) => console.error('[library] chat not indexed:', err.message));
  }
}

async function saveApproval(userId, chat, messageId, runId, p) {
  const requestId = p.prompt_id || p.request_id || p.clarify_id;
  if (!requestId) return;
  const question = p.question || p.questions?.[0]?.question;
  const offered = p.choices || p.questions?.[0]?.choices || [];
  const asked = Boolean(question);
  if (asked && offered.length !== 2) return; // only yes-or-no questions are asked this way
  const rule = /\(plugin approval rule\)$/.test(p.command || ''); // from agent/plugins/ask-first: the description says it all
  const summary = (asked ? String(question).replace(/^\w+ asks: /, '') : rule ? String(p.description || 'delete a file') : p.command ? (/MCP server/.test(p.description || '') ? p.command : `${plainReason(p.description)}\n\n${p.command}`) : plainReason(p.description)).replace(/^OK to do this\?\s+/, '').slice(0, 3000);
  const row = await one(
    `INSERT INTO approvals (message_id, run_id, request_key, request_id, execution_generation, summary, choices, deadline_at, answers)
     VALUES ($1, $2, $3, $3, $4, $5, $6, to_timestamp($7), $8)
     ON CONFLICT (run_id, request_key) DO UPDATE SET execution_generation = EXCLUDED.execution_generation, deadline_at = EXCLUDED.deadline_at
     RETURNING id, message_id, summary, choices, decision, deadline_at, (xmax = 0) AS is_new`,
    [messageId, runId, requestId, p.execution_generation ?? null, summary, JSON.stringify(asked || rule ? ['once', 'deny'] : Array.isArray(p.choices) && p.choices.length ? p.choices : ['once', 'deny']), p.deadline_at || null, asked ? JSON.stringify({ once: offered[0], deny: offered[1] }) : null]);
  if (row.decision) return;
  await setStatus(userId, chat, messageId, 'waiting', 'Waiting for your OK');
  publish(userId, { type: 'approval', chat, approval: row });
  if (row.is_new) {
    publish(userId, { type: 'home' });
    const message = await one('SELECT id, conversation_id, source FROM messages WHERE id = $1', [messageId]);
    if (message) tell({ kind: 'approval', userId, message, approvalText: summary });
  }
}

/** Follows one answer until it ends, for as long as it takes. Safe to call again after a restart. */
export function followRun(userId, chat, messageId, runId) {
  if (following.has(runId)) return;
  following.add(runId);
  (async () => {
    const saved = await one('SELECT step_seq FROM messages WHERE id = $1', [messageId]);
    let lastSeq = Number(saved?.step_seq ?? -1);
    let text = '';
    let settled = false;
    const say = (progress) => publish(userId, { type: 'progress', chat, id: messageId, progress });
    const settle = async (status, content, error) => { settled = true; await finish(userId, chat, messageId, status, content, error); };

    const onEvent = async (ev) => {
      if (settled) return;
      switch (ev.event) {
        case 'message.delta':
          // You see the words as they come. If a tool follows, they were a step. If not, they are the answer.
          if (!text) await setStatus(userId, chat, messageId, 'running', 'Writing');
          text += ev.delta || '';
          drafts.set(messageId, text.trimStart());
          publish(userId, { type: 'delta', chat, id: messageId, delta: ev.delta || '', length: text.trimStart().length });
          break;
        case 'tool.started': {
          const progress = toolWords(ev.tool);
          const labels = [...narration(text), progress];
          const seq = Number.isSafeInteger(ev.seq) ? ev.seq : null;
          const row = await one(
            `UPDATE messages SET steps = steps || $2::jsonb, step_seq = COALESCE($3, step_seq),
               progress = $4, status = 'running', updated_at = now()
             WHERE id = $1 AND status IN ('queued','running','waiting') AND ($3::bigint IS NULL OR step_seq < $3)
             RETURNING steps`, [messageId, JSON.stringify(labels), seq, progress]);
          text = ''; drafts.delete(messageId);
          if (row) publish(userId, { type: 'status', chat, id: messageId, status: 'running', progress, steps: row.steps });
          break;
        }
        case 'approval.request': case 'clarify.request': await saveApproval(userId, chat, messageId, runId, ev); break;
        case 'approval.settled': case 'approval.responded': case 'clarify.settled':
          await q(`UPDATE approvals SET decision = COALESCE(decision, 'expired'), decided_at = COALESCE(decided_at, now()) WHERE run_id = $1 AND request_key = $2`, [runId, ev.prompt_id || ev.request_id || '']);
          await setStatus(userId, chat, messageId, 'running', 'Working');
          break;
        case 'run.completed': await settle('done', ev.output || text || '(Finished without a message.)'); break;
        case 'run.failed': await settle('failed', text || null, friendlyError(ev.error)); break;
        case 'run.cancelled': await settle('stopped', text || null, null); break;
        case 'run.interrupted': await settle('failed', text || null, 'Your agent restarted before it finished. Send it again.'); break;
        default: break;
      }
      if (typeof ev.seq === 'number') lastSeq = ev.seq;
    };

    let wait = 1500;
    let missing = 0;
    let offlineSince = 0;
    while (!settled) {
      try {
        await streamRunEvents(runId, { lastSeq, onEvent });
      } catch { /* the line dropped, or the live events are gone: ask for the status instead */ }
      if (settled) break;
      let r = null;
      try { r = await getRun(runId); } catch { /* agent offline */ }
      const s = r?.json?.status;
      if (s === 'completed') { await settle('done', r.json.output || text || '(Finished without a message.)'); break; }
      if (s === 'failed') { await settle('failed', text || null, friendlyError(r.json.error)); break; }
      if (s === 'cancelled') { await settle('stopped', text || null, null); break; }
      if (s === 'interrupted') { await settle('failed', text || null, 'Your agent restarted before it finished. Send it again.'); break; }
      if (s === 'unknown') {
        // The agent crashed mid-answer. Hermes holds every later message in this chat until someone says so.
        await resolveUnknown(runId, r.json.admission_id, r.json.execution_generation).catch(() => {});
        await settle('failed', text || null, 'Your agent crashed in the middle of this one. Nothing else is stuck. Send it again.');
        break;
      }
      if (r?.status === 404) {
        if (++missing >= 5) { await settle('failed', text || null, 'Your agent has no record of this message. Send it again.'); break; }
      } else if (!r || r.status >= 500) {
        offlineSince ||= Date.now();
        if (Date.now() - offlineSince > 20_000) say('Your agent is offline. This picks up when it is back');
        if (Date.now() - offlineSince > 24 * 3600_000) { await settle('failed', text || null, 'Your agent was offline for a day. Send it again.'); break; }
      } else {
        missing = 0; offlineSince = 0;
        if (s === 'queued') { await setStatus(userId, chat, messageId, 'queued'); }
        for (const p of r.json?.pending_controls || []) await saveApproval(userId, chat, messageId, runId, p);
      }
      await new Promise((res) => setTimeout(res, wait));
      wait = Math.min(wait * 1.6, 12_000);
    }
  })().catch((err) => console.error('[chat] lost track of', runId, err.message)).finally(() => { following.delete(runId); drafts.delete(messageId); });
}

function friendlyError(e) {
  const t = String(e?.message || e || '').slice(0, 600);
  if (/not connected to any AI|hermes (model|auth)\b|no (AI |inference )?provider/i.test(t)) return 'No AI account is connected yet. Open Setup, step 2, and connect one. Then send this again.';
  if (/401|invalid.*(key|token)|unauthori|authentication/i.test(t)) return `The AI account behind your agent refused the sign-in. Open Setup, step 2, and sign in again. (${t.slice(0, 160)})`;
  if (/429|rate.?limit|quota|usage limit|insufficient|credit/i.test(t)) return `The AI account behind your agent hit its limit. It works again when the limit resets, or add a backup in Setup. (${t.slice(0, 160)})`;
  return t || 'Your agent hit an error.';
}

/** On start, pick up every answer that was in progress when the app restarted. */
export async function resumeOpenRuns() {
  const open = await many(
    `SELECT m.id, m.run_id, m.conversation_id, c.user_id FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.status IN ('queued','running','waiting') AND m.run_id IS NOT NULL`);
  for (const m of open) followRun(m.user_id, m.conversation_id, m.id, m.run_id);
  await q(`UPDATE messages SET status = 'failed', error = 'The app restarted before your agent received this.' WHERE status IN ('queued','running','waiting') AND run_id IS NULL`);
}

/** Your agent asks this before it believes a yes: did you, signed in here, press it just now? A program on its computer can say yes all it wants. */
export const ownerSaidYes = async (requestId) => Boolean(await one(`SELECT 1 FROM approvals WHERE request_id = $1 AND pressed IN ('once', 'session', 'always') AND pressed_at > now() - interval '2 minutes'`, [String(requestId).slice(0, 200)]));

export async function decideApproval(user, approvalId, choice) {
  const a = await one(
    `SELECT a.*, m.conversation_id FROM approvals a JOIN messages m ON m.id = a.message_id
     JOIN conversations c ON c.id = m.conversation_id WHERE a.id = $1 AND c.user_id = $2`, [approvalId, user.id]);
  if (!a) return { status: 404, body: { error: 'That request is gone.' } };
  if (a.decision) return { status: 409, body: { error: 'Already decided.', approval: a } };
  if (!a.choices.includes(choice)) return { status: 400, body: { error: 'That choice was not offered.' } };
  const send = (generation) => (a.answers ? answerQuestion(a.run_id, a.answers[choice], a.request_id, generation) : answerApproval(a.run_id, choice, a.request_id, generation)).catch(() => null);
  await q('UPDATE approvals SET pressed = $2, pressed_at = now() WHERE id = $1', [a.id, choice]); // first here, then to your agent: it checks (ownerSaidYes)
  let r = await send(a.execution_generation);
  if (r && !r.ok && [400, 409].includes(r.status)) {
    // Ask again with the number Hermes uses right now, in case it moved on.
    const p = (await getRun(a.run_id).catch(() => null))?.json?.pending_controls?.find((x) => (x.prompt_id || x.request_id) === a.request_id);
    if (p) r = await send(p.execution_generation);
    else {
      const row = await one(`UPDATE approvals SET decision = 'expired', decided_at = now() WHERE id = $1 RETURNING id, message_id, summary, choices, decision`, [a.id]);
      publish(user.id, { type: 'approval', chat: a.conversation_id, approval: row });
      return { status: 409, body: { error: 'Your agent stopped waiting for this one. Ask it again.', approval: row } };
    }
  }
  if (!r) return { status: 502, body: { error: 'Your agent could not be reached. Tap again in a moment.' } };
  if (!r.ok) return { status: 502, body: { error: `Your agent did not accept the answer (HTTP ${r.status}).` } };
  const row = await one(`UPDATE approvals SET decision = $2, decided_at = now() WHERE id = $1 RETURNING id, message_id, summary, choices, decision`, [a.id, choice]);
  await q(`INSERT INTO audit_log (user_id, action, target) VALUES ($1, 'approval', $2)`, [user.id, `${choice}: ${a.summary.slice(0, 200)}`]);
  publish(user.id, { type: 'approval', chat: a.conversation_id, approval: row });
  await setStatus(user.id, a.conversation_id, a.message_id, 'running', choice === 'deny' ? 'Working' : 'Doing it now');
  return { status: 200, body: { approval: row } };
}

export async function stopReply(user, messageId) {
  const m = await one(
    `SELECT m.* FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.id = $1 AND c.user_id = $2 AND m.status IN ('queued','running','waiting')`, [messageId, user.id]);
  if (!m?.run_id) return { status: 404, body: { error: 'Nothing is running.' } };
  const r = await stopRun(m.run_id).catch(() => null);
  if (!r) return { status: 502, body: { error: 'Your agent could not be reached.' } };
  return r.ok ? { status: 202, body: { ok: true } } : { status: 502, body: { error: `Your agent did not stop (HTTP ${r.status}).` } };
}
