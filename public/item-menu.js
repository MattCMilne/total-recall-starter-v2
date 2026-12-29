import { h, icon, menu, api, oops } from './ui.js';
import { app, drawFrame } from './app.js';

export const visiblePages = (items) => items.filter((m) => !m.hidden).sort((a, b) => Number(!!b.starred) - Number(!!a.starred));

// A normal tap still follows the link. Cancel a hold when the finger starts scrolling.
export function shortcuts(el, open) {
  let timer, start, held = false;
  const cancel = () => clearTimeout(timer);
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault(); cancel();
    if (!held) open();
  });
  el.addEventListener('pointerdown', (e) => {
    held = false;
    if (e.pointerType !== 'touch') return;
    start = e;
    timer = setTimeout(() => { held = true; open(); }, 550);
  });
  el.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(start.clientX - e.clientX, start.clientY - e.clientY) > 9) cancel();
  });
  for (const name of ['pointerup', 'pointercancel']) el.addEventListener(name, cancel);
  el.addEventListener('click', (e) => {
    if (held) { held = false; e.preventDefault(); e.stopPropagation(); }
  }, true);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); open(); }
  });
  return el;
}

export function itemRow(link, title, open, starred) {
  const dots = h('button.ghost.round.item-dots', { 'aria-label': 'Options for ' + title, 'aria-haspopup': 'menu', onclick: () => open(dots) }, icon('dots'));
  return shortcuts(h('div.item-row', link, starred ? h('i.pinned', { 'aria-label': 'Starred' }, icon('star')) : null, dots), () => open(dots));
}

export function pageMenu(anchor, page, after) {
  async function change(part) {
    const menu = app.settings.menu.map((m) => m.key === page.key ? { ...m, ...part } : m);
    const r = await api('/api/settings', { method: 'PUT', body: { menu } });
    app.settings = r.settings;
    drawFrame(); app.page?.settingsChanged?.(); after?.();
  }
  menu(anchor, [
    { icon: 'star', label: page.starred ? 'Remove star' : 'Star', run: () => change({ starred: !page.starred }).catch(oops) },
    { icon: 'archive', label: 'Archive', run: () => change({ hidden: true }).catch(oops) },
  ]);
}
