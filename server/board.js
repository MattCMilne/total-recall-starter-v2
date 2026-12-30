// The numbers on Home. All of them are counted from what is really in here. What isn't connected yet has no number at all.
import { many, one } from './db.js';
import { dayOf } from './day.js';
import { zoneOf } from './settings.js';
import { appsTrouble } from './apps.js';

export async function boardNumbers(userId) {
  const zone = await zoneOf(userId); const now = Date.now();
  const [counts, sent] = await Promise.all([
    one(`SELECT (SELECT count(*)::int FROM people WHERE user_id = $1 AND archived_at IS NULL) AS people,
                (SELECT count(*)::int FROM tasks WHERE user_id = $1 AND status = 'done' AND closed_at > now() - interval '7 days') AS finished`, [userId]),
    many(`SELECT to_char(m.created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE c.user_id = $1 AND m.role = 'user' AND m.created_at > now() - interval '8 days' GROUP BY 1`, [userId, zone]),
  ]);
  const week = [6, 5, 4, 3, 2, 1, 0].map((back) => { const day = dayOf(now - back * 86400_000, zone); return { day, n: sent.find((x) => x.day === day)?.n || 0 }; });
  return { ...counts, week };
}

const KINDS = { calendar: /calendar|outlook/i, inbox: /gmail|outlook/i, money: /stripe|quickbooks|paypal|square|shopify|xero|freshbooks/i };
/** Which spots on Home have an app behind them. Asked apart from the rest, so a slow answer never holds up the page. */
export async function boardApps(userId) {
  const apps = (await appsTrouble(userId).catch(() => null))?.ok || [];
  return Object.fromEntries(Object.entries(KINDS).map(([key, re]) => [key, apps.find((name) => re.test(name)) || null]));
}
