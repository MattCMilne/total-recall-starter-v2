// Pages you added yourself in Settings.
import { h, fill, md } from '../ui.js';
import { app } from '../app.js';
export async function show(main, key) {
  const p = app.settings.customPages.find((x) => x.key === key);
  if (!p) { fill(main, h('div.wrap', h('h1', 'This page is gone'), h('p.lead', 'You can add pages in Settings.'))); return {}; }
  fill(main, h('div.wrap', h('h1', p.title), p.kind === 'link' ? h('p', h('a.button.primary', { href: p.url, target: '_blank', rel: 'noopener' }, `Open ${new URL(p.url).host}`)) : md(p.body || '')));
  return {};
}
