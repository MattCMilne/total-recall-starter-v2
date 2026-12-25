import { many, one, q } from './db.js';
import { redact } from './library/redact.js';

const clean = (v, max) => redact(v).text.trim().slice(0, max);

/** A card your agent puts on the home screen. */
export async function saveCard(userId, c) {
  if (!/^[a-z0-9_-]{1,40}$/.test(c?.key || '') || !c.title) return false;
  const data = {
    title: clean(c.title, 60),
    value: c.value === undefined || c.value === null ? null : clean(c.value, 80),
    detail: c.detail ? clean(c.detail, c.key === 'brief' ? 4000 : 600) : null,
    items: Array.isArray(c.items) ? c.items.slice(0, 8).map((i) => clean(i, 200)) : undefined,
    source: clean(c.source || 'Your agent', 80),
    status: ['live', 'pending', 'error'].includes(c.status) ? c.status : 'live',
    updatedAt: new Date().toISOString(),
  };
  await q(`INSERT INTO dashboard_cards (user_id, key, data, received_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (user_id, key) DO UPDATE SET data = EXCLUDED.data, received_at = now()`, [userId, c.key, data]);
  return true;
}
export const listCards = (userId) => many('SELECT key, data, received_at FROM dashboard_cards WHERE user_id = $1 ORDER BY received_at DESC', [userId]);
export const removeCard = (userId, key) => one('DELETE FROM dashboard_cards WHERE user_id = $1 AND key = $2 RETURNING key', [userId, key]);
