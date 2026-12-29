import { h, api, fill } from './ui.js';
import { chatRow } from './chat-menu.js';
import { app } from './app.js';

export function chatList(phone = false) {
  const input = h('input.chat-search', { type: 'search', value: '', placeholder: 'Search chats', 'aria-label': 'Search chats', maxlength: 120 });
  const rows = h(phone ? 'div.rows' : 'div.side-chats');
  let timer, version = 0, matches = null;
  const draw = () => {
    const list = matches || app.chats;
    const scroll = rows.scrollTop;
    fill(rows, list.length ? list.map((c) => chatRow(c, phone)) : matches ? h('p.note', 'No chats found.') : null);
    rows.scrollTop = scroll;
  };
  function refresh() {
    const q = input.value.trim();
    const current = ++version;
    clearTimeout(timer);
    if (!q) { matches = null; draw(); return; }
    timer = setTimeout(async () => {
      const result = await api('/api/conversations?q=' + encodeURIComponent(q)).catch(() => null);
      if (current !== version) return;
      if (!result) { fill(rows, h('p.note', 'Could not search. Try again.')); return; }
      matches = result;
      draw();
    }, 220);
  }
  input.addEventListener('input', refresh);
  return { input, rows, refresh, draw };
}
