// The parts of the dashboard on Home: the numbers, your week, and the spots that wait for an app.
import { h, icon, num, plural, day, today } from './ui.js';
import { agentName } from './app.js';

const chat = (say) => `/chat?say=${encodeURIComponent(say)}`;

/** What the button puts in the message box. You read it and press send yourself. */
export const DESIGN = `Help me design my dashboard, the Home page of this app.

First look at what you already know about me and which of my apps are connected. Then ask me one question at a time, five at most: what I want to see first in the morning, what I decide from it, which numbers matter in my work, what I keep forgetting, and what I never want to see there.

After that, suggest six cards at most. For each one, tell me what it shows, where it comes from, and if it can work today or has to wait until something is connected. Never make up a number.

When I say yes, put up the cards that work today, and save the whole plan in my library as “My dashboard plan”. We finish it once my apps and my history are in.`;

export function stats(r) {
  const late = r.tasks.filter((t) => t.due_on && String(t.due_on).slice(0, 10) < today()).length;
  const now = r.tasks.filter((t) => String(t.due_on || '').slice(0, 10) === today()).length;
  const sent = r.board.week.reduce((n, d) => n + d.n, 0);
  const one = (href, pic, n, label, under, cls = '') => h(`a.stat${cls}`, { href, onclick: href[0] === '#' ? (e) => { e.preventDefault(); document.getElementById(href.slice(1))?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } : null }, h('span.stat-top', h('span', label), icon(pic)), h(`b${n ? '' : '.none'}`, num(n)), h('small', under));
  return h('div.stats',
    one('#list', 'list', r.tasks.length, 'On your list', late ? `${num(late)} late` : now ? `${num(now)} due today` : r.board.finished ? `${num(r.board.finished)} done this week` : 'Nothing due today', late ? '.late' : ''),
    one('/chat', 'chat', sent, 'Messages', 'Sent in the last 7 days'),
    one('/library', 'book', r.library.sources, 'In your library', r.library.sources ? `${agentName(true)} can search it all` : 'Your history goes in here'),
    one('/people', 'people', r.board.people, 'People', r.board.people ? 'It knows who they are' : 'Add who you talk to most'));
}

export function week(r) {
  const most = Math.max(1, ...r.board.week.map((d) => d.n)); const total = r.board.week.reduce((n, d) => n + d.n, 0);
  const name = (d, how) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: how });
  if (!total) return null; // seven empty bars tell nobody anything
  return h('section.panel', h('h2', 'Your week'), h('p.note', `Messages you sent ${agentName()}, day by day.`),
    h('div.bars', r.board.week.map((d) => h(`div.bar-day${d.day === today() ? '.now' : ''}`, { role: 'img', 'aria-label': `${name(d.day, 'long')}, ${day(d.day)}: ${plural(d.n, 'message')}` },
      h('small', num(d.n)), h('i', { style: `height:${d.n ? `calc((100% - 54px) * ${Math.max(0.08, d.n / most).toFixed(3)})` : '3px'}` }), h('span', name(d.day, 'short'))))));
}

const SPOTS = [
  { key: 'calendar', pic: 'clock', title: 'Today’s calendar', will: 'Your meetings today, and what to know before each one.', ask: 'Put today’s calendar on my Home page as a card with the key calendar: each meeting with its time, and one line on what I should know. Show it to me first. Then offer to refresh it every morning.' },
  { key: 'inbox', pic: 'mail', title: 'Emails that need you', will: 'Who is waiting on an answer from you, and since when.', ask: 'Put the emails that wait for an answer from me on my Home page as a card with the key inbox: who, about what, and since when. Show it to me first. Then offer to refresh it every morning.' },
  { key: 'money', pic: 'money', title: 'Money in', will: 'What came in this month, and what is still owed to you.', ask: 'Put the money that came in this month on my Home page as a card with the key money, and what is still owed to me if you can see it. Say which app each number comes from. Show it to me first. Then offer to refresh it every morning.' },
];
/** A spot is empty until your agent puts a card with the same key there. It never shows an example as if it were yours. */
export function spots(r, apps) {
  return SPOTS.filter((s) => !r.cards.some((c) => c.key === s.key)).map((s) => { const by = apps?.[s.key];
    return h('div.spot', h('div.spot-top', icon(s.pic), h('strong', s.title), h('span.tag', by ? 'Ready to set up' : 'Not connected yet')), h('p', s.will),
      by ? h('a.button', { href: chat(s.ask) }, `Set it up with ${agentName()}`) : h('a.button', { href: '/connections' }, 'Connect an app')); });
}

/** While something is still missing this sits near the top, so nobody takes an empty page for the finished one. */
export const unfinished = (r) => SPOTS.some((s) => !r.cards.some((c) => c.key === s.key));
export function forNow(r, course) {
  const more = unfinished(r);
  return h('section.for-now', h('div', h('h2', more ? 'This is your dashboard for now' : 'Want something else on here?'),
    h('p', more ? `It gets much better once your apps and your history are in.${course ? ' We come back to it later in the program.' : ''} Already know what you want to see? Talk it through with ${agentName()} now.` : `Tell ${agentName()} what you’d like to see, and what can go.`)),
  h('a.button', { href: chat(DESIGN) }, 'Design my dashboard'));
}
