// Your brand: your logo, the colors in it, and exact color codes.
import { h, fill, icon, api, toast, oops, doing } from './ui.js';

/** Your logo, or your letters when there is none. */
export const logoTile = (b, cls = '') => (b.logo ? h(`span.tile.logo${cls}`, { class: `on-${b.logoPlate}${b.logoWide ? ' wide' : ''}` }, h('img', { src: `/logo?v=${b.logo}`, alt: b.appName || 'Logo' })) : h(`span.tile${cls}`, b.logoText || 'TR'));

/** "1d9bf0", "#1D9BF0" and "#19f" are all fine. Anything else is nothing. */
export function colorCode(text) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(text).trim()); if (!m) return null;
  return `#${m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]}`.toUpperCase();
}
const PARTS = [['accent', 'Main color', 'Buttons and links'], ['second', 'Second color', 'Small touches'], ['ground', 'Background', 'A soft tint of it']];

/** brand() is how it is now, save(part) keeps a change, took(answer) passes on what the server made of a logo. */
export function brandPanel({ brand, save, took }) {
  const logoBox = h('div.logo-box'); const chips = h('div.swatches');
  const rows = PARTS.map(([key, title, about]) => {
    const set = (v) => save({ [key]: v }).catch(oops);
    const picker = h('input', { type: 'color', 'aria-label': `Pick the ${title.toLowerCase()}`, onchange: (e) => set(e.target.value.toUpperCase()) });
    const code = h('input', { maxlength: 7, spellcheck: 'false', autocapitalize: 'characters', placeholder: key === 'accent' ? '#1D9BF0' : 'Same as main', 'aria-label': `${title} code` });
    code.addEventListener('change', () => {
      const v = colorCode(code.value); if (!code.value.trim() && key !== 'accent') return set('');
      if (!v) { toast('A color code looks like #1D9BF0.', { ms: 5000 }); return draw(); }
      return set(v);
    });
    return { key, picker, code, el: h('div.brand-color', h('strong', title), h('small', about), h('div.color-line', picker, code)) };
  });
  const file = h('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp,.svg', hidden: true });
  const upload = async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    const { accent, second, ground } = brand();
    const r = await api('/api/logo', { method: 'PUT', raw: true, body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' } }); took(r);
    if (r.settings.brand.logoColors.length) toast('Your app now matches your logo.', { action: () => save({ accent, second, ground }).catch(oops), label: 'Keep my old colors', ms: 9000 });
    else toast('Your logo is in. It has no color of its own, so your colors stay as they were.', { ms: 7000 });
  };
  file.addEventListener('change', () => upload().catch(oops));
  function draw() {
    const b = brand();
    for (const r of rows) { r.picker.value = (b[r.key] || b.accent).toLowerCase(); r.code.value = b[r.key] || ''; }
    fill(logoBox, logoTile(b, '.big'), h('button', { type: 'button', onclick: () => file.click() }, icon('upload'), b.logo ? 'Change my logo' : 'Add my logo'),
      b.logo ? doing('button', 'Remove logo', async () => took(await api('/api/logo', { method: 'DELETE' })), 'Removing…') : null, file);
    const found = b.logo ? b.logoColors || [] : []; chips.hidden = !found.length;
    fill(chips, h('span.note', 'Colors in your logo. Press one to make it your main color:'), found.map((c) => h('button', { type: 'button', style: `background:${c}`, 'aria-label': `Logo color ${c}`, title: `Make ${c} my main color`, onclick: () => save({ accent: c }).catch(oops) })));
  }
  return { draw, el: h('div.brand-panel', h('div.field', h('span', 'Your logo'), logoBox, h('small', 'PNG, JPG or SVG. Your app takes its colors from it.')), chips, h('p.note', 'Pick a color, or type its code, like #1D9BF0.'), h('div.brand-colors', rows.map((r) => r.el))) };
}
