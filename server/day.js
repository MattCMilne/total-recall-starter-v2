// Days and times the way the owner's own clock shows them.
// The computers this runs on keep London time, where a Tuesday evening in New York is already Wednesday.
// So whatever says a day, to a person or to an AI, goes through here.

const pad = (n) => String(n).padStart(2, '0');

/** The date and time on your wall at this moment, in your time zone. */
export function wall(at, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}
/** The moment a clock in your time zone shows this. */
export function moment({ y, mo, d, h = 0, mi = 0 }, zone) {
  const want = Date.UTC(y, mo - 1, d, h, mi); let at = want;
  for (let i = 0; i < 2; i++) { const w = wall(new Date(at), zone); at += want - Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi); }
  return new Date(at);
}
export const real = ({ y, mo, d }) => { const t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d; };

/** 2026-05-12, as your own calendar has it. */
export const dayOf = (at, zone) => { const w = wall(new Date(at), zone); return `${w.y}-${pad(w.mo)}-${pad(w.d)}`; };
/** A day written as YYYY-MM-DD, in parts. Anything else is null, February 30 too. */
export function readDay(v) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '').trim()); const p = m && { y: +m[1], mo: +m[2], d: +m[3] }; return p && real(p) ? p : null; }

/** When only the day is known it is kept as noon. That is the same day for everybody who looks at it. */
export const noon = (day, zone) => moment({ ...day, h: 12 }, zone);
/** The first moment of a day, or of the day after it. */
export const dawn = (day, zone, after = 0) => { const t = new Date(Date.UTC(day.y, day.mo - 1, day.d + after)); return moment({ y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() }, zone); };

/** What another program or an AI wrote down as the moment. Without a time zone it is the owner's own clock. */
export function readMoment(v, zone) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string') { const m = /^\s*(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*$/.exec(v); const day = m && readDay(m[1]); if (m) return day && +(m[2] || 0) < 24 && +(m[3] || 0) < 60 ? moment({ ...day, h: +(m[2] || 12), mi: +(m[3] || 0) }, zone) : null; }
  const d = new Date(typeof v === 'number' && v < 1e11 ? v * 1000 : v); return Number.isNaN(+d) ? null : d;
}

/** How an AI hears it: the day, and the time when that is known. */
export function told(at, zone) { const w = wall(at, zone); const day = `${w.y}-${pad(w.mo)}-${pad(w.d)}`; return w.h === 12 && !w.mi && !w.s ? day : `${day} ${pad(w.h)}:${pad(w.mi)}`; }
/** The same for everything in an answer. An AI that gets London time quotes the wrong day. */
export const inOwnTime = (out, zone) => JSON.stringify(out, function own(key, v) { return this[key] instanceof Date && !Number.isNaN(+this[key]) ? told(this[key], zone) : v; });
