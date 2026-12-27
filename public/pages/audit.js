// The audit of one step: its tests, what each one saw, and what to do about it.
import { h, fill, icon, api, toast, oops, doing, copy, plural, when } from '../ui.js';
import { loadChats } from '../app.js';

const DOT = { ok: 'ok', warn: 'warn', bad: 'bad', now: 'live' };
const COST = { live: 'Takes under a minute.', brain: 'Two short questions to your AI.', you: 'Two short questions to your AI.', hello: 'Four short chats with your agent. They clean up after themselves.', history: 'Two questions to your AI.', people: 'One question to your AI.', mornings: 'It sends today’s brief if it never ran. Up to five minutes.' };

export const testRows = (a, here) => h('ul.tests', a.tests.map((t) => h(`li.${t.state}`, h(`i.dot${DOT[t.state] ? `.${DOT[t.state]}` : ''}`), h('span', h('strong', t.title), t.seen && t.state !== 'skip' ? h('small', t.seen) : null, (t.links || []).map((l) => h('small', l.go ? h('a', { href: l.go }, `Open the chat: ${l.text}`) : `${l.text}: ${l.on}`)), t.fix && t.state !== 'ok' ? h('small.fix', t.fix) : null), t.go && t.go !== here && ['bad', 'warn'].includes(t.state) ? h('a.button', { href: t.go }, 'Open') : null)));

export async function copyReport() { const r = await fetch('/api/audit/report', { credentials: 'same-origin' }); await copy(await r.text(), 'Report copied. Paste it to whoever helps you.'); }

/** cx.step is this step as Setup sees it right now. */
export function auditBox(step, cx) {
  const el = h('section.audit'); const key = step.key; const here = `/setup/${key}`;
  let a = null; let open = false;
  const run = async () => { open = true; a = { ...(await api(`/api/audit/${key}`, { method: 'POST' })), running: true }; draw(); };
  const answer = (yes) => async () => { a = { ...a, ...(await api(`/api/audit/${key}/answer`, { body: { yes } })) }; await cx.refresh(); draw(); if (yes) toast('Checked off'); };
  function draw() {
    if (!a) return;
    const works = cx.step.works; const bad = a.tests.filter((t) => t.state === 'bad').length; const notes = a.tests.filter((t) => t.state === 'warn').length;
    const again = (label, cls = '') => doing(`button${cls}`, label, run, 'Starting…');
    if (a.running) return fill(el, h('h2', 'Auditing'), h('p.note', h('i.dot.live'), 'Every line is a real test. You can leave this page, it carries on.'), testRows(a, here));
    if (cx.step.done && !open) return fill(el, h('button.passed', { onclick: () => { open = true; draw(); } }, icon('check'), h('span.grow', h('strong', 'Audit passed'), h('small', `${plural(a.tests.length, 'test')}, ${when(a.at)}${a.signed ? `, signed off by ${a.signed.by}` : ''}`)), h('span.quiet', 'Look at it')));
    const old = a.ok && !cx.step.done; // it passed, and then something changed
    fill(el, h('h2', a.passed && a.ask && !a.ok ? 'One question for you' : cx.step.done ? 'Audit passed' : a.at ? (bad ? `${plural(bad, 'thing')} to fix` : 'Audit this step') : 'Audit this step'),
      a.passed && a.ask && !a.ok ? h('div.slip', h('p', a.ask.text), a.answer === 'no' ? h('p.note', a.ask.no) : null, h('div.row', doing('button.primary', 'Yes', answer(true), 'Saving…'), doing('button', 'Not yet', answer(false), 'Saving…'), h('span.note', 'All tests passed. Only you can see this one.'))) : null,
      !a.at ? h('p', works ? 'It looks good from here. Now your app tests it for real. The check mark comes when all of it passes.' : 'When you’re done above, your app tests it for real. The check mark comes when all of it passes.') : bad ? h('p', 'Fix what is red, then run it again.') : old ? h('p', `Something changed since. What you see below is from ${when(a.at)}.`) : null,
      h(old ? 'div.old' : 'div', testRows(a, here)),
      a.signed ? h('p.signed', icon('check'), h('span', h('strong', `Signed off by ${a.signed.by}, ${when(a.signed.at)}. `), a.signed.saw)) : null,
      h('div.row.wrapy', a.at ? again('Run it again', bad || old ? '.primary' : '') : again('Audit this step', works ? '.primary.big' : ''), bad ? doing('button', 'Copy a report for help', copyReport, 'Copying…') : null, !a.at && COST[key] ? h('span.note', COST[key]) : null, notes && !bad && a.at ? h('span.note', 'Amber is worth knowing. It doesn’t hold you up.') : null));
  }
  /** You see the box? Then it says so itself. A note on top of it would lie on the button for the next step. */
  const inSight = () => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  api(`/api/audit/${key}`).then((x) => { a = x; open = x.running; draw(); }).catch(oops);
  return { el, look: draw, show: (ev) => { const was = a?.running; a = { ...ev.audit, running: ev.running }; draw(); if (was && !ev.running) { loadChats(); cx.refresh(); if (a.passed && !inSight()) toast(a.ok ? 'Passed' : 'All tests passed. One question left.'); } } };
}
