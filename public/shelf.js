// The shelf: every file and link, with what you can do with it. Used in Library and in a project.
import { h, fill, icon, api, toast, oops, field, dialog, menu, copy, when, plural } from './ui.js';
import { go, agentName } from './app.js';

const GROUPS = [['', 'All', 'all'], ['pictures', 'Pictures'], ['documents', 'Documents'], ['sheets', 'Spreadsheets'], ['videos', 'Video and audio'], ['links', 'Links'], ['other', 'Other'], ['starred', 'Starred']];
const LOOK = { picture: ['page', 'Picture'], document: ['book', 'Document'], sheet: ['list', 'Spreadsheet'], slides: ['screen', 'Slides'], page: ['page', 'Web page'], video: ['screen', 'Video'], sound: ['pulse', 'Audio'], link: ['link', 'Link'], file: ['folder', 'File'] };
const SHOWS = /^image\/(png|jpe?g|webp|gif)$/i;
const READS = /\.(pdf|docx|txt|md|markdown|csv|tsv|html?|srt|vtt)$/i;
const MOST = 25 * 1024 * 1024;
const fileUrl = (x) => `/files/${x.file}`;
const change = (x, body) => api(`/api/shelf/${x.id}`, { method: 'PATCH', body });

function cover(x) {
  const plain = () => icon(LOOK[x.kind]?.[0] || 'page');
  if (!x.file || !SHOWS.test(x.mime)) return h('span.cover', plain());
  const box = h('span.cover'); fill(box, h('img', { src: fileUrl(x), alt: '', loading: 'lazy', onerror: () => fill(box, plain()) })); return box;
}

/** Puts it in the message box of a new chat, in the same project. Nothing is sent until you press Send. */
const intoChat = (x, say = '') => go(`/chat?with=${x.id}${say ? `&say=${encodeURIComponent(say)}` : ''}`);

/** A phone only copies right after a tap, so the link gets a button of its own. */
function made(x, url) {
  dialog('Your link is ready', h('div', h('p.note', x.title), h('input', { value: url, readonly: true, 'aria-label': 'Link', onclick: (e) => e.target.select() }), h('div.row.end', h('a.button', { href: url, target: '_blank', rel: 'noopener' }, 'Open'), h('button.primary', { onclick: () => copy(url, 'Link copied') }, icon('copy'), 'Copy the link'))));
}

function sendPanel(x, after) {
  const way = (name, title, text, run) => h('button.item', { onclick: run }, icon(name), h('span.grow', h('strong', title), h('small', text)));
  const rows = h('div.rows'); const shut = dialog('Send', h('div', h('p.note', x.title), rows)); let file = null;
  const draw = () => fill(rows,
    x.file ? way('link', 'Make a link', 'Anyone who has it can open this, without signing in. You can turn it off in Library.', () => api('/api/shares', { body: { fileId: x.file, title: x.title } }).then((r) => { shut(); made(x, r.url); after(); }).catch(oops)) : null,
    navigator.share && (x.url || file) ? way('upload', 'Send it yourself', 'With your own Messages, Mail or another app', () => navigator.share(x.url ? { title: x.title, url: x.url } : { files: [file] }).then(shut, (err) => { if (err.name !== 'AbortError') toast('That did not open. Download it instead.'); })) : null,
    x.url ? way('chat', `Have ${agentName()} send it`, 'You say who it’s for. It goes out after your OK.', () => { shut(); intoChat(x, 'Send this to '); }) : null, // nothing it sends with can carry a file yet
    x.url ? way('copy', 'Copy the link', x.url.replace(/^https?:\/\/(www\.)?/, ''), () => { copy(x.url, 'Link copied'); shut(); }) : h('a.item', { href: fileUrl(x), download: x.name }, icon('download'), h('span.grow', h('strong', 'Download'), h('small', 'To keep it, or attach it yourself'))));
  draw();
  // A phone only opens its own share sheet right after a tap, so the file has to be here before it.
  if (x.file && navigator.canShare) fetch(fileUrl(x)).then((r) => (r.ok ? r.blob() : null)).then((b) => { const f = b && new File([b], x.name, { type: x.mime }); if (f && navigator.canShare({ files: [f] })) { file = f; draw(); } }).catch(() => {});
}

function rename(x, after) {
  const name = h('input', { value: x.title, maxlength: 200, required: true }); const about = h('input', { value: x.about, maxlength: 300, placeholder: 'Optional' });
  const shut = dialog('Rename', h('form', { onsubmit: (e) => { e.preventDefault(); change(x, { title: name.value, about: about.value }).then(() => { shut(); after(); }).catch(oops); } }, field('Name', name), field('What it is', about), h('div.row.end', h('button.primary', 'Save'))));
}
async function move(x, after) {
  const list = await api('/api/projects'); const put = (id) => change(x, { projectId: id }).then(() => { shut(); after(); }).catch(oops);
  const shut = dialog('Which project?', list.length ? h('div.rows', list.map((p) => h('button.item', { onclick: () => put(p.id) }, icon('folder'), h('span.grow', p.name), p.id === x.project_id ? icon('check') : null))) : h('p.note', 'You have no projects yet. Make one under Projects.'));
}
async function remove(x, after) {
  await change(x, { removed: true }); after();
  toast('Removed', { action: () => change(x, { removed: false }).then(after).catch(oops), label: 'Undo', ms: 7000 });
}

function openItem(x, after, read) {
  const done = () => { shut(); after(); };
  const show = x.file && SHOWS.test(x.mime) ? h('img.whole', { src: fileUrl(x), alt: x.title }) : x.kind === 'video' && x.file ? h('video.whole', { src: fileUrl(x), controls: true, playsinline: true, preload: 'metadata' }) : x.kind === 'sound' && x.file ? h('audio.whole', { src: fileUrl(x), controls: true, preload: 'metadata' }) : null;
  const opens = x.url || x.mime === 'application/pdf' || SHOWS.test(x.mime || '');
  const more = h('button.ghost.round', { 'aria-label': 'More', onclick: (e) => menu(e.currentTarget, [
    { icon: 'star', label: x.starred ? 'Remove star' : 'Star', run: () => change(x, { starred: !x.starred }).then(done).catch(oops) },
    { icon: 'pencil', label: 'Rename', run: () => { shut(); rename(x, after); } },
    { icon: 'folder', label: x.project_id ? 'Move to another project' : 'Add to project', run: () => { shut(); move(x, after).catch(oops); } },
    x.chat && { icon: 'chat', label: 'Open the chat it came from', run: () => { shut(); go(`/chat/${x.chat}`); } },
    { icon: 'trash', label: 'Remove', apart: true, run: () => { shut(); remove(x, after).catch(oops); } },
  ]) }, icon('dots'));
  const shut = dialog(x.title, h('div.one-thing', show, x.about ? h('p', x.about) : null,
    h('p.note', [LOOK[x.kind]?.[1], x.project, x.origin === 'agent' ? `made by ${agentName()}` : 'added by you', when(x.created_at)].filter(Boolean).join(', ')),
    h('div.row', h('button.primary', { onclick: () => { shut(); intoChat(x); } }, icon('chat'), 'Work on it'), h('button', { onclick: () => { shut(); sendPanel(x, after); } }, icon('send'), 'Send'),
      opens ? h('a.button', { href: x.url || fileUrl(x), target: '_blank', rel: 'noopener' }, icon('open'), 'Open') : h('a.button', { href: fileUrl(x), download: x.name }, icon('download'), 'Download'),
      x.source && read ? h('button', { onclick: () => { shut(); read(x.source); } }, icon('book'), 'Read') : null, more)), { wide: true });
}

/** `project`: only what belongs to it. `read(id)` opens the words of a document. */
export function shelfPanel({ project = null, read = null, changed = () => {} } = {}) {
  let group = ''; let find = ''; let turn = 0; let upTo = 12;
  const chips = h('div.filters'); const grid = h('div.shelf'); const foot = h('div'); const picker = h('input', { type: 'file', multiple: true, hidden: true });
  async function draw() {
    const mine = ++turn; const at = new URLSearchParams({ group, q: find, ...(project ? { project } : {}) }); const items = []; let next = 0; let counts;
    do { at.set('from', next); const r = await api(`/api/shelf?${at}`); if (mine !== turn) return; items.push(...r.items); next = r.next; counts = r.counts; } while (next && items.length < upTo);
    el.hidden = Boolean(find && !items.length);
    fill(chips, counts.all ? GROUPS.filter(([g, , n]) => g === group || !g || counts[n || g]).map(([g, name, n]) => h('button', { 'aria-pressed': String(g === group), onclick: () => { group = g; upTo = 12; draw().catch(oops); } }, name, h('small', String(counts[n || g] ?? 0)))) : null);
    fill(grid, items.slice(0, upTo).map((x) => h('button.thing', { title: x.title, onclick: () => openItem(x, again, read) }, cover(x), h('strong', x.title), h('small', [x.starred ? '★' : '', LOOK[x.kind]?.[1], when(x.updated_at)].filter(Boolean).join(' · ')))));
    fill(foot, items.length > upTo || next ? h('button', { onclick: () => { upTo += 48; draw().catch(oops); } }, 'Show more') : null,
      items.length ? null : h('p.note', group ? 'Nothing here yet.' : `Whatever ${agentName()} makes, and whatever you send it, lands here by itself. You can add files and links too.`));
  }
  const again = () => { draw().catch(oops); changed(); };
  async function add(files) {
    let ok = 0;
    for (const f of files) {
      if (f.size > MOST) { toast(`${f.name} is over 25 MB. Add a link to it instead.`, { ms: 7000 }); continue; }
      const headers = { 'Content-Type': f.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), 'X-File-Date': new Date(f.lastModified || Date.now()).toISOString(), ...(project ? { 'X-Project-Id': project } : {}) };
      try {
        const words = READS.test(f.name) && await api('/api/library/document', { raw: true, body: f, headers }).catch((err) => { if ([415, 422].includes(err.status)) return null; throw err; });
        if (!words) { const { id } = await api('/api/files', { raw: true, body: f, headers }); await api('/api/shelf', { body: { fileId: id, projectId: project } }); }
        ok++;
      } catch (err) { oops(err); }
    }
    if (ok) { toast(`${plural(ok, 'file')} added`); again(); }
  }
  function link() {
    const url = h('input', { type: 'url', required: true, placeholder: 'https://' }); const title = h('input', { maxlength: 200, placeholder: 'Optional' });
    const shut = dialog('Add a link', h('form', { onsubmit: (e) => { e.preventDefault(); api('/api/shelf', { body: { url: url.value, title: title.value, projectId: project } }).then(() => { shut(); again(); }).catch(oops); } }, field('Link', url), field('Name', title), h('div.row.end', h('button.primary', 'Add it'))));
  }
  picker.addEventListener('change', () => { const files = [...picker.files]; picker.value = ''; add(files); });
  const el = h('section.shelf-panel', h('div.title-row', h('h2', 'Files and links'), h('div.row', h('button', { onclick: () => picker.click() }, icon('plus'), 'Add a file'), h('button', { onclick: link }, icon('link'), 'Add a link'))), chips, grid, foot, picker);
  return { el, draw, search: (text) => { find = text; upTo = 12; return draw(); } };
}
