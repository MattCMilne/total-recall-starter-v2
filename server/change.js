// Your agent changes the app it lives in: colors, name, menu, and pages of notes or links. No code, it shows right away, and one step back is kept.
import { audit, getKv, setKv } from './db.js';
import { getSettings, sanitizeSettings, saveSettings, BUILT_IN_PAGES } from './settings.js';
import { publish } from './live.js';

const bad = (text) => Object.assign(new Error(text), { status: 400 });
const COLORS = { main_color: 'accent', second_color: 'second', background: 'ground' };
const LOGO = ['logo', 'logoColors', 'logoWide', 'logoPlate'];
function hex(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v).trim()); if (!m) return null;
  return `#${(m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]).toUpperCase()}`;
}
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

const shown = (s) => ({
  app_name: s.brand.appName, letters: s.brand.logoText, has_logo: Boolean(s.brand.logo), main_color: s.brand.accent, second_color: s.brand.second || 'same as main', background: s.brand.ground || 'same as main',
  theme: s.brand.theme, time_zone: s.brand.timeZone, opens_first: s.home, menu: s.menu.map(({ key, title, hidden }) => ({ key, title, hidden })),
  own_pages: s.customPages.map((p) => ({ title: p.title, ...(p.kind === 'link' ? { link: p.url } : { text: p.body }) })),
});

export async function changeApp(userId, a = {}, via = '') {
  const cur = await getSettings(userId);
  if (a.undo === true) {
    const before = await getKv(userId, 'app_before'); if (!before) throw bad('There is nothing to undo.');
    for (const k of LOGO) before.brand[k] = cur.brand[k]; // the logo itself is kept somewhere else and never changed here
    return keep(userId, cur, before, via);
  }
  const brand = {};
  for (const [name, key] of Object.entries(COLORS)) {
    if (a[name] === undefined) continue;
    if (key !== 'accent' && (a[name] === '' || same(a[name], 'same as main'))) { brand[key] = ''; continue; }
    brand[key] = hex(a[name]); if (!brand[key]) throw bad(`${name} has to be a color code like #1D9BF0. Nothing was changed.`);
  }
  if (a.theme !== undefined) { if (!['light', 'dark', 'system'].includes(a.theme)) throw bad('theme is light, dark or system. Nothing was changed.'); brand.theme = a.theme; }
  if (a.app_name !== undefined) brand.appName = a.app_name;
  if (a.letters !== undefined) brand.logoText = a.letters;
  if (a.time_zone !== undefined) brand.timeZone = a.time_zone;

  let pages = cur.customPages; let menu = cur.menu;
  if (a.page) {
    const title = String(a.page.title || '').trim(); if (!title) throw bad('Give the page a title. Nothing was changed.');
    const old = pages.find((p) => same(p.title, title));
    if (a.page.remove === true) { if (!old) throw bad('There is no page of their own with that title.'); pages = pages.filter((p) => p !== old); } else {
      if (!old && pages.length >= 20) throw bad('There are 20 pages of their own already. Remove one first.');
      const { link, text } = a.page; if (link !== undefined && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(link)) throw bad('A link starts with https://. Nothing was changed.');
      let key = old?.key || `my-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'page'}`;
      for (let n = 2; !old && [...pages, ...BUILT_IN_PAGES].some((p) => p.key === key); n++) key = `${key.replace(/-\d+$/, '')}-${n}`;
      const page = { ...(old || { key, icon: link ? 'link' : 'page' }), title, ...(link !== undefined ? { kind: 'link', url: link } : text !== undefined ? { kind: 'note', body: text } : {}) };
      pages = old ? pages.map((p) => (p === old ? page : p)) : [...pages, page];
      if (!old) menu = [...menu, { key, title, icon: page.icon, hidden: false }];
    }
  }
  const find = (which) => { const m = menu.find((x) => same(x.key, which) || same(x.title, which)); if (!m) throw bad(`There is no page called “${String(which).slice(0, 60)}”. Nothing was changed.`); return m; };
  if (Array.isArray(a.menu)) {
    const first = []; // the ones named come first, in that order. The rest stay as they were.
    for (const x of a.menu) { const m = find(x?.page); if (!first.some((f) => f.key === m.key)) first.push({ ...m, ...(x.title ? { title: x.title } : {}), ...(typeof x.hidden === 'boolean' ? { hidden: x.hidden } : {}) }); }
    menu = [...first, ...menu.filter((m) => !first.some((f) => f.key === m.key))];
  }
  const home = a.opens_first === undefined ? undefined : find(a.opens_first).key;
  const next = sanitizeSettings({ brand, customPages: pages, menu, home }, cur);
  if (a.time_zone !== undefined && next.brand.timeZone !== a.time_zone) throw bad('That is not a time zone. It looks like America/New_York. Nothing was changed.');
  if (JSON.stringify(next) === JSON.stringify(cur)) return { changed: false, now: shown(cur) };
  return keep(userId, cur, next, via);
}
async function keep(userId, before, next, via) {
  await setKv(userId, 'app_before', before); await saveSettings(userId, next);
  await audit(userId, 'app.change', via); publish(userId, { type: 'settings' });
  return { changed: true, now: shown(next) };
}
