// The system check, looked at just now. And the whole audit, for after an update or a move.
import { h, fill, icon, api, toast, oops, doing, dialog, confirmBox, when, date, plural } from '../ui.js';
import { setProblems, onLive, refreshSetup, loadChats } from '../app.js';
import { auditBox, copyReport } from './audit.js';
import { kindName } from './library.js';

/** What you removed and can still have back. Nothing is ticked: you removed it for a reason, or you didn't, and only you know. */
function pickBack(items, words) {
  const WHAT = { fact: 'Fact', person: 'Person', chat: 'Chat', task: 'On the list', run: 'Run of a job' };
  const rows = items.map((x) => { const tick = h('input', { type: 'checkbox' }); return { x, tick, el: h('label.item', tick, h('span.grow', h('strong', x.title), h('small', [WHAT[x.type] || kindName(x.kind), x.date ? date(x.date) : '', `removed ${when(x.removed)}`].filter(Boolean).join(', ')), x.now ? h('small.fix', `Now it says: ${x.now.statement}, since ${date(`${x.now.since}T12:00`)}. Bring this back and both count as true.`) : null)) }; });
  const shut = dialog('Bring something back', h('div', h('p', words), h('div.rows.ticks', rows.map((r) => r.el)),
    h('div.row.end', h('button', { onclick: () => shut() }, 'Leave it out'), doing('button.primary', 'Bring back what is ticked', async () => {
      const picked = rows.filter((r) => r.tick.checked).map(({ x }) => ({ type: x.type, id: x.id, copy: x.copy })); if (!picked.length) return toast('Tick what should come back first.');
      const r = await api('/api/backup/bring-back', { body: { items: picked } }); shut(); toast(r.back === 1 ? 'It is back where it was' : `${plural(r.back, 'thing')} are back where they were`, { ms: 5000 }); loadChats();
    }, 'Bringing it back…'))));
}

export async function show(main) {
  const list = h('ul.checks'); const lead = h('p.lead', 'Looking…'); const saved = h('div');
  async function look(fresh) {
    const r = await api(`/api/health${fresh ? '?fresh=1' : ''}`);
    setProblems(r.problems.length);
    fill(lead, r.problems.length ? (r.ok ? 'Working. A few things could use a look.' : 'Something needs you.') : 'Everything works.', h('small', ` Checked ${when(r.checkedAt)}.`));
    const order = { bad: 0, warn: 1, soon: 2, ok: 3, off: 4 };
    fill(list, r.checks.sort((a, b) => order[a.state] - order[b.state]).map((c) => h('li', h(`i.dot.${c.state}`), h('span', h('strong', c.title), h('small', c.detail), c.fix && c.state !== 'ok' ? h('small.fix', c.fix) : null), c.go ? h('a.button', { href: c.go }, 'Open') : null)));
  }
  async function backups() {
    const b = await api('/api/backup');
    fill(saved, h('p', b.lastGoodApp ? `Last good copy: your app ${when(b.lastGoodApp)}, your agent ${b.lastGoodAgent ? when(b.lastGoodAgent) : 'not yet'}.` : 'No copy yet. The first one runs tonight.'), b.last.filter((x) => !x.ok).map((x) => h('p.note', `Last try failed: ${x.detail}`)));
  }
  const file = (url, label, busy, after) => { const i = h('input', { type: 'file', hidden: true }); i.addEventListener('change', async () => { const f = i.files[0]; i.value = ''; if (f) await after(f, url); }); return [h('button', { onclick: () => i.click() }, icon('upload'), label), i]; };
  const load = async (f, url) => {
    if (!(await confirmBox('Load this copy?', url.includes('agent') ? 'Its memory, skills, chats and jobs move in and replace what your agent has now. Your keys stay. You connect its brain again after.' : 'Everything in the copy is added. What you already have stays as it is, and what you removed since stays out until you tick it.', 'Load it'))) return;
    fill(saved, h('p', h('i.dot.live'), ' Loading your copy. Keep this page open. A big one takes a few minutes.')); saved.scrollIntoView({ block: 'center' });
    try { const r = await api(url, { raw: true, body: f, headers: { 'Content-Type': 'application/octet-stream' } }); toast(r.added ? `Loaded ${Object.values(r.added).reduce((a, b) => a + b, 0).toLocaleString()} things` : 'Your agent moved in', { ms: 7000 }); look(true); if (r.removed?.length) pickBack(r.removed, `You removed ${plural(r.removed.length, 'thing')} since that copy was made. ${r.removed.length === 1 ? 'It stays' : 'They stay'} out, unless you tick ${r.removed.length === 1 ? 'it' : 'them'}.`); } catch (err) { oops(err); } finally { backups().catch(() => {}); }
  };
  const whole = h('section');
  const trial = auditBox({ key: 'backup' }, { here: '/check', words: { title: 'Do your copies work?', passed: 'Your copies work', go: 'Choose both files', text: 'Save a note with something only you know, press “Back up now” and download both copies. Then choose the two files here. Your app opens a second, empty one next door, loads your copy into it, looks for your note, and throws the second one away. Your own app isn’t touched.' },
    send: async (files) => { for (const f of files.slice(0, 4)) await api('/api/audit/backup/copy', { raw: true, body: f, headers: { 'Content-Type': 'application/octet-stream' } }); } });
  fill(main, h('div.wrap', h('h1', 'System check'), lead, h('div.row', doing('button.primary', 'Check again', () => look(true), 'Looking…'), doing('button', 'Restart my agent', async () => { const r = await api('/api/setup/restart', { method: 'POST' }); toast(r.ok ? 'It is back' : 'It is taking its time. Check again in a minute.', { ms: 5000 }); await look(true); }, 'Restarting… up to a minute')), list, whole,
    h('section', h('h2', 'Backups'), h('p', 'Every night your app and your agent each keep a copy of the other. Both copies live in your Railway project, so once a month download both and keep them on your own computer. This page reminds you.'), saved,
      h('div.row.wrapy', doing('button', 'Back up now', async () => { const r = await api('/api/backup', { method: 'POST' }); const bad = Object.values(r.result).filter((x) => x !== 'ok'); toast(bad.length ? bad.join(' ') : 'Backed up', { ms: 6000 }); await backups(); await look(true); }, 'Backing up…'),
        doing('button', 'Bring back something I removed', async () => {
          const r = await api('/api/backup/removed'); if (r.items.length) return pickBack(r.items, `This is what you removed in the last nine days.${r.missing ? ` ${plural(r.missing, 'more thing')} ${r.missing === 1 ? 'is' : 'are'} gone for good: ${r.missing === 1 ? 'it is' : 'they are'} in none of the ${r.copies} nightly copies.` : ''}`);
          return toast(r.missing ? `What you removed is in none of the ${r.copies} nightly copies, so it is gone for good.` : 'You removed nothing in the last nine days.', { ms: 8000 });
        }, 'Looking…'),
        h('a.button', { href: '/api/backup/app', download: '' }, icon('download'), 'Download my app’s copy'), h('a.button', { href: '/api/backup/agent', download: '' }, icon('download'), 'Download my agent’s copy')),
      trial.el,
      h('details', h('summary', 'Load a copy'), h('p', 'Starting fresh somewhere else, or moving in an agent you already run? Load the copy here.'), h('div.row.wrapy', file('/api/backup/restore', 'Load an app copy (.gz)', '', load), file('/api/agent/restore', 'Load a Hermes backup (.zip)', '', load))))));
  await look(); await backups();
  // The whole thing, one step after the other.
  const rows = h('ul.tests'); let steps = []; let at = null;
  const drawSteps = () => fill(rows, steps.map((x) => h(`li.${x.done ? 'ok' : 'next'}`, h(`i.dot${x.key === at ? '.live' : x.done ? '.ok' : x.audit?.failed ? '.bad' : x.audit ? '.warn' : ''}`), h('span', h('strong', x.title), h('small', x.key === at ? 'Testing it now' : x.done ? `Passed ${when(x.audit.at)}${x.audit.signed ? `, signed off by ${x.audit.signed}` : ''}` : x.now)), h('a.button', { href: `/setup/${x.key}` }, 'Open'))));
  const loadSteps = async () => { const s = await refreshSetup(true); if (s) { steps = s.steps; drawSteps(); } };
  fill(whole, h('h2', 'The whole audit'), h('p', 'Every test of every step, one after the other. Good after an update, a new AI model or a move. It takes five to ten minutes and uses a little of your AI plan.'), rows,
    h('div.row.wrapy', doing('button', 'Audit everything', async () => { for (const x of steps) { at = x.key; drawSteps(); await api(`/api/audit/${x.key}`, { method: 'POST' }); while ((await api(`/api/audit/${x.key}`)).running) await new Promise((r) => setTimeout(r, 1500)); await loadSteps(); } at = null; drawSteps(); toast('Done. Red ones say what to do.', { ms: 5000 }); }, 'Auditing. You can leave this open.'), doing('button', 'Copy a report', copyReport, 'Copying…')));
  await loadSteps();
  const off = onLive((ev) => { if (ev.type === 'back') look().catch(() => {}); if (ev.type === 'audit' && ev.step === 'backup') trial.show(ev); });
  return { leave: off };
}
