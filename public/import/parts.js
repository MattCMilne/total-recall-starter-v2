// Big exports come in numbered parts, and people forget one. This knows which parts belong together.
// Claude gives conversations-000.zip, conversations-001.zip and so on. ChatGPT puts the same, as .json, inside one zip, with zeros in front or without.
export const PART = /^(.*(?:conversations|batch)[-_ ]?)(0\d{2,3})$/;

/** A file's name without what a computer adds to it: “Conversations-001 (1).zip” is conversations-001. A name without a part number keeps its ending. */
export function nameOf(file) {
  const name = String(file).toLowerCase(); const bare = name.replace(/\.(zip|json)$/, '');
  return bare.match(/^(.*(?:conversations|batch)[-_ ]?0\d{2,3})(?: ?\(\d+\)| copy(?: \d+)?|[- ]\d{1,2})?$/)?.[1] || (/^conversations-\d{1,2}$/.test(bare) ? bare : name.replace(/ ?\(\d+\)(?=\.\w+$)/, ''));
}

/** The parts that belong with the ones that are here, but are not: gaps in the numbers, and what a list in the export names.
 *  `first` is the very first part when nothing says it must exist. That one is asked about, not demanded. */
export function notHere(here, listed = []) {
  const sets = new Map(); const absent = []; let first = '';
  const add = (name, what) => { const m = name.match(PART) || name.match(/^(conversations-)(\d{1,2})$/); if (!m) return; if (!sets.has(m[1])) sets.set(m[1], { here: new Set(), listed: new Set(), wide: PART.test(name) ? m[2].length : 1 }); sets.get(m[1])[what].add(Number(m[2])); };
  for (const n of here) add(n, 'here'); for (const n of listed) add(n, 'listed');
  for (const [stem, s] of sets) if (s.here.size && (s.wide > 1 || s.here.has(0) || s.listed.has(0))) for (let i = 0; i <= Math.max(...s.here, ...s.listed); i++) { // “conversations-2.json” on its own is Safari's name for a second download
    if (s.here.has(i)) continue; const name = stem + String(i).padStart(s.wide, '0');
    if (i || s.listed.has(i)) absent.push(name); else first = name;
  }
  return { absent, first };
}

/** A zip that was cut off still shows the names of the files at its start. Enough to see whose history it was. */
export async function whoseZip(file) {
  if (PART.test(nameOf(file.name))) return 'claude';
  const b = new Uint8Array(await file.slice(0, 16_000_000).arrayBuffer()); const names = [];
  for (let i = 0; i + 30 < b.length; i++) if (b[i] === 80 && b[i + 1] === 75 && b[i + 2] === 3 && b[i + 3] === 4) names.push(new TextDecoder().decode(b.subarray(i + 30, i + 30 + b[i + 26] + 256 * b[i + 27])));
  if (names.some((n) => /(^|\/)(chat\.html|user\.json|message_feedback\.json|conversations-\d+\.json|file[-_][^/]*)$|\.(png|jpe?g|webp|wav|dat)$/i.test(n))) return 'chatgpt';
  return names.some((n) => /(^|\/)(users|projects|memories)(\.json|\/)/i.test(n)) ? 'claude' : 'other';
}
/** The same for a list that breaks off before its first whole chat. */
export const whoseText = (start) => (/"mapping"\s*:/.test(start) ? 'chatgpt' : /"chat_messages"\s*:/.test(start) ? 'claude' : 'other');

/** What was dropped, with folders opened. Safari unpacks a zip by itself, so its folder has to be as good as the zip. */
export async function dropped(transfer) {
  const entries = [...(transfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean); const files = [...transfer.files]; const out = [];
  if (!entries.some((e) => e.isDirectory)) return files;
  const open = async (e, folder) => {
    if (e.isFile) { const f = await new Promise((ok, no) => e.file(ok, no)); if (folder) f.folder = folder; return out.push(f); }
    const inside = e.createReader(); for (;;) { const some = await new Promise((ok, no) => inside.readEntries(ok, no)); if (!some.length) return; for (const x of some) await open(x, folder || e.name); }
  };
  for (const e of entries) await open(e);
  return out;
}
