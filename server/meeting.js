// The first time you two talk. One button starts it, your agent already knows who you are, and its name gets settled right there.
// What it is told about this chat is written down once, when the chat starts, and stays the same for every message in it.
import crypto from 'node:crypto';
import { one, q, setKv } from './db.js';
import { getPlan } from './plan.js';
import { meetingNote } from './meeting-note.js';
import { sendMessage } from './chat.js';

/** Starts that chat with a first hello. When your agent can't be reached, no empty chat stays behind. */
export async function meet(user) {
  const plan = await getPlan(user.id); const you = plan?.owner?.name || user.name;
  const conv = await one(`INSERT INTO conversations (user_id, title, title_set_by_owner, hermes_session_id) VALUES ($1, 'The day we met', true, $2) RETURNING id`, [user.id, `tr-meet-${crypto.randomUUID()}`]);
  await setKv(user.id, `meeting_${conv.id}`, { note: meetingNote(plan) });
  const r = await sendMessage(user, conv.id, { text: `Hey! ${you ? `It’s ${you}. ` : ''}Nice to finally meet you.` });
  if (r.status < 400) return { chat: conv.id };
  await q('DELETE FROM conversations WHERE id = $1', [conv.id]); await q('DELETE FROM kv WHERE user_id = $1 AND key = $2', [user.id, `meeting_${conv.id}`]);
  throw Object.assign(new Error(r.body.error), { status: r.status });
}
