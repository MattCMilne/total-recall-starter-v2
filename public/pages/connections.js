// Everything your agent is plugged into, and everyone you gave a key.
import { h, fill, icon, api, toast, oops, doing, field, dialog, confirmBox, copy, when, date } from '../ui.js';
import { app, onLive, refreshSetup, agentName } from '../app.js';
import { auditBox } from './audit.js';

const POPULAR = [['gmail', 'Gmail'], ['googlecalendar', 'Google Calendar'], ['googledrive', 'Google Drive'], ['googlesheets', 'Google Sheets'], ['outlook', 'Outlook'], ['slack', 'Slack'], ['notion', 'Notion'], ['hubspot', 'HubSpot'], ['quickbooks', 'QuickBooks'], ['stripe', 'Stripe']];

const nice = (slug) => POPULAR.find(([k]) => k === slug)?.[1] || slug.charAt(0).toUpperCase() + slug.slice(1).replace(/_/g, ' ');

export async function show(main, _id, params) {
  if (params.get('linked')) { toast('Signed in. Press “Try it” to see it work.', { ms: 6000 }); history.replaceState({}, '', '/connections'); }
  const back = params.get('composio');
  if (back) { toast(back === 'yes' ? 'Signed in to Composio. Your apps are on this page. Press one to add it.' : 'Composio did not finish the sign-in, so nothing was connected. Press “Sign in to Composio” to try again.', { ms: 8000 }); history.replaceState({}, '', '/connections'); }
  const body = h('div');
  const audits = {
    apps: auditBox({ key: 'apps' }, { here: '/connections', words: { title: 'Audit your mail and calendar', passed: 'Your mail and calendar work', go: 'Audit them', text: `Have ${agentName()} write a short mail to your own address in the chat. Press No the first time and OK the second time. Then your app tests it for real: is it your mailbox, does it read what is really there, and did your No hold?` } }),
    email: auditBox({ key: 'email' }, { here: '/connections', words: { title: 'Audit its address', passed: 'Its address works', go: 'Audit it', text: 'Write it two new mails about two different things, and wait for the answers. Then your app tests it for real: two chats, one answer each, and nothing done for a stranger.' } }),
  };
  fill(main, h('div.wrap', h('h1', 'Connections'), h('p.lead', `What ${agentName()} can reach, and which AIs can reach your memory.`), body));
  async function draw() {
    const [c, s] = await Promise.all([api('/api/connections'), refreshSetup()]);
    const line = (state, title, text, ...actions) => h('div.item', h(`i.dot.${state}`), h('span.grow', h('strong', title), h('small', text)), ...actions);
    const others = c.tokens.filter((t) => t.kind === 'mcp'); const builders = c.tokens.filter((t) => t.kind !== 'mcp');
    fill(body,
      h('section', h('h2', `Ways to reach ${agentName()}`), h('div.rows',
        line('ok', 'This app', location.host),
        s?.phone ? line(s.phone.state === 'connected' ? 'ok' : 'warn', s.phone.name, s.phone.state === 'connected' ? 'Text it any time.' : s.phone.error || 'Not connected right now.', h('a.button', { href: '/setup/phone' }, 'Change')) : line('', 'Phone', 'Not connected yet.', h('a.button', { href: '/setup/phone' }, 'Connect')),
        s?.email.on ? line(s.email.problem ? 'warn' : 'ok', s.email.address, s.email.problem || `Answers mail from ${s.email.from.join(' and ')}.`, h('button', { onclick: () => emailBox(s.email) }, 'Manage')) : line('', 'Email', 'Give it its own address, so you can forward things to it.', h('button', { onclick: emailOn }, 'Set up'))), s?.email.on ? audits.email.el : null),
      h('section', h('h2', 'Your apps'), c.apps.on
        ? [h('p', `${agentName(true)} can look things up and write drafts by itself. Anything that sends, changes or deletes in these apps waits here, word for word as it will go out, until you press OK. Only you can, signed in to this app.`),
          c.apps.problem ? h('p.now.bad', c.apps.problem) : null,
          c.apps.list.length ? h('div.rows', c.apps.list.map((a) => line(a.state === 'connected' ? 'ok' : a.state === 'pending' ? 'warn' : 'bad', nice(a.app), { connected: a.who ? `Connected as ${a.who}.` : 'Connected.', pending: 'Waiting for you to finish signing in.', needs_reconnect: 'Signed out. Sign in again.' }[a.state], a.state === 'connected' ? h('button', { onclick: () => location.assign(`/chat?say=${encodeURIComponent(`Try ${nice(a.app)}: look up one real thing in it and tell me what you found, and which account it is.`)}`) }, 'Try it') : link(a.app, a.state === 'pending' ? 'Finish' : 'Sign in')))) : null,
          h('div.row.wrapy', POPULAR.filter(([k]) => !c.apps.list.some((a) => a.app === k)).map(([k, n]) => link(k, n)), h('button', { onclick: otherApp }, 'Another app'), h('button.quiet', { onclick: appsOff }, 'Turn apps off')), c.apps.list.some((a) => ['gmail', 'outlook', 'googlecalendar'].includes(a.app)) ? audits.apps.el : null]
        : [h('p', `Let ${agentName()} use your email, calendar, files and hundreds more. A service called Composio makes the connection. Sign in there or make a free account, and it brings you back here to pick your apps. There is no key to copy.`),
          s?.course ? h('p.note', 'Following the course? This has its own lesson later on. You can skip it for now.') : null,
          doing('button.primary', 'Sign in to Composio', async () => { const r = await api('/api/apps/sign-in', { method: 'POST' }); location.assign(r.url); }, 'Opening Composio…')]),
      c.jobSites.length ? h('section', h('h2', 'Sites your jobs may use'), h('p', 'A job runs while you are away. With your OK it may look things up at these sites by itself, also with something of yours in the address.'),
        h('div.rows', c.jobSites.map((j) => line(j.may.length ? 'ok' : '', j.name, [j.may.join(', '), j.not.length ? `${j.may.length ? 'Not' : 'You said no to'} ${j.not.join(', ')}` : ''].filter(Boolean).join('. '), h('button', { onclick: () => takeBack(j) }, j.may.length ? 'Take back' : 'Ask me again'))))) : null,
      h('section', h('h2', 'Your other AIs'), h('p', 'Claude, ChatGPT and Codex can use the same memory. What you tell one, the others can find.'), h('div.copybox', h('code', c.mcpUrl), h('button', { onclick: () => copy(c.mcpUrl, 'Address copied') }, icon('copy'), 'Copy')),
        h('details', h('summary', 'How to add it'), h('ul', h('li', h('strong', 'Claude: '), 'Settings, Connectors, Add custom connector. Paste the address, press Connect, then Allow.'), h('li', h('strong', 'ChatGPT: '), 'Settings, Connectors, Advanced, turn on Developer mode, then Create. Paste the address, choose OAuth, then Allow.'), h('li', h('strong', 'Claude Code: '), h('code', `claude mcp add --transport http total-recall ${c.mcpUrl}`), ', then type /mcp and sign in.'), h('li', h('strong', 'Codex: '), h('code', `codex mcp add total-recall --url ${c.mcpUrl}`), ', then sign in when it asks.'))),
        others.length ? h('div.rows', others.map((t) => key(t))) : null),
      builders.length ? h('section', h('h2', 'Helping you set up'), h('div.rows', builders.map((t) => key(t)))) : null);
    function link(slug, name) { return h('button', { onclick: (e) => signIn(slug, e.currentTarget) }, name); }
    function key(t) { return h('div.item', icon('plug'), h('span.grow', h('strong', t.name), h('small', `${t.kind === 'progress' ? 'Sees which setup steps are done and brings your blueprint, nothing else. ' : ''}${t.last_used_at ? `Last used ${when(t.last_used_at)}` : 'Not used yet'}${t.expires_at && t.kind === 'builder' ? `, ends ${date(t.expires_at)}` : ''}`)), h('button', { onclick: async () => { if (await confirmBox(`Disconnect ${t.name}?`, 'It loses access right away. You can connect it again later.', 'Disconnect')) { await api(`/api/access/${t.id}`, { method: 'DELETE' }).catch(oops); draw(); } } }, 'Disconnect')); }
  }
  async function takeBack(j) { if (!j.may.length || await confirmBox(`Take this back from “${j.name}”?`, 'The job skips that part from now on. The next time it needs it, it asks you again.', 'Take back')) { await api(`/api/job-sites/${encodeURIComponent(j.id)}`, { method: 'DELETE' }).catch(oops); draw(); } }
  // You come back to this tab by yourself, so it looks again when you do.
  let waiting = 0; const again = () => { if (document.visibilityState === 'visible' && Date.now() < waiting) draw().catch(() => {}); };
  document.addEventListener('visibilitychange', again);
  async function signIn(slug, button) {
    const w = window.open('', '_blank'); // opened now, or the browser blocks it
    if (button) button.disabled = true;
    try { const r = await api('/api/apps/link', { body: { app: slug } }); if (w) w.location = r.url; else location.href = r.url; toast('Sign in on the page that opened, then come back to this tab.', { ms: 6000 }); waiting = Date.now() + 15 * 60_000; } catch (err) { w?.close(); oops(err); }
    if (button) button.disabled = false;
  }
  function otherApp() {
    const name = h('input', { maxlength: 60, placeholder: 'airtable' });
    const shut = dialog('Another app', h('div', field('Name of the app', name, 'Small letters, no spaces, like airtable or google_analytics.'), h('div.row.end', doing('button.primary', 'Sign in', async () => { const slug = name.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); shut(); await signIn(slug); }))));
  }
  async function appsOff() { if (await confirmBox('Turn your apps off?', `${agentName(true)} can no longer reach them. Your accounts at Composio stay as they are.`, 'Turn off', { danger: true })) { toast('Turning off…'); await api('/api/apps', { method: 'DELETE' }).catch(oops); audits.apps.load(); draw(); } }
  function emailOn() {
    const key = h('input', { type: 'password', autocomplete: 'off' }); const name = h('input', { value: agentName().toLowerCase().replace(/[^a-z0-9]+/g, ''), maxlength: 30 });
    const shut = dialog('Its own email address', h('div', h('ol.how', h('li', 'Make a free account at ', h('a', { href: 'https://console.agentmail.to', target: '_blank', rel: 'noopener' }, 'AgentMail'), '. No card needed.'), h('li', 'There, open API Keys, create one and copy it.'), h('li', 'Paste it here.')), field('AgentMail key', key), field('Address you would like', name, 'Becomes something like ruby@agentmail.to.'), h('p.note', `It only acts on mail from ${app.me.email}. Everyone else’s is listed, never obeyed.`),
      h('div.row.end', doing('button.primary', 'Create the address', async () => { const r = await api('/api/email', { body: { key: key.value, name: name.value } }); shut(); toast(`Write to ${r.address}`, { ms: 7000 }); await draw(); }, 'Creating…'))));
  }
  function emailBox(e) {
    const from = h('input', { value: e.from.join(', ') });
    const shut = dialog(e.address, h('div', field('It acts on mail from', from, 'Only your own addresses. Up to five, with commas.'), e.others.length ? h('details', h('summary', `Mail from others (${e.others.length})`), h('div.rows', e.others.map((o) => h('div.item', h('span.grow', h('strong', o.subject || 'No subject'), h('small', `${o.from}, ${o.why}`)), h('small', when(o.at)))))) : null,
      h('div.row.end', h('button.bad', { onclick: async () => { if (await confirmBox('Turn email off?', 'The address stops working for your agent.', 'Turn off', { danger: true })) { await api('/api/email', { method: 'DELETE' }).catch(oops); audits.email.load(); shut(); draw(); } } }, 'Turn off'), doing('button.primary', 'Save', async () => { await api('/api/email', { method: 'PATCH', body: { from: from.value.split(',') } }); shut(); draw(); }, 'Saving…'))));
  }
  await draw();
  const off = onLive((ev) => { if (ev.type === 'audit') audits[ev.step]?.show(ev); });
  return { leave: () => { off(); document.removeEventListener('visibilitychange', again); } };
}
