import { redact } from './library/redact.js';
import { one } from './db.js';
import { sessionTitle } from './hermes.js';
import { publish } from './live.js';

// Read the title Hermes already made. Never start another agent or give a naming job tools.
const milestones = [1, 4, 10];
const words = (text) => text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter((w) =>
  !/^(let|lets|this|now|please|that|can|you|the|our|and|for|about|what|how|could|would|help|with|make|from|your|into|more|these|there|want|need|also|another|next|thanks|yes|does|tell|write|create|new|give|some|should|just)$/.test(w)) || [];

export function cleanTitle(value) {
  const name = String(value || '').replace(/\s*#\d+$/, '').trim();
  if (name.length < 3 || name.length > 80 || /[\r\n]|https?:|[—]/i.test(name) || redact(name).removed) return '';
  if (/^(?:new )?(?:chat|conversation|session|untitled|hello|hi|test|general|general discussion)[.!]?$/i.test(name)) return '';
  return name;
}

export function topicTitle(current, recent) {
  const old = words(current);
  const next = words(recent);
  if (next.length < 2 || next.some((word) => old.includes(word))) return null;
  const title = recent.replace(/^(?:(?:now|please|let['’]s|can you|could you|help me|i want to|i need to|switch to|talk about)[, ]+)+/i, '')
    .split(/[.!?\n]/)[0].trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 60);
  if (words(title).length < 2) return null;
  return cleanTitle(title[0].toUpperCase() + title.slice(1));
}

export async function nameChat(userId, chat) {
  const c = await one(
    `SELECT hermes_session_id, title, auto_title_stage AS stage,
        (SELECT count(*) FROM messages WHERE conversation_id = $1 AND role = 'assistant' AND status = 'done') AS answers
       FROM conversations WHERE id = $1 AND user_id = $2 AND NOT title_set_by_owner AND auto_title_stage < 3`,
    [chat, userId]);
  if (!c || c.answers < milestones[c.stage]) return;
  const stage = milestones.filter((n) => n <= c.answers).length;
  const claimed = await one(`UPDATE conversations SET auto_title_stage = $3
    WHERE id = $1 AND auto_title_stage = $2 AND NOT title_set_by_owner RETURNING id`, [chat, c.stage, stage]);
  if (!claimed) return;
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const name = cleanTitle(await sessionTitle(c.hermes_session_id));
  let title = name;
  if (stage > 1) {
    const recent = await one(`SELECT left(content, 240) AS text FROM messages WHERE conversation_id = $1
      AND role = 'user' ORDER BY created_at DESC LIMIT 1`, [chat]);
    const topic = topicTitle(c.title, recent?.text || '');
    if (!topic) return;
    // Some versions of Hermes keep returning the first title after the subject changes.
    title = words(name).some((w) => words(topic).includes(w)) ? name : topic;
  }
  if (!title || title === 'New chat' || title === c.title) return;
  const row = await one(`UPDATE conversations SET title = $2 WHERE id = $1 AND NOT title_set_by_owner
    AND auto_title_stage = $3 RETURNING title`, [chat, title, stage]);
  if (row) publish(userId, { type: 'title', chat, title: row.title });
}
