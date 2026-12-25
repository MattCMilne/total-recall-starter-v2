// Which words are everyday words in YOUR library, and which are rare. Rare ones count extra in a search.
// Postgres counts them, but only when it gets around to it. Right after a big import it had not, and search found
// 17 of 24 everyday questions instead of 21. So the app asks for a fresh count as soon as an import is in.
import { one, q } from '../db.js';

let common = { at: 0, map: new Map(), floor: 0.0005 };
export async function wordCounts() {
  if (Date.now() - common.at < 1800_000) return common;
  const r = await one(`SELECT most_common_elems::text::text[] AS w, most_common_elem_freqs AS f FROM pg_stats WHERE tablename = 'chunks' AND attname = 'search' AND schemaname = current_schema() LIMIT 1`).catch(() => null);
  const map = new Map((r?.w || []).map((w, i) => [w, r.f[i]]));
  common = { at: r ? Date.now() : Date.now() - 1700_000, map, floor: map.size ? Math.min(...map.values()) / 3 : 0.0005 };
  return common;
}
export async function countWords() {
  await q('ANALYZE chunks').catch((err) => console.error('[library] word count:', err.message));
  common.at = 0;
}
