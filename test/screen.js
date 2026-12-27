// A very small stand-in for a browser, so the app's own screens can be tested without one: the real code of a page
// runs against the real app, and the test reads what a person would read. It knows what these screens use, and nothing more.
//   const s = screen(t);  await s.open('/library');  s.text();  s.press('Save');  s.type('Title', 'x');
import * as nodeModule from 'node:module';
import { sleep } from './kit.js';

const { registerHooks } = nodeModule; // newer than some Node 22
export const canShow = Boolean(registerHooks);
// The page asks the app for its zip reader. Here it comes straight from the package. And every window gets the app's files fresh.
let windows = 0;
registerHooks?.({ resolve: (what, context, next) => { const r = next(what === '/vendor/zip/index.js' ? '@zip.js/zip.js' : what, context); return windows && r.url.includes('/public/') ? { ...r, url: `${r.url}?window=${windows}` } : r; } });

export class Node {
  constructor(tag = '') { this.tag = tag.toLowerCase(); this.kids = []; this.parent = null; this.attrs = {}; this.on = {}; this.className = ''; this.dataset = {}; this.style = { cssText: '', setProperty() {} }; this.own = null; this.hidden = false; this.disabled = false; this.checked = false; this.options = this.kids; if (this.tag === 'details') this.open = false; if (this.tag === 'template') this.content = this; }
  get classList() { const list = () => this.className.split(/\s+/).filter(Boolean); return { add: (...c) => { this.className = [...new Set([...list(), ...c])].join(' '); }, remove: (...c) => { this.className = list().filter((x) => !c.includes(x)).join(' '); }, contains: (c) => list().includes(c), toggle: (c, on = !list().includes(c)) => { this.classList[on ? 'add' : 'remove'](c); return on; } }; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); if (['value', 'type', 'href', 'name'].includes(k)) this[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; } hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.on[type] ||= []).push(fn); } removeEventListener(type, fn) { this.on[type] = (this.on[type] || []).filter((x) => x !== fn); }
  put(at, list) { for (const k of list) { const n = k instanceof Node ? k : new Words(k); n.remove(); n.parent = this; this.kids.splice(at++, 0, n); } }
  append(...list) { this.put(this.kids.length, list); } prepend(...list) { this.put(0, list); } before(...list) { this.parent.put(this.parent.kids.indexOf(this), list); } after(...list) { this.parent.put(this.parent.kids.indexOf(this) + 1, list); }
  replaceChildren(...list) { for (const k of [...this.kids]) k.parent = null; this.kids.length = 0; this.append(...list); } replaceWith(...list) { this.before(...list); this.remove(); }
  remove() { if (this.parent) { this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; } }
  get childNodes() { return this.kids; } get children() { return this.kids.filter((k) => !(k instanceof Words)); } get firstChild() { return this.kids[0] || null; } get parentElement() { return this.parent; } get isConnected() { for (let n = this; n; n = n.parent) if (n === globalThis.document?.body) return true; return false; } get offsetParent() { return this.parent; }
  contains(n) { for (; n; n = n.parent) if (n === this) return true; return false; }
  set innerHTML(html) { this.own = null; this.replaceChildren(); if (this.tag === 'template') this.append(new Node('svg')); else this.own = String(html).replace(/<br\s*\/?>|<\/(p|li|h\d|div|tr)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '’'); }
  set textContent(v) { this.own = null; this.replaceChildren(String(v)); } get textContent() { return this.own ?? this.kids.map((k) => k.textContent).join(''); }
  /** What somebody can read: nothing that is hidden, and one line per block. */
  get seen() { if (this.hidden || ['datalist', 'style', 'script'].includes(this.tag)) return ''; if (this.tag === 'details' && !this.open) return this.kids.find((k) => k.tag === 'summary')?.seen || ''; const inside = this.own ?? this.kids.map((k) => k.seen).join(''); return ['span', 'strong', 'small', 'a', 'b', 'i', 'code', 'em'].includes(this.tag) && !['small'].includes(this.tag) ? inside : `\n${inside}\n`; }
  is(sel) { return sel.split(',').some((one) => { const parts = one.trim().split(/\s+/); if (!this.alone(parts.pop())) return false; let up = this.parent; for (const p of parts.reverse()) { while (up && !up.alone(p)) up = up.parent; if (!up) return false; up = up.parent; } return true; }); }
  alone(sel) { const m = /^([a-z0-9]*)((?:[.#[:][^.#[:]*)*)$/i.exec(sel); if (!m || (m[1] && m[1] !== this.tag)) return false; return (m[2].match(/\.[\w-]+|#[\w-]+|\[[^\]]+\]|:not\([^)]*\)/g) || []).every((p) => (p[0] === '.' ? this.classList.contains(p.slice(1)) : p[0] === '#' ? this.attrs.id === p.slice(1) : p[0] === ':' ? !this.alone(p.slice(5, -1)) : (() => { const [, k, op, v] = /^\[([\w-]+)(?:([\^]?=)["']?([^"']*)["']?)?\]$/.exec(p); const have = this.getAttribute(k) ?? (k in this && typeof this[k] === 'string' ? this[k] : null); return have !== null && (!op || (op === '=' ? have === v : have.startsWith(v))); })())); }
  querySelectorAll(sel) { const out = []; const walk = (n) => { for (const k of n.kids) if (!(k instanceof Words)) { if (k.is(sel)) out.push(k); walk(k); } }; walk(this); return out; } querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let n = this; n; n = n.parent) if (n.is(sel)) return n; return null; } matches(sel) { return this.is(sel); }
  fire(type, more = {}) { let stopped = false; const e = { type, target: this, currentTarget: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...more }; for (let n = this; n && !stopped; n = n.parent) { e.currentTarget = n; for (const fn of [...(n.on[type] || [])]) fn(e); } if (!stopped) for (const fn of [...(globalThis.document.heard[type] || [])]) fn(e); return e; }
  click() { if (this.disabled) return; const e = this.fire('click'); if (e.defaultPrevented) return; const form = this.closest('form'); if (this.tag === 'button' && form && this.type !== 'button') form.fire('submit'); if (this.type === 'checkbox') { this.checked = !this.checked; this.fire('change'); } }
  focus() {} blur() {} select() {} scrollIntoView() {} getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
}
Node.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 40, width: 40, height: 40 }); // everything is in sight
class Words extends Node { constructor(v) { super('#words'); this.v = String(v); } get textContent() { return this.v; } get seen() { return this.v; } }

/** One browser window on the test app. `t` is what startApp gave you, already signed in through t.api. */
export function screen(t, { zone = 'America/New_York', phone = false, cookie = t.api.cookie, live = false } = {}) {
  const body = new Node('body'); const app = new Node('div'); app.setAttribute('id', 'app'); const layer = new Node('div'); layer.setAttribute('id', 'layer'); body.append(app, layer); const root = new Node('html'); root.append(body);
  const g = globalThis; const outside = g.realFetch ||= g.fetch; const place = new URL(t.base);
  const set = (k, v) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  const heard = {}; const doc = { heard, hidden: false, title: '', body, documentElement: root, activeElement: body, createElement: (tag) => new Node(tag), getElementById: (id) => body.querySelector(`#${id}`), querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s), addEventListener: (k, fn) => (heard[k] ||= []).push(fn), removeEventListener: (k, fn) => { heard[k] = (heard[k] || []).filter((x) => x !== fn); } };
  const store = new Map(); const windowHeard = {}; const lines = new Set();
  /** The line on which the app tells its pages what just happened. Only with `live`, and hang up with s.close(). */
  class Line {
    constructor(path) { this.stop = new AbortController(); lines.add(this); this.listen(path).catch(() => {}); }
    async listen(path) { const res = await outside(t.base + path, { headers: { cookie: cookie() }, signal: this.stop.signal }); this.onopen?.(); const words = new TextDecoder(); let rest = ''; for await (const part of res.body) { rest += words.decode(part, { stream: true }); const all = rest.split('\n\n'); rest = all.pop(); for (const one of all) { const data = one.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n'); if (data) this.onmessage?.({ data }); } } }
    close() { lines.delete(this); this.stop.abort(); }
  }
  set('document', doc); set('Node', Node); set('location', { get pathname() { return place.pathname; }, get search() { return place.search; }, get host() { return place.host; }, get origin() { return place.origin; }, get href() { return place.href; }, reload() {}, assign() {} });
  set('history', { pushState: (_s, _t, to) => { place.href = new URL(to, place).href; }, replaceState: (_s, _t, to) => { place.href = new URL(to, place).href; } });
  set('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }); set('matchMedia', (q) => ({ matches: phone ? /max-width|hover: none/.test(q) : /min-width|hover: hover/.test(q), addEventListener() {} }));
  set('addEventListener', (k, fn) => (windowHeard[k] ||= []).push(fn)); set('removeEventListener', () => {}); set('innerHeight', 800); set('innerWidth', phone ? 390 : 1280); set('requestAnimationFrame', (fn) => setTimeout(fn, 0)); set('EventSource', live ? Line : class extends Line { listen() { return Promise.resolve(); } });
  set('fetch', (path, o = {}) => (String(path).startsWith('/') ? outside(t.base + path, { ...o, headers: { ...o.headers, origin: t.base, cookie: cookie() } }) : outside(path, o)));
  g.realZone ||= Intl.DateTimeFormat.prototype.resolvedOptions; Intl.DateTimeFormat.prototype.resolvedOptions = function here() { return { ...g.realZone.call(this), timeZone: zone }; }; // where this person sits
  const read = () => body.seen.replace(/[ \t]+/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim();
  const s = {
    body, place, text: read, close() { for (const l of [...lines]) l.close(); }, /** As if the app had said this on the line. */ hear(ev) { for (const l of [...lines]) l.onmessage?.({ data: JSON.stringify(ev) }); }, all: (sel) => body.querySelectorAll(sel), one: (sel) => body.querySelector(sel),
    /** Starts the app the way index.html does. Every call is a fresh window. */
    async open(path) { place.href = new URL(path, t.base).href; app.replaceChildren(); layer.replaceChildren(); for (const k of Object.keys(heard)) delete heard[k]; windows++; await import(new URL('../public/app.js', import.meta.url).href); await s.until(() => body.querySelector('main')?.kids.length || body.querySelector('form'), 'a page'); },
    async until(ok, what = 'it', ms = 8000) { const end = Date.now() + ms; for (;;) { const r = ok(read()); if (r) return r; if (Date.now() > end) throw new Error(`${what} never came. On the screen:\n${read().slice(0, 1500)}`); await sleep(25); } },
    /** The last button or link with these words on it that somebody could press. */
    find(label) { const b = body.querySelectorAll('button, a, summary').filter((x) => { for (let n = x; n; n = n.parent) if (n.hidden) return false; return x.textContent.trim() === label || x.getAttribute('aria-label') === label; }).at(-1); if (!b) throw new Error(`There is no “${label}”. On the screen:\n${read().slice(0, 1500)}`); return b; },
    press(label) { s.find(label).click(); }, has: (label) => { try { return Boolean(s.find(label)); } catch { return false; } },
    field(label) { const f = body.querySelectorAll('label, div.field').filter((x) => x.textContent.trim().startsWith(label)).at(-1); if (!f) throw new Error(`There is no field “${label}”.`); return f.querySelector('input, textarea, select'); },
    type(label, value) { const i = s.field(label); i.value = value; i.fire('input'); i.fire('change'); return i; },
  };
  return s;
}
