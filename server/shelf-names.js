// What a thing is, what to call it, and which links may be kept. Plain rules, no database.
const EXT = { picture: 'png jpg jpeg webp gif svg heic heif avif tif tiff bmp', document: 'pdf doc docx odt rtf md markdown txt epub pages', sheet: 'xlsx xls xlsm csv tsv ods numbers', slides: 'pptx ppt odp key', page: 'html htm', sound: 'mp3 m4a wav ogg opus aac flac', video: 'mp4 mov webm m4v avi mkv' };
const KINDS = new Map(Object.entries(EXT).flatMap(([kind, list]) => list.split(' ').map((e) => [e, kind])));
export const words = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function kindOf(name, mime = '') {
  const known = KINDS.get((/\.([a-z0-9]{1,8})$/i.exec(name || '')?.[1] || '').toLowerCase()); if (known) return known;
  return /^image\//.test(mime) ? 'picture' : /^video\//.test(mime) ? 'video' : /^audio\//.test(mime) ? 'sound' : /^text\/|pdf/.test(mime) ? 'document' : 'file';
}
/** "smith-quote_v2.pdf" reads as "Smith quote v2". */
export function titleOf(name) { const t = words(String(name || '').replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[-_]+/g, ' '), 200); return t ? t[0].toUpperCase() + t.slice(1) : 'Untitled'; }
/** The address as it may be kept, or null when it is not a link. */
export function cleanLink(link) {
  let u; try { u = new URL(String(link || '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || u.username || u.password) return null;
  const out = u.toString(); return out.length > 1000 ? null : out;
}
