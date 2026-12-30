// A project keeps its chats, its to-do list and its files together, and your agent can go through all of it.
import { chatRow } from '../chat-menu.js';
import { shelfPanel } from '../shelf.js';
import { h, fill, icon, api, oops, toast, field, dialog, confirmBox, menu, plural, empty, day, today } from '../ui.js';
import { go, loadChats, onLive, agentName } from '../app.js';

function form(p, after) {
  const name = h('input', { value: p.name || '', maxlength: 120, required: true }); const area = (key, rows, hint) => { const t = h('textarea', { rows, maxlength: 2000, placeholder: hint }); t.value = p[key] || ''; return t; };
  const about = area('description', 2, 'A new porch for Dana'); const goal = area('goal', 2, 'Done and paid by March'); const how = area('instructions', 3, 'Keep it short. Always give prices with tax.');
  const shut = dialog(p.id ? 'Change this project' : 'New project', h('form', { onsubmit: (e) => { e.preventDefault(); api(p.id ? `/api/projects/${p.id}` : '/api/projects', { method: p.id ? 'PATCH' : 'POST', body: { name: name.value, description: about.value, goal: goal.value, instructions: how.value } }).then((r) => { shut(); after(r); }).catch(oops); } },
    field('Name', name), field('What is it about?', about), field('What does done look like?', goal), field(`How should ${agentName()} work on it?`, how, 'It’s told this in every chat in the project.'), h('div.row.end', h('button.primary', 'Save'))));
}

async function list(main, old) {
  const all = await api(`/api/projects${old ? '?archived=1' : ''}`);
  fill(main, h('div.wrap', h('div.title-row', h('h1', old ? 'Archived projects' : 'Projects'), old ? null : h('button.primary', { onclick: () => form({}, (r) => go(`/projects/${r.id}`)) }, icon('plus'), 'New project')),
    all.length ? h('div.projects', all.map((x) => h('a.project-card', { href: `/projects/${x.id}` }, h('span.cover', icon('folder')), h('strong', x.name), h('p', x.goal || x.description), h('small', [x.open_count ? `${x.open_count} to do` : '', plural(x.chat_count, 'chat')].filter(Boolean).join(', ')))))
      : old ? h('p.note', 'Nothing archived.') : empty('No projects yet', `Make one for a client, a launch or a house you’re building. ${agentName(true)} can go through all its chats and pull out what’s left to do.`),
    h('p', h('a.quiet', { href: old ? '/projects' : '/projects?archived=1' }, old ? 'All projects' : 'Archived projects'))));
  return {};
}

export async function show(main, id, params) {
  if (!id) return list(main, params?.get('archived'));
  let p = await api(`/api/projects/${id}`).catch(() => null); if (!p) { go('/projects', { replace: true }); return {}; }
  const again = () => show(main, id, params).then((page) => { leave(); Object.assign(self, page); }).catch(oops);
  const chat = async (say) => { const c = await api('/api/conversations', { body: { projectId: id } }).catch(oops); if (c) { loadChats(); go(`/chat/${c.id}${say ? `?say=${encodeURIComponent(say)}` : ''}`); } };
  const setAway = async (archived) => { await api(`/api/projects/${id}`, { method: 'PATCH', body: { archived } }); toast(archived ? 'Archived' : 'It’s back'); go(archived ? '/projects' : `/projects/${id}`); };
  const drop = async () => { if (await confirmBox('Remove this project?', 'Its chats, files and to-dos stay. They just lose the label.', 'Remove')) { await api(`/api/projects/${id}`, { method: 'DELETE' }); go('/projects'); } };
  const more = h('button.ghost.round', { 'aria-label': 'More about this project', onclick: (e) => menu(e.currentTarget, [{ icon: 'pencil', label: 'Change', run: () => form(p, again) }, { icon: p.archived_at ? 'restore' : 'archive', label: p.archived_at ? 'Restore' : 'Archive', run: () => setAway(!p.archived_at).catch(oops) }, { icon: 'trash', label: 'Remove this project', apart: true, run: () => drop().catch(oops) }]) }, icon('dots'));
  const todo = h('div'); const found = h('div'); const chats = h('div'); const files = shelfPanel({ project: id });
  const next = h('input', { maxlength: 300, placeholder: 'Add something to do', 'aria-label': 'Add something to do' });
  const add = h('form.row.add-line', { onsubmit: (e) => { e.preventDefault(); const title = next.value.trim(); if (!title) return; api(`/api/projects/${id}/tasks`, { body: { title } }).then(() => { next.value = ''; return fresh(); }).catch(oops); } }, next, h('button', 'Add'));

  function drawTodo() {
    const row = (t) => h('div.item.task', { class: t.status === 'done' ? 'done' : '' }, h('button.tick', { class: t.status === 'done' ? 'on' : '', 'aria-label': `${t.status === 'done' ? 'Not done after all' : 'Done'}: ${t.title}`, onclick: () => api('/api/tasks', { body: { id: t.id, status: t.status === 'done' ? 'open' : 'done' } }).then(fresh).catch(oops) }, icon('check')),
      h('span.grow', h('strong', t.title), t.detail ? h('small', t.detail) : null), t.due_on ? h('small', { class: t.status === 'open' && t.due_on < today() ? 'bad' : '' }, day(t.due_on)) : null,
      h('button.ghost.round', { 'aria-label': `Take off the list: ${t.title}`, onclick: () => api('/api/tasks', { body: { id: t.id, status: 'dropped' } }).then(fresh).catch(oops) }, icon('x')));
    const open = p.tasks.filter((t) => t.status === 'open'); const done = p.tasks.filter((t) => t.status === 'done');
    fill(todo, open.length ? h('div.rows', open.map(row)) : h('p.note', done.length ? 'All done.' : 'Nothing on the list yet.'), done.length ? h('details', h('summary', `Done (${done.length})`), h('div.rows', done.map(row))) : null);
  }
  function drawFound() {
    const s = p.scan; const start = () => api(`/api/projects/${id}/scan`, { method: 'POST' }).then(fresh).catch(oops);
    const button = (label) => h('button', { onclick: start }, icon('spark'), label);
    if (s?.state === 'running') return fill(found, h('p.loading', h('i.dot.live'), `${agentName(true)} is reading ${plural(s.chats, 'chat')}. You can leave this page.`));
    const short = s && (s.skipped || s.cut) ? h('p.note', [s.skipped ? `${plural(s.skipped, 'older chat')} did not fit this time.` : '', s.cut ? `Of ${plural(s.cut, 'long chat')}, only the latest part was read.` : ''].filter(Boolean).join(' ')) : null;
    if (s?.state === 'failed') return fill(found, h('p.note.bad', `That didn’t work: ${s.error}`), button('Try again'));
    if (s?.state !== 'done' || !s.items.length) return fill(found, button('Find what’s left to do in my chats'), s?.state === 'done' ? h('p.note', 'Nothing else is waiting from the last time your chats were read.') : null, s?.state === 'done' ? short : null);
    const rows = s.items.map((x) => { const tick = h('input', { type: 'checkbox', checked: true }); return { x, tick, el: h('label.item', tick, h('span.grow', h('strong', x.title), x.why ? h('small', x.why) : null, h('small', [x.chat ? `From “${x.chat}”` : '', x.due_on ? `Due ${day(x.due_on)}` : ''].filter(Boolean).join(' · ')))) }; });
    const yes = h('button.primary', { onclick: () => take(rows.filter((r) => r.tick.checked)) }); const count = () => { const n = rows.filter((r) => r.tick.checked).length; yes.textContent = `Add ${n} to my list`; yes.disabled = !n; };
    for (const r of rows) r.tick.addEventListener('change', count); count();
    const take = (some) => api(`/api/projects/${id}/scan/take`, { body: { titles: some.map((r) => r.x.title) } }).then(fresh).catch(oops);
    return fill(found, h('div.leftover', h('p', h('strong', `Found ${plural(rows.length, 'thing')} in ${plural(s.chats, 'chat')}. `), 'Untick what you don’t want.'), h('div.rows.ticks', rows.map((r) => r.el)), short, h('div.row', yes, h('button', { onclick: () => take([]) }, 'Skip them all'))));
  }
  async function drawChats() {
    const rows = await api(`/api/conversations?project=${id}`);
    fill(chats, rows.length ? h('div.rows', rows.map((c) => chatRow(c, true))) : h('p.note', 'No chats in here yet. Start one, or move one in from its menu.'));
  }
  async function fresh() { const now = await api(`/api/projects/${id}`); const same = JSON.stringify(now.scan) === JSON.stringify(p.scan); p = now; drawTodo(); if (!same || !found.firstChild) drawFound(); watch(); }
  /** The live line tells when the reading is done. If that line drops, this finds out too. */
  let timer = null; let left = false;
  function watch() { clearTimeout(timer); if (!left && p.scan?.state === 'running') timer = setTimeout(() => fresh().catch(watch), 3000); }

  fill(main, h('div.wrap.project', h('a.quiet', { href: '/projects' }, 'All projects'), h('div.title-row', h('h1', p.name), h('div.row', h('button.primary', { onclick: () => chat() }, icon('plus'), 'New chat'), more)),
    p.archived_at ? h('p.note', 'This project is archived.') : null, p.description ? h('p.lead', p.description) : null, p.goal ? h('p.goal', h('strong', 'Goal: '), p.goal) : null,
    h('section', h('h2', 'To do'), add, todo, found), h('section', h('h2', 'Chats'), chats), files.el));
  drawTodo(); drawFound(); watch(); await Promise.all([drawChats(), files.draw()]);
  const off = onLive((ev) => { if ((ev.type === 'project' && ev.project === id) || ev.type === 'home' || ev.type === 'back') fresh().catch(() => {}); });
  const leave = () => { left = true; off(); clearTimeout(timer); };
  const self = { leave, chatChanged: () => { if (location.pathname === '/projects/' + id) drawChats().catch(oops); } };
  return self;
}
