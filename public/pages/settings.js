// How your app looks, what is in the menu, and your password.
import { h, fill, icon, api, toast, oops, doing, field, dialog, confirmBox, ICON_NAMES } from '../ui.js';
import { app, applyLook, drawFrame, signOut, agentName } from '../app.js';

const COLORS = ['#1D9BF0', '#0E8A6A', '#5B5BD6', '#C2410C', '#B4256B', '#8A6D00', '#334155'];
export async function show(main) {
  const s = structuredClone(app.settings);
  const save = async (part, quiet) => { const r = await api('/api/settings', { method: 'PUT', body: part }); app.settings = r.settings; Object.assign(s, structuredClone(r.settings)); applyLook(s.brand); drawFrame(); if (!quiet) toast('Saved'); };
  const name = h('input', { value: s.brand.appName, maxlength: 40 }); const zone = h('select', (Intl.supportedValuesOf?.('timeZone') || [s.brand.timeZone]).map((z) => h('option', { value: z }, z.replace(/_/g, ' ')))); zone.value = s.brand.timeZone;
  const custom = h('input', { type: 'color', value: s.brand.accent, 'aria-label': 'Any color' });
  const swatches = h('div.swatches'); const drawColors = () => { custom.value = s.brand.accent; fill(swatches, COLORS.map((c) => h('button', { style: `background:${c}`, 'aria-label': `Color ${c}`, 'aria-pressed': String(c === s.brand.accent), onclick: () => save({ brand: { accent: c } }, true).then(drawColors).catch(oops) })), custom); };
  custom.addEventListener('change', () => save({ brand: { accent: custom.value } }, true).then(drawColors).catch(oops));
  const theme = h('select', [['system', 'Like my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v }, t))); theme.value = s.brand.theme; theme.addEventListener('change', () => save({ brand: { theme: theme.value } }, true).catch(oops));
  const letters = h('input', { value: s.brand.logoText, maxlength: 3, autocapitalize: 'characters', class: 'short' }); const tile = h('span.tile.big', s.brand.logoText); const redraw = () => { name.value = s.brand.appName; letters.value = s.brand.logoText; tile.textContent = s.brand.logoText; };
  name.addEventListener('change', () => save({ brand: { appName: name.value } }).then(redraw).catch(oops)); letters.addEventListener('change', () => save({ brand: { logoText: letters.value } }).then(redraw).catch(oops)); zone.addEventListener('change', () => save({ brand: { timeZone: zone.value } }).catch(oops));
  const items = h('div.rows');
  const drawMenu = () => fill(items, s.menu.map((m, i) => h('div.item', icon(m.icon), h('span.grow', m.title, s.home === m.key ? h('small', 'Opens first') : null),
    h('button.ghost.round', { disabled: i === 0, 'aria-label': 'Move up', onclick: () => { s.menu.splice(i - 1, 0, ...s.menu.splice(i, 1)); push(); } }, icon('down', 'flip')), h('button.ghost', { onclick: () => { m.hidden = !m.hidden; push(); } }, m.hidden ? 'Show' : 'Hide'), h('button.ghost', { onclick: () => change(m) }, 'Change'))));
  const push = () => save({ menu: s.menu, customPages: s.customPages, home: s.home }, true).then(drawMenu).catch(oops);
  function change(m) {
    const page = s.customPages.find((p) => p.key === m.key); const isNew = !s.menu.includes(m);
    const t = h('input', { value: m.title || '', maxlength: 40, required: true }); const ic = h('select', ICON_NAMES.map((n) => h('option', { value: n }, n))); ic.value = m.icon || 'page';
    const kind = h('select', h('option', { value: 'note' }, 'A page I write'), h('option', { value: 'link' }, 'A link to a website')); const url = h('input', { type: 'url', placeholder: 'https://', value: page?.url || '' }); const text = h('textarea', { rows: 8 }); text.value = page?.body || ''; kind.value = page?.kind || 'note';
    const own = isNew || page; const u = field('Address', url); const b = field('What is on it', text); const flip = () => { u.hidden = kind.value !== 'link'; b.hidden = kind.value === 'link'; }; kind.addEventListener('change', flip); flip();
    const first = h('input', { type: 'checkbox' }); first.checked = s.home === m.key;
    const shut = dialog(isNew ? 'Add a page' : m.title, h('form', { onsubmit: (e) => {
      e.preventDefault(); const key = m.key || `p-${Date.now().toString(36)}`;
      if (own) { const p = { key, title: t.value, icon: ic.value, kind: kind.value, url: url.value, body: text.value }; if (page) Object.assign(page, p); else s.customPages.push(p); }
      if (isNew) s.menu.push({ key, title: t.value, icon: ic.value, hidden: false }); else Object.assign(m, { title: t.value, icon: ic.value });
      if (first.checked) s.home = key; else if (s.home === key) s.home = 'home';
      shut(); push();
    } }, field('Name', t), field('Icon', ic), own ? [field('Kind', kind), u, b] : null, h('label.tickrow', first, 'Open this first'), h('div.row.end', page ? h('button.bad', { type: 'button', onclick: async () => { if (await confirmBox(`Delete ${m.title}?`, 'The page and what is on it are gone.', 'Delete', { danger: true })) { s.customPages = s.customPages.filter((p) => p !== page); s.menu = s.menu.filter((x) => x !== m); shut(); push(); } } }, 'Delete') : null, h('button.primary', 'Save'))));
  }
  function password() {
    const a = h('input', { type: 'password', autocomplete: 'current-password' }); const b = h('input', { type: 'password', autocomplete: 'new-password', minlength: 10 });
    const shut = dialog('Change your password', h('form', { onsubmit: (e) => { e.preventDefault(); api('/api/password', { body: { current: a.value, next: b.value } }).then((r) => { shut(); toast(r.signedOut ? `Changed. ${r.signedOut === 1 ? 'One other device has' : `${r.signedOut} other devices have`} to sign in again.` : 'Changed', { ms: 6000 }); }).catch(oops); } }, field('Current password', a), field('New password', b, 'At least 10 characters. Every other phone and computer has to sign in again.'), h('div.row.end', h('button.primary', 'Change it'))));
  }
  drawColors(); drawMenu();
  fill(main, h('div.wrap', h('h1', 'Settings'),
    h('section', h('h2', 'Look'), field('Name of your app', name), field('Its letters', h('div.row', tile, letters), 'One to three. They are on the icon, and next to the name.'), h('div.field', h('span', 'Color'), swatches), field('Light or dark', theme), field('Time zone', zone, 'Your mornings, your due dates, and what your agent calls today.')),
    h('section', h('h2', agentName(true)), h('p', 'Its name, voice and rules live in Setup.'), h('a.button', { href: '/setup/you' }, 'Change who it is')),
    h('section', h('h2', 'Menu', h('button', { onclick: () => change({}) }, icon('plus'), 'Add a page')), items),
    h('section', h('h2', 'You'), h('p', app.me.email), h('div.row', h('button', { onclick: password }, 'Change password'), doing('button', 'Sign out', signOut, 'Signing out…')))));
  return {};
}
