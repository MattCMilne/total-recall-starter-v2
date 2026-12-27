// Which day does a file belong to? The day on a file is the day somebody last saved or downloaded it.
// An April email that was downloaded today landed under today, and beat everything that was said after April.
// So: look inside first, then at the name, and at the file itself last. What is left over is marked,
// so that nobody, and no AI, takes it for the day it happened.
import { moment, noon, real, dayOf, readDay } from '../day.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const YEAR = '((?:19|20)\\d{2})'; const NTH = '(\\d{1,2})(?:st|nd|rd|th)?';
const month = (w) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
const HOUR = 3600_000; const SLACK = 36 * HOUR; // time zones, and a clock that is a little off

// 4/5 is April 5 in Ohio and May 4 in London. Where nobody can tell, it doesn't count.
const MONTH_FIRST = /^(US\/|Pacific\/Honolulu$|America\/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Nome|Yakutat|Metlakatla|Menominee|Adak|Indiana\/|Kentucky\/|North_Dakota\/))/;
const DAY_FIRST = /^(Europe|Australia)\/|^Pacific\/Auckland$/;
function numbers(a, b, y, zone) {
  if (a === b || (b > 12 && a <= 12)) return { y, mo: a, d: b };
  if (a > 12 && b <= 12) return { y, mo: b, d: a };
  return MONTH_FIRST.test(zone) ? { y, mo: a, d: b } : DAY_FIRST.test(zone) ? { y, mo: b, d: a } : null;
}
const FORMS = [
  [new RegExp(`(?<![\\d/.-])${YEAR}[-/. ](\\d{1,2})[-/. ](\\d{1,2})(?!\\d)`), (m) => ({ y: +m[1], mo: +m[2], d: +m[3] })],
  [new RegExp(`\\b${MONTH} ${NTH},? ${YEAR}\\b`, 'i'), (m) => ({ y: +m[3], mo: month(m[1]), d: +m[2] })],
  [new RegExp(`(?<!\\d)${NTH}(?: of)? ${MONTH},? ${YEAR}\\b`, 'i'), (m) => ({ y: +m[3], mo: month(m[2]), d: +m[1] })],
  [/(?<![\d/.-])(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})(?!\d)/, (m, zone) => numbers(+m[1], +m[2], +m[3], zone)],
  [/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{2})(?![\d/])/, (m, zone) => numbers(+m[1], +m[2], 2000 + +m[3], zone)],
];
const CLOCK = /^(?:T|,?\s*(?:at|@|-|–)?\s*)(\d{1,2})[:.](\d{2})(?:[:.]\d{2}(?:\.\d+)?)?(?:\s?([ap])\.?m\b\.?)?(?:\s?(Z|GMT|UTC|[+-]\d{2}:?\d{2})(?![\d:]))?/i;

/** The first day in a piece of text that is written out in full, with its time when that is there too. */
export function firstDay(text, { zone, upTo = Date.now() }) {
  let best = null;
  for (const [form, read] of FORMS) { const m = form.exec(text); if (!m || (best && best.start <= m.index)) continue; const day = read(m, zone); if (day && day.y >= 1990 && real(day)) best = { day, start: m.index, end: m.index + m[0].length }; }
  if (!best) return null;
  const c = CLOCK.exec(text.slice(best.end)); let h = c ? +c[1] : null; const mi = c ? +c[2] : 0;
  if (c?.[3]) h = (h % 12) + (/p/i.test(c[3]) ? 12 : 0);
  const timed = c && h < 24 && mi < 60; if (timed) best.end += c[0].length;
  let at = timed ? moment({ ...best.day, h, mi }, zone) : noon(best.day, zone);
  if (timed && c[4]) { const o = /([+-])(\d{2}):?(\d{2})/.exec(c[4]); at = new Date(Date.UTC(best.day.y, best.day.mo - 1, best.day.d, h, mi) - (o ? (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]) * 60_000 : 0)); }
  return at.getTime() > upTo + SLACK ? null : { at, start: best.start, end: best.end };
}

/** An email says so itself: a Date or Sent line, next to who it is from and what it is about. */
function fromMail(text, o) {
  const lines = text.slice(0, 8000).split('\n').slice(0, 60).map((l) => l.replace(/^[\s>*_#|]+/, '').replace(/\*+/g, ''));
  const i = lines.findIndex((l) => /^(date|sent)\s*:/i.test(l));
  if (i < 0 || !lines.slice(Math.max(0, i - 8), i + 9).some((l) => /^(from|to|subject)\s*:/i.test(l))) return null;
  return firstDay(lines[i], o) || (/^(date|sent)\s*:\s*$/i.test(lines[i]) ? firstDay(lines[i + 1] || '', o) : null);
}

const LABEL = /^(?:(?:invoice|issue|meeting|call|letter|report|recording)\s+)?(?:date|dated|day|when|time|issued|started|start time|recorded|created|sent|written)(?:\s+on)?\s*[:–-]?$/i;
const PLAN = /\b(?:due|deadline|effective|expir\w*|valid|until|till|before|after|since|born|birth\w*|dob|starts?|starting|open\w*|begin\w*|mov\w+|ends?|ending|renew\w*|next|exported|printed|downloaded|copyright|will|is|are|was|were|has|have)\b|(?:^|\s)(?:from|to|for|by|of)\W*$/i;
/** Letters, notes and transcripts carry their day at the top: on a line of its own, or at the end of the title.
 *  “The second room opens June 3, 2026” is a plan and not the day somebody wrote that down, so it doesn't count. */
function fromTop(text, o) {
  const lines = text.slice(0, 8000).split('\n').map((l) => l.replace(/^[\s>*_#|]+/, '').replace(/\*+/g, '').trim()).filter((l) => l && l !== 'WEBVTT').slice(0, 12);
  for (const [i, line] of lines.entries()) {
    const f = line.length <= 140 && firstDay(line, o); if (!f) continue;
    if (/[\p{L}\p{N}]/u.test(line.slice(f.end).replace(/\b[A-Z]{1,2}[SD]?T\b/, ''))) continue; // more words after it: a sentence
    const before = line.slice(0, f.start).replace(/\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[\s,.]*$/i, '').replace(/[\s,(|–-]+$/, '').trim();
    if (!before || LABEL.test(before) || (i < 3 && !PLAN.test(before) && !/[.?!]\s/.test(before) && before.split(/\s+/).length <= 10)) return f;
  }
  return null;
}

const bare = (name) => name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_/g, ' ');
function fromName(name, o) {
  const zoom = /GMT(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(name); if (zoom) { const [y, mo, d, h, mi] = zoom.slice(1).map(Number); if (real({ y, mo, d })) return { at: new Date(Date.UTC(y, mo - 1, d, h, mi)) }; }
  const f = firstDay(bare(name), o); if (f) return f;
  const p = /(?<!\d)((?:19|20)\d{2})(\d{2})(\d{2})(?!\d)/.exec(name); const day = p && { y: +p[1], mo: +p[2], d: +p[3] };
  return day && day.y >= 1990 && real(day) && +noon(day, o.zone) <= o.upTo + SLACK ? { at: noon(day, o.zone) } : null;
}
/** “Call with Dana May 12”: the last May 12 before the day on the file. Long before that, the year is a guess. */
function fromShortName(name, { zone, upTo }) {
  const t = bare(name); const a = new RegExp(`\\b${MONTH} ${NTH}(?![\\dx:])`, 'i').exec(t); const b = a ? null : new RegExp(`(?<!\\d)${NTH} ${MONTH}(?![a-z])`, 'i').exec(t);
  const day = a ? { mo: month(a[1]), d: +a[2] } : b ? { mo: month(b[2]), d: +b[1] } : null; if (!day) return null;
  const year = new Date(upTo).getUTCFullYear();
  for (const y of [year + 1, year, year - 1]) if (real({ ...day, y })) { const at = noon({ ...day, y }, zone); if (+at <= upTo + SLACK) return { at, from: upTo - at > 100 * 24 * HOUR ? 'file' : '' }; }
  return null;
}

/** { at, from }. `from` is '' when the day is written down somewhere, 'file' when it is only the day on the file,
 *  and 'today' when there is nothing but the day it came in. */
export function dayOfFile({ name, text = '', file, made = null, zone, now = Date.now() }) {
  const known = (v) => { const t = v ? +new Date(v) : NaN; return Number.isNaN(t) || t < Date.UTC(1990, 0, 2) || t > now + 5 * 60_000 ? null : t; };
  const saved = known(file); const born = known(made); const upTo = saved ?? now;
  const words = !/\.(csv|tsv|json|xml|ya?ml|log)$/i.test(name); const o = { zone, upTo };
  const found = (words && fromMail(text, o)) || fromName(name, o) || (words && fromTop(text, o)) || fromShortName(name, { zone, upTo: born && born < upTo ? born : upTo });
  if (found) return { at: found.at, from: found.from || '' };
  const oldest = Math.min(...[saved, born].filter((t) => t !== null)); // the PDF says when it was made, and a download is always newer than that
  return Number.isFinite(oldest) && now - oldest > SLACK ? { at: new Date(oldest), from: 'file' } : { at: new Date(Number.isFinite(oldest) ? oldest : now), from: 'today' };
}

/** When a PDF or Word file says it was made or last saved. Never a reason to refuse the file. */
export async function madeOn({ ext, buffer, pdf }) {
  try {
    if (pdf) { const { getMeta } = await import('unpdf'); return pdfDay((await getMeta(pdf)).info?.CreationDate); }
    if (ext !== 'docx') return null;
    const { ZipReader, Uint8ArrayReader, TextWriter, configure } = await import('@zip.js/zip.js'); configure({ useWebWorkers: false });
    const core = (await new ZipReader(new Uint8ArrayReader(new Uint8Array(buffer))).getEntries()).find((e) => e.filename === 'docProps/core.xml'); if (!core) return null;
    const xml = await core.getData(new TextWriter()); const at = /<dcterms:modified[^>]*>([^<]+)</.exec(xml)?.[1] || /<dcterms:created[^>]*>([^<]+)</.exec(xml)?.[1]; const d = new Date(at);
    return Number.isNaN(+d) ? null : d;
  } catch { return null; }
}
export function pdfDay(v) {
  const m = /^(?:D:)?(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?(?:([+-])(\d{2})'?(\d{2})?)?/.exec(String(v || '')); if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0), +(m[6] || 0)) - (m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +(m[9] || 0)) * 60_000 : 0));
}

/** A day somebody typed. Real, written as YYYY-MM-DD, and not still to come. */
export function givenDay(v, zone) {
  const day = readDay(v); if (!day) throw Object.assign(new Error('Write the day as YYYY-MM-DD.'), { status: 400 });
  if (String(v).trim() > dayOf(Date.now(), zone)) throw Object.assign(new Error('That day is still to come. Use the day it happened, or the day it was written.'), { status: 400 });
  return noon(day, zone);
}
