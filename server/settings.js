import { one, q } from './db.js';

// How your app looks and what is in its menu. Saved per owner, never hard-coded.
export const BUILT_IN_PAGES = [
  { key: 'home', title: 'Home', icon: 'home' },
  { key: 'chat', title: 'Chat', icon: 'chat' },
  { key: 'library', title: 'Library', icon: 'book' },
  { key: 'people', title: 'People', icon: 'people' },
  { key: 'projects', title: 'Projects', icon: 'folder' },
  { key: 'connections', title: 'Connections', icon: 'plug' },
  { key: 'computer', title: 'Computer', icon: 'screen', hidden: !(process.env.COMPUTER_URL && process.env.COMPUTER_KEY) },
  { key: 'texts', title: 'Business texts', icon: 'phone', hidden: true },
];
const RENAMED = { dashboard: 'home' }; // version 1 called it Dashboard

export const DEFAULT_SETTINGS = {
  brand: { appName: 'Total Recall', agentName: 'My agent', accent: '#1D9BF0', second: '', ground: '', logo: '', logoColors: [], logoWide: false, logoPlate: 'light', logoText: 'TR', theme: 'system', timeZone: process.env.TZ && process.env.TZ !== 'UTC' ? process.env.TZ : 'America/New_York' },
  home: 'home',
  menu: BUILT_IN_PAGES.map((p) => ({ key: p.key, title: p.title, icon: p.icon, hidden: Boolean(p.hidden) })),
  customPages: [], // { key, title, icon, kind: 'note' | 'link', body?, url? }
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const KEY = /^[a-z0-9_-]{1,40}$/;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);

/** "Rivera Local" is RL. One word gives one letter. */
export const initials = (name) => (String(name).match(/[\p{L}\p{N}]+/gu) || ['T', 'R']).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();

/** Every page is in the menu exactly once. New ones go to the end. */
function fullMenu(menu, customPages) {
  const known = [...BUILT_IN_PAGES, ...customPages];
  const out = [];
  for (const m of Array.isArray(menu) ? menu : []) {
    const key = RENAMED[m?.key] || m?.key;
    const p = known.find((x) => x.key === key);
    if (!p || out.some((x) => x.key === key)) continue;
    const title = RENAMED[m.key] && m.title === 'Dashboard' ? p.title : clean(m.title, 40) || p.title;
    out.push({ key, title, icon: clean(m.icon, 20) || p.icon, hidden: Boolean(m.hidden), starred: m.starred === true });
  }
  for (const p of known) if (!out.some((x) => x.key === p.key)) out.push({ key: p.key, title: p.title, icon: p.icon, hidden: Boolean(p.hidden) });
  return out;
}

function merge(saved) {
  const s = saved || {};
  const customPages = Array.isArray(s.customPages) ? s.customPages : [];
  const home = RENAMED[s.home] || s.home;
  const brand = { ...DEFAULT_SETTINGS.brand, ...(s.brand || {}) };
  // Before the letters showed up anywhere, everybody had TR saved. With a name of your own they follow the name.
  if (brand.logoText === DEFAULT_SETTINGS.brand.logoText && brand.appName !== DEFAULT_SETTINGS.brand.appName) brand.logoText = initials(brand.appName);
  return {
    brand,
    customPages,
    menu: fullMenu(s.menu || DEFAULT_SETTINGS.menu, customPages),
    home: [...BUILT_IN_PAGES, ...customPages].some((p) => p.key === home) ? home : 'home',
  };
}
export const getSettings = async (userId) => merge((await one('SELECT data FROM settings WHERE user_id = $1', [userId]))?.data);
/** The clock on the owner's wall. Every day this app says out loud is a day over there (server/day.js). */
export const zoneOf = async (userId) => (await getSettings(userId)).brand.timeZone;
/** The time zone somebody really chose, or nothing. Until then the app goes by New York, and takes it from the first browser that signs in. */
export const chosenZone = async (userId) => (await one(`SELECT data->'brand'->>'timeZone' AS z FROM settings WHERE user_id = $1`, [userId]))?.z || (process.env.TZ && process.env.TZ !== 'UTC' ? process.env.TZ : null);

/** Checks a change before it is saved. Anything unknown is dropped. */
export function sanitizeSettings(input, current) {
  const next = merge(current);
  const b = input.brand && typeof input.brand === 'object' ? input.brand : {};
  // The letters follow the name, until somebody chooses their own.
  const follow = next.brand.logoText === initials(next.brand.appName);
  if (b.appName !== undefined) { next.brand.appName = clean(b.appName, 40) || DEFAULT_SETTINGS.brand.appName; if (follow) next.brand.logoText = initials(next.brand.appName); }
  if (b.agentName !== undefined) next.brand.agentName = clean(b.agentName, 40) || DEFAULT_SETTINGS.brand.agentName;
  if (b.logoText !== undefined) next.brand.logoText = [...clean(b.logoText, 12).toUpperCase().replace(/\s+/g, '')].slice(0, 3).join('') || initials(next.brand.appName);
  if (b.accent !== undefined && HEX.test(b.accent)) next.brand.accent = b.accent;
  for (const part of ['second', 'ground']) if (b[part] === '' || HEX.test(b[part] ?? '')) next.brand[part] = b[part]; // empty follows the main color
  if (['light', 'dark', 'system'].includes(b.theme)) next.brand.theme = b.theme;
  if (b.timeZone !== undefined) { try { new Intl.DateTimeFormat('en-US', { timeZone: b.timeZone }); next.brand.timeZone = b.timeZone; } catch { /* keep the old one */ } }
  if (Array.isArray(input.customPages)) {
    next.customPages = input.customPages.slice(0, 20).filter((p) => KEY.test(p?.key) && !BUILT_IN_PAGES.some((x) => x.key === p.key)).map((p) => {
      const page = { key: p.key, title: clean(p.title, 40) || 'Untitled', icon: clean(p.icon, 20) || 'page', kind: p.kind === 'link' ? 'link' : 'note' };
      if (page.kind === 'link') { try { const u = new URL(p.url); if (u.protocol === 'https:') page.url = u.toString(); } catch { /* not a link */ } if (!page.url) page.kind = 'note'; }
      if (page.kind === 'note') page.body = clean(p.body, 20000);
      return page;
    });
  }
  next.menu = fullMenu(Array.isArray(input.menu) ? input.menu : next.menu, next.customPages);
  if (typeof input.home === 'string' && next.menu.some((m) => m.key === input.home)) next.home = input.home;
  if (!next.menu.some((m) => m.key === next.home)) next.home = 'home';
  return next;
}
export const saveSettings = (userId, data) => q(`INSERT INTO settings (user_id, data, updated_at) VALUES ($1, $2, now()) ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [userId, data]);
