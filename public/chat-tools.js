import { h, fill, icon } from './ui.js';

// Match what people can read, leaving the saved text and Markdown untouched.
export function chatFinder(log, opener) {
  const query = h('input', { type: 'search', 'aria-label': 'Find in chat', placeholder: 'Find in chat', value: '' });
  const status = h('small', { role: 'status' });
  let selected = null;
  function find(direction = 0) {
    const term = query.value.trim().toLowerCase();
    const hits = term ? [...log.querySelectorAll('.bubble, .md')].filter((el) => el.textContent.toLowerCase().includes(term)) : [];
    const start = hits.indexOf(selected);
    selected?.classList.remove('found');
    const i = start < 0 || !direction ? 0 : (start + direction + hits.length) % hits.length;
    selected = hits[i];
    selected?.classList.add('found');
    selected?.scrollIntoView({ block: 'center' });
    status.textContent = !term ? '' : hits.length ? (i + 1) + ' of ' + hits.length : 'No match';
  }
  const close = () => { bar.hidden = true; selected?.classList.remove('found'); opener.focus(); };
  const bar = h('div.chat-find', { hidden: true, onkeydown: (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter') { e.preventDefault(); find(e.shiftKey ? -1 : 1); }
  } }, query, status,
  h('button.ghost.round', { 'aria-label': 'Previous match', onclick: () => find(-1) }, icon('down', 'flip')),
  h('button.ghost.round', { 'aria-label': 'Next match', onclick: () => find(1) }, icon('down')),
  h('button.ghost.round', { 'aria-label': 'Close search', onclick: close }, icon('x')));
  query.addEventListener('input', () => find());
  return { bar, open() { bar.hidden = false; query.focus(); query.select(); find(); } };
}

export function capabilities(steps = []) {
  const works = (key) => steps.some((s) => s.key === key && s.works);
  const skills = [];
  if (works('brain')) skills.push('answer questions');
  if (works('history')) skills.push('search your library');
  if (works('people')) skills.push('look up your people');
  if (works('job')) skills.push('run scheduled jobs');
  return skills.length ? 'Ready to ' + skills.join(', ') + '.' : '';
}

export function queueNote(live, note) {
  const waiting = [...live.values()].filter((r) => r.status === 'queued').length;
  note.hidden = !live.size;
  fill(note, waiting ? waiting + ' waiting. ' : '', 'New messages wait their turn.');
}
