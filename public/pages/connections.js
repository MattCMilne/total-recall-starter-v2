// Everything your agent is plugged into, and everyone you gave a key.
import { h, fill, icon, api, toast, oops, doing, field, dialog, confirmBox, copy, when, date } from '../ui.js';
import { app, onLive, refreshSetup, agentName } from '../app.js';
import { auditBox } from './audit.js';

const nice = (a) => a.name || a.app.charAt(0).toUpperCase() + a.app.slice(1).replace(/_/g, ' ');
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

export async function show(main, _id, params) {
  if (params.get('linked')) { toast('Signed in. Press the app, then “Try it”, to see it work.', { ms: 6000 }); history.replaceState({}, '', '/connections'); }
  const back = params.get('composio');
  if (back) { toast(back === 'yes' ? 'Signed in to Composio. Press any app to connect it.' : 'Composio did not finish the sign-in, so nothing was connected. Press “Sign in to Composio” to try again.', { ms: 8000 }); history.replaceState({}, '', '/connections'); }
  const top = h('div'); const mine = h('div'); const body = h('div'); let on = false; let list = []; let pages = []; let next = null; let total = 0; let failed = ''; let turn = 0;
  const audits = {
    apps: auditBox({ key: 'apps' }, { here: '/connections', words: { title: 'Audit your mail and calendar', passed: 'Your mail and calendar work', go: 'Audit them', text: `Have ${agentName()} write a short mail to your own address in the chat. Press No the first time and OK the second time. Then your app tests it for real: is it your mailbox, does it read what is really there, and did your No hold?` } }),
    email: auditBox({ key: 'email' }, { here: '/connections', words: { title: 'Audit its address', passed: 'Its address works', go: 'Audit it', text: 'Send both emails above and wait for the answers. Then your app tests it for real: two chats, one answer each, and nothing done for a stranger.' } }),
  };
  const refresh = doing('button', 'Refresh', async () => { await Promise.all([draw(true), browse()]); }, 'Looking…');
  const search = h('input.search', { type: 'search', maxlength: 80, placeholder: 'Search apps, like Gmail, PayPal, Notion or HighLevel…', 'aria-label': 'Search apps' });
  const amount = h('small'); const grid = h('div.app-grid'); const foot = h('div'); const allTitle = h('span', 'Browse all apps');
  const all = h('section.app-group', h('h2', allTitle, amount), h('div.app-list', { tabindex: '0', role: 'region', 'aria-label': 'All apps' }, grid, foot));
  let typing; search.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { drawMine(); browse(); }, 250); });
  fill(main, h('div.wrap.apps', h('div.title-row', h('h1', 'Connections'), h('div.row', h('button', { onclick: () => body.scrollIntoView({ block: 'start' }) }, 'Phone and email'), refresh)), h('p.lead', `Connect the tools you use, so ${agentName()} can work in them. Choose an app and sign in through Composio.`), top, h('div.search-row', icon('search'), search), mine, all, body));

  // ---------- the apps ----------
  const words = () => (search.value || '').trim();
  /** One app. The same card for one you use and one you could use. */
  function card(a, group) {
    const good = group?.accounts.filter((x) => x.state === 'connected').length || 0; const off = (group?.accounts.length || 0) - good;
    const logo = h('img', { src: `/api/apps/logo/${a.app}`, alt: '', loading: 'lazy', width: '32', height: '32' }); logo.addEventListener('error', () => logo.replaceWith(icon('plug')));
    return h('button.app-card', { onclick: () => appBox(a) }, logo, h('span.grow', h('strong', nice(a), group ? h(`i.dot.${off ? 'warn' : 'ok'}`) : null),
      h('small', group ? [good ? `${count(good, 'account')} connected` : 'No active accounts', off ? `${off} need${off === 1 ? 's' : ''} attention` : ''].filter(Boolean).join(' · ') : 'Connect through Composio')), icon('open'));
  }
  function drawMine() {
    const q = words().toLowerCase(); const hits = list.filter((a) => !q || `${nice(a)} ${a.app}`.toLowerCase().includes(q));
    const group = (title, some) => (some.length ? h('section.app-group', h('h2', title, h('small', String(some.length))), h('div.app-grid', some.map((a) => card(a, a)))) : null);
    fill(mine, group('Needs attention', hits.filter((a) => a.accounts.some((x) => x.state !== 'connected'))), group('Connected', hits.filter((a) => a.accounts.some((x) => x.state === 'connected'))));
  }
  function drawAll() {
    allTitle.textContent = words() ? 'Search results' : 'Browse all apps'; fill(amount, `${pages.length.toLocaleString()} of ${total.toLocaleString()}`);
    fill(grid, pages.map((a) => { const x = { app: a.slug, name: a.name }; const have = list.find((y) => y.app === a.slug); return card(have || x, have); }));
    fill(foot, failed ? h('p.now.bad', failed) : !pages.length ? h('p.note', `No app matches “${words()}”.`) : null, next !== null ? doing('button.more', 'Load more apps', () => browse(next), 'Loading…') : null);
  }
  async function browse(from = 0) {
    const mineTurn = ++turn;
    try { const r = await api(`/api/apps/catalog?${new URLSearchParams({ q: words(), from })}`); if (mineTurn !== turn) return; pages = from ? [...pages, ...r.apps] : r.apps; next = r.next; total = r.total; failed = ''; } catch (err) { if (mineTurn !== turn) return; failed = err.message; }
    drawAll();
  }
  /** What you see when you press an app. */
  function appBox(a) {
    const have = list.find((x) => x.app === a.app); const good = have?.accounts.some((x) => x.state === 'connected');
    const shut = dialog(nice(a), h('div',
      have ? h('div.rows', have.accounts.map((x) => h('div.item', h(`i.dot.${x.state === 'connected' ? 'ok' : 'warn'}`), h('span.grow', h('strong', x.who || (have.accounts.length > 1 ? 'Another account' : 'Your account')), h('small', { connected: 'Connected', pending: 'Waiting for you to finish signing in', needs_reconnect: 'Signed out' }[x.state])), x.state !== 'connected' && on ? h('button.primary', { onclick: (e) => { const b = e.currentTarget; shut(); signIn(a.app, b); } }, x.state === 'pending' ? 'Finish' : 'Sign in again') : null))) : null,
      h('p', on ? `You sign in on ${nice(a)}’s own page, through Composio. ${agentName(true)} can then look things up and write drafts. Anything that sends, changes or deletes waits for your OK.` : 'First sign in to Composio, one time. It brings you back here, then you press this app again.'),
      h('div.row.end', on && have && !have.id ? h('button.quiet', { onclick: async () => { shut(); await api(`/api/apps/seen/${a.app}`, { method: 'DELETE' }).catch(oops); draw(true); } }, 'I don’t use it any more') : null, good ? h('button', { onclick: () => location.assign(`/chat?say=${encodeURIComponent(`Try ${nice(a)}: look up one real thing in it and tell me what you found, and which account it is.`)}`) }, 'Try it') : null,
        !on ? toComposio() : have && !good ? null : h(have ? 'button' : 'button.primary', { onclick: (e) => { const b = e.currentTarget; shut(); signIn(a.app, b); } }, good ? 'Connect another account' : 'Connect account'))));
  }
  const toComposio = () => doing('button.primary', 'Sign in to Composio', async () => { const r = await api('/api/apps/sign-in', { method: 'POST' }); location.assign(r.url); }, 'Opening Composio…');
  async function draw(fresh) {
    const [c, s] = await Promise.all([api(`/api/connections${fresh === true ? '?fresh=1' : ''}`), refreshSetup()]);
    on = c.apps.on; list = c.apps.list;
    fill(top, on ? (c.apps.problem ? [h('p.now.bad', c.apps.problem), /Sign in to Composio/.test(c.apps.problem) ? toComposio() : null] : null)
      : [h('p', 'A service called Composio makes the connections. Sign in there or make a free account, and it brings you back here to pick your apps. There is no key to copy.'), s?.course ? h('p.note', 'Following the course? This has its own lesson later on. You can skip it for now.') : null, toComposio()]);
    drawMine(); if (pages.length) drawAll();
    const line = (state, title, text, ...actions) => h('div.item', h(`i.dot.${state}`), h('span.grow', h('strong', title), h('small', text)), ...actions);
    const others = c.tokens.filter((t) => t.kind === 'mcp'); const builders = c.tokens.filter((t) => t.kind !== 'mcp');
    fill(body,
      h('section', h('h2', `Ways to reach ${agentName()}`), h('div.rows',
        line('ok', 'This app', location.host),
        s?.phone ? line(s.phone.state === 'connected' ? 'ok' : 'warn', s.phone.name, s.phone.state === 'connected' ? 'Text it any time.' : s.phone.error || 'Not connected right now.', h('a.button', { href: '/setup/phone' }, 'Change')) : line('', 'Phone', 'Not connected yet.', h('a.button', { href: '/setup/phone' }, 'Connect')),
        s?.email.on ? line(s.email.problem ? 'warn' : 'ok', s.email.address, s.email.problem || `Answers mail from ${s.email.from.join(' and ')}.`, h('button', { onclick: () => emailBox(s.email) }, 'Manage')) : line('', 'Email', 'Give it its own address, so you can forward things to it.', h('button', { onclick: emailOn }, 'Set up'))), s?.email.on ? [firstMails(s.email), audits.email.el] : null),
      on ? h('section', h('h2', 'What your apps may do'), h('p', `${agentName(true)} can look things up and write drafts by itself. Anything that sends, changes or deletes in these apps waits here, word for word as it will go out, until you press OK. Only you can, signed in to this app.`),
        list.some((a) => ['gmail', 'outlook', 'googlecalendar'].includes(a.app)) ? audits.apps.el : null, h('div.row', h('button.quiet', { onclick: appsOff }, 'Turn apps off'))) : null,
      c.jobSites.length ? h('section', h('h2', 'Sites your jobs may use'), h('p', 'A job runs while you are away. With your OK it may look things up at these sites by itself, also with something of yours in the address.'),
        h('div.rows', c.jobSites.map((j) => line(j.may.length ? 'ok' : '', j.name, [j.may.join(', '), j.not.length ? `${j.may.length ? 'Not' : 'You said no to'} ${j.not.join(', ')}` : ''].filter(Boolean).join('. '), h('button', { onclick: () => takeBack(j) }, j.may.length ? 'Take back' : 'Ask me again'))))) : null,
      h('section', h('h2', 'Your other AIs'), h('p', 'Claude, ChatGPT and Codex can use the same memory. What you tell one, the others can find.'), h('div.copybox', h('code', c.mcpUrl), h('button', { onclick: () => copy(c.mcpUrl, 'Address copied') }, icon('copy'), 'Copy')),
        h('details', h('summary', 'How to add it'), h('ul', h('li', h('strong', 'Claude: '), 'Settings, Connectors, Add custom connector. Paste the address, press Connect, then Allow.'), h('li', h('strong', 'ChatGPT: '), 'Settings, Connectors, Advanced, turn on Developer mode, then Create. Paste the address, choose OAuth, then Allow.'), h('li', h('strong', 'Claude Code: '), h('code', `claude mcp add --transport http total-recall ${c.mcpUrl}`), ', then type /mcp and sign in.'), h('li', h('strong', 'Codex: '), h('code', `codex mcp add total-recall --url ${c.mcpUrl}`), ', then sign in when it asks.'))),
        others.length ? h('div.rows', others.map((t) => key(t))) : null),
      builders.length ? h('section', h('h2', 'Helping you set up'), h('div.rows', builders.map((t) => key(t)))) : null);
    function key(t) { return h('div.item', icon('plug'), h('span.grow', h('strong', t.name), h('small', `${t.kind === 'progress' ? 'Sees which setup steps are done and brings your blueprint, nothing else. ' : ''}${t.last_used_at ? `Last used ${when(t.last_used_at)}` : 'Not used yet'}${t.expires_at && t.kind === 'builder' ? `, ends ${date(t.expires_at)}` : ''}`)), h('button', { onclick: async () => { if (await confirmBox(`Disconnect ${t.name}?`, 'It loses access right away. You can connect it again later.', 'Disconnect')) { await api(`/api/access/${t.id}`, { method: 'DELETE' }).catch(oops); draw(); } } }, 'Disconnect')); }
  }
  async function takeBack(j) { if (!j.may.length || await confirmBox(`Take this back from “${j.name}”?`, 'The job skips that part from now on. The next time it needs it, it asks you again.', 'Take back')) { await api(`/api/job-sites/${encodeURIComponent(j.id)}`, { method: 'DELETE' }).catch(oops); draw(); } }
  // You come back to this tab by yourself, so it looks again when you do.
  let waiting = 0; const again = () => { if (document.visibilityState === 'visible' && Date.now() < waiting) draw(true).catch(() => {}); };
  document.addEventListener('visibilitychange', again);
  async function signIn(slug, button) {
    const w = window.open('', '_blank'); // opened now, or the browser blocks it
    if (button) button.disabled = true;
    try { const r = await api('/api/apps/link', { body: { app: slug } }); if (w) w.location = r.url; else location.href = r.url; toast('Sign in on the page that opened, then come back to this tab.', { ms: 6000 }); waiting = Date.now() + 15 * 60_000; } catch (err) { w?.close(); oops(err); }
    if (button) button.disabled = false;
  }
  async function appsOff() { if (await confirmBox('Turn your apps off?', `${agentName(true)} can no longer reach them. Your accounts at Composio stay as they are.`, 'Turn off', { danger: true })) { toast('Turning off…'); await api('/api/apps', { method: 'DELETE' }).catch(oops); audits.apps.load(); draw(); } }
  function emailOn() {
    const key = h('input', { type: 'password', autocomplete: 'off' }); const name = h('input', { value: agentName().toLowerCase().replace(/[^a-z0-9]+/g, ''), maxlength: 30 });
    const shut = dialog('Its own email address', h('div', h('ol.how', h('li', 'Make a free account at ', h('a', { href: 'https://console.agentmail.to', target: '_blank', rel: 'noopener' }, 'AgentMail'), '. No card needed.'), h('li', 'There, open API Keys, create a key with full access and copy it. The key on its welcome screen is too limited.'), h('li', 'Paste it here.')), field('AgentMail key', key), field('Address you would like', name, 'Becomes something like ruby@agentmail.to. Made one there already? Type its first part and you keep it.'), h('p.note', `It only acts on mail from ${app.me.email}. Everyone else’s is listed, never obeyed.`),
      h('div.row.end', doing('button.primary', 'Create the address', () => make({}), 'Creating…'))));
    async function make(more) {
      const r = await api('/api/email', { body: { key: key.value, name: name.value, ...more } }); shut();
      if (r.on) { toast(`${r.address} is ready`, { ms: 7000 }); return draw(); }
      const close = dialog(r.have.length > 1 ? 'You already have addresses' : 'You already have an address', h('div', h('p', `Which one should ${agentName()} use? Don’t pick one that somebody else’s agent uses.`),
        h('div.rows', r.have.map((a) => h('div.item', h('span.grow', h('strong', a)), doing('button', 'Use this one', async () => { await make({ inbox: a }); close(); }, 'Setting up…')))),
        h('div.row.end', doing('button', 'Make a new one', async () => { await make({ fresh: true }); close(); }, 'Creating…'))));
    }
  }
  /** Two emails, already written. Gmail can be told which account to write from. A mail app can't, so the page says which one it has to be. */
  function firstMails(e) {
    const from = e.from[0]; const mails = [['First email', 'Quick math', 'What is 5 + 2? Tell me how you got it.'], ['Second email', 'What can you do?', 'Name three things you could take off my plate this week.']];
    const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return h('section', h('h2', `Email ${agentName()}`), h('p', 'Both emails are written for you. Open each one and press Send. Check that it says From: ', h('strong', from), `, because ${agentName()} ignores every other address.`),
      h('div.rows', mails.map(([title, subject, text]) => h('div.item.mail-ready', h('span.grow', h('strong', title), h('small', subject)),
        h('a.button', { href: `https://mail.google.com/mail/?${q({ authuser: from, view: 'cm', fs: 1, to: e.address, su: subject, body: text })}`, target: '_blank', rel: 'noopener' }, 'Open in Gmail'),
        h('a.button', { href: `mailto:${e.address}?${q({ subject, body: text })}` }, 'Open in my mail app')))),
      h('div.copybox', h('code', e.address), h('button', { onclick: () => copy(e.address, 'Address copied') }, icon('copy'), 'Copy')),
      h('p.note', 'No answer after a few minutes? Look in your mail app’s Outbox first. An email that is still there was never sent.'));
  }
  function emailBox(e) {
    const from = h('input', { value: e.from.join(', ') });
    const shut = dialog(e.address, h('div', field('It acts on mail from', from, 'Only your own addresses. Up to five, with commas.'), e.others.length ? h('details', h('summary', `Mail from others (${e.others.length})`), h('div.rows', e.others.map((o) => h('div.item', h('span.grow', h('strong', o.subject || 'No subject'), h('small', `${o.from}, ${o.why}`)), h('small', when(o.at)))))) : null,
      h('div.row.end', h('button.bad', { onclick: async () => { if (await confirmBox('Turn email off?', 'The address stops working for your agent.', 'Turn off', { danger: true })) { await api('/api/email', { method: 'DELETE' }).catch(oops); audits.email.load(); shut(); draw(); } } }, 'Turn off'), doing('button.primary', 'Save', async () => { await api('/api/email', { method: 'PATCH', body: { from: from.value.split(',') } }); shut(); draw(); }, 'Saving…'))));
  }
  await Promise.all([draw(), browse()]);
  const off = onLive((ev) => { if (ev.type === 'audit') audits[ev.step]?.show(ev); });
  return { leave: () => { off(); clearTimeout(typing); document.removeEventListener('visibilitychange', again); } };
}
