// Your chats with your own agent go into the library too, so nothing you decide in one chat is lost to the next.
import { many, one, q } from '../db.js';
import { saveSources } from './store.js';

export async function indexConversation(userId, chat) {
  const c = await one('SELECT id, title, created_at FROM conversations WHERE id = $1 AND user_id = $2', [chat, userId]);
  if (!c) return;
  const msgs = await many(`SELECT role, content, attachments FROM messages WHERE conversation_id = $1 AND status = 'done' ORDER BY created_at, role DESC`, [chat]);
  const body = msgs.map((m) => `${m.role === 'user' ? 'Me' : 'My agent'}: ${m.content}${m.attachments?.length ? ` [sent: ${m.attachments.map((a) => a.name).join(', ')}]` : ''}`).join('\n\n');
  if (!body) return;
  await saveSources(userId, [{ kind: 'chat', externalId: chat, title: c.title, occurredAt: c.created_at, url: null, body }]);
  await q('UPDATE conversations SET indexed_at = now() WHERE id = $1', [chat]);
}
