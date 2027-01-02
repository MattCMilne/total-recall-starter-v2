// The audit of one step, or of a page: its tests, what each one saw, and what to do about it.
import { h, fill, icon, api, toast, oops, doing, copy, plural, when } from '../ui.js';
import { loadChats } from '../app.js';

const DOT = { ok: 'ok', warn: 'warn', bad: 'bad', now: 'live' };
const COST = { memory: 'One question to your AI.', live: 'Takes under a minute.', brain: 'Two short questions to your AI.', you: 'Two short questions to your AI.', hello: 'Four short chats with your agent. They clean up after themselves.', history: 'Two questions to your AI.', people: 'One question to your AI.', mornings: 'It sends today’s brief if it never ran. Up to five minutes.', backup: 'Takes about a minute.', apps: 'One question to your AI.', email: 'Takes a few seconds.' };

export const testRows = (a, here) => h('ul.tests', a.tests.map((t) => h(`li.${t.state}`, h(`i.dot${DOT[t.state] ? `.${DOT[t.state]}` : ''}`), h('span', h('strong', t.title), t.seen && t.state !== 'skip' ? h('small', t.seen) : null, (t.links || []).map((l) => h('small', l.go ? h('a', { href: l.go }, `Open the chat: ${l.text}`) : `${l.text}: ${l.on}`)), t.fix && t.state !== 'ok' ? h('small.fix', t.fix) : null), t.go && t.go !== here && ['bad', 'warn'].includes(t.state) ? h('a.button', { href: t.go }, 'Open') : null)));

export async function copyReport() { const r = await fetch('/api/audit/report', { credentials: 'same-origin' }); await copy(await r.text(), 'Report copied. Paste it to whoever helps you.'); }

/** cx.step is this step as Setup sees it right now. An audit that belongs to a page has none: it brings the page (cx.here) and its
 *  own words (cx.words), and is done when it passed. With cx.send it looks at files of yours, and choosing them starts it. */
export function auditBox(step, cx) {
  const el = h('section.audit'); const key = step.key; const here = cx.here || `/setup/${key}`; const words = { title: 'Audit this step', go: 'Audit this step', passed: 'Audit passed', ...cx.words };
  let a = null; let open = false; const now = () => cx.step || { works: true, done: Boolean(a?.ok) };
  const run = async (files) => {
    if (files) { fill(el, h('h2', words.title), h('p.note', h('i.dot.live'), 'Sending your files to your app. Keep this page open.')); try { await cx.send(files); } catch (err) { draw(); throw err; } }
    open = true; a = await api(`/api/audit/${key}`, { method: 'POST' }); draw(); follow();
  };
  const choose = (label, cls) => { const i = h('input', { type: 'file', multiple: true, hidden: true }); i.addEventListener('change', () => { const files = [...i.files]; i.value = ''; if (files.length) run(files).catch(oops); }); return [h(`button${cls}`, { onclick: () => i.click() }, icon('upload'), label), i]; };
  const answer = (yes) => async () => { a = { ...a, ...(await api(`/api/audit/${key}/answer`, { body: { yes } })) }; await cx.refresh?.(); draw(); if (yes) toast('Checked off'); };
  function draw() {
    if (!a) return;
    const { works, done } = now(); const bad = a.tests.filter((t) => t.state === 'bad').length; const notes = a.tests.filter((t) => t.state === 'warn').length;
    const again = (label, cls = '') => (cx.send ? choose(words.go, cls) : doing(`button${cls}`, label, () => run(), 'Starting…'));
    if (a.running) return fill(el, h('h2', 'Auditing'), h('p.note', h('i.dot.live'), 'Every line is a real test. You can leave this page, it carries on.'), testRows(a, here));
    if (done && !open) return fill(el, h('button.passed', { onclick: () => { open = true; draw(); } }, icon('check'), h('span.grow', h('strong', words.passed), h('small', `${plural(a.tests.length, 'test')}, ${when(a.at)}${a.signed ? `, signed off by ${a.signed.by}` : ''}`)), h('span.quiet', 'Open or run it again')));
    const old = a.ok && !done; // it passed, and then something changed
    fill(el, h('h2', a.passed && a.ask && !a.ok ? 'One question for you' : done ? words.passed : bad ? `${plural(bad, 'thing')} to fix` : words.title),
      a.passed && a.ask && !a.ok ? h('div.slip', h('p', a.ask.text), a.answer === 'no' ? h('p.note', a.ask.no) : null, h('div.row', doing('button.primary', 'Yes', answer(true), 'Saving…'), doing('button', 'Not yet', answer(false), 'Saving…'), h('span.note', 'All tests passed. Only you can see this one.'))) : null,
      !a.at ? h('p', words.text || (works ? 'It looks good from here. Now your app tests it for real. The check mark comes when all of it passes.' : 'When you’re done above, your app tests it for real. The check mark comes when all of it passes.')) : bad ? h('p', 'Fix what is red, then run it again.') : old ? h('p', `Something changed since. What you see below is from ${when(a.at)}.`) : null,
      h(old ? 'div.old' : 'div', testRows(a, here)),
      a.signed ? h('p.signed', icon('check'), h('span', h('strong', `Signed off by ${a.signed.by}, ${when(a.signed.at)}. `), a.signed.saw)) : null,
      h('div.row.wrapy', a.at ? again('Run it again', bad || old ? '.primary' : '') : again(words.go, works ? '.primary.big' : ''), bad ? doing('button', 'Copy a report for help', copyReport, 'Copying…') : null, !a.at && COST[key] ? h('span.note', COST[key]) : null, notes && !bad && a.at ? h('span.note', 'Amber is worth knowing. It doesn’t hold you up.') : null));
  }
  /** You see the box? Then it says so itself. A note on top of it would lie on the button for the next step. */
  const inSight = () => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  /** A short audit can be over before the page hears that it started, and the live line can miss the end. So it asks until it's done. */
  let asking = null;
  function follow() {
    clearTimeout(asking); if (!a?.running) return;
    asking = setTimeout(async () => { if (!el.isConnected || !a?.running) return; const x = await api(`/api/audit/${key}`, { quiet: true }).catch(() => null); if (x && a?.running) { if (x.running) { a = x; draw(); } else ended(x); } follow(); }, 2500);
  }
  const ended = (x) => { a = { ...x, running: false }; draw(); loadChats(); cx.refresh?.(); if (a.passed && !inSight()) toast(a.ok ? 'Passed' : 'All tests passed. One question left.'); };
  const load = () => api(`/api/audit/${key}`).then((x) => { a = x; open = x.running; draw(); follow(); }).catch(oops);
  load();
  return { el, load, look: draw, show: (ev) => { if (a?.running && !ev.running) return ended(ev.audit); a = { ...ev.audit, running: ev.running }; draw(); } };
}
