// The people your agent should know before it writes to them.
import { h, fill, icon, api, toast, oops, field, dialog, confirmBox, day, today, plural, empty } from '../ui.js';
import { agentName } from '../app.js';

export async function show(main, id) {
  const q = h('input.search', { type: 'search', placeholder: 'Find someone', 'aria-label': 'Find someone' });
  const rows = h('div.rows');
  let list = [];
  const draw = () => {
    const w = q.value.trim().toLowerCase();
    const shown = list.filter((p) => !w || [p.name, p.relationship, ...p.aliases, ...p.emails, ...p.phones].join(' ').toLowerCase().includes(w));
    fill(rows, shown.map((p) => h('button.item', { onclick: () => personForm(p, load) }, h('span.face', p.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()), h('span.grow', h('strong', p.name), h('small', p.relationship || 'No note yet')), h('small', plural(p.facts.length, 'fact')))),
      !list.length ? empty('Nobody here yet', `Add the people you talk to most. ${agentName(true)} reads their page before it writes to them.`, h('a.button.primary', { href: `/chat?say=${encodeURIComponent('Use the learn-my-people skill. Find the people I talk about most in my history, then ask me about them one at a time.')}` }, `Let ${agentName()} find them`)) : !shown.length ? h('p.note', 'Nobody by that name.') : null);
  };
  const load = async () => { list = await api('/api/people'); draw(); };
  fill(main, h('div.wrap', h('div.title-row', h('h1', 'People'), h('button.primary', { onclick: () => personForm({}, load) }, icon('plus'), 'Add someone')), h('div.search-row', icon('search'), q), rows));
  q.addEventListener('input', draw);
  await load();
  const one = list.find((p) => p.id === id); if (one) personForm(one, load);
  return {};
}

export function personForm(p, after) {
  const f = {
    name: h('input', { value: p.name || '', maxlength: 120, required: true }), rel: h('input', { value: p.relationship || '', maxlength: 300, placeholder: 'Best customer, since 2021' }), how: h('textarea', { rows: 2, maxlength: 1500, placeholder: 'Short and warm. First name. Never pushy.' }),
    emails: h('input', { value: (p.emails || []).join(', ') }), phones: h('input', { value: (p.phones || []).join(', ') }), aliases: h('input', { value: (p.aliases || []).join(', '), placeholder: 'Mom, Bob from the bank' }), notes: h('textarea', { rows: 3, maxlength: 8000 }),
  };
  f.how.value = p.how_to_talk || ''; f.notes.value = p.notes || '';
  let facts = [...(p.facts || [])];
  const factBox = h('div.rows'); const add = h('input', { placeholder: 'Daughter Emma starts college in August' });
  const drawFacts = () => fill(factBox, facts.map((x) => h('div.item', h('span.grow', x.text), h('small', day(x.date)), h('button.ghost.round', { type: 'button', 'aria-label': 'Remove', onclick: () => { facts = facts.filter((y) => y !== x); drawFacts(); } }, icon('x')))));
  const push = () => { const t = add.value.trim(); if (t) { facts.push({ text: t, date: today() }); add.value = ''; drawFacts(); } };
  add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); push(); } });
  drawFacts();
  const shut = dialog(p.id ? p.name : 'Add someone', h('form', { onsubmit: async (e) => {
    e.preventDefault(); push();
    try { await api('/api/people', { body: { id: p.id, name: f.name.value, relationship: f.rel.value, how_to_talk: f.how.value, emails: f.emails.value, phones: f.phones.value, aliases: f.aliases.value, notes: f.notes.value, facts, replaceFacts: true } }); shut(); toast('Saved'); after?.(); } catch (err) { oops(err); }
  } }, h('div.pair', field('Name', f.name), field('Who are they to you?', f.rel)), field('How do you talk to them?', f.how), h('div.field', h('span', 'Things to remember'), factBox, h('div.row', add, h('button', { type: 'button', onclick: push }, 'Add'))),
  h('div.pair', field('Email', f.emails), field('Phone', f.phones)), field('Also known as', f.aliases), field('Notes', f.notes),
  h('div.row.end', p.id ? h('button.bad', { type: 'button', onclick: async () => { if (await confirmBox(`Remove ${p.name}?`, 'Their page goes away. Your chats stay. For nine days, System check can bring it back.', 'Remove', { danger: true })) { await api(`/api/people/${p.id}`, { method: 'DELETE' }).catch(oops); shut(); after?.(); } } }, 'Remove') : null, h('button.primary', { type: 'submit' }, 'Save'))), { wide: true });
}
