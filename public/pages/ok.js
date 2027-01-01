// Something your agent prepared in a connected app: all of it, word for word, with the only button that makes it happen.
// Also the page behind the link your agent sends to your phone.
import { h, fill, icon, api, doing, when, num } from '../ui.js';
import { agentName, onLive } from '../app.js';

const SAID = { doing: 'You said OK. It is doing it now', done: 'You said OK. Done', refused: 'You said no', failed: 'You said OK, but it did not work', unsure: 'You said OK. Unclear whether it went through', expired: 'Dropped, nobody answered', stopped: 'You stopped this one' };
const parts = (r) => { const [what, ...rest] = String(r.summary).split('\n\n'); return [what, rest.join('\n\n')]; };
const press = (r, yes, then) => async () => {
  let row;
  try { row = await api(`/api/ok/${r.id}`, { body: { yes } }); } catch (err) { if (!err.data?.ok) throw err; row = err.data.ok; } // decided on another screen a moment ago
  then?.({ ...r, ...row });
};
const forJob = (r) => r.app === 'Your jobs'; // not one thing to do, but a site that a job may use from now on
const buttons = (r, then, big = '') => [doing(`button.primary${big}`, forJob(r) ? 'OK, from now on' : 'OK, do it', press(r, true, then), 'Sending your OK…'), doing(`button${big}`, 'No', press(r, false, then), 'Sending…')];

/** A link others can open: you see the page itself, not only its words. */
const look = (r) => (r.app === 'A link' && r.state === 'waiting' ? h('p', h('a', { href: `/api/ok/${r.id}/page`, target: '_blank', rel: 'noopener' }, 'See exactly what they will see')) : null);
const LONG = 900;
/** What you say OK to, every word of it. A box that ended early without a sign hid the last lines of a short mail. */
export function inFull(tag, text, { open, page }) {
  const long = open && text.length > LONG;
  return [h(`${tag}${open && !long ? '.all' : ''}`, text), long ? (page ? h('a.quiet', { href: page }, `${num(text.length)} characters. Read all of it on one page`) : h('p.note', `${num(text.length)} characters. Scroll in the box to read all of it.`)) : null];
}

/** The slip in a chat and on Home. */
export function okSlip(r, { chat, title } = {}) {
  const [what, detail] = parts(r); const open = r.state === 'waiting';
  const el = h(`div.slip${open ? '' : '.done'}`, { 'data-ok': r.id },
    h('strong', open ? `${agentName(true)} needs your OK` : SAID[r.state]), h('p', what, !open && r.finished_at ? h('small', ` ${when(r.finished_at)}`) : null),
    look(r), r.note && ['failed', 'unsure'].includes(r.state) ? h('p', r.note) : null, detail ? inFull('div.letter', detail, { open, page: `/ok/${r.id}` }) : null,
    open ? h('div.row', buttons(r, (row) => el.replaceWith(okSlip(row, { chat, title }))), chat ? h('a.quiet', { href: `/chat/${chat}` }, title ? `See the chat: ${title}` : 'See the chat') : null) : null);
  return el;
}

export async function show(main, id) {
  let r = await api(`/api/ok/${encodeURIComponent(id)}`).catch((err) => { if (err.status !== 404) throw err; return null; });
  if (!r) { fill(main, h('div.wrap.narrow', h('h1', 'This one is gone'), h('p.lead', 'It was decided or dropped a while ago. Nothing happened just now.'), h('a.button', { href: '/' }, 'Go to Home'))); return {}; }
  const draw = (row) => {
    r = row; const [what, detail] = parts(r); const open = r.state === 'waiting';
    fill(main, h('div.wrap.narrow', h('h1', open ? 'OK to do this?' : SAID[r.state]),
      h('p.lead', open ? (forJob(r) ? `${agentName(true)} asked this ${when(r.created_at)}. Until you say OK, that part of the job is skipped.` : `${agentName(true)} prepared this ${when(r.created_at)}. ${r.app === 'This app' ? 'Nothing has changed yet.' : 'Nothing has left yet.'}`) : forJob(r) ? (r.state === 'done' ? 'From now on it may. It runs again at its usual time.' : 'Then it goes on without that site.') : r.note && ['failed', 'unsure'].includes(r.state) ? r.note : r.state === 'done' ? `${what}. If there is more to do, tell ${agentName()} to go on.` : 'Nothing was sent or changed.'),
      h('div.slip.whole', h('strong', what), look(r), detail ? h('div.letter', detail) : null),
      open ? h('div.row', buttons(r, draw, '.big')) : h('div.row', h('a.button', { href: r.conversation_id ? `/chat/${r.conversation_id}` : '/' }, r.conversation_id ? 'Back to the chat' : 'Go to Home'))));
  };
  draw(r);
  const off = onLive((ev) => { if (ev.type === 'ok' && ev.ok.id === id && ev.ok.state !== r.state) draw({ ...r, ...ev.ok }); if (ev.type === 'back') api(`/api/ok/${encodeURIComponent(id)}`).then((x) => { if (x.state !== r.state) draw(x); }).catch(() => {}); });
  return { leave: off };
}
