// The model button: which AI your agent thinks with, and a way to switch. It sits under the box you type in.
import { h, fill, icon, api, dialog, toast } from '../ui.js';
import { app, onLive, refreshSetup } from '../app.js';

/** One dropdown with the good ones of your connected accounts. `use` gets the account and the choice you made. */
export async function chooseModel(title, note, use, { current = true } = {}) {
  const box = h('div.models');
  const shut = dialog(title, box);
  const load = async (fresh) => {
    fill(box, h('p.note', 'Asking your accounts what they offer…'));
    let list;
    try { list = await api(`/api/setup/brain/options${fresh ? '?refresh=1' : ''}`); } catch (err) { fill(box, h('p', err.message)); return; }
    const all = list.flatMap((a) => a.choices.map((c) => ({ ...c, slug: a.slug })));
    const connect = h('p', h('a', { href: '/setup/brain', onclick: shut }, 'Connect another account'));
    if (!all.length) { fill(box, h('p.note', 'No account is connected yet.'), connect); return; }
    const at = current ? all.findIndex((c) => c.now) : -1;
    const option = (c) => h('option', { value: String(all.findIndex((x) => x.slug === c.slug && x.model === c.model && x.effort === c.effort)) }, c.label);
    const select = h('select', { 'aria-label': 'Model' }, at < 0 ? h('option', { value: '' }, 'Choose a model') : null,
      list.length > 1 ? list.map((a) => h('optgroup', { label: a.name }, a.choices.map((c) => option({ ...c, slug: a.slug })))) : all.map(option));
    select.value = at < 0 ? '' : String(at);
    const says = h('div.model-says', { role: 'status' });
    const about = (c) => fill(says, c ? [c.about ? h('p', c.about) : null, h('p', c.pays)] : null);
    about(all[at]);
    select.addEventListener('change', async () => {
      const c = all[Number(select.value)]; if (!select.value || !c) return;
      select.disabled = true; fill(says, h('p', `Switching to ${c.label}…`));
      try { await use(c.slug, c); shut(); } catch (err) { select.disabled = false; select.value = at < 0 ? '' : String(at); fill(says, h('p', err.message)); }
    });
    fill(box, h('p.note', note), h('div.model-row', select, h('button.link', { type: 'button', onclick: () => load(true) }, 'Refresh list')), says,
      h('details', h('summary', 'Compare models'), h('div.model-compare', list.map((a) => h('section', h('h3', a.name), h('p', a.choices[0]?.pays), a.choices.map((c) => h('div', h('strong', c.label), current && c.now ? h('span.note', ' (in use)') : null, c.about ? h('p', c.about) : null)))))), connect);
  };
  await load(false);
}

export async function switchModel(provider, { model, effort, label }) {
  const r = await api('/api/setup/brain/model', { body: { provider, model, effort } });
  toast(r.ok ? `Now thinking with ${label}` : r.error, { ms: 5000 });
  await refreshSetup(true);
}

export function modelButton() {
  const name = h('span');
  const el = h('button.ghost.model', { type: 'button', title: 'Change the AI it thinks with', onclick: () => chooseModel('AI for all chats and jobs', 'Choosing a model changes it right away for every chat and scheduled job. Your agent keeps its name, memory and skills.', switchModel) }, icon('sliders'), name);
  const draw = () => { const m = app.setup?.brain?.label; name.textContent = m || 'Connect an AI'; el.setAttribute('aria-label', m ? `Model: ${m}. Change it` : 'Connect an AI'); };
  let shown = false;
  const off = onLive((ev) => { shown ||= el.isConnected; if (shown && !el.isConnected) return off(); if (ev.type === 'setup-loaded') draw(); });
  draw();
  return el;
}
