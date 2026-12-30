// Home: what needs you, what today looks like, and a box to ask anything.
import { h, fill, icon, api, md, oops, due, when, dialog, field, plural } from '../ui.js';
import { app, go, onLive, loadChats, agentName, setProblems } from '../app.js';
import { composer, approvalSlip } from './chat.js';
import { okSlip } from './ok.js';
import { stats, week, spots, forNow, unfinished } from '../dashboard.js';

export async function show(main) {
  const body = h('div.dash');
  const recent = h('details.recent', { open: true });
  function continueChats() {
    const chats = [...app.chats].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 3);
    recent.hidden = !chats.length;
    fill(recent, h('summary', 'Continue a chat'), chats.map((c) => h('a.item', { href: '/chat/' + c.id }, icon('chat'), h('span.grow', c.title), h('small', when(c.updated_at)))));
  }
  continueChats();
  const hour = new Date().getHours();
  const name = (app.setup?.owner || app.me.name || '').split(' ')[0];
  const hello = `${hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}${name ? `, ${name}` : ''}`;
  const write = composer({ placeholder: `Ask ${agentName()} anything`, onsent: (id) => { loadChats(); go(`/chat/${id}`); } });
  fill(main, h('div.wrap.home', h('div.welcome', h('h1', hello), h('p.lead', new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })), write), body));

  let trouble = []; let apps = null;
  async function draw() {
    const r = await api('/api/home');
    const s = app.setup;
    const step = s?.steps.find((x) => x.key === s.next);
    const brief = r.cards.find((c) => c.key === 'brief');
    const cards = r.cards.filter((c) => c !== brief);
    fill(body,
      r.approvals.map((a) => approvalSlip(a, { chat: a.chat, title: a.title })),
      r.oks.map((x) => okSlip(x, { chat: x.chat, title: x.chat_title })),
      s?.course && s.done < s.of ? h('a.nextstep', { href: s.course, target: '_blank', rel: 'noopener' }, h('span.grow', h('strong', 'Go to your next lesson'), h('small', 'It opens in AI Command Center and tells you what to do here.')), icon('next')) :
      s && s.done < s.of && step ? h('a.nextstep', { href: `/setup/${step.key}` }, h('span.num', String(step.n)), h('span.grow', h('strong', step.title), h('small', step.now)), h('span', `${s.done} of ${s.of} done`), icon('next')) : null,
      unfinished(r) ? forNow(r, s?.course) : null,
      stats(r),
      h('div.board', h('div.board-main',
      trouble.length ? h('section.panel', h('h2', 'Needs a look'), h('div.rows', [...trouble].sort((a, b) => (b.state === 'bad') - (a.state === 'bad')).map((p) => h('a.item', { href: p.go || '/check' }, h(`i.dot.${p.state}`), h('span.grow', h('strong', p.detail), h('small', p.fix)), icon('next'))))) : null,
      brief ? h('section.panel', h('h2', brief.title, h('small', when(brief.receivedAt))), md(brief.detail || brief.value || '')) : null,
      h('section.panel', { id: 'list' }, h('h2', 'On the list', h('button.ghost.round', { 'aria-label': 'Add to the list', onclick: () => edit({}) }, icon('plus'))), list(r.tasks)),
      r.textsWaiting ? h('a.item', { href: '/texts' }, icon('phone'), h('span.grow', `${plural(r.textsWaiting, 'person', 'people')} texted your business line`)) : null,
      ),
      h('div.board-side', week(r), recent)),
      h('div.spots', cards.map((c) => h('div.card', h('div.card-head', h('strong', c.title), h('button.ghost.round', { 'aria-label': `Remove ${c.title}`, onclick: () => api(`/api/home/cards/${encodeURIComponent(c.key)}`, { method: 'DELETE' }).then(draw).catch(oops) }, icon('x'))), c.value ? h('div.big', c.value) : null, c.detail ? md(c.detail) : null, c.items?.length ? h('ul', c.items.map((i) => h('li', i))) : null, h('small', `${c.source}, ${when(c.receivedAt)}`))), spots(r, apps)),
      unfinished(r) ? null : forNow(r, s?.course));
  }
  function list(tasks) {
    if (!tasks.length) return h('p.note', `Nothing owed to anyone. Tell ${agentName()} “remind me to…” and it lands here.`);
    return h('div.rows', tasks.map((t) => {
      const d = due(t.due_on);
      return h('div.item.task', h('button.tick', { 'aria-label': `Done: ${t.title}`, onclick: async (e) => { e.currentTarget.classList.add('on'); await api('/api/tasks', { body: { id: t.id, status: 'done' } }).catch(oops); setTimeout(() => draw().catch(oops), 350); } }, icon('check')),
        h('button.grow.plain', { onclick: () => edit(t) }, h('span', t.title), t.person ? h('small', t.person) : null), d.text ? h(`small.due${d.late ? '.late' : d.today ? '.today' : ''}`, d.text) : null);
    }));
  }
  function edit(t) {
    const title = h('input', { value: t.title || '', maxlength: 300, required: true });
    const person = h('input', { value: t.person || '', maxlength: 120 });
    const day = h('input', { type: 'date', value: t.due_on || '' });
    const detail = h('textarea', { rows: 3 }); detail.value = t.detail || '';
    const save = async (extra) => { await api('/api/tasks', { body: { id: t.id, title: title.value, person: person.value, due_on: day.value || null, detail: detail.value, ...extra } }); shut(); draw(); };
    const shut = dialog(t.id ? 'Change this' : 'Add to the list', h('form', { onsubmit: (e) => { e.preventDefault(); save().catch(oops); } }, field('What', title), field('For whom', person), field('By when', day), field('Notes', detail),
      h('div.row.end', t.id ? h('button.bad', { type: 'button', onclick: () => save({ status: 'dropped' }).catch(oops) }, 'Drop it') : null, h('button.primary', { type: 'submit' }, 'Save'))));
  }
  await draw();
  continueChats(); // The chat list may have arrived during the first Home request.
  api('/api/health').then((x) => { trouble = x.problems; setProblems(trouble.length); return draw(); }).catch(() => {});
  api('/api/home/apps').then((x) => { apps = x; return draw(); }).catch(() => {});
  const off = onLive((ev) => { if (['chats-loaded', 'title'].includes(ev.type)) continueChats(); if (['home', 'approval', 'setup-loaded', 'back'].includes(ev.type)) draw().catch(() => {}); });
  return { leave: () => { off(); write.disconnect?.(); } };
}
