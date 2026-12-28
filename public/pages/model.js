// The model button: which AI your agent thinks with, and a way to switch. It sits under the box you type in.
import { h, fill, icon, api, dialog, doing, toast } from '../ui.js';
import { app, onLive, refreshSetup } from '../app.js';

/** Every model your connected accounts offer. `use` gets the account and the model you pressed. */
export async function chooseModel(title, note, use) {
  const box = h('div', h('p.note', 'Asking your accounts what they offer…'));
  const shut = dialog(title, box);
  let list;
  try { list = await api('/api/setup/brain/options'); } catch (err) { fill(box, h('p', err.message)); return; }
  const now = app.setup?.brain;
  fill(box, h('p', note),
    list.map((p) => h('div', h('h3', p.name), h('div.rows', p.models.map((m) => doing('button.item', m === now?.model && p.slug === now?.provider ? `${m} (in use)` : m, async () => { await use(p.slug, m); shut(); }, 'Switching…'))))),
    list.length ? null : h('p.note', 'No account is connected yet.'),
    h('p', h('a', { href: '/setup/brain', onclick: shut }, 'Connect another account')));
}

export async function switchModel(provider, model) {
  const r = await api('/api/setup/brain/model', { body: { provider, model } });
  toast(r.ok ? `Now thinking with ${model}` : r.error, { ms: 5000 });
  await refreshSetup(true);
}

export function modelButton() {
  const name = h('span');
  const el = h('button.ghost.model', { type: 'button', title: 'Change the AI it thinks with', onclick: () => chooseModel('Which AI should it think with?', 'This changes it for all your chats and jobs. Your agent keeps its name, memory and skills.', switchModel) }, icon('spark'), name);
  const draw = () => { const m = app.setup?.brain?.model; name.textContent = m || 'Connect an AI'; el.setAttribute('aria-label', m ? `Model: ${m}. Change it` : 'Connect an AI'); };
  let shown = false;
  const off = onLive((ev) => { shown ||= el.isConnected; if (shown && !el.isConnected) return off(); if (ev.type === 'setup-loaded') draw(); });
  draw();
  return el;
}
