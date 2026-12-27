// Opens the files you pick, works out what they are, and sends them to your own app in small pieces.
// Nothing goes anywhere else. Running it twice adds nothing twice.
// Every chat in the file is counted, also the ones that can't be read. What did not come in is said out loud.
import { api } from '../ui.js';
import { jsonItems, textLines, streamText } from './read.js';
import { readChat, claudeProject, claudeMemory, codingSession } from './formats.js';
import { PART, nameOf, notHere, whoseZip, whoseText } from './parts.js';

const DOC = /\.(pdf|docx|txt|md|markdown|csv|tsv|html?|rtf|srt|vtt)$/i;
const BIG = 8_000_000; // letters in one chat. Bigger than this is a machine's log, and it would stop the rest.
const base = (p) => p.split('/').pop();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The first piece of a file, to see what it is. */
async function head(j, most = 60_000) {
  let t = ''; for await (const piece of streamText(j.stream())) { t += piece; if (t.length > most) break; } return t;
}

/** What a file holds: a list, or one thing by itself. One chat, one project. */
async function* things(j, text) {
  if (j.size < 50_000_000 && /^\s*\{/.test(await head(j, 1))) { let t = ''; for await (const piece of streamText(j.stream())) t += piece; const one = JSON.parse(t); if (['mapping', 'chat_messages', 'prompt_template', 'conversations_memory', 'project_memories'].some((k) => k in one)) { yield one; return; } }
  yield* jsonItems(text());
}

/** onStep({ label, done, total, chats, added, … }) is called as it goes. `practice`: which half of Sam's files this is. */
export async function bringIn(files, onStep, { practice } = {}) {
  const state = { label: 'Opening', done: 0, total: 0, chats: 0, found: 0, added: 0, updated: 0, skipped: 0, failed: 0, removed: 0, docs: 0, empty: 0, odd: 0, guessed: 0, broken: 0, absent: [], undated: [], problems: [], stopped: false };
  const show = (x = {}) => { Object.assign(state, x); onStep({ ...state }); };
  const imports = new Map(); // one per kind: its number, and what happened to what it held
  const jobs = [];
  const parts = new Map(); // one per file that holds chats: whose they are, and if it was read to the end
  const listed = []; // the parts a list in the export names

  const importFor = async (kind, label) => {
    if (!imports.has(kind)) imports.set(kind, { id: (await api('/api/import/start', { body: { kind, label, practice } })).id, empty: 0, odd: 0, guessed: 0, broken: 0, missing: [], problems: [], parts: { read: [], torn: [], absent: [], first: '' } });
    return imports.get(kind);
  };
  /** Counts something that did not come in, and remembers which one, so the audit can ask for it later. */
  const tell = (row, what, problem, missing) => {
    row[what]++; state[what]++;
    if (problem) for (const list of [row.problems, state.problems]) if (list.length < 40 && !list.includes(problem)) list.push(problem);
    if (missing?.id && row.missing.length < 2000) row.missing.push([String(missing.id).slice(0, 300), String(missing.title || '').slice(0, 80)]);
  };

  // 1. See what is inside.
  const closed = []; const all = [...files]; // a part packed inside another zip joins the line
  for (const f of all) {
    if (/\.zip$/i.test(f.name)) {
      const zip = await import('/vendor/zip/index.js');
      zip.configure({ useWebWorkers: false });
      let entries;
      try { entries = await new zip.ZipReader(new zip.BlobReader(f)).getEntries(); } catch { closed.push(f); continue; }
      for (const e of entries.filter((x) => !x.directory && !/(^|\/)(__MACOSX|\.)/.test(x.filename))) if (/\.zip$/i.test(e.filename) && PART.test(nameOf(base(e.filename)))) all.push(new File([await e.getData(new zip.BlobWriter())], base(e.filename))); else jobs.push({ name: base(e.filename), size: e.uncompressedSize, blob: async () => e.getData(new zip.BlobWriter()), stream: () => { const t = new TransformStream(); e.getData(t.writable).catch(() => {}); return t.readable; }, inZip: f.name });
    } else jobs.push({ name: f.name, size: f.size, blob: async () => f, stream: () => f.stream(), folder: f.folder });
  }
  // Another list in the zip that this app doesn't know by name. If it holds chats it is read, or named. Never passed over in silence.
  const maybe = [];
  for (const j of jobs.filter((x) => /\.json$/i.test(x.name) && !/^(conversations.*|projects|memories|message_feedback|shared_conversations|user|users)\.json$/i.test(x.name))) {
    const list = /manifest/i.test(j.name); const start = await head(j, list ? 5_000_000 : undefined).catch(() => '');
    if (list) for (const n of start.match(/[\w.-]*(?:conversations|batch)[-_]?\d{1,4}\.(?:zip|json)/gi) || []) listed.push({ name: nameOf(n), from: j.inZip || j.folder || '' });
    if (/"(mapping|chat_messages)"\s*:/.test(start)) j.chats = true; else if (/"prompt_template"\s*:/.test(start)) j.is = 'projects'; else if (/"(conversations_memory|project_memories)"\s*:/.test(start)) j.is = 'memories'; else if (/"(messages|conversation_id)"\s*:/.test(start)) maybe.push(j);
  }
  const isChats = (j) => j.chats || /^conversations.*\.json$/i.test(j.name);
  const unpacked = new Set(jobs.filter((j) => j.folder && isChats(j)).map((j) => j.folder)); // a folder with chats in it was a zip
  for (const j of jobs) if (unpacked.has(j.folder)) j.inZip = j.folder;
  const forReading = (j) => /^(chat|download-files)\.html$/i.test(j.name) && jobs.some(isChats); // pages the export brings along, not documents of yours
  for (const j of jobs) j.is ||= j.name.match(/^(projects|memories)\.json$/i)?.[1].toLowerCase();
  const useful = jobs.filter((j) => isChats(j) || j.is || /\.jsonl$/i.test(j.name) || (!j.inZip && DOC.test(j.name) && !forReading(j)));
  if (!useful.length && !closed.length) throw new Error(jobs.length ? 'There were no chats or documents in there. Drop the zip as ChatGPT or Claude gave it to you, or the folder it became.' : 'Nothing to read.');
  show({ total: useful.reduce((a, j) => a + (j.size || 0), 0) });
  for (const f of closed) { const kind = await whoseZip(f); tell(await importFor(kind, f.name), 'broken', `“${f.name}” is not a complete zip. Download it again.`); parts.set(`|${nameOf(f.name)}`, { name: nameOf(f.name), from: '', kind, label: f.name, torn: true }); }
  for (const j of maybe) tell(await importFor('other', j.inZip || j.name), 'guessed', `“${j.name}” was left alone. It may hold messages, in a form this app does not know.`);

  // 2. Read and send.
  let batch = []; let size = 0; let batchKind = null; let batchLabel = '';
  const flush = async () => {
    if (!batch.length) return;
    const items = batch; const kind = batchKind; batch = []; size = 0;
    const importId = (await importFor(kind, batchLabel)).id;
    for (let i = 0; ; i++) {
      try { const r = await api('/api/import/batch', { body: { importId, items } }); for (const k of ['found', 'added', 'updated', 'skipped', 'failed', 'removed']) state[k] += r[k]; show(); return; } catch (err) {
        if (i >= 5 || (err.status && err.status < 500)) throw err;
        show({ label: 'Connection dropped, trying again' }); await sleep(2000 * (i + 1));
      }
    }
  };
  const put = async (kind, item, label) => {
    if (!item) return;
    if (state.stopped) throw new Error('stopped');
    if (item.body.length > BIG) return tell(await importFor(kind, label), 'odd', `“${item.title || 'Untitled'}” is too big (${Math.round(item.body.length / 1e6)} million letters).`, { id: item.externalId, title: item.title });
    if (batchKind && batchKind !== kind) await flush();
    batchKind = kind; batchLabel = label;
    batch.push(item); size += item.body.length;
    if (batch.length >= 100 || size > 2_000_000) await flush();
  };
  /** One chat, whatever came of it. */
  const chat = async (r, label) => {
    state.chats++; const kind = r.kind || 'other';
    if (r.odd) return tell(await importFor(kind, label), 'odd', `“${r.title}” is not understood: ${r.odd}.`, r);
    if (r.empty) return tell(await importFor(kind, label), 'empty');
    if (r.guessed.length) tell(await importFor(kind, label), 'guessed', `New to this app: ${r.guessed.slice(0, 3).join(', ')}. Open “${r.item.title || 'Untitled'}” in Library and see if it is all there.`);
    return put(kind, r.item, label);
  };
  /** Which file, or which numbered part, a list of chats belongs to. */
  const partOf = (j) => {
    const zip = j.inZip ? nameOf(j.inZip) : ''; const own = nameOf(j.name); const from = PART.test(zip) ? '' : zip; // a zip without a number has them on the lists inside
    const name = zip && !from ? zip : from && !PART.test(own) ? from : own; const key = `${from}|${name}`;
    if (!parts.has(key)) parts.set(key, { name, from, kind: null, label: j.inZip || j.name, torn: false });
    return parts.get(key);
  };
  /** Says which files were read whole, which were not, and which parts were never here. */
  const nameParts = async () => {
    const all = [...parts.values()]; const sets = new Map();
    for (const p of all) { const k = `${p.from}|${p.kind || all.find((x) => x.from === p.from && x.kind)?.kind || 'other'}`; if (!sets.has(k)) sets.set(k, []); sets.get(k).push(p); }
    for (const [k, list] of sets) {
      const kind = k.split('|').pop(); const from = k.slice(0, -kind.length - 1);
      const { absent, first } = notHere(list.map((p) => p.name), listed.filter((l) => (l.from ? nameOf(l.from) : '') === from).map((l) => l.name));
      if (!absent.length && !first && !list.some((p) => p.kind || PART.test(p.name))) continue;
      const row = (await importFor(kind, list[0].label)).parts; row.absent.push(...absent); row.first ||= first;
      for (const p of list) (p.torn ? row.torn : row.read).push(p.name);
    }
  };
  const finish = async (more) => {
    if (!more) await nameParts();
    for (const { id, ...row } of imports.values()) { const r = await api('/api/import/finish', { body: { importId: id, ...row, ...more, problems: [...row.problems, ...(more?.problems || [])] } }); state.absent.push(...(r?.absent || [])); if (r?.first) { state.guessed++; state.problems.push(`The first part, “${r.first}”, was not in there. If you have it, drop it here too.`); } }
  };

  for (const j of useful) {
    show({ label: `Reading ${j.name}` });
    const bytes = (n) => { state.done += n; }; const label = j.inZip || j.name; const text = () => streamText(j.stream(), bytes);
    try {
      if (isChats(j)) {
        const part = partOf(j); let n = 0;
        for await (const c of things(j, text)) { n++; const r = readChat(c); part.kind ||= r.kind; await chat(r.kind ? r : { ...r, kind: part.kind }, label); }
        if (!n && j.size > 20) throw new Error('there are no chats in it'); // "[]" is somebody who never chatted. More than that is a list this app missed.
      }
      else if (j.is === 'projects') { for await (const p of things(j, text)) for (const it of claudeProject(p)) await put('claude', it, label); }
      else if (j.is === 'memories') { for await (const m of things(j, text)) { const it = claudeMemory(m); if (it) await put('claude', it, label); else if (JSON.stringify(m).length > 200) tell(await importFor('claude', label), 'guessed', `“${j.name}” was left alone. What Claude remembers about you is in there, in a form this app does not know.`); } }
      else if (/\.jsonl$/i.test(j.name)) await chat({ title: j.name, ...(await codingSession(textLines(text()), j.name)) }, 'Coding sessions');
      else {
        const row = await importFor('document', 'Documents'); const n = (row.docs ||= { found: 0, added: 0, updated: 0, skipped: 0, failed: 0 }); n.found++; state.found++; state.docs++;
        const blob = await j.blob();
        try { const r = await api('/api/library/document', { raw: true, body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(j.name), 'X-File-Date': new Date(blob.lastModified || Date.now()).toISOString(), 'X-Import-Id': row.id } }); n.added += r.added; n.updated += r.updated; n.skipped += r.skipped; state.added += r.added; state.updated += r.updated; state.skipped += r.skipped; state.removed += r.removed; if (r.added && r.dateFrom === 'today') state.undated.push(j.name); } catch (err) { if (!err.status || err.status === 401) throw err; n.failed++; state.failed++; for (const list of [row.problems, state.problems]) list.push(`“${j.name}”: ${err.message}`); }
        state.done += j.size;
      }
      show();
    } catch (err) {
      if (err.status || err.offline || err.message === 'stopped') { await finish({ failed: true, problems: [err.message] }).catch(() => {}); throw err; }
      const part = isChats(j) ? partOf(j) : null; const lost = part || /\.jsonl$/i.test(j.name); const why = err instanceof SyntaxError ? 'it is damaged' : err.message;
      if (part) { part.torn = true; part.kind ||= whoseText(await head(j).catch(() => '')); }
      tell(await importFor(lost ? part?.kind || 'other' : 'claude', label), lost ? 'broken' : 'guessed', `“${j.name}” could not be read to the end: ${why}.`);
    }
  }
  await flush();
  // A file with no day in it carries today's. Say so now, while you still know which one it was.
  if (state.undated.length) { const n = state.undated.length; const t = `${n === 1 ? 'One file has' : `${n} files have`} no day in ${n === 1 ? 'it' : 'them'}, so ${n === 1 ? 'it carries' : 'they carry'} today’s: ${state.undated.slice(0, 5).map((x) => `“${x}”`).join(', ')}${n > 5 ? ' and more' : ''}. Not from today? Open ${n === 1 ? 'it' : 'one'} in Library and press Change.`; state.problems.push(t); (await importFor('document', 'Documents')).problems.push(t); }
  await finish();
  show({ label: 'Done', done: state.total });
  return state;
}
