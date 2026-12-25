// Business texts through your own Telnyx number. Hidden from the menu until you want it.
import { h, fill, icon, api, oops, when, empty, plural } from '../ui.js';
import { go } from '../app.js';

export async function show(main, peer) {
  const r = await api('/api/texts');
  if (!peer) {
    const to = h('input', { type: 'tel', placeholder: '+1 555 123 4567', 'aria-label': 'Number' });
    fill(main, h('div.wrap', h('h1', 'Business texts'), h('p.note', h(`i.dot.${{ connected: 'ok', pending: 'warn' }[r.status.state] || ''}`), r.status.detail),
      r.status.state === 'not_connected' ? empty('Not set up yet', 'This is for texting customers from a business number of your own. Your agent’s own phone line is in Setup, step 5. See docs/TEXTING.md for how to switch this on.') : [h('form.row', { onsubmit: (e) => { e.preventDefault(); const n = to.value.replace(/[^\d+]/g, ''); go(`/texts/${encodeURIComponent(n.startsWith('+') ? n : `+1${n}`)}`); } }, to, h('button.primary', 'New text')),
        h('div.rows', r.threads.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map((t) => h('a.item', { href: `/texts/${encodeURIComponent(t.peer)}` }, h(`i.dot${t.unread ? '.live' : ''}`), h('span.grow', h('strong', t.peer), h('small', `${t.direction === 'outbound' ? 'You: ' : ''}${t.body}`)), h('small', t.unread ? plural(t.unread, 'new text') : when(t.created_at)))))]));
    return {};
  }
  const log = h('div.log'); const box = h('textarea', { rows: 1, placeholder: 'Text message', 'aria-label': 'Text message', maxlength: 1600 }); let id = null;
  const load = async () => {
    const t = await api(`/api/texts/${encodeURIComponent(peer)}`);
    fill(log, t.messages.map((m) => h(`div.msg.${m.direction === 'outbound' ? 'me' : 'them'}`, h('div.bubble', m.body), h('small.note', m.error || `${m.status.replace(/_/g, ' ')}, ${when(m.created_at)}`))), t.optedOut ? h('p.note.center', 'This person texted STOP. You can text them again after they text START.') : null);
    box.disabled = t.optedOut || t.status.state !== 'connected'; scroll.scrollTop = scroll.scrollHeight;
  };
  const send = async () => { if (!box.value.trim() || box.disabled) return; id ||= crypto.randomUUID(); box.disabled = true; try { await api('/api/texts', { body: { to: peer, text: box.value, requestId: id } }); box.value = ''; id = null; } catch (err) { oops(err); } await load().catch(oops); box.focus(); };
  const scroll = h('div.scroll', log);
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  fill(main, h('header.bar', h('a.button.ghost.round', { href: '/texts', 'aria-label': 'All texts' }, icon('back')), h('h1', peer)), scroll, h('div.dock', h('div.composer', h('div.composer-row', box, h('button.send', { 'aria-label': 'Send', onclick: send }, icon('send'))))));
  await load();
  const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 6000);
  return { leave: () => clearInterval(t) };
}
