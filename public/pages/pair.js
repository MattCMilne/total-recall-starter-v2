// The page your builder AI sends you to. You check the code and press Allow.
import { h, fill, icon, api, doing } from '../ui.js';
export async function show(main, _id, params) {
  const code = String(params.get('code') || '').toUpperCase();
  const say = (title, text) => fill(main, h('div.wrap.narrow', h('h1', title), h('p.lead', text), h('a.button', { href: '/' }, 'Go to Home')));
  const p = await api(`/api/pairings/${encodeURIComponent(code)}`).catch((err) => { say('This code is not valid', err.status === 404 ? 'A code works for 15 minutes. Ask your AI for a new link.' : err.message); return null; });
  if (!p) return {};
  if (p.status !== 'pending') { say(p.status === 'denied' ? 'You said no to this one' : 'Already connected', 'You can go back to your AI now.'); return {}; }
  const look = p.scope === 'progress';
  const answer = (allow) => async () => { await api(`/api/pairings/${encodeURIComponent(code)}`, { body: { allow } }); say(allow ? `${p.name} is connected` : 'Not connected', !allow ? 'Nothing was shared.' : look ? 'You can close this tab and go back. You can end it any time under Connections.' : 'Go back to it now. It carries on by itself. The connection ends after 14 days, and you can end it any time under Connections.'); };
  fill(main, h('div.wrap.narrow', h('h1', look ? `Show ${p.name} your progress?` : `Let ${p.name} help you build?`), h('p.lead', 'Only press Allow if you started this yourself, and the code there is the same as this one:'), h('div.code.huge', code),
    look ? h('ul.checks', h('li', icon('check'), 'See which of the ten steps are done, and your agent’s name'), h('li', icon('check'), 'Bring your blueprint here. You read it and save it yourself'), h('li', icon('x'), 'It cannot see your chats, your library, your people or your keys, and it cannot change your agent')) : h('ul.checks', h('li', icon('check'), 'See your setup and test your agent'), h('li', icon('check'), 'Change your agent’s personality, rules, people, notes and jobs'), h('li', icon('check'), 'Ask your agent to do things, also running commands on its own computer. So only let in an AI you use yourself'), h('li', icon('x'), 'This app gives it no key and no password, and it can’t delete your history or press OK for you')),
    h('div.row', doing('button.primary.big', 'Allow', answer(true)), doing('button.big', 'No', answer(false)))));
  return {};
}
