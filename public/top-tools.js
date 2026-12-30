// The two buttons at the top right of every page: text size, and light or dark.
import { h, fill, icon, menu, api, oops } from './ui.js';
import { app, applyLook, drawFrame } from './app.js';
import { SIZES, sizeNow, setSize } from './text-size.js';

let shut = null; // the text size box that is open
function sizeBox(anchor) {
  if (shut) return shut();
  const name = h('output', { 'aria-live': 'polite' });
  const step = (by) => { setSize(SIZES[SIZES.indexOf(sizeNow()) + by]); draw(); };
  const less = h('button.round', { 'aria-label': 'Smaller text', onclick: () => step(-1) }, '−');
  const more = h('button.round', { 'aria-label': 'Larger text', onclick: () => step(1) }, '+');
  const reset = h('button.link', { onclick: () => { setSize('normal'); draw(); } }, 'Reset');
  const box = h('div.menu.size-box', { role: 'dialog', 'aria-label': 'Text size' }, h('div.size-line', h('strong', 'Text size'), reset), h('div.size-line', less, name, more));
  const place = () => { const r = anchor.getBoundingClientRect(); box.style.top = `${r.bottom + 6}px`; box.style.left = `${Math.max(10, r.right - (box.offsetWidth || 0))}px`; };
  function draw() {
    const now = sizeNow(); name.textContent = now[0].toUpperCase() + now.slice(1);
    less.disabled = now === SIZES[0]; more.disabled = now === SIZES.at(-1); reset.disabled = now === 'normal';
    place(); // the button itself grows and shrinks too
  }
  const away = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) shut(); };
  const esc = (e) => { if (e.key === 'Escape') { shut(); anchor.focus(); } };
  shut = () => { box.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); anchor.setAttribute('aria-expanded', 'false'); shut = null; };
  document.querySelector('.menu')?.remove();
  document.getElementById('layer').append(box); draw();
  document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc);
  anchor.setAttribute('aria-expanded', 'true'); (more.disabled ? less : more).focus();
}

async function setTheme(theme) {
  const r = await api('/api/settings', { method: 'PUT', body: { brand: { theme } } });
  app.settings = r.settings; applyLook(r.settings.brand); drawFrame(); app.page?.settingsChanged?.();
}
export function topTools() {
  const size = h('button.ghost.round.aa', { 'aria-label': 'Text size', title: 'Text size', 'aria-haspopup': 'dialog', onclick: () => sizeBox(size) }, 'Aa');
  const look = h('button.ghost.round', { 'aria-label': 'Light or dark', title: 'Light or dark', 'aria-haspopup': 'menu', onclick: () => menu(look, [['sun', 'Light', 'light'], ['moon', 'Dark', 'dark'], ['screen', 'Like my device', 'system']].map(([i, label, v]) => ({ icon: app.settings.brand.theme === v ? 'check' : i, label, run: () => setTheme(v).catch(oops) }))) });
  const device = matchMedia('(prefers-color-scheme: dark)');
  const draw = () => { const t = app.settings?.brand.theme; fill(look, icon(t === 'dark' || (t !== 'light' && device.matches) ? 'moon' : 'sun')); };
  device.addEventListener('change', draw);
  return { el: h('div.tools', size, look), draw };
}
