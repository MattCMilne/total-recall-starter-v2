// Everything your agent can look up: past chats, documents, notes and dated facts.
import { h, fill, icon, api, toast, oops, doing, field, dialog, confirmBox, date, day, today, when, num, plural, md, empty } from '../ui.js';
import { go, onLive, agentName, loadChats } from '../app.js';
import { dropped } from '../import/parts.js';
import { samsFiles } from '../import/practice.js';
import { auditBox } from './audit.js';
import { shelfPanel } from '../shelf.js';
import { sharesPanel } from '../shares.js';

const KIND = { chatgpt: 'ChatGPT', claude: 'Claude', 'claude-code': 'Claude Code', codex: 'Codex', chat: 'My agent', note: 'Note', document: 'Document', meeting: 'Meeting', email: 'Email', text: 'Texts', web: 'Web page', gemini: 'Gemini', grok: 'Grok', other: 'Could not be read' };
export const kindName = (k) => KIND[k] || k;
/** The day something is from. When all there is is the day it came in, it says that. */
const dayOf = (x) => (x.dateFrom === 'today' ? `came in ${date(x.date)}` : date(x.date));

export async function show(main, id, params) {
  const again = () => (q.value.trim() ? search() : overview()).catch(oops);
  if (id) open(id, '', again);
  const q = h('input.search', { type: 'search', placeholder: 'Find anything you ever said, asked or saved', 'aria-label': 'Search your library', value: params.get('q') || '' });
  const kind = h('select', { 'aria-label': 'Kind' }, h('option', { value: '' }, 'Everything'));
  const out = h('div'); const links = sharesPanel(); const shelf = shelfPanel({ read: (source) => open(source, '', again), changed: () => links.draw().catch(oops) });
  const proof = auditBox({ key: 'memory' }, { here: '/library', words: { title: 'Does your memory work?', passed: 'Your memory works', go: 'Audit my memory', text: `Your app saves three notes, asks for them in completely different words, has ${agentName()} answer from one, and takes them out again.` } });
  const drop = h('div.wrap', h('div.title-row', h('h1', 'Library'), h('div.row', h('button', { onclick: note }, icon('pencil'), 'Write a note'), h('button.primary', { onclick: bring }, icon('upload'), 'Bring things in'))), h('div.search-row', icon('search'), q, kind), shelf.el, links.el, out, proof.el);
  fill(main, drop);
  let timer = null; let turn = 0;
  let samIn = true; // practice files are in, or nobody looked yet
  let first = null; // the box of the very first import. It keeps its report while the library fills in underneath.

  async function search(tries = 0) {
    const text = q.value.trim(); const mine = ++turn; clearTimeout(timer);
    history.replaceState({}, '', text ? `/library?q=${encodeURIComponent(text)}` : '/library');
    shelf.search(text).catch(oops);
    if (!text) return overview();
    const r = await api(`/api/library/search?q=${encodeURIComponent(text)}${kind.value ? `&kind=${kind.value}` : ''}`).catch((err) => { oops(err); return null; });
    if (!r || mine !== turn) return;
    // Search by meaning sleeps when nobody needs it. While it wakes up only the exact words count, so "nothing" isn't true yet.
    const waking = Boolean(r.waking) && tries < 15; if (waking) timer = setTimeout(() => search(tries + 1), 1000);
    if (waking && !r.results.length && !r.facts.length) return fill(out, h('p.loading', h('i.dot.live'), 'Search is waking up. That takes a few seconds.'));
    // On top, because the first result may be another one in a moment.
    fill(out, waking ? h('p.note', h('i.dot.live'), 'So far by exact words. Search by meaning is waking up.') : r.waking ? h('p.note', 'Only exact words were searched this time. Search by meaning did not wake up. Try again in a few minutes.') : null,
      r.facts.length ? h('div.facts', r.facts.map((f) => h('div.fact', h('strong', f.subject), h('span', f.statement), h('small', `true since ${day(f.as_of)}`)))) : null,
      r.results.length ? h('div.rows', r.results.map((x) => h('button.item.hit', { onclick: () => open(x.id, text, again) }, h('span.grow', h('strong', x.title), h('span.snip', x.snippet.replace(/\s+/g, ' ')), h('small', [x.practice ? 'Practice' : '', kindName(x.kind), x.project, dayOf(x)].filter(Boolean).join(', ')))))) : empty('Nothing found', `Try other words, or ask ${agentName()}: it searches several ways at once.`, h('button', { onclick: () => go(`/chat?say=${encodeURIComponent(`Look in my library: ${text}`)}`) }, `Ask ${agentName()}`)),
      h('p.note', `${plural(r.results.length, 'result')} in ${r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)} seconds`}`));
  }
  const whole = () => { shelf.draw().catch(oops); return overview(); };
  async function overview() {
    const [s, recent, facts, sam] = await Promise.all([api('/api/library'), api(`/api/library/recent${kind.value ? `?kind=${kind.value}` : ''}`), api('/api/facts'), api('/api/practice')]);
    samIn = sam.on; const chosen = kind.value; fill(kind, h('option', { value: '' }, 'Everything'), s.kinds.map((k) => h('option', { value: k.kind }, `${kindName(k.kind)} (${num(k.n)})`))); kind.value = s.kinds.some((k) => k.kind === chosen) ? chosen : '';
    if (!s.sources && !facts.length) return fill(out, first ||= bringPanel({ after: whole, practice: !sam.on }));
    fill(out, sam.on ? practiceBar(sam) : null, first, h('p.lead', `${plural(s.sources, 'thing')} saved, from ${date(s.oldest)}${date(s.oldest) === date(s.newest) ? '' : ` to ${date(s.newest)}`}.`), s.meaning.on && s.meaning.waiting > 50 ? h('p.note', h('i.dot.live'), `Getting ${num(s.meaning.waiting)} pieces ready for search by meaning. You can already search by words.`) : null,
      s.feeds.length ? h('section', h('h2', 'Feeds'), h('div.rows', s.feeds.map((f) => h('div.item', h(`i.dot.${f.quiet ? 'warn' : 'ok'}`), h('span.grow', h('strong', f.title), h('small', f.last_error || `Last heard from ${when(f.last_run_at) || 'never'}`)))))) : null,
      h('section', h('h2', 'True right now', h('button.ghost.round', { 'aria-label': 'Add a fact', onclick: () => fact(overview) }, icon('plus'))), facts.length ? h('div.rows', facts.slice(0, 12).map((f) => h('div.item', h('span.grow', h('strong', f.subject), h('small', f.statement)), h('small', day(f.as_of)), h('button.ghost.round', { 'aria-label': 'Remove', onclick: async () => { if (await confirmBox('Remove this fact?', `“${f.subject}: ${f.statement}” For nine days, System check can bring it back.`, 'Remove')) { await api(`/api/facts/${f.id}`, { method: 'DELETE' }).catch(oops); overview(); } } }, icon('x')))))
        : h('p.note', 'Did a price, a date or a decision change? Write down the new one here, and it comes before every older note. ', h('button.link', { onclick: () => fact(overview) }, 'Add the first one'))),
      recent.length ? h('section', h('h2', kind.value ? kindName(kind.value) : 'Notes and documents'), h('div.rows', recent.map((x) => h('button.item', { onclick: () => open(x.id, '', again) }, h('span.grow', h('strong', x.title || 'Untitled'), h('small', [x.practice ? 'Practice' : '', kindName(x.kind), x.project].filter(Boolean).join(', '))), h('small', dayOf(x)))))) : null,
      s.imports.length ? h('details', h('summary', 'What you brought in'), h('div.rows', s.imports.map((i) => h('div.item', h(`i.dot.${i.replaced ? '' : i.status === 'failed' || i.odd || i.broken || i.absent?.length ? 'bad' : i.status !== 'done' || i.failed || i.guessed || i.first ? 'warn' : 'ok'}`), h('span.grow', h('strong', `${kindName(i.kind)}: ${i.label}`), h('small', [`${num(i.added)} new`, `${num(i.skipped + i.updated)} already here`, i.empty ? `${num(i.empty)} had nothing in them` : '', i.odd ? `${num(i.odd)} not understood` : '', i.broken ? `${plural(i.broken, 'file')} could not be read to the end` : '', i.absent?.length ? `${i.absent.map((n) => `“${n}”`).join(', ')} not here yet` : '', i.failed ? `${num(i.failed)} failed` : '', i.removed_secrets ? `${num(i.removed_secrets)} passwords and numbers taken out` : ''].filter(Boolean).join(', ')), ...(i.replaced ? [h('small', 'A newer file took its place.')] : i.problems.slice(0, 6).map((p) => h('small', p)))), h('small', when(i.created_at)), h('button.ghost', { onclick: () => takeOut(i) }, 'Take out'))))) : null);
  }
  /** The wrong file, or somebody else's. What it added goes, and dropping it again brings it back. */
  async function takeOut(i) {
    if (!(await confirmBox('Take this import out again?', i.added ? `What it added goes out of your library: ${plural(i.added, 'thing')}. Drop the same file again and it is back.` : 'It added nothing, so only this line goes.', 'Take it out', { danger: true }))) return;
    const r = await api(`/api/import/${i.id}`, { method: 'DELETE' }).catch(oops); if (r) { toast(`${plural(r.removed, 'thing')} taken out`); overview().catch(oops); }
  }
  function note() {
    const title = h('input', { maxlength: 200 }); const text = h('textarea', { rows: 9 });
    const shut = dialog('Write a note', h('form', { onsubmit: (e) => { e.preventDefault(); api('/api/library/note', { body: { title: title.value, text: text.value } }).then(() => { shut(); toast('Saved'); overview(); }).catch(oops); } }, field('Title', title), field('Note', text), h('div.row.end', h('button.primary', 'Save'))));
  }
  function bring() { dialog('Bring things in', bringPanel({ after: whole, practice: !samIn }), { wide: true }); }

  /** While Sam's files are in, this stays on top. One press and they are gone. */
  function practiceBar(sam) {
    const more = async () => { const files = await samsFiles(2); first ||= bringPanel({ after: overview }); fill(out, first); await first.bring(files, { practice: 2 }); };
    const done = async (also) => { const r = await api('/api/practice/out', { body: { also } }); first = null; await Promise.all([overview(), loadChats()]); toast(`Practice is out${r.also ? `, and ${plural(r.also, 'thing')} you ticked` : ''}. What is here is yours.${r.also ? ' Ticked a wrong one? System check brings it back.' : ''}`, { ms: r.also ? 8000 : 5000 }); };
    const out_ = async () => {
      const now = await api('/api/practice'); if (!now.made.length) return done([]);
      const WHAT = { fact: 'Fact', note: 'Saved', person: 'Person', task: 'On the list', chat: 'Chat', phone: 'Chat on your phone', run: 'Run of a job' };
      const rows = now.made.map((x) => { const tick = h('input', { type: 'checkbox' }); return { x, tick, el: h('label.item', tick, h('span.grow', h('strong', x.text), h('small', `${WHAT[x.type]}${x.sam ? ', with a name from Sam’s files' : ''}`))) }; });
      const shut = dialog('Take practice out', h('div', h('p', `${plural(now.items, 'thing')} of Sam’s ${now.items === 1 ? 'goes' : 'go'}. This is what you and ${agentName()} wrote down in the meantime. Tick what was only for practice, and it goes too. The rest is yours and stays.`), h('div.rows.ticks', rows.map((r) => r.el)),
        now.made.some((x) => ['chat', 'phone'].includes(x.type)) ? h('p.note', `Did ${agentName()} put something about Sam in its own notes? Say in a chat: “Forget everything about Sam Rivera and his clients.”`) : null,
        h('div.row.end', h('button', { onclick: () => shut() }, 'Cancel'), doing('button.primary', 'Take Sam’s files out', async () => { await done(rows.filter((r) => r.tick.checked).map((r) => ({ type: r.x.type, id: r.x.id }))); shut(); }, 'Taking it out…'))));
    };
    return h('div.hint.practice', h('p', h('strong', 'Practice is on. '), `${plural(sam.items, 'thing')} in here ${sam.items === 1 ? 'is' : 'are'} Sam’s, made up to practice with. ${agentName(true)} knows that too.`),
      h('div.row', sam.parts.includes(2) ? null : doing('button', 'Add the call and the texts', more, 'Adding…'), doing('button.primary', 'Take it all out', out_, 'One moment…')));
  }

  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => search().catch(oops), 280); });
  kind.addEventListener('change', () => search().catch(oops));
  drop.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files') && !document.querySelector('.veil')) { e.preventDefault(); bring(); } });
  await (q.value ? search() : whole());
  if (matchMedia('(hover: hover)').matches) q.focus();
  const off = onLive((ev) => { if (ev.type === 'back' && !q.value) overview().catch(() => {}); if (ev.type === 'audit' && ev.step === 'memory') proof.show(ev); });

  return { leave: () => { off(); clearTimeout(timer); } };
}

async function open(id, words, after) {
  const s = await api(`/api/library/${id}`).catch(oops); if (!s) return;
  const text = h('div.reader');
  const add = (part) => text.append(['chatgpt', 'claude', 'chat', 'codex', 'claude-code'].includes(s.kind) ? talk(part) : md(part));
  add(s.text);
  const more = h('button', { onclick: async () => { const n = await api(`/api/library/${id}?from=${s.next}`).catch(oops); if (!n) return; add(n.text); s.next = n.next; if (!n.next) more.remove(); } }, 'Read more');
  const head = h('div.about');
  const save = async (what) => { Object.assign(s, await api(`/api/library/${id}`, { method: 'PATCH', body: what })); const h2 = head.closest('.dialog')?.querySelector('h2'); if (h2) h2.textContent = s.title; about(); toast('Saved'); after?.(); };
  function about() {
    fill(head, h('p.note', [s.practice ? 'Practice' : '', kindName(s.kind), s.project, dayOf(s), s.removedSecrets ? `${s.removedSecrets} passwords or numbers taken out` : ''].filter(Boolean).join(', ')),
      s.dateFrom ? h('div.hint', h('p', s.dateFrom === 'today' ? 'It doesn’t say which day it is from, so it carries the day it came in, and your agent takes that for a guess. Is it from another day? Press Change.' : 'That is only the day on the file. Did this happen on another day? Press Change.'), h('button', { onclick: () => save({ date: s.day }).catch(oops) }, 'This day is right')) : null);
    foot.hidden = false;
  }
  /** Its title, its day and its project. What you put right here stays right, also when the same export comes in again. */
  async function change() {
    const title = h('input', { value: s.title || '', maxlength: 300, required: true }); const on = h('input', { type: 'date', value: s.day || '', max: today() });
    const project = h('input', { value: s.project || '', maxlength: 200, placeholder: 'None', list: 'projects' }); const names = h('datalist', { id: 'projects' });
    fill(head, h('form.change', { onsubmit: (e) => { e.preventDefault(); save({ title: title.value, project: project.value, ...(on.value && on.value !== s.day ? { date: on.value } : {}) }).catch(oops); } }, field('Title', title), h('div.pair', field('Day', on, 'The day it happened, or was written.'), field('Project', project)), names, h('div.row.end', h('button', { type: 'button', onclick: about }, 'Cancel'), h('button.primary', 'Save'))));
    foot.hidden = true; title.focus(); fill(names, (await api('/api/library/projects').catch(() => [])).map((x) => h('option', { value: x })));
  }
  const foot = h('div.row.end', s.url && !s.practice ? h('a.button', { href: s.url, target: '_blank', rel: 'noopener' }, icon('link'), 'Open the original') : null, h('button', { onclick: change }, icon('pencil'), 'Change'),
      h('button', { onclick: async () => { if (await confirmBox('Remove this from your library?', 'Your agent will not find it any more, even if you bring the same export in again. Wrong one after all? For nine days, System check can bring it back.', 'Remove', { danger: true })) { await api(`/api/library/${id}`, { method: 'DELETE' }).catch(oops); shut(); toast('Removed'); after?.(); } } }, icon('trash'), 'Remove'));
  about();
  const shut = dialog(s.title || 'Untitled', h('div', head, text, s.next ? more : null, foot), { wide: true });
  if (words) { const w = words.toLowerCase().split(/\s+/).filter((x) => x.length > 3); const hit = [...text.querySelectorAll('p, li')].find((p) => w.some((x) => p.textContent.toLowerCase().includes(x))); hit?.scrollIntoView({ block: 'center' }); hit?.classList.add('hitline'); }
}
/** Shows a saved chat as a chat. */
function talk(body) {
  return h('div.talk', body.split(/\n\n(?=(?:Me|My agent|ChatGPT|Claude|Codex|Claude Code): )/).map((t) => { const m = t.match(/^([^:\n]{2,14}): ([\s\S]*)$/); return m ? h(`div.turn${m[1] === 'Me' ? '.me' : ''}`, h('small', m[1]), md(m[2])) : md(t); }));
}
export function fact(after, subject = '') {
  const a = h('input', { value: subject, maxlength: 200, placeholder: 'Dana, or Pricing' }); const b = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'Pays 3,900 for the pergola after the discount' }); const d = h('input', { type: 'date', value: today() });
  const shut = dialog('Something that is true now', h('form', { onsubmit: (e) => { e.preventDefault(); api('/api/facts', { body: { subject: a.value, statement: b.value, as_of: d.value } }).then(() => { shut(); after?.(); }).catch(oops); } }, field('About', a), field('What is true', b), field('Since', d), h('div.row.end', h('button.primary', 'Save'))));
}

/** The box where exports and documents go in. Used here and in Setup. `practice`: also offer Sam's files. */
export function bringPanel({ after, practice } = {}) {
  const picker = h('input', { type: 'file', multiple: true, hidden: true, accept: '.zip,.json,.jsonl,.pdf,.docx,.txt,.md,.markdown,.csv,.tsv,.html,.htm,.srt,.vtt' });
  const box = h('div.dropzone', { role: 'button', tabindex: '0', onclick: () => picker.click(), onkeydown: (e) => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); picker.click(); } } });
  const idle = () => fill(box, icon('upload'), h('strong', 'Drop your files here'), h('span', 'The zip from ChatGPT or Claude, or PDF, Word and text files. Or press to choose.'));
  const sam = practice ? h('p.note', 'Only want to practice? ', h('button.link', { onclick: () => samsFiles(1).then((files) => run(files, { practice: 1 })).catch(oops) }, 'Load Sam’s files'), '. A made-up business, and it comes out again in one press.') : null;
  const el = h('div.bring', box, picker, sam);
  let busy = false;
  async function run(files, how) {
    if (busy || !files.length) return;
    busy = true; box.classList.add('busy'); sam?.remove();
    const bar = h('progress', { max: 1, value: 0 }); const label = h('strong', 'Opening'); const line = h('span');
    fill(box, label, bar, line, h('small', 'Keep this tab open. If it stops, start again: nothing is added twice.'));
    const warn = (e) => { e.preventDefault(); }; addEventListener('beforeunload', warn);
    let last = 0;
    try {
      const { bringIn } = await import('../import/bring.js');
      const r = await bringIn(files, (s) => { if (Date.now() - last < 120 && s.label !== 'Done') return; last = Date.now(); label.textContent = s.label; bar.max = s.total || 1; bar.value = Math.min(s.done, s.total || 1); line.textContent = `${num(s.chats + s.docs)} read, ${num(s.added)} new`; }, how);
      const gone = r.absent.length; const lost = r.odd || r.broken || gone; const list = [r.skipped + r.updated ? `${num(r.skipped + r.updated)} were already here` : '', r.empty ? `${num(r.empty)} had nothing in them` : '', r.removed ? `${plural(r.removed, 'password or number', 'passwords and numbers')} taken out` : '', r.failed ? `${num(r.failed)} could not be read` : ''].filter(Boolean).join(', ');
      const [head, todo] = r.odd ? [`${plural(r.odd, 'chat')} did not come in`, 'Keep the file. The app needs an update to read the rest; then drop it here again.'] : r.broken ? [`${plural(r.broken, 'file')} could not be read to the end`, 'Download the export again and drop the new file here.']
        : gone ? [`${gone === 1 ? 'One part' : `${gone} parts`} of your export ${gone === 1 ? 'is' : 'are'} not here yet`, `Download ${r.absent.slice(0, 4).map((n) => `“${n}”`).join(', ')} too and drop ${gone === 1 ? 'it' : 'them'} here.`] : [`${plural(r.added, 'new thing')} in your library`];
      fill(box, icon(lost ? 'x' : 'check'), h('strong', head),
        h('span', lost ? `${plural(r.added, 'new thing')} ${gone ? 'came in' : 'did'}.${list ? ` ${list}.` : ''} ${todo} Nothing lands twice.` : list || 'All of it was new.'),
        r.problems.length ? h('details', { open: Boolean(lost || r.undated.length), onclick: (e) => e.stopPropagation() }, h('summary', lost ? 'What did not come in, and why' : 'Worth a look'), h('ul', r.problems.slice(0, 12).map((p) => h('li', p)), r.problems.length > 12 ? h('li', `And ${r.problems.length - 12} more. Library, “What you brought in”, has them.`) : null)) : null, h('small', 'You can search what came in now. Search by meaning gets ready in the background.'));
      after?.();
    } catch (err) { fill(box, icon('x'), h('strong', 'That stopped halfway'), h('span', err.message), h('small', 'Drop the same files again to continue. Nothing is added twice.')); } finally { busy = false; box.classList.remove('busy'); removeEventListener('beforeunload', warn); }
  }
  picker.addEventListener('change', () => { run([...picker.files]); picker.value = ''; });
  box.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); box.classList.add('over'); });
  box.addEventListener('dragleave', () => box.classList.remove('over'));
  box.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); box.classList.remove('over'); dropped(e.dataTransfer).then(run, oops); });
  idle();
  return Object.assign(el, { bring: run });
}

