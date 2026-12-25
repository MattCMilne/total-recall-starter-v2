// Is the undo service on your agent's side awake, and did it have to put something back? (agent/plugins/ask-first/undo.py)
// It writes a small status file every minute. This reads it for System check and for the audits.
import { AGENT_HOME, adminConfigured, readAgentFile } from './agent-admin.js';

const MADE_BY_THE_AUDIT = /(^|\/)total-recall-audit-/;

/** { on, guard, trouble, back, lost, bare } or null when the agent can't be asked right now. `back` holds the last day, without the audits' own files.
 *  `guard` is false when your agent runs without the part that asks you first. */
export async function undoStatus() {
  if (!adminConfigured()) return null;
  let s; try { s = JSON.parse((await readAgentFile(`${AGENT_HOME}/backups/undo.json`))?.toString('utf8') || 'null'); } catch (err) { if (err instanceof SyntaxError) return null; throw err; }
  const now = Date.now() / 1000; if (!s) return { on: false, guard: null, trouble: null, back: [], lost: [], bare: [] };
  const day = (s.back || []).filter((b) => now - b.at < 86400 && !MADE_BY_THE_AUDIT.test(b.path));
  return { on: now - s.looked < 600, guard: s.guard ?? null, trouble: s.trouble || null, back: day.filter((b) => b.how !== 'lost'), lost: day.filter((b) => b.how === 'lost'), bare: s.bare || [] };
}
const names = (list) => { const all = [...new Set(list.map((b) => b.path.replace(/^workspace\//, '')))]; return { n: all.length, text: `${all.slice(0, 3).join(', ')}${all.length > 3 ? ' and more' : ''}` }; };
export function undoWord(u) {
  if (!u.on) return { state: 'bad', detail: 'The part that keeps copies of your agent’s files is not running, so a deleted file would be gone.', fix: 'On Railway, click Agent and press Restart.' };
  if (u.guard === false) return { state: 'bad', detail: 'Your agent runs without the part that asks you before it deletes or sends.', fix: 'On Railway, click Agent and press Restart. Still here after five minutes? Switch your jobs off and send the report for help.' };
  if (u.lost?.length) { const l = names(u.lost); return { state: 'bad', detail: `Lost in the last day, and too big to have a copy: ${l.text}.`, fix: 'Do you have it somewhere else? Put it back from there, and ask your agent what it was doing.' }; }
  if (u.trouble) return { state: 'warn', detail: u.trouble, fix: 'Send this to whoever helps you.' };
  const older = u.back.filter((b) => b.how === 'older'); if (older.length) return { state: 'warn', detail: `Lost in the last day without your OK, and back as an older version: ${names(older).text}.`, fix: 'It is big and had just changed, so the newest changes are gone. Ask your agent what it was doing there.' };
  if (u.back.length) { const b = names(u.back); return { state: 'warn', detail: `In the last day, ${b.n === 1 ? 'one file was' : `${b.n} files were`} lost without your OK and put back: ${b.text}.`, fix: 'Nothing is gone. Ask your agent what it was doing there.' }; }
  if (u.bare?.length) { const b = names(u.bare); return { state: 'ok', detail: `Every file in its workspace has a copy your agent can’t touch, except ${b.text}: too big. Your agent asks before it uses ${b.n === 1 ? 'that one' : 'those'}.`, fix: null }; }
  return { state: 'ok', detail: 'Every file in its workspace has a copy your agent can’t touch.', fix: null };
}
