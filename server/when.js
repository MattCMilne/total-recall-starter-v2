// Turns "weekdays at 7:30" or "tomorrow at 9am" into what your agent's scheduler takes, and back into words.
// One rule: every word counts. A phrase with a word this can't use is refused, with a way to say it
// that does work. A question costs a second. A reminder on the wrong day costs trust.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY = '(?:sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const CLOCK = '(?:\\d{1,2}:\\d{2} ?(?:am|pm)?|\\d{1,2} ?(?:am|pm)|noon|midday|midnight)';
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const ORDINALS = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', tenth: '10th', fifteenth: '15th', twentieth: '20th' };
const FILLER = new Set(['at', 'on', 'the', 'of', 'and', 'in', 'every', 'each', ',', '']);
const DAY_MS = 86400_000;

const no = (message) => Object.assign(new Error(message), { status: 400 });
const starts = (list, w) => list.findIndex((x) => x.toLowerCase().startsWith(w.slice(0, 3)));
const uniq = (list) => [...new Set(list)].sort((a, b) => a - b);
const and = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const clock = (h, m) => `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
const pad = (n) => String(n).padStart(2, '0');

// ---------- dates in your own time zone ----------
/** The date and time on your wall right now, in your time zone. */
function wall(at, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}
/** The moment a clock in your time zone shows this. */
function moment({ y, mo, d, h, mi }, zone) {
  const want = Date.UTC(y, mo - 1, d, h, mi); let at = want;
  for (let i = 0; i < 2; i++) { const w = wall(new Date(at), zone); at += want - Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi); }
  return new Date(at);
}
const plusDays = ({ y, mo, d }, n) => { const t = new Date(Date.UTC(y, mo - 1, d) + n * DAY_MS); return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
const weekday = ({ y, mo, d }) => new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
const real = ({ y, mo, d }) => { const t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d; };
const sayDate = (x, year = false) => `${MONTHS[x.mo - 1]} ${x.d}${year ? `, ${x.y}` : ''}`;

/** One time only. Refuses what is already over. */
function once(date, time, zone, now) {
  if (!real(date)) throw no(`There is no ${sayDate(date, true)}.`);
  const at = moment({ ...date, h: time.h, mi: time.m }, zone);
  if (at <= now) throw no(`${sayDate(date, true)} at ${clock(time.h, time.m)} is already over. Say another time.`);
  return { once: true, schedule: `${date.y}-${pad(date.mo)}-${pad(date.d)}T${pad(time.h)}:${pad(time.m)}`, at };
}

// ---------- cron lines, for a builder who knows them ----------
const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12, MONTHS], [0, 7, DAYS]];
/** The numbers a cron field stands for, or null when it isn't one. */
function field(text, i) {
  const [low, high, names] = FIELDS[i]; const out = new Set();
  if (i === 2 && /^l$/i.test(text)) return ['L'];
  const num = (v) => (/^\d+$/.test(v) ? Number(v) : names && /^[a-z]{3}$/i.test(v) && starts(names, v.toLowerCase()) >= 0 ? starts(names, v.toLowerCase()) + (i === 3 ? 1 : 0) : NaN);
  for (const part of text.split(',')) {
    const m = part.match(/^(?:(\*)|(\w+)(?:-(\w+))?)(?:\/(\d+))?$/); if (!m) return null;
    const a = m[1] ? low : num(m[2]); const b = m[1] || (m[4] && !m[3]) ? high : m[3] ? num(m[3]) : a; const step = Number(m[4] || 1);
    if (!(a >= low && b <= high && a <= b && step >= 1)) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return [...out].sort((x, y) => x - y);
}
function cronLine(said) {
  const f = said.split(/\s+/);
  if (f.length !== 5 || !/^[\d*][\d*,/-]*$/.test(f[0]) || !/^[\d*][\d*,/-]*$/.test(f[1])) return null;
  const sets = f.map(field); const bad = sets.findIndex((x) => !x);
  if (bad >= 0) throw no(`“${f[bad]}” doesn’t fit in that cron line.`);
  if (sets[0].length > 12) throw no('That is more often than every 5 minutes. Every 5 minutes is the most often.');
  return { once: false, schedule: f.join(' ') };
}

// ---------- plain words ----------
const HOW = 'Say it like “weekdays at 7:30am”, “every monday at 9am”, “tomorrow at 9am”, “march 3 at 9am”, “the 1st of every month at 9am”, “every 15 minutes” or “in 20 minutes”.';

/** What the scheduler needs for a phrase: { schedule, once }. Throws a sentence you can act on. */
export function readWhen(when, { zone = 'UTC', now = new Date() } = {}) {
  const said = String(when ?? '').trim().replace(/\s+/g, ' ');
  if (!said || said.length > 160) throw no(`When should it run? ${HOW}`);
  const line = cronLine(said); if (line) return line;

  const iso = said.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (iso) {
    const [, y, mo, d, h, mi, offset] = iso; const date = { y: Number(y), mo: Number(mo), d: Number(d) };
    if (h === undefined) throw no(`What time on ${sayDate(date)}? For example “${y}-${mo}-${d} 09:00”.`);
    if (Number(h) > 23 || Number(mi) > 59) throw no(`There is no ${h}:${mi} on a clock.`);
    if (!offset) return once(date, { h: Number(h), m: Number(mi) }, zone, now);
    const at = new Date(`${y}-${mo}-${d}T${pad(h)}:${mi}:00${/z/i.test(offset) ? 'Z' : offset.replace(/^(...)(\d\d)$/, '$1:$2')}`);
    if (!real(date) || Number.isNaN(at.getTime())) throw no(`There is no ${sayDate(date, true)}.`);
    if (at <= now) throw no('That is already over. Say another time.');
    return { once: true, schedule: at.toISOString(), at };
  }

  let s = ` ${said.toLowerCase()} `.replace(/[’‘`]/g, "'").replace(/[“”"()]/g, ' ').replace(/[–—]/g, '-').replace(/\ba\.m\.?/g, 'am').replace(/\bp\.m\.?/g, 'pm')
    .replace(/ ?o'?clock\b/g, '').replace(/&/g, ' and ').replace(/(\d)\.(\d\d)(?= ?(?:am|pm)?\b)/g, '$1:$2').replace(/[.!?]+ *$/, ' ').replace(/,/g, ' , ')
    .replace(/\bhalf an? hour\b|\bhalf hour\b/g, '30 minutes').replace(/\b(\d+)-(minute|hour|day)s?\b/g, '$1 $2')
    .replace(/\b[a-z]+\b/g, (w) => (Object.hasOwn(NUMBERS, w) ? NUMBERS[w] : Object.hasOwn(ORDINALS, w) ? ORDINALS[w] : w)).replace(/\s+/g, ' ');
  const places = [];
  /** Finds a piece, blanks it out and remembers where it stood. */
  const take = (re, kind) => { const m = s.match(re); if (!m) return null; s = s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length); if (kind) places.push([m.index, kind]); return m; };
  const all = (source, kind) => { const out = []; for (let m; (m = take(new RegExp(source), kind));) out.push(m); return out; };
  const every = /\b(every|each)\b/.test(s);
  const time24 = (text) => {
    if (/noon|midday/.test(text)) return { h: 12, m: 0 }; if (/midnight/.test(text)) return { h: 0, m: 0, midnight: true };
    const [, a, b, half] = text.match(/(\d{1,2})(?::(\d{2}))? ?(am|pm)?/); let h = Number(a); const m = Number(b || 0);
    if (h > 23 || m > 59 || (half && (h < 1 || h > 12))) throw no(`There is no ${text.trim()} on a clock.`);
    if (half === 'pm' && h < 12) h += 12; if (half === 'am' && h === 12) h = 0;
    return { h, m, loose: !half && h > 0 && h < 13, bare: b === undefined && !half };
  };

  // Things the scheduler can't do. Said out loud, with something that works.
  const skip = s.match(new RegExp(`\\b(?:every|each) (?:other|2nd|3rd|4th|alternate)(?! of\\b)(?: \\w+)?|\\balternate \\w+|\\bbi-?weekly\\b|\\bfortnightly\\b|\\bevery (?:\\d+) (?:days|weeks|years)\\b|\\bevery (?!3 )\\d+ months\\b`));
  if (skip) throw no(/month|year/.test(skip[0]) ? `Your agent’s scheduler can’t do “${skip[0].trim()}”. Make a job for each date, like “every january 1 at 9am”.` : `Your agent’s scheduler can’t skip weeks or days, so “${skip[0].trim()}” would come too often. Say “every friday at 3pm”, or give the dates one by one.`);
  const nthDay = s.match(new RegExp(`\\b(?:1st|2nd|3rd|4th|5th|last) (?:${DAY}s?|weekday|work(?:ing)? ?day|business day)\\b`));
  if (nthDay) throw no(`Your agent’s scheduler can’t do “${nthDay[0].trim()} of the month”. Say “the 1st of every month at 9am” or “every monday at 9am”.`);

  // In 20 minutes, in 3 days at 9am.
  const wait = take(/\bin (an?|\d+) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)\b/) || take(/\b(an?|\d+) ?(minutes?|hours?|days?|weeks?) from now\b/);
  // Every 15 minutes, every 2 hours between 9am and 5pm.
  const often = take(/\b(?:every|each) (\d+) ?(m|mins?|minutes?|h|hrs?|hours?)\b/) || take(/\b(?:every|each) (minute|hour)\b/) || take(/\bhourly\b/);
  const window = often && take(new RegExp(`\\b(?:between|from) (${CLOCK}) (?:and|to|until|till|-) (${CLOCK})(?![\\w:])`));

  const parts = all('\\b(?:in the |this )?(morning|afternoon|evening|night)\\b').map((m) => { if (/^this/.test(m[0])) s = `${s} today `; return m[1]; });
  if (take(/\bnightly\b/)) { parts.push('night'); s = `${s} daily `; }
  if (take(/\btonight\b/)) { parts.push('night'); s = `${s} today `; }
  if (uniq(parts).length > 1) throw no(`Morning or evening? ${HOW}`);
  const part = parts[0];

  const times = all(`\\b${CLOCK}(?![\\w:])`, 'time').map((m) => time24(m[0]));
  times.push(...all('\\bat (\\d{1,2})(?![\\w:/-])', 'time').map((m) => time24(m[1])));
  for (const t of times) {
    if (!t.loose) { if (part && (part === 'morning') !== (t.h < 12) && !(part === 'night' && t.h < 5)) throw no(`${clock(t.h, t.m)} isn’t in the ${part}. Which one is it?`); continue; }
    if (part && t.h < 12) t.h += part === 'morning' ? 0 : 12;
    else if (t.bare) throw no(`${t.h} in the morning or in the evening? Say “${t.h}am” or “${t.h}pm”.`);
  }

  const today = wall(now, zone); const dates = [];
  if (take(/\bthe day after tomorrow\b|\bday after tomorrow\b/, 'day')) dates.push(plusDays(today, 2));
  if (take(/\btomorrow\b/, 'day')) dates.push(plusDays(today, 1));
  if (take(/\btoday\b/, 'day')) dates.push(plusDays(today, 0));
  for (const m of all(`\\b(next|this coming|coming|this) (${DAY})\\b`, 'day')) {
    const w = starts(DAYS, m[2]); const ahead = (w - weekday(today) + 7) % 7; const first = plusDays(today, ahead || (m[1] === 'this' ? 0 : 7));
    // "next friday" on a Thursday: tomorrow, or the one after? Only a date settles that.
    const sameWeek = ahead && (ahead <= 6 - weekday(today) || ahead <= (7 - weekday(today)) % 7);
    if (m[1] === 'next' && sameWeek) throw no(`“Next ${DAYS[w]}”: do you mean ${sayDate(first)} or ${sayDate(plusDays(first, 7))}? Say the date.`);
    dates.push(first);
  }
  const yearly = Boolean(take(/\b(?:yearly|annually|(?:every|each|a|per) year)\b/));
  const calendar = [];
  for (const m of all(`\\b(${MONTH}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b(?! ?(?:am|pm|:))(?: ?,? ?(\\d{4})\\b)?`, 'day')) calendar.push({ mo: starts(MONTHS, m[1]) + 1, d: Number(m[2]), y: Number(m[3]) || null });
  for (const m of all(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTH})\\b(?: ?,? ?(\\d{4})\\b)?`, 'day')) calendar.push({ mo: starts(MONTHS, m[2]) + 1, d: Number(m[1]), y: Number(m[3]) || null });
  if (new RegExp(`\\b${MONTH}\\b`).test(s) && !calendar.length) throw no(`Which day in ${MONTHS[starts(MONTHS, s.match(new RegExp(`\\b${MONTH}\\b`))[0])]}? For example “march 3 at 9am”.`);
  for (const c of calendar) if (!real({ ...c, y: c.y || 2028 })) throw no(`There is no ${sayDate(c)}${c.y ? `, ${c.y}` : ''}.`);

  const quarterly = Boolean(take(/\b(?:quarterly|(?:every|each|a|per) quarter|every 3 months)\b/));
  const thisMonth = Boolean(take(/\bof the month\b/)); const monthly = Boolean(take(/\b(?:monthly|(?:of )?(?:every|each|a|per) month)\b/)) || (thisMonth && every);
  const lastDay = Boolean(take(/\blast day\b/, 'day'));
  const doms = [...all('\\b(\\d{1,2})(?:st|nd|rd|th)\\b', 'day'), ...all('\\bday (\\d{1,2})\\b', 'day')].map((m) => Number(m[1]));

  const weekly = Boolean(take(/\b(?:weekly|once a week|(?:every|each|a|per) week)\b/));
  const week = []; let repeats = every || weekly;
  if (take(/\b(?:(?:every|each) )?(?:weekdays?|work(?:ing)? ?days?|business days?)\b/, 'day')) { week.push(1, 2, 3, 4, 5); repeats = true; }
  if (take(/\b(?:(?:every|each) )?weekends?\b/, 'day')) { week.push(0, 6); repeats = true; }
  for (const m of all(`\\b(${DAY}) ?(?:-|to|through|thru) ?(${DAY})\\b`, 'day')) { const a = starts(DAYS, m[1]); const b = starts(DAYS, m[2]); for (let i = a; ; i = (i + 1) % 7) { week.push(i); if (i === b) break; } repeats = true; }
  for (const m of all(`\\b(${DAY})(s?)\\b`, 'day')) { week.push(starts(DAYS, m[1])); if (m[2]) repeats = true; }
  const daily = Boolean(take(/\b(?:daily|everyday|(?:every|each) day)\b/, 'day')) || Boolean(every && part && !week.length && !dates.length && !calendar.length && !doms.length && !lastDay && !often);

  // "Friday, December 25" says it twice. When the two agree, the date counts. When they don't, one of them is a mistake.
  if (week.length === 1 && !repeats && dates.length + calendar.length === 1) {
    const c = calendar[0]; const ahead = (y) => real({ ...c, y }) && (y > today.y || c.mo > today.mo || (c.mo === today.mo && c.d >= today.d));
    const date = dates[0] || { mo: c.mo, d: c.d, y: c.y || [0, 1, 2, 3, 4].map((n) => today.y + n).find(ahead) };
    if (weekday(date) !== week[0]) throw no(`${sayDate(date, true)} is a ${DAYS[weekday(date)]}, not a ${DAYS[week[0]]}. Which one do you mean?`);
    week.length = 0;
  }

  const left = s.split(/\s+/).filter((w) => !FILLER.has(w));
  if (left.length) throw no(`I don’t know what to do with “${left.slice(0, 4).join(' ')}”, so I did not schedule anything. ${HOW}`);
  // "monday at 9 and friday at 5" is two jobs, not both times on both days.
  const order = places.sort((a, b) => a[0] - b[0]).map((x) => x[1]).filter((k, i, a) => k !== a[i - 1]);
  if (order.length > 2) throw no('That is more than one schedule. Make a job for each.');
  const kinds = [wait, often, dates.length || (calendar.length && !yearly && !every), calendar.length && (yearly || every), quarterly || monthly || doms.length || lastDay, week.length, daily].filter(Boolean).length;
  if (kinds > 1 && !(kinds === 2 && often && week.length)) throw no('That is more than one schedule. Make a job for each.');
  const oneTime = () => { if (dates.length + calendar.length > 1) throw no('That is more than one date. Make a job for each.'); if (!times.length) throw no('What time? For example “tomorrow at 9am”.'); if (times.length > 1) throw no('That is more than one time. Make a job for each.');
    if (times[0].midnight || (part === 'night' && times[0].h < 5)) throw no('That is between two days. Say the date and the time, like “december 31 at 11:59pm” or “january 1 at 12:01am”.'); return times[0]; };

  if (wait) {
    const n = /^an?$/.test(wait[1]) ? 1 : Number(wait[1]); const unit = wait[2][0]; const days = unit === 'd' ? n : unit === 'w' ? n * 7 : 0;
    if (days && times.length) return once(plusDays(today, days), oneTime(), zone, now);
    if (times.length || n < 1 || n > 1000) throw no(`Say how long from now, or a time, not both. ${HOW}`);
    const at = new Date(now.getTime() + n * { m: 60_000, h: 3600_000, d: DAY_MS, w: 7 * DAY_MS }[unit]);
    return { once: true, schedule: at.toISOString(), at };
  }
  if (dates.length) { if (every) throw no('Every time, or just that once? Leave out “every” for one time.'); return once(dates[0], oneTime(), zone, now); }
  if (calendar.length && !yearly && !every) {
    const c = calendar[0]; const t = oneTime(); if (c.y || (c.mo === today.mo && c.d === today.d)) return once({ ...c, y: c.y || today.y }, t, zone, now);
    for (let y = today.y; y < today.y + 5; y++) if (real({ ...c, y }) && moment({ ...c, y, h: t.h, mi: t.m }, zone) > now) return once({ ...c, y }, t, zone, now);
  }

  const given = times.length ? clock(times[0].h, times[0].m).toLowerCase().replace(':00', '').replace(' ', '') : '9am';
  const on = week.length ? uniq(week) : null; const dow = !on || on.length === 7 ? '*' : on.join(',') === '1,2,3,4,5' ? '1-5' : on.join(',');
  if (on && !repeats) throw no(`Every ${DAYS[on[0]]}, or just the next one? Say “every ${on.map((d) => DAYS[d].toLowerCase()).join(' and ')} at ${given}”, or the date, like “${sayDate(plusDays(today, ((on[0] - weekday(today) + 7) % 7) || 7)).toLowerCase()} at ${given}”.`);
  if (often) {
    if (times.length) throw no(`Every so often, or at a set time? ${HOW}`);
    const one = !/^\d+$/.test(often[1] || ''); const n = one ? 1 : Number(often[1]); const minutes = (one ? often[1] === 'minute' : /^m/.test(often[2])) ? n : n * 60;
    if (minutes < 5) throw no('Every 5 minutes is the most often. Each time uses some of your AI plan.');
    if (minutes >= 1440) throw no('Say “every day at 9am” or “every monday at 9am” for that.');
    const [from, to] = window ? [time24(window[1]), time24(window[2])] : []; const even = minutes < 60 ? 60 % minutes === 0 : minutes % 60 === 0 && 24 % (minutes / 60) === 0;
    if (window && (from.m || to.m || from.h >= to.h)) throw no('Use whole hours for that, the early one first, like “between 9am and 5pm”.');
    if (!even && (window || on)) throw no('That doesn’t fit evenly in an hour or a day. Every 5, 10, 15, 20 or 30 minutes does, and so does every 1, 2, 3, 4, 6, 8 or 12 hours.');
    if (!even) return { once: false, schedule: `every ${minutes}m` };
    const step = minutes / 60; const hours = window ? `${from.h}-${minutes < 60 ? to.h - 1 : to.h}` : '*';
    // Seven past the hour: away from the minute when everyone's jobs start. Between set hours it keeps to them.
    return { once: false, schedule: minutes < 60 ? `*/${minutes} ${hours} * * ${dow}` : `${window ? 0 : 7} ${step > 1 ? `${hours}/${step}` : hours} * * ${dow}` };
  }

  if (!daily && !on && !calendar.length && !doms.length && !lastDay && !quarterly) {
    if (monthly) throw no('Which day of the month? For example “the 1st of every month at 9am”.');
    if (weekly) throw no('Which day of the week? For example “every monday at 9am”.');
    if (yearly) throw no('Which date? For example “every year on march 3 at 9am”.');
    if (times.length) throw no(`Every day, or just once? Say “every day at ${given}” or “${times[0].h * 60 + times[0].m > today.h * 60 + today.mi ? 'today' : 'tomorrow'} at ${given}”.`);
    throw no(`When should it run? ${HOW}`);
  }
  if ((doms.length || lastDay) && !monthly && !quarterly) throw no(`Every month, or just once? Say “the ${lastDay ? 'last day' : nth(doms[0])} of every month at ${given}”, or the date, like “${sayDate(plusDays(today, 1)).toLowerCase()} at ${given}”.`);
  if (!times.length) throw no('What time? For example “at 9am”.');
  if (uniq(times.map((t) => t.m)).length > 1) throw no('Those times don’t share the same minute. Make a job for each.');
  const at = `${times[0].m} ${uniq(times.map((t) => t.h)).join(',')}`;
  if (calendar.length) {
    if (calendar.length > 1) throw no('That is more than one date. Make a job for each.');
    if (calendar[0].y) throw no('Every year, or just that once? Leave out the year or leave out “every”.');
    return { once: false, schedule: `${at} ${calendar[0].d} ${calendar[0].mo} *` };
  }
  if (monthly || quarterly) {
    if (lastDay && doms.length) throw no('That is more than one schedule. Make a job for each.');
    const wrong = doms.find((d) => d < 1 || d > 31); if (wrong !== undefined) throw no(`There is no ${nth(wrong)} of the month.`);
    const rare = doms.find((d) => d > 28); if (rare) throw no(`Not every month has a ${nth(rare)}. Say “the last day of every month at 9am”.`);
    return { once: false, schedule: `${at} ${lastDay ? 'L' : doms.length ? uniq(doms).join(',') : 1} ${quarterly ? '1,4,7,10' : '*'} *` };
  }
  return { once: false, schedule: `${at} * * ${daily ? '*' : dow}` };
}

// ---------- and back into words ----------
/** "30 7 * * 1-5" becomes "Weekdays at 7:30 AM". A line this can't put into words stays as it is. */
export function sayCron(expr) {
  const raw = String(expr || '').trim(); const f = raw.split(/\s+/); if (f.length !== 5) return raw;
  const [min, hour, dom, mon, dow] = f; const sets = f.map(field); if (sets.some((x) => !x)) return raw;
  const days = dow === '*' ? null : uniq(sets[4].map((d) => d % 7)); const key = days?.join(',');
  const which = !days || days.length === 7 ? 'Every day' : key === '1,2,3,4,5' ? 'Weekdays' : key === '0,6' ? 'Weekends' : `Every ${and(days.map((d) => DAYS[d]))}`;
  const only = !days || days.length === 7 ? '' : key === '1,2,3,4,5' ? ', on weekdays' : key === '0,6' ? ', on weekends' : `, on ${and(days.map((d) => DAYS[d]))}`;
  const many = min.match(/^\*\/(\d+)$/); const range = hour.match(/^(\*|(\d+)-(\d+))(?:\/(\d+))?$/);
  if (range && dom === '*' && mon === '*' && (many || /^\d+$/.test(min))) {
    if (many && range[4]) return raw;
    const step = Number(many ? many[1] : range[4] || 1); const word = many ? 'minute' : 'hour';
    const span = range[2] === undefined ? '' : ` from ${clock(Number(range[2]), 0)} to ${clock(Number(range[3]) + (many ? 1 : 0), 0)}`;
    return `Every ${step === 1 ? word : `${step} ${word}s`}${span}${only}`;
  }
  if (!/^\d+$/.test(min) || !/^\d+(,\d+)*$/.test(hour)) return raw;
  const at = `at ${and(sets[1].map((h) => clock(h, Number(min))))}`;
  if (dom === '*' && mon === '*') return `${which} ${at}`;
  if (days || dom === '*') return raw;
  const on = sets[2][0] === 'L' ? null : sets[2];
  if (mon === '*') return `The ${on ? and(on.map(nth)) : 'last day'} of every month ${at}`;
  if (!on || on.length > 1) return raw;
  return `${sets[3].length === 1 ? 'Every year on ' : 'Every '}${and(sets[3].map((m) => `${MONTHS[m - 1]} ${on[0]}`))} ${at}`;
}
/** What a job in the agent's list says about itself, in your time zone. */
export function sayJob(j, zone = 'UTC') {
  const s = j.schedule || {};
  if (s.kind === 'once') {
    const at = new Date(j.next_run_at || s.run_at || ''); if (Number.isNaN(at.getTime())) return 'Once';
    return `Once, ${at.toLocaleDateString('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} at ${at.toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ')}`;
  }
  if (s.kind === 'interval') return s.minutes % 60 ? `Every ${s.minutes} minutes` : s.minutes === 60 ? 'Every hour' : `Every ${s.minutes / 60} hours`;
  return sayCron(s.expr || j.schedule_display);
}
