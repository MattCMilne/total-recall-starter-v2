// Links that open without signing in: the list with the off switch, and the step that puts them on your own domain.
import { h, fill, icon, api, toast, oops, doing, field, copy, when } from './ui.js';

/** In Library. Stays away until there is a link. */
export function sharesPanel() {
  const el = h('section', { hidden: true });
  const draw = async () => {
    const list = await api('/api/shares'); el.hidden = !list.length;
    fill(el, h('h2', 'Links you shared'), h('p.note', 'Anyone who has the link can open it, without signing in.'), h('div.rows', list.map((s) => h('div.item', icon('link'),
      h('span.grow', h('strong', s.title), h('small', s.on ? `Shared ${when(s.created_at)}` : 'Off. Nobody can open it. Turn it on and the same link works again')),
      s.on ? h('button', { onclick: () => copy(s.url, 'Link copied') }, 'Copy') : null,
      doing('button', s.on ? 'Turn off' : 'Turn on', async () => { await api(`/api/shares/${s.id}`, { method: 'PATCH', body: { on: !s.on } }); await draw(); }, s.on ? 'Turning off…' : 'Turning on…')))));
  };
  draw().catch(oops);
  return { el, draw };
}

/** In Settings. */
export function addressPanel() {
  const el = h('section'); const host = h('input', { placeholder: 'app.yourname.com', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' });
  const draw = async () => {
    const a = await api('/api/address'); const short = a.now.replace(/^https?:\/\//, '');
    if (a.own) { fill(el, h('h2', 'Your own domain'), h('p', 'Links you share now start with ', h('strong', a.own), '.'), h('div.row', h('a.button', { href: `https://${a.own}`, target: '_blank', rel: 'noopener' }, 'Open it'), doing('button', 'Stop using it', async () => { await api('/api/address', { method: 'PUT', body: { host: '' } }); await draw(); }, 'One moment…'))); return; }
    fill(el, h('h2', 'Your own domain'), h('p', `Optional. Your shared links already work. They start with ${short}. If you own a domain, they can start with that instead.`),
      h('details', h('summary', 'Use my domain'), h('ol',
        h('li', h('a', { href: a.railway, target: '_blank', rel: 'noopener' }, 'Open your app on Railway'), '. In the App box, go to Settings, then Public Networking, and press “+ Custom Domain”.'),
        h('li', 'Type a name in front of your domain, like app.yourname.com. If it asks for a port, pick 3000. Your main website stays as it is.'),
        h('li', 'Railway shows two records, a CNAME and a TXT. Add both, exactly as shown, where your domain’s records are kept. That is usually where you bought it. Without the TXT it won’t work.'),
        h('li', 'Wait for the green check on Railway. It often takes a few minutes, and it can take up to three days.'),
        h('li', 'Type the same name here and press Check it.')),
      field('Your address', host), h('div.row', doing('button.primary', 'Check it', async () => { await api('/api/address', { method: 'PUT', body: { host: host.value } }); toast('It works. Your links use it from now on.'); await draw(); }, 'Looking for your app there…'))));
  };
  draw().catch(oops);
  return el;
}
