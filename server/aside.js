// What you remove is set aside for nine days, whole, so one wrong press costs nothing. Nobody finds it in here: not your
// agent, no search, and no copy takes it along. “Bring back” (bringback.js) puts it where it was. After nine days it is gone.
import { pool, many, q } from './db.js';

export const ASIDE = 'aside';
/** The rows behind one thing, in the shape a copy has them. */
const ROWS = {
  // Sam's practice files never go in here. They come back with “Load Sam’s files”.
  note: `SELECT 'sources' AS t, to_jsonb(s) AS r FROM sources s WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.id = s.import_id AND i.practice > 0)`,
  // With the ones it replaced, so that only one of them is true when it comes back.
  fact: `SELECT 'facts' AS t, to_jsonb(f) - 'search' AS r FROM facts f WHERE user_id = $1 AND (id = $2 OR replaced_by = $2) UNION ALL SELECT 'sources', to_jsonb(s) FROM sources s WHERE user_id = $1 AND kind = 'fact' AND external_id = $2::text AND deleted_at IS NULL`,
  person: `SELECT 'people' AS t, to_jsonb(p) AS r FROM people p WHERE user_id = $1 AND id = $2 AND archived_at IS NULL`,
  task: `SELECT 'tasks' AS t, to_jsonb(x) AS r FROM tasks x WHERE user_id = $1 AND id = $2`,
  run: `SELECT 'job_runs' AS t, to_jsonb(x) AS r FROM job_runs x WHERE user_id = $1 AND id = $2`,
  chat: `SELECT t, r FROM (SELECT 1 AS n, 'conversations' AS t, to_jsonb(c) AS r FROM conversations c WHERE user_id = $1 AND id = $2
    UNION ALL SELECT 2, 'messages', to_jsonb(m) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = $1 AND c.id = $2
    UNION ALL SELECT 3, 'approvals', to_jsonb(a) FROM approvals a JOIN messages m ON m.id = a.message_id JOIN conversations c ON c.id = m.conversation_id WHERE c.user_id = $1 AND c.id = $2
    UNION ALL SELECT 4, 'sources', to_jsonb(s) FROM sources s WHERE user_id = $1 AND kind = 'chat' AND external_id = $2::text AND deleted_at IS NULL
    UNION ALL SELECT 5, 'shelf', to_jsonb(h) FROM shelf h WHERE user_id = $1 AND conversation_id = $2) x ORDER BY n`,
};

/** Call this before the thing goes. */
export async function setAside(userId, type, id) {
  const rows = await many(ROWS[type], [userId, id]); if (!rows.length) return;
  await q(`INSERT INTO set_aside (user_id, type, thing, rows) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, type, thing) DO UPDATE SET rows = EXCLUDED.rows, removed_at = now()`, [userId, type, id, JSON.stringify(rows)]);
}
/** `c` is the connection you already hold. Asking for a second one in the middle of a change can leave the app waiting for itself. */
export async function* asideRows(userId, c = pool) { for (const x of (await c.query('SELECT rows FROM set_aside WHERE user_id = $1 ORDER BY removed_at DESC', [userId])).rows) yield* x.rows; }
export const pruneAside = () => q(`DELETE FROM set_aside WHERE removed_at < now() - interval '9 days'`);
