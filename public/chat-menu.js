import { sizeDialog } from './text-size.js';
import { h, icon, when, api, oops, dialog, field, menu, toast } from './ui.js';
import { app, go, loadChats } from './app.js';
import { itemRow } from './item-menu.js';

export function chatRow(chat, phone = false) {
  const href = '/chat/' + chat.id;
  const link = h(phone ? 'a.item' : 'a', { href, title: chat.title, 'aria-current': location.pathname === href ? 'page' : null },
    phone ? icon('chat') : null, h('span.grow', chat.title),
    chat.unread ? h('i.unread', { role: 'img', 'aria-label': 'Unread answer' }) : null,
    phone ? h('small', when(chat.updated_at)) : null,
    [...app.working.values()].includes(chat.id) ? h('i.dot.live') : null);
  return itemRow(link, chat.title, (anchor) => chatMenu(anchor, chat), chat.starred);
}

async function patch(chat, body) {
  const row = await api('/api/conversations/' + chat.id, { method: 'PATCH', body });
  Object.assign(chat, row);
  app.page?.chatChanged?.(row);
  loadChats();
}

function rename(chat) {
  const input = h('input', { value: chat.title, maxlength: 120, required: true });
  const shut = dialog('Rename chat', h('form', { onsubmit: (e) => {
    e.preventDefault(); patch(chat, { title: input.value }).then(shut).catch(oops);
  } }, field('Name', input), h('div.row.end', h('button.primary', 'Save'))));
  input.select();
}

async function archiveChat(chat) {
  await patch(chat, { archived: true });
  toast('Archived', { action: () => patch(chat, { archived: false }).then(() => go('/chat/' + chat.id)).catch(oops), label: 'Undo' });
  if (location.pathname === '/chat/' + chat.id) go('/chat');
}

async function sameProject(chat) {
  const c = await api('/api/conversations', { body: { projectId: chat.project_id } });
  loadChats(); go('/chat/' + c.id);
}

export function chatMenu(anchor, chat, find) {
  menu(anchor, [
    { icon: 'star', label: chat.starred ? 'Remove star' : 'Star', run: () => patch(chat, { starred: !chat.starred }).catch(oops) },
    { icon: 'pencil', label: 'Rename', run: () => rename(chat) },
    { icon: 'folder', label: chat.project_id ? 'Move or remove from project' : 'Add to project', run: () => chooseProject(chat).catch(oops) },
    chat.project_id && { icon: 'plus', label: 'New chat in this project', run: () => sameProject(chat).catch(oops) },
    find && { icon: 'search', label: 'Find in chat', run: find },
    { icon: 'sliders', label: 'Text size', run: sizeDialog },
    chat.archived_at ? { icon: 'restore', label: 'Restore', apart: true, run: () => patch(chat, { archived: false }).catch(oops) }
      : { icon: 'archive', label: 'Archive', apart: true, run: () => archiveChat(chat).catch(oops) },
  ]);
}

export function projectButton(chat) {
  const name = chat.project_name || 'Add to project';
  return h(`button.ghost.project-chip${chat.project_id ? '' : '.none'}`, { title: name, 'aria-label': 'Project: ' + name, onclick: () => chooseProject(chat).catch(oops) },
    icon('folder'), h('span', name));
}

async function chooseProject(chat) {
  const list = await api('/api/projects');
  const move = async (id) => {
    await patch(chat, { projectId: id });
    close();
  };
  const input = h('input', { required: true, maxlength: 120, placeholder: 'Project name', 'aria-label': 'Project name' });
  const create = h('button.primary', 'Create');
  const form = h('form.row', { hidden: true, onsubmit: async (e) => {
    e.preventDefault();
    if (create.disabled) return;
    create.disabled = true;
    try {
      const p = await api('/api/projects', { body: { name: input.value } });
      await move(p.id);
    } catch (err) { oops(err); } finally { create.disabled = false; }
  } }, input, create);
  const add = h('button', { onclick: () => { add.hidden = true; form.hidden = false; input.focus(); } }, icon('plus'), 'New project');
  const choices = chat.project_id ? [{ id: null, name: 'Remove from project' }, ...list] : list;
  const close = dialog('Project', h('div', h('div.rows', choices.map((p) =>
    h('button.item', { onclick: () => move(p.id).catch(oops) }, icon(p.id ? 'folder' : 'x'), h('span.grow', p.name),
      chat.project_id === p.id ? icon('check') : null))), add, form));
}
