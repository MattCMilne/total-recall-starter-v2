// Small helpers every page uses. Plain JavaScript, no build step, so you (or your AI) can change anything here.
import { renderMarkdown, escapeHtml } from './markdown.js';
export { escapeHtml };

/** h('button.primary', { onclick }, 'Save') makes an element. Text is always text, never HTML. */
export function h(spec, props, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && !['list', 'form', 'type'].includes(k) && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) { for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false && k !== '') el.append(k instanceof Node ? k : String(k)); }
export const fill = (el, ...kids) => { el.replaceChildren(); add(el, kids); return el; };
export const md = (text, cls = 'md') => h(`div.${cls}`, { html: renderMarkdown(text) });

const PATHS = {
  home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v10h12V10"/>',
  chat: '<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3Z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.2a3.5 3.5 0 0 1 0 5.6M18 14.6a6 6 0 0 1 3 5.4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0Z"/><path d="M12 17v4"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16v4"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  page: '<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9Z"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16Z"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11h14V8M10 12h4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  restore: '<path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5"/><path d="M4 4v4.5h4.5"/>',
  dots: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>', moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
  open: '<path d="M7 17 17 7M9 7h8v8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  send: '<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>', stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
  clip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.5 7"/>',
  gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>', back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="m9 5 7 7-7 7"/>', down: '<path d="m5 9 7 7 7-7"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  money: '<circle cx="12" cy="12" r="8.5"/><path d="M14.9 9.4c-.5-1-1.6-1.5-2.9-1.5-1.700 0-2.900.8-2.900 2s1.200 1.700 2.900 2.100 3 .9 3 2.200-1.300 2-3 2c-1.400 0-2.500-.6-3-1.600M12 6.200v11.600"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>', list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
  out: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>', spark: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>',
};
export function icon(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || PATHS.page}</svg>`;
  return t.content.firstChild;
}
export const ICON_NAMES = Object.keys(PATHS);

// ---------- talking to the server ----------
let onSignedOut = () => {};
export const whenSignedOut = (fn) => { onSignedOut = fn; };
export async function api(path, { method, body, raw, headers = {}, quiet } = {}) {
  let res;
  try {
    res = await fetch(path, { method: method || (body !== undefined ? 'POST' : 'GET'), credentials: 'same-origin', headers: { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  } catch { throw Object.assign(new Error('No connection right now. Nothing was lost.'), { offline: true }); }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && path !== '/api/login') { if (!quiet) onSignedOut(); throw Object.assign(new Error('Please sign in.'), { status: 401 }); }
  if (!res.ok) throw Object.assign(new Error(data?.error || `That did not work (${res.status}).`), { status: res.status, data });
  return data;
}

// ---------- small messages and windows ----------
const layer = () => document.getElementById('layer');
export function toast(text, { action, label, ms = 3200 } = {}) {
  const el = h('div.toast', { role: 'status' }, h('span', text), action ? h('button', { onclick: () => { el.remove(); action(); } }, label) : null);
  for (const old of layer().querySelectorAll('.toast:not(.stay)')) old.remove(); // one at a time, or they cover each other
  if (!ms) el.classList.add('stay');
  layer().append(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}
export const oops = (err) => { if (err?.status !== 401) toast(err.message || String(err), { ms: 6000 }); };

export function dialog(title, content, { wide } = {}) {
  const before = document.activeElement;
  const close = () => { box.remove(); document.removeEventListener('keydown', key); before?.focus?.(); };
  const key = (e) => { if (e.key === 'Escape' && !document.querySelector('.menu') && [...layer().querySelectorAll('.veil')].at(-1) === box) close(); };
  const box = h('div.veil', { onclick: (e) => { if (e.target === box) close(); } },
    h(`div.dialog${wide ? '.wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div.dialog-head', h('h2', title), h('button.ghost.round', { onclick: close, 'aria-label': 'Close' }, icon('x'))), typeof content === 'function' ? content(close) : content));
  document.addEventListener('keydown', key);
  for (const t of layer().querySelectorAll('.toast:not(.stay)')) if (!t.querySelector('button')) t.remove(); // on a phone it would lie on top of this
  layer().append(box);
  const first = [...box.querySelectorAll('input, textarea, button.primary, select')].find((el) => !el.closest('[hidden]'));
  (first || box.querySelector('.rows button, .rows a') || box.querySelector('button'))?.focus();
  return close;
}
export const confirmBox = (title, text, yes, { danger } = {}) => new Promise((done) => {
  const close = dialog(title, (shut) => h('div', h('p', text), h('div.row.end', h('button', { onclick: () => { shut(); done(false); } }, 'Cancel'), h(`button.${danger ? 'danger' : 'primary'}`, { onclick: () => { shut(); done(true); } }, yes))));
  void close;
});
export function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const close = () => { el.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); anchor.setAttribute('aria-expanded', 'false'); };
  const away = (e) => { if (!el.contains(e.target)) close(); };
  const esc = (e) => {
    if (e.key === 'Escape') { close(); anchor.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const list = [...el.querySelectorAll('button')];
      list[(list.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    }
  };
  const el = h('div.menu', { role: 'menu' }, items.filter(Boolean).map((i) => h(`button${i.danger ? '.bad' : ''}${i.apart ? '.apart' : ''}`, { role: 'menuitem', onclick: () => { close(); i.run(); } }, icon(i.icon), i.label)));
  layer().append(el);
  const r = anchor.getBoundingClientRect();
  el.style.top = `${Math.min(r.bottom + 6, innerHeight - el.offsetHeight - 10)}px`;
  el.style.left = `${Math.max(10, Math.min(r.right - el.offsetWidth, innerWidth - el.offsetWidth - 10))}px`;
  anchor.setAttribute('aria-expanded', 'true');
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc); }, 0);
  el.querySelector('button')?.focus();
}
export async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast(what);
}

/** A button that shows it is working and never fires twice. */
export function doing(spec, label, run, busy = 'Working…') {
  const b = h(spec, { type: 'button' }, label);
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    const kids = [...b.childNodes];
    b.disabled = true; b.classList.add('busy'); fill(b, busy);
    try { await run(b); } catch (err) { oops(err); } finally { b.disabled = false; b.classList.remove('busy'); if (b.isConnected) b.replaceChildren(...kids); }
  });
  return b;
}
export const field = (label, input, hint) => h('label.field', h('span', label), input, hint ? h('small', hint) : null);
export const empty = (title, text, ...actions) => h('div.empty', h('h3', title), h('p', text), actions.length ? h('div.row', actions) : null);

// ---------- dates in words ----------
const DAY = 86400_000;
export function when(d) {
  if (!d) return '';
  const t = new Date(d); const s = (Date.now() - t) / 1000;
  if (s < 0) return t.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (t.toDateString() === new Date().toDateString()) return t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (s < 6 * 86400) return t.toLocaleDateString([], { weekday: 'short' });
  return t.toLocaleDateString([], { month: 'short', day: 'numeric', year: t.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
// Days are the days of the time zone in Settings, the same ones your agent sees. Also when you look from somewhere else.
let zone;
export const useZone = (z) => { try { new Date().toLocaleDateString([], { timeZone: z }); zone = z; } catch { zone = undefined; } }; // an old browser may not know a new name
export const date = (d) => (d ? new Date(d).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone }) : '');
/** A day that is only a day: "2026-05-12". */
export const day = (v) => { const [y, m, d] = String(v || '').slice(0, 10).split('-').map(Number); return d ? new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: zone });
export function due(on) {
  if (!on) return { text: '', late: false };
  const [y, m, d] = on.split('-').map(Number);
  const [ty, tm, td] = today().split('-').map(Number); const n = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / DAY);
  return { late: n < 0, today: n === 0, text: n < -1 ? `${-n} days late` : n === -1 ? 'Yesterday' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 7 ? new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'long' }) : day(on) };
}
export const num = (n) => Number(n || 0).toLocaleString();
export const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
