import { logoTile } from './brand.js';
import { readDevice, saveDevice } from './device.js';
import { chatList } from './chat-list.js';
import { visiblePages, pageMenu, itemRow, shortcuts } from './item-menu.js';
import { dividers } from './dividers.js';
import { activityBar } from './activity.js';
import { topTools } from './top-tools.js';
// Starts the app: who is signed in, which page to show, the menu, and the live line to the server.
import { h, fill, icon, api, toast, whenSignedOut, dialog, useZone } from './ui.js';

export const app = { me: null, settings: null, builtIns: [], setup: null, chats: [], page: null, working: new Map(), online: true }; // working: which answer, in which chat. Two in one chat are two.
const root = document.getElementById('app');
const PAGES = {
  home: () => import('./pages/home.js'), chat: () => import('./pages/chat.js'), library: () => import('./pages/library.js'), people: () => import('./pages/people.js'),
  projects: () => import('./pages/projects.js'), connections: () => import('./pages/connections.js'), texts: () => import('./pages/texts.js'), computer: () => import('./pages/computer.js'), setup: () => import('./pages/setup.js'),
  check: () => import('./pages/check.js'), settings: () => import('./pages/settings.js'), pair: () => import('./pages/pair.js'), ok: () => import('./pages/ok.js'), page: () => import('./pages/custom.js'),
};
/** What to call your agent in a sentence. */
export const agentName = (start) => { const n = app.settings?.brand.agentName; return n && n !== 'My agent' ? n : start ? 'Your agent' : 'your agent'; };

// ---------- look ----------
export function applyLook(brand) {
  if (!brand) return;
  useZone(brand.timeZone);
  const r = document.documentElement;
  r.style.setProperty('--accent', brand.accent);
  for (const part of ['second', 'ground']) r.style.setProperty(`--${part}`, brand[part] || 'var(--accent)');
  const [R, G, B] = brand.accent.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  r.style.setProperty('--on-accent', 0.2126 * R + 0.7152 * G + 0.0722 * B > 0.36 ? '#0d1514' : '#ffffff'); // text on your color stays readable
  if (brand.theme === 'system') delete r.dataset.theme; else r.dataset.theme = brand.theme;
  document.title = brand.appName;
  try { localStorage.setItem('look', JSON.stringify(brand)); } catch { /* private window */ }
}
try { applyLook(JSON.parse(localStorage.getItem('look'))); } catch { /* first visit */ }

// ---------- moving between pages ----------
export function go(path, { replace } = {}) {
  if (path !== location.pathname + location.search) history[replace ? 'replaceState' : 'pushState']({}, '', path);
  route();
}
addEventListener('popstate', route);
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="/"]');
  if (!a || a.target || a.hasAttribute('download') || e.metaKey || e.ctrlKey || e.shiftKey || /^\/(files|api|oauth)\//.test(a.getAttribute('href'))) return;
  e.preventDefault(); go(a.getAttribute('href'));
});
document.addEventListener('click', (e) => { // copy buttons inside answers
  const b = e.target.closest?.('[data-copy]');
  if (b) import('./ui.js').then((u) => u.copy(b.parentElement.querySelector('code').textContent));
});

let turn = 0;
async function route() {
  const mine = ++turn;
  const [name = '', id = ''] = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (!app.me) return name === 'login' || !name ? login() : login(location.pathname + location.search);
  if (name === 'login') return go(new URLSearchParams(location.search).get('next') || '/', { replace: true });
  const custom = name && !PAGES[name] ? null : name;
  const key = custom || app.settings.home;
  const isCustom = !PAGES[key];
  if (!PAGES[name] && name) return go('/', { replace: true });
  const main = shell(isCustom ? 'page' : key);
  app.page?.leave?.();
  app.page = null;
  const slow = setTimeout(() => { if (mine === turn && !main.firstChild) fill(main, h('p.loading', h('i.dot.live'), 'One moment')); }, 350);
  try {
    const mod = await PAGES[isCustom ? 'page' : key]();
    if (mine !== turn) return;
    app.page = await mod.show(main, isCustom ? key : id, new URLSearchParams(location.search)) || {};
    if (mine !== turn) app.page?.leave?.();
  } catch (err) {
    clearTimeout(slow);
    if (mine !== turn || err.status === 401) return;
    fill(main, h('div.wrap', h('h1', 'This page did not open'), h('p.lead', err.message), h('button', { onclick: route }, 'Try again')));
  }
  clearTimeout(slow);
}

// ---------- frame around every page ----------
let frame = null;
function shell(active) {
  if (!frame) {
    const main = h('main', { id: 'main', tabindex: '-1' });
    frame = { main, chats: chatList(), activity: activityBar(syncWorking), side: h('aside.side'), own: h('div.own'), tools: topTools(), tabs: h('nav.tabs', { 'aria-label': 'Main' }) };
    frame.top = h('header.topbar', frame.own, frame.tools.el);
    frame.dividers = dividers(frame.side);
    frame.folded = readDevice('menu-folded') === 'yes';
    frame.toggle = h('button.ghost.round.divider-toggle', { onclick: () => {
      frame.folded = !frame.folded;
      saveDevice('menu-folded', frame.folded ? 'yes' : 'no');
      drawFrame(); frame.toggle.focus();
    } });
    fill(root, h('div.frame', frame.dividers.width, frame.side, frame.top, frame.activity.strip, main, frame.tabs));
  }
  frame.active = active;
  frame.activity.place();
  frame.main.className = `on-${active}`;
  fill(frame.main);
  frame.main.scrollTop = 0;
  drawFrame();
  return frame.main;
}
const pathOf = (m) => (app.builtIns.some((b) => b.key === m.key) ? `/${m.key}` : `/page/${m.key}`);
export function drawFrame() {
  if (!frame || !app.settings) return;
  const { brand, menu: items } = app.settings;
  const shown = visiblePages(items);
  const at = frame.active === 'page' ? location.pathname.split('/')[2] : frame.active;
  const link = (m, cls = '', onclick) => h(`a${cls}`, { onclick, href: pathOf(m), 'aria-current': m.key === at ? 'page' : null }, icon(m.icon), h('span', m.title), m.key === 'home' && app.needs ? h('b.count', String(app.needs)) : null);
  const s = app.setup;
  // Your app's own name and letters: on top of the menu, and on a phone on top of Home.
  const own = () => [logoTile(brand), brand.logo && brand.logoWide ? null : h('strong', brand.appName)]; // a wide logo has the name in it already
  fill(frame.own, own()); frame.own.hidden = frame.active !== 'home'; frame.tools.draw();
  const pageRow = (m, close) => itemRow(link(m, close ? '.item' : '', close), m.title, (b) => pageMenu(b, m, close), m.starred);
  const navScroll = frame.side.querySelector('nav')?.scrollTop || 0;
  const focused = document.activeElement;
  const focusSearch = focused === frame.chats.input;
  frame.chats.draw();
  frame.side.parentElement.classList.toggle('collapsed', frame.folded);
  frame.toggle.setAttribute('aria-label', frame.folded ? 'Open menu' : 'Fold menu');
  frame.toggle.setAttribute('aria-expanded', String(!frame.folded));
  fill(frame.toggle, icon(frame.folded ? 'next' : 'back'));
  fill(frame.side,
    h('div.brand-line', h('a.brand', { href: '/' }, own()), frame.toggle),
    h('a.who', { href: '/chat', title: `Talk to ${agentName()}` }, h('span.mark', { class: presence().cls }, h('i')), h('span.who-text', h('strong', brand.agentName), h('small', presence().words))),
    h('nav', { 'aria-label': 'Main' }, shown.map((m) => pageRow(m))),
    frame.dividers.height,
    h('div.side-head', h('span', 'Chats'), h('button.ghost.round', { onclick: () => go('/chat'), 'aria-label': 'New chat', title: 'New chat' }, icon('plus'))),
    frame.chats.input, frame.chats.rows,
    h('a.archived-link', { href: '/chat?archived=1' }, icon('archive'), h('span', 'Archived chats')),
    h('div.side-foot',
      s && s.done < s.of ? h('a.steps', { href: `/setup${s.next ? `/${s.next}` : ''}` }, h('span', `Setup, ${s.done} of ${s.of}`), h('progress', { max: s.of, value: s.done })) : null,
      h('a', { href: '/check', 'aria-current': at === 'check' ? 'page' : null }, icon('pulse'), h('span', 'System check'), app.problems ? h('b.count.amber', String(app.problems)) : null),
      h('a', { href: '/settings', 'aria-current': at === 'settings' ? 'page' : null }, icon('gear'), h('span', 'Settings'))));
  frame.dividers.update();
  frame.side.querySelector('nav').scrollTop = navScroll;
  if (focusSearch) focused.focus({ preventScroll: true });
  const main4 = shown.slice(0, 4);
  const more = () => dialog('Menu', (close) => h('div.rows',
    shown.slice(4).map((m) => pageRow(m, close)),
    h('a.item', { href: '/setup', onclick: close }, icon('list'), s && s.done < s.of ? `Setup, ${s.done} of ${s.of}` : 'Setup'),
    h('a.item', { href: '/check', onclick: close }, icon('pulse'), 'System check'),
    h('a.item', { href: '/settings', onclick: close }, icon('gear'), 'Settings')));
  fill(frame.tabs, main4.map((m) => {
    const tab = link(m);
    return shortcuts(tab, () => pageMenu(tab, m));
  }), h('button', { onclick: more }, icon('dots'), h('span', 'More')));
}
// Rebuild the visible activity state after a reload or a sleeping phone.
function syncWorking(rows) {
  const open = rows.filter((r) => ['running', 'queued', 'waiting'].includes(r.status));
  const previous = app.working.size;
  for (const row of rows) app.working.delete(row.id);
  for (const row of open) app.working.set(row.id, row.chat);
  if (previous !== app.working.size || open.length && app.doing !== open[0].progress) {
    app.doing = open[0]?.progress || '';
    drawFrame();
  }
}
/** What your agent is doing right now, in a few words. */
export function presence() {
  if (!app.online) return { cls: 'off', words: 'No connection' };
  if (app.setup?.waking) return { cls: 'busy', words: 'Back in a moment' };
  if (app.setup && !app.setup.steps[0].works) return { cls: 'off', words: 'Away right now' };
  if (app.working.size) return { cls: 'busy', words: app.doing || 'Working on it' };
  return { cls: 'on', words: app.needs ? 'Waiting for your OK' : 'At the desk' };
}

// ---------- the live line ----------
let line = null;
const listeners = new Set();
export function onLive(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const tell = (ev) => { for (const fn of [...listeners]) { try { fn(ev); } catch (err) { console.error(err); } } };
let build = null;
function connect() {
  line?.close();
  line = new EventSource('/api/live');
  line.onopen = () => { const was = app.online; app.online = true; if (!was) { tell({ type: 'back' }); frame?.activity.refresh(); loadChats(); } drawFrame(); };
  line.onerror = () => { if (app.online) { app.online = false; drawFrame(); } if (line.readyState === 2) setTimeout(() => { if (app.me) api('/api/me', { quiet: true }).then(connect).catch((e) => { if (e.status === 401) signedOut(); else setTimeout(connect, 4000); }); }, 1500); };
  line.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === 'hello') { if (build && build !== ev.build) newVersion(); build = ev.build; return; }
    if (['status', 'message', 'title', 'chat-changed'].includes(ev.type)) frame?.activity.refresh();
    if (ev.type === 'message' && ev.message.role === 'assistant') { if (['running', 'queued', 'waiting'].includes(ev.message.status)) app.working.set(ev.message.id, ev.chat); else { app.working.delete(ev.message.id); app.doing = ''; loadChats(); } drawFrame(); }
    if (ev.type === 'progress') { app.doing = ev.progress || ''; drawFrame(); }
    if (ev.type === 'status') {
      app.doing = ev.progress || '';
      const label = frame?.side.querySelector('.who-text small');
      if (label) label.textContent = presence().words;
    }
    if (ev.type === 'title') { const c = app.chats.find((x) => x.id === ev.chat); if (c) { c.title = ev.title; drawFrame(); } }
    if (ev.type === 'chat-changed' && ev.conversation) app.page?.chatChanged?.(ev.conversation);
    if (ev.type === 'read' || ev.type === 'chat-changed') loadChats();
    if (ev.type === 'setup') refreshSetup();
    if (ev.type === 'settings') api('/api/me').then((r) => { app.settings = r.settings; applyLook(r.settings.brand); drawFrame(); }).catch(() => {});
    if (ev.type === 'home' || ev.type === 'approval') refreshNeeds();
    tell(ev);
  };
}
/** After an update the app reloads by itself, as soon as you are not in the middle of typing. */
function newVersion() {
  const idle = () => ![...document.querySelectorAll('textarea, input')].some((x) => x.value && x.type !== 'checkbox' && x.offsetParent) && !document.querySelector('.veil');
  const reload = () => location.reload();
  if (document.hidden || idle()) return reload();
  toast('A new version is ready.', { action: reload, label: 'Reload', ms: 0 });
  document.addEventListener('visibilitychange', () => { if (document.hidden && idle()) reload(); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && app.me) { if (!line || line.readyState === 2) connect(); tell({ type: 'back' }); frame?.activity.refresh(); loadChats(); refreshNeeds(); } });

// ---------- things the frame shows ----------
let chatRequest = 0;
export async function loadChats() {
  const request = ++chatRequest;
  const chats = await api('/api/conversations').catch(() => null);
  if (!chats || request !== chatRequest) return;
  app.chats = chats;
  frame?.chats.refresh();
  tell({ type: 'chats-loaded' });
}
export async function refreshSetup(fresh) { const s = await api(`/api/setup${fresh ? '?fresh=1' : ''}`).catch(() => null); if (s) { app.setup = s; drawFrame(); tell({ type: 'setup-loaded' }); } return s; }
let needsTimer = null;
function refreshNeeds() { clearTimeout(needsTimer); needsTimer = setTimeout(async () => { const r = await api('/api/home', { quiet: true }).catch(() => null); if (r) { app.needs = r.approvals.length + r.oks.length; drawFrame(); } }, 250); }
export function setProblems(n) { app.problems = n; drawFrame(); }

// ---------- signing in ----------
async function login(next) {
  const look = await api('/api/hello', { quiet: true }).catch(() => ({ appName: 'Total Recall', problem: 'The app is starting. Reload in a minute.' }));
  if (look.accent) applyLook({ ...look, theme: 'system' });
  frame?.dividers.remove(); frame = null;
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true });
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const note = h('p.form-note', { role: 'alert' });
  const button = h('button.primary.big', { type: 'submit' }, 'Sign in');
  fill(root, h('div.gate', h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); button.disabled = true; note.textContent = '';
      try { await api('/api/login', { body: { email: email.value, password: pass.value } }); await start(); go(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true }); if (/^\/oauth\//.test(next || '')) location.href = next; } catch (err) { note.textContent = err.message; button.disabled = false; pass.select(); }
    },
  }, logoTile(look, '.large'), h('h1', look.appName), look.problem ? h('p.lead', look.problem) : [
    h('label.field', h('span', 'Email'), email), h('label.field', h('span', 'Password'), pass), note, button,
    h('details', h('summary', 'Forgot your password?'), h('p', 'Open your project on Railway, click the app, then Variables. Change OWNER_PASSWORD and press Deploy. The new one works in about a minute.'))])));
  email.focus();
}
function signedOut() { app.me = null; line?.close(); line = null; login(location.pathname + location.search); }
whenSignedOut(signedOut);
export async function signOut() { await api('/api/logout', { method: 'POST' }).catch(() => {}); signedOut(); history.replaceState({}, '', '/'); }

async function start() {
  const r = await api('/api/me', { quiet: true });
  Object.assign(app, { me: r.user, settings: r.settings, builtIns: r.builtIns });
  applyLook(r.settings.brand);
  // Nobody said yet where you live. This screen knows, and your agent's clock follows it. Settings has it when you move.
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!r.zoneChosen && here) api('/api/settings', { method: 'PUT', body: { brand: { timeZone: here } } }).then((x) => { app.settings = x.settings; applyLook(x.settings.brand); }).catch(() => {});
  connect();
  loadChats(); refreshSetup(); refreshNeeds();
  setTimeout(() => api('/api/health', { quiet: true }).then((x) => setProblems(x.problems.length)).catch(() => {}), 1500);
}
start().then(() => {
  const next = new URLSearchParams(location.search).get('next');
  if (location.pathname === '/login' && /^\/oauth\//.test(next || '')) { location.href = next; return; }
  route();
}).catch((err) => (err.status === 401 ? route() : fill(root, h('div.gate', h('div', h('h1', 'Starting up'), h('p.lead', err.message), h('button', { onclick: () => location.reload() }, 'Try again'))))));

