// Chats that happen on your phone go into your library too, so what you say in a text
// is known in the app and the other way around.
import { getKv, setKv } from './db.js';
import { adminConfigured, phoneSessions, sessionMessages } from './agent-admin.js';
import { saveSources, touchFeed } from './library/store.js';

const PHONES = ['telegram', 'photon', 'whatsapp', 'signal', 'slack', 'discord', 'bluebubbles', 'sms', 'email'];
const NAMES = { photon: 'iMessage', bluebubbles: 'iMessage', sms: 'Text', whatsapp: 'WhatsApp' };
const nameOf = (s) => NAMES[s] || s.replace(/^./, (c) => c.toUpperCase());

const words = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((p) => p?.type === 'text').map((p) => p.text).join('\n') : '').trim();

export async function syncPhoneChats(userId) {
  if (!adminConfigured()) return { saved: 0 };
  const seen = (await getKv(userId, 'phone_sync')) || {};
  const list = await phoneSessions(PHONES);
  let saved = 0;
  for (const s of list) {
    const mark = `${s.message_count || 0}:${Math.round(s.last_active || s.ended_at || s.started_at || 0)}`;
    if (seen[s.id] === mark) continue;
    const lines = [];
    for (let offset = 0; offset < 5000;) {
      const page = (await sessionMessages(s.id, offset)).messages || [];
      for (const m of page) {
        const text = words(m.content);
        if (text && (m.role === 'user' || m.role === 'assistant')) lines.push(`${m.role === 'user' ? 'Me' : 'My agent'}: ${text}`);
      }
      if (page.length < 500) break;
      offset += page.length;
    }
    if (lines.some((l) => l.startsWith('Me:'))) {
      await saveSources(userId, [{ kind: 'chat', externalId: `phone-${s.id}`, title: `${nameOf(s.source)}: ${s.title || 'chat'}`, occurredAt: s.started_at, body: lines.join('\n\n') }]);
      saved++;
    }
    seen[s.id] = mark;
  }
  // Remember only what is still listed, so this never grows forever.
  const keep = new Set(list.map((s) => s.id));
  await setKv(userId, 'phone_sync', Object.fromEntries(Object.entries(seen).filter(([id]) => keep.has(id))));
  if (list.length) await touchFeed(userId, 'phone', { title: 'Chats on your phone', expectedHours: 24 });
  return { saved };
}
