// Projects keep chats about the same thing together.
import { h, fill, icon, api, oops, field, dialog, confirmBox, when, plural, empty } from '../ui.js';
import { go, loadChats } from '../app.js';

function form(p, after) {
  const name = h('input', { value: p.name || '', maxlength: 120, required: true }); const about = h('textarea', { rows: 3, maxlength: 2000 }); about.value = p.description || '';
  const shut = dialog(p.id ? 'Change this project' : 'New project', h('form', { onsubmit: (e) => { e.preventDefault(); api(p.id ? `/api/projects/${p.id}` : '/api/projects', { method: p.id ? 'PATCH' : 'POST', body: { name: name.value, description: about.value } }).then((r) => { shut(); after(r); }).catch(oops); } }, field('Name', name), field('What is it about?', about), h('div.row.end', h('button.primary', 'Save'))));
}
export async function show(main, id) {
  const all = await api('/api/projects');
  const p = all.find((x) => x.id === id);
  if (id && !p) { go('/projects', { replace: true }); return {}; }
  if (!p) {
    fill(main, h('div.wrap', h('div.title-row', h('h1', 'Projects'), h('button.primary', { onclick: () => form({}, (r) => go(`/projects/${r.id}`)) }, icon('plus'), 'New project')),
      all.length ? h('div.rows', all.map((x) => h('a.item', { href: `/projects/${x.id}` }, icon('folder'), h('span.grow', h('strong', x.name), h('small', x.description)), h('small', plural(x.chat_count, 'chat'))))) : empty('No projects yet', 'Make one for anything with more than a few chats: a client, a launch, a house you are building.')));
    return {};
  }
  const chats = await api(`/api/conversations?project=${p.id}`);
  fill(main, h('div.wrap', h('a.quiet', { href: '/projects' }, 'All projects'), h('div.title-row', h('h1', p.name), h('div.row', h('button', { onclick: () => form(p, () => show(main, id)) }, icon('pencil'), 'Change'),
    h('button.primary', { onclick: async () => { const c = await api('/api/conversations', { body: { projectId: p.id } }).catch(oops); if (c) { loadChats(); go(`/chat/${c.id}`); } } }, icon('plus'), 'New chat'))), p.description ? h('p.lead', p.description) : null,
  chats.length ? h('div.rows', chats.map((c) => h('a.item', { href: `/chat/${c.id}` }, icon(c.starred ? 'star' : 'chat', c.starred ? 'on' : ''), h('span.grow', c.title), h('small', when(c.updated_at))))) : h('p.note', 'No chats in here yet. Start one, or move one in from its menu.'),
  h('p', h('button.link', { onclick: async () => { if (await confirmBox('Remove this project?', 'Its chats stay. They just lose the label.', 'Remove')) { await api(`/api/projects/${p.id}`, { method: 'DELETE' }).catch(oops); go('/projects'); } } }, 'Remove this project'))));
  return {};
}
