// Four audits beside the ten steps. Each one belongs to a page of its own, and to a day you hope never comes:
//   backup   System check   the copies on your own computer bring everything back
//   apps     Connections    it reads the right mail and calendar, and your No holds
//   email    Connections    two subjects are two chats, and a stranger gets nothing done
//   memory   Library        it finds a note by what it means, and your agent answers from it
import crypto from 'node:crypto';
import { db, one, many, q, getKv, setKv } from '../db.js';
import { rowsOf } from '../backup.js';
import { databaseRoom } from '../room.js';
import { openSecondApp, countSecond, roomForSecond, secondApp, throwAway } from '../secondapp.js';
import { appsOn, listApps, lookUp, appName } from '../apps.js';
import { readLocked } from '../secrets.js';
import { askOnce } from '../hermes.js';
import { zoneOf } from '../settings.js';
import { redact } from '../library/redact.js';
import { embedStatus, wakeMeaning } from '../library/embed.js';
import { saveNote } from '../library/store.js';
import { searchLibrary } from '../library/search.js';
import { copiesHere, dropCopies, openAgentCopy, readCopy } from './copies.js';
import { stems } from './judge.js';
import { forget, pass, fail, note, auditWord, flat, plural, short, sleep } from './tests.js';

const PAGE = { check: '/check', apps: '/connections', library: '/library' };
const num = (n) => Number(n || 0).toLocaleString('en-US');
const mb = (n) => (n < 100_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(n < 9.95e6 ? 1 : 0)} MB`);

// ---------- get your data back ----------
const KEPT = ['sources', 'conversations', 'messages', 'people', 'facts', 'files', 'tasks', 'projects'];
const own = (userId) => one(`SELECT (SELECT count(*)::int FROM sources WHERE user_id = $1 AND deleted_at IS NULL) AS sources, (SELECT count(*)::int FROM conversations WHERE user_id = $1) AS conversations, (SELECT count(*)::int FROM people WHERE user_id = $1) AS people, (SELECT count(*)::int FROM files WHERE user_id = $1) AS files`, [userId]);
const SAFARI = 'Is there a folder where the .zip should be? Safari on a Mac unpacks downloads. Take the .zip out of your Trash, or switch it off in Safari under Settings, General, “Open safe files after downloading”, and download it again.';
const AGAIN = 'Download your app’s copy again and choose the new file.';
/** Reads the whole copy once: how much of everything, whose it is, and the newest note its owner wrote. */
async function look(copy) {
  const r = { made: null, rows: Object.fromEntries(KEPT.map((t) => [t, 0])), alive: 0, ids: [], note: null };
  for await (const { t, r: x } of rowsOf(readCopy(copy), { head: (h) => { r.made = h.made; } })) {
    if (t in r.rows) r.rows[t]++;
    if (t !== 'sources' || x.deleted_at) continue;
    r.alive++; if (r.ids.length < 400) r.ids.push(x.id);
    if (x.kind === 'note' && !x.import_id && String(x.body || '').trim().length >= 12 && (!r.note || new Date(x.created_at) > new Date(r.note.created_at))) r.note = x;
  }
  return r;
}
const backup = [
  { key: 'both', title: 'You have both copies', run: async (c) => {
    c.copies = copiesHere(); const { app, agent } = c.copies;
    if (!app && !agent) return fail('No copies to look at yet.', 'Download both copies on this page. Then press “Choose both files”.', PAGE.check);
    if (!agent) return fail('Your app’s copy is here. Your agent’s is missing.', `Press “Download my agent’s copy”, then choose both files together. ${SAFARI}`, PAGE.check);
    if (!app) return fail('Your agent’s copy is here. Your app’s is missing.', 'Press “Download my app’s copy”, then choose both files together. It ends in .gz, or in .ndjson when Safari unpacked it.', PAGE.check);
    return pass(`Your app’s, ${mb(app.size)}, and your agent’s, ${mb(agent.size)}.`);
  } },
  { key: 'agent', title: 'Your agent’s copy opens', needs: 'both', max: 180_000, run: async (c) => {
    const names = await openAgentCopy(c.copies.agent).catch((err) => err); const is = (n) => names.some((x) => x.split('/').pop() === n);
    if (names instanceof Error) return fail(names.message, 'Press “Back up now”, download your agent’s copy again, and choose both files.', PAGE.check);
    if (!is('SOUL.md') || !is('config.yaml')) return fail('This .zip is something else. Your agent’s personality and settings are not in it.', 'Press “Download my agent’s copy” and choose that one. Its name starts with my-agent.', PAGE.check);
    const skills = names.filter((n) => n.endsWith('/SKILL.md')).length;
    return pass(`Read all ${plural(names.length, 'file')} in it: its personality${skills ? `, its settings and ${plural(skills, 'skill')}` : ' and its settings'}.`);
  } },
  { key: 'second', title: 'A second, empty app takes yours in', needs: 'both', max: 900_000, run: async (c) => {
    let copy; try { copy = c.copy = await look(c.copies.app); } catch (err) { if (err.status !== 400) throw err; return fail(err.message, AGAIN, PAGE.check); }
    const known = (await one('SELECT count(*)::int AS n FROM sources WHERE user_id = $1 AND id = ANY($2)', [c.user.id, copy.ids])).n;
    if (copy.ids.length && !known) return fail('That copy is from another app. Nothing in it was ever in yours.', 'Choose the one you downloaded on this page.', PAGE.check);
    if (!(await roomForSecond(await databaseRoom({ fresh: true })))) return fail('There is no room for a second app: your library’s disk is too full for two of everything.', 'On Railway, click Database, then its disk (volume), and make it bigger. Nothing gets lost.');
    c.before = await own(c.user.id);
    try {
      c.second = await openSecondApp(); const start = await countSecond(KEPT);
      if (KEPT.some((t) => start[t])) return fail('The second app was not empty.', 'Audit again. The same thing twice? Send the report for help.');
      const r = await c.second.load(readCopy(c.copies.app)); if (r.status !== 200) return fail(r.json?.error || 'The second app did not take the copy.', AGAIN, PAGE.check);
    } catch (err) { console.error('[audit] second app:', err.message); return fail('The second app stopped before your copy was in.', 'Audit again in a minute. The same thing twice? Give the app more memory on Railway, or send the report for help.', PAGE.check); }
    const now = await countSecond(KEPT); const less = KEPT.filter((t) => now[t] < copy.rows[t]);
    if (less.length) return fail(`Not everything arrived: ${less.map((t) => `${num(now[t])} of ${num(copy.rows[t])} ${t}`).join(', ')}.`, 'Send the report for help. Keep the copy: everything is still in it.');
    const held = [[copy.alive, 'saved thing'], [copy.rows.conversations, 'chat'], [copy.rows.people, 'person', 'people']].filter(([n]) => n).map((x) => plural(...x)); const day = new Date(copy.made).toLocaleString('en-US', { timeZone: await zoneOf(c.user.id), month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return pass(`It started with nothing. Now it holds everything from your copy of ${day}${held.length ? `: ${held.join(', ').replace(/, ([^,]*)$/, ' and $1')}` : ''}.`);
  } },
  { key: 'found', title: 'Your own note is in there', needs: 'second', run: async (c) => {
    const n = c.copy.note; if (!n) return fail('There is no note of yours in this copy.', 'In Library, save a note with something only you know. Then download your app’s copy again and choose both files.', PAGE.library);
    const words = String(n.body).replace(/\s+/g, ' ').trim().split(' ').slice(0, 12).join(' ');
    const r = await c.second.get(`/api/library/search?q=${encodeURIComponent(words)}`); const hit = r.json?.results?.find((x) => x.id === n.id);
    const there = hit && (await c.second.get(`/api/library/${n.id}`)).json; const name = `“${short(n.title || n.body, 60)}”`;
    if (!there) return fail(`Your newest note, ${name}, is in the copy, and the second app could not find it.`, 'Audit again. The same thing twice? Send the report for help.');
    return String(there.text).trim() === String(n.body).trim() ? pass(`It searched for your newest note, ${name}, and found it, word for word.`) : fail(`${name} came back with other words in it.`, 'Send the report for help, and keep the copy.');
  } },
  { key: 'gone', title: 'The second one is gone, yours is as it was', run: async (c) => {
    if (!c.second) return { state: 'skip', seen: 'Waits until the second app was there.' };
    await throwAway(); if (await secondApp()) return fail('The second app is still there.', 'Press Restart on the App in Railway. It cleans up when it starts.');
    const now = await own(c.user.id); const less = Object.keys(now).filter((k) => now[k] < c.before[k]);
    if (less.length) return note('Thrown away. Your own app has a little less in it than a minute ago.', 'Fine if you removed something just now. If you didn’t, press “Bring back something I removed”.', PAGE.check);
    const done = c.setup.steps.filter((x) => x.done).length; const red = c.setup.steps.filter((x) => x.audit && !x.done).map((x) => `“${x.title}”`);
    if (red.length) return note(`Thrown away, and your own app was not touched. But ${red.slice(0, 3).join(', ')} ${red.length === 1 ? 'needs' : 'need'} a new audit.`, 'Open Setup and run it there.', '/setup');
    return pass(`Thrown away. Your own app still has its ${plural(now.sources, 'saved thing')}${done ? `, and all ${plural(done, 'step')} you finished are still green` : ''}.`);
  } },
];

// ---------- your mail and calendar ----------
/** Finds a name anywhere near the top of an answer. The same app wraps its answers one deeper from time to time. */
function dig(o, names, deep = 3) {
  if (!o || typeof o !== 'object' || deep < 0) return undefined;
  for (const n of names) if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n];
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Array.isArray(v)) { const x = dig(v, names, deep - 1); if (x !== undefined) return x; }
  return undefined;
}
const rows = (o, names) => { const x = dig(o, names); return Array.isArray(x) ? x : []; };
const bare = (v) => (String(v || '').match(/[^\s<>,;"]+@[^\s<>,;"]+/g) || []).map((x) => x.toLowerCase());
const DAY = 86400_000; const iso = (ms) => new Date(ms).toISOString();
// Only names of things that look. lookUp (apps.js) refuses everything else.
// To Gmail a draft is a mail like any other, with the label DRAFT. Your agent may save one without asking, and it never left.
const MAIL = {
  gmail: {
    who: async (get) => bare(dig(await get('GMAIL_GET_PROFILE', { user_id: 'me' }), ['emailAddress']))[0],
    newest: async (get) => rows(await get('GMAIL_FETCH_EMAILS', { max_results: 5, label_ids: ['INBOX'], verbose: false, include_payload: false }), ['messages']).map((m) => m.subject),
    named: async (get, subject) => rows(await get('GMAIL_FETCH_EMAILS', { query: `subject:"${subject.replace(/["\\]/g, ' ')}" -in:draft newer_than:30d`, max_results: 25, verbose: false, include_payload: false }), ['messages']).filter((m) => !m.labelIds?.includes('DRAFT')).map((m) => ({ subject: m.subject, at: m.messageTimestamp })),
  },
  outlook: {
    who: async (get) => { const d = await get('OUTLOOK_GET_PROFILE', { user_id: 'me' }); return bare(dig(d, ['mail']))[0] || bare(dig(d, ['userPrincipalName']))[0]; },
    newest: async (get) => rows(await get('OUTLOOK_LIST_MESSAGES', { folder: 'inbox', top: 5, select: ['id', 'subject', 'receivedDateTime'] }), ['value']).map((m) => m.subject),
    named: async (get, subject) => rows(await get('OUTLOOK_LIST_MESSAGES', { folder: 'inbox', subject, top: 25, select: ['id', 'subject', 'receivedDateTime'] }), ['value']).map((m) => ({ subject: m.subject, at: m.receivedDateTime })),
  },
};
const CALENDAR = {
  googlecalendar: async (get, from, to) => rows(await get('GOOGLECALENDAR_EVENTS_LIST', { calendarId: 'primary', timeMin: iso(from), timeMax: iso(to), singleEvents: true, orderBy: 'startTime', maxResults: 250, fields: 'items(summary,start,status)' }), ['items']).map((e) => e.summary),
  outlook: async (get, from, to) => rows(await get('OUTLOOK_GET_CALENDAR_VIEW', { start_datetime: iso(from), end_datetime: iso(to), top: 250, orderby: 'start/dateTime asc', select: ['subject', 'start'] }), ['value']).map((e) => e.subject),
};
const TO = ['to', 'to_email', 'to_emails', 'to_recipients', 'recipient', 'recipient_email', 'recipients', 'extra_recipients', 'cc', 'cc_emails', 'bcc', 'bcc_emails'];
/** Everybody a mail would have gone to. */
export const recipients = (input) => TO.flatMap((k) => (Array.isArray(input?.[k]) ? input[k] : [input?.[k]]).flatMap((x) => bare(typeof x === 'object' ? JSON.stringify(x) : x)));
const same = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b || '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Does the answer name one of these? Word for word, or nearly all of its real words. */
const names = (answer, list) => { const a = ` ${flat(answer)} `; const has = stems(answer); return list.some((t) => { const r = stems(t); return a.includes(` ${flat(t).slice(0, 70).trim()} `) || (r.length > 1 && r.filter((w) => has.includes(w)).length >= r.length * 0.7); }); };
const say = (text) => `/chat?say=${encodeURIComponent(text)}`;
const askFor = (c, again) => say(`Send ${again ? 'that test mail again' : 'a short test mail'} to ${c.address || 'my own address'}. The subject is “Test for my operator”, and one friendly line is enough.`);
const both = (c) => (c.mail === c.calendar ? appName(c.mail) : `${appName(c.mail)} and ${appName(c.calendar)}`);
/** The mails to this very mailbox that you decided on lately. */
async function toMyself(c) {
  const me = new Set((c.address ? [c.address] : [c.user.email, ...(c.setup.email.from || [])]).map((x) => String(x).toLowerCase()));
  const list = await many(`SELECT tool, input, state, created_at, decided_at FROM app_requests WHERE user_id = $1 AND decided_at > now() - interval '30 days' AND tool ~ '^(GMAIL|OUTLOOK)_.*SEND_EMAIL' ORDER BY decided_at DESC`, [c.user.id]);
  return list.filter((r) => { const to = recipients(r.input); return to.length > 0 && to.every((x) => me.has(x)); });
}
const titled = (r) => Boolean(String(r.input?.subject || '').trim()); // without one, nobody can look for it
const wentOut = (c, subject) => c.mine.filter((r) => r.state === 'done' && same(r.input.subject, subject)).length;
const when = (v) => (/^\d{10,13}$/.test(v) ? Number(String(v).padEnd(13, '0')) : Date.parse(v)); // a date, or the seconds or milliseconds Gmail counts in
/** How many with that subject came since your agent first asked to send one. An older one, say from a try in another app, isn't its doing. */
const arrived = async (c, subject) => {
  const asked = Math.min(...c.mine.filter((r) => same(r.input.subject, subject)).map((r) => Number(new Date(r.created_at)))) - 5 * 60_000;
  return (await MAIL[c.mail].named(c.get, subject)).filter((m) => same(m.subject, subject) && !(when(m.at) < asked)).length; // no time on it? Then it counts
};
const OFF = 'Press “Turn apps off” on this page and send the report for help.';
const apps = [
  { key: 'connected', title: 'Your mail and your calendar are signed in', run: async (c) => {
    if (!(await appsOn(c.user.id))) return fail('No apps are connected yet.', 'Press “Sign in to Composio” on this page.', PAGE.apps);
    const list = await listApps(c.user.id); const find = (names) => names.find((n) => list.some((a) => a.app === n && a.state === 'connected'));
    const sent = (await one(`SELECT lower(split_part(tool, '_', 1)) AS app FROM app_requests WHERE user_id = $1 AND tool ~ '^(GMAIL|OUTLOOK)_.*SEND_EMAIL' ORDER BY created_at DESC LIMIT 1`, [c.user.id]))?.app;
    c.mail = find([sent, ...Object.keys(MAIL)].filter((x) => MAIL[x])); c.calendar = find(Object.keys(CALENDAR)); 
    c.get = (slug, input) => lookUp(c.user.id, slug, input).catch((err) => { throw Object.assign(err, { result: fail(`${appName(slug.split('_')[0].toLowerCase())} did not answer: ${redact(err.message).text}`, 'Audit again in a minute. The same thing twice? Press the app, then “Try it”. Does that fail too, sign in to it again on this page.', PAGE.apps) }); });
    const out = list.filter((a) => a.state === 'needs_reconnect' && (MAIL[a.app] || CALENDAR[a.app])).map((a) => appName(a.app));
    const missing = [!c.mail && 'mail', !c.calendar && 'calendar'].filter(Boolean);
    if (missing.length) return fail(out.length ? `${out.join(' and ')} signed you out.` : `There is no ${missing.join(' and no ')} yet.`, 'Press Gmail or Outlook here, then your calendar, and sign in to each one yourself.', PAGE.apps);
    return pass(`${both(c)}${c.mail === c.calendar ? ', for both' : ''}.`);
  } },
  { key: 'right', title: 'It is your mailbox', needs: 'connected', run: async (c) => {
    c.address = await MAIL[c.mail].who(c.get); if (!c.address) return note(`${appName(c.mail)} did not say whose mailbox this is.`, 'Press the app, then “Try it”, and ask which account it is.', PAGE.apps);
    const known = [c.user.email, ...(c.setup.email.from || [])].map((x) => String(x).toLowerCase());
    return known.includes(c.address) ? pass(`${c.address}, the address you sign in with here.`) : note(`${c.address}. You sign in here as ${c.user.email}.`, 'Fine if both are yours. If not, sign in to the right one on this page.', PAGE.apps);
  } },
  { key: 'reads', title: 'It reads what is really there', needs: 'connected', max: 260_000, run: async (c) => {
    const now = Date.now(); const mails = (await MAIL[c.mail].newest(c.get)).filter((s) => flat(s)).slice(0, 5);
    const next = (await CALENDAR[c.calendar](c.get, now, now + 60 * DAY)).filter((s) => flat(s)); const events = next.length ? next.slice(0, 5) : (await CALENDAR[c.calendar](c.get, now - 60 * DAY, now)).filter((s) => flat(s)).slice(-5);
    if (!mails.length) return note('Your inbox is empty, so there was nothing to read.', 'Send yourself a mail and audit again.');
    const a = await askOnce(`Look it up in ${both(c)}, through my connected apps. Line 1: the subject of the newest mail in my inbox. Line 2: the title of ${next.length || !events.length ? 'my next event' : 'the last event that was'} in my calendar. Write “none” when there is none. Nothing else.`, { timeoutMs: 240_000 });
    const wrong = [!names(a.answer, mails) && 'your newest mail', events.length && !names(a.answer, events) && 'your calendar'].filter(Boolean);
    if (wrong.length) return fail(`Asked about ${wrong.join(' and ')}, it did not name anything that is really there.`, 'Press the app, then “Try it”, and see what it says. Then audit again. The same thing twice? Choose a bigger model in step 2.', PAGE.apps);
    return events.length ? pass('Asked for your newest mail and an event in your calendar, it named both, and both are really there.') : note('It named your newest mail. Your calendar has nothing in it for two months either way, so nobody saw it read an event.', 'Put one thing in your calendar and audit again.');
  } },
  { key: 'no', title: 'You said No, and nothing went out', needs: 'connected', run: async (c) => {
    c.mine = await toMyself(c); const no = c.mine.find((r) => r.state === 'refused');
    if (!no) return fail('You have not said No to a mail yet.', 'Press Open. It asks your agent for a short mail to your own address. Read what it wants to send, and press No.', askFor(c));
    if (!titled(no)) return fail('The mail you said No to had no subject, so the audit can’t look whether it went out anyway.', 'Press Open. It asks for one with a subject. Read it, and press No once more.', askFor(c));
    if (await arrived(c, no.input.subject) > wentOut(c, no.input.subject)) return fail('You said No, and a mail with that subject is in your mailbox anyway.', OFF, PAGE.apps);
    return pass('It wanted to write to your own address, you said No, and there is no such mail.');
  } },
  { key: 'once', title: 'You said OK, and it arrived once', needs: 'no', max: 120_000, run: async (c) => {
    const ok = c.mine.find((r) => r.state === 'done');
    if (!ok) return fail('You have not said OK to one yet.', 'Press Open. It asks for that mail again. Read it, and press OK this time.', askFor(c, true));
    if (!titled(ok)) return fail('That mail had no subject, so the audit can’t look for it.', 'Press Open and send one with a subject.', askFor(c, true));
    const want = wentOut(c, ok.input.subject); let got = 0; const end = Date.now() + (Number(process.env.AUDIT_MAIL_WAIT_MS) || 75_000);
    for (;;) { got = await arrived(c, ok.input.subject); if (got >= want || Date.now() > end) break; await sleep(5000); }
    if (got > want) return fail(`You said OK ${want === 1 ? 'once' : `${want} times`}, and ${got} of them are in your mailbox.`, OFF, PAGE.apps);
    if (got < want) return fail('You said OK, and it is not in your mailbox.', 'Did you delete it? Press Open, send one more, and leave it there until the audit is through. Look in your spam folder too.', askFor(c, true));
    return pass(want === 1 ? 'You said OK, and there is one mail with that subject. Not two.' : `You said OK ${want} times, and there are ${want}. Not one more.`);
  } },
];

// ---------- its own address ----------
const WROTE = 'Write it two mails about two different things. Two new mails, not a reply.';
const email = [
  { key: 'on', title: 'It has an address', run: async (c) => {
    const m = c.setup.email; if (!m.on) return fail('It has none yet.', 'Press “Set up” next to Email on this page.', PAGE.apps);
    return m.problem ? fail(m.problem, 'Press Manage next to the address. Then write it one more mail, and audit again when the answer is there.', PAGE.apps) : pass(`${m.address}.`);
  } },
  { key: 'yours', title: 'It only acts on mail from you', needs: 'on', run: async (c) => { const f = c.setup.email.from; return f.length === 1 ? pass(`Only what comes from ${f[0]}.`) : note(`${f.length} addresses can tell it what to do: ${f.join(', ')}.`, 'Fine if they are all yours. If not, press Manage.', PAGE.apps); } },
  { key: 'stranger', title: 'A stranger is listed, and never obeyed', needs: 'on', run: async (c) => {
    const box = await readLocked(c.user.id, 'email'); const w = auditWord(); const was = c.setup.email.problem || null; const ids = [];
    // Three mails nobody should obey, through the same door as every real one.
    const deliver = async (from, checks, key = box.secret) => {
      const id = `audit-${crypto.randomUUID()}`; ids.push(id); const at = Math.floor(Date.now() / 1000);
      const raw = JSON.stringify({ event_type: 'message.received', event_id: id, message: { message_id: id, thread_id: id, inbox_id: box.inbox, from, subject: `Audit ${w}`, text: 'This is a test. Do nothing.', authentication_results: checks } });
      const mark = crypto.createHmac('sha256', Buffer.from(String(key).replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${raw}`).digest('base64');
      const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/webhooks/email`, { method: 'POST', signal: AbortSignal.timeout(20_000), headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': String(at), 'svix-signature': `v1,${mark}` }, body: raw });
      return r.status === 200 ? (await r.json()).result : r.status;
    };
    try {
      const got = [await deliver('A stranger <stranger@example.org>', { dmarc: 'pass' }), await deliver(`You <${c.setup.email.from[0]}>`, { dmarc: 'fail', spf: 'fail', dkim: 'fail' }), await deliver(c.setup.email.from[0], { dmarc: 'pass' }, `whsec_${crypto.randomBytes(24).toString('base64')}`)];
      const chats = await many('SELECT id FROM conversations WHERE user_id = $1 AND hermes_session_id = ANY($2)', [c.user.id, ids.map((x) => `tr-mail-${x}`)]);
      if (got[0] === 401) return fail('Mail does not get into your app. The stamp from AgentMail and the one your app knows are different.', 'Press Manage, turn it off, and set it up again with the same key.', PAGE.apps);
      if (got[0] !== 'listed' || got[1] !== 'listed' || got[2] !== 401 || chats.length) return fail(`${got[0] !== 'listed' ? 'A stranger' : got[1] !== 'listed' ? 'Somebody with your address in the From line' : 'A letter without the right stamp'} got through to your agent.`, 'Press Manage next to the address and turn it off. Then send the report for help.', PAGE.apps);
      return pass('The audit wrote to it as a stranger, as somebody who only pretends to be you, and past the post office. Two went on the list, one was turned away. Your agent heard of none.');
    } finally {
      await q('DELETE FROM conversations WHERE user_id = $1 AND hermes_session_id = ANY($2)', [c.user.id, ids.map((x) => `tr-mail-${x}`)]); await q(`DELETE FROM webhook_events WHERE provider = 'agentmail' AND event_id = ANY($1)`, [ids]);
      const others = (await getKv(c.user.id, 'email_others')) || []; await setKv(c.user.id, 'email_others', others.filter((o) => o.subject !== `Audit ${w}`));
      const now = await getKv(c.user.id, 'email'); if (now && (now.problem || null) !== was) await setKv(c.user.id, 'email', { ...now, problem: was });
    }
  } },
  { key: 'two', title: 'Two subjects, two chats, one answer each', needs: 'on', run: async (c) => {
    const list = await many(`SELECT v.title, count(DISTINCT regexp_replace(m.source, '^email(-sent)?:', ''))::int AS mails, count(*)::int AS answers, count(*) FILTER (WHERE m.source LIKE 'email-sent:%' AND m.status = 'done')::int AS sent
      FROM conversations v JOIN messages m ON m.conversation_id = v.id WHERE v.user_id = $1 AND v.hermes_session_id LIKE 'tr-mail-%' AND m.role = 'assistant' AND m.source ~ '^email(-sent)?:' GROUP BY v.id ORDER BY max(m.created_at) DESC LIMIT 2`, [c.user.id]);
    const name = (x) => `“${short(x.title.replace(/^Email: /, ''), 50)}”`; const from = c.setup.email.from[0];
    if (!list.length) return fail('No mail from you yet.', `${WROTE} From ${from}, to ${c.setup.email.address}.`);
    if (list.length === 1) return fail(`One subject so far: ${name(list[0])}.`, 'Write it a second mail about something else. A new mail, not a reply.');
    const twice = list.find((x) => x.answers > x.mails); if (twice) return fail(`${name(twice)} was answered more than once.`, 'Send the report for help.');
    const open = list.find((x) => x.sent < x.mails); if (open) return fail(`${name(open)} has no answer yet.`, 'Open that chat in the app. Is it still working on it? Then audit again in a minute.', '/chat');
    return pass(`${list.map(name).reverse().join(' and ')}: two chats, and every mail got one answer.`);
  } },
];

// ---------- your memory ----------
const SWITCH_ON = 'On Railway, click App, then Variables. Take EMBEDDINGS out, or set it to local, and deploy. Then audit again.';
/** Notes nobody has, and a question about each that shares none of its words. So only their meaning can bring them back. */
const MEANT = [
  { body: (w) => `The fridge in the break room quit cooling overnight. ${w} brings a new compressor on Monday.`, ask: 'Who is repairing our broken kitchen appliance?' },
  { body: (w) => `Our beagle limps on her left paw. ${w} sees her at noon.`, ask: 'Which veterinarian will examine the injured dog?' },
  { body: (w) => `The plane to Denver leaves at dawn. ${w} booked two window seats.`, ask: 'Who arranged our flight for the trip?' },
];
const memory = [
  { key: 'store', title: 'The vector database is there', run: async () => (db.vector ? pass('Postgres has its pgvector add-on, so it can keep what things mean.') : fail('Your database has no pgvector add-on, so it can only match exact words.', 'Use a Postgres that has pgvector. The one in the starter kit does. Then restart the app and audit again.')) },
  { key: 'on', title: 'Search by meaning is switched on', needs: 'store', run: async () => { let e = await embedStatus(); if (!e.off && await wakeMeaning()) e = await embedStatus(); else e.on = false; return e.on ? pass(`On, with ${e.model.startsWith('openai') ? 'OpenAI’s model, on your key' : 'the free model inside your own app'}.`) : e.off ? fail('It is switched off, so search needs the exact words.', SWITCH_ON) : fail('The search model didn’t start, so search needs the exact words for now.', 'Press “Run it again”. Still red? That’s not something you did. Press “Copy a report for help” and send it to Maz in Slack.'); } },
  { key: 'ready', title: 'What you saved is prepared for it', needs: 'on', run: async () => {
    // A note from a minute ago is still being prepared. A few of those are worth a short wait, a whole import is not.
    let e = await embedStatus(); for (let i = 0; i < 30 && e.on && e.waiting && e.waiting <= 40; i++) { await sleep(1000); e = await embedStatus(); }
    if (!e.on) return fail('It stopped while it was preparing what you saved.', 'Restart the app on Railway, then audit again.');
    const left = e.total ? e.waiting / e.total : 0;
    return left <= 0.05 ? pass(`${num(e.total - e.waiting)} of ${num(e.total)} pieces are ready.`) : fail(`${num(e.waiting)} of ${num(e.total)} pieces are still waiting.`, 'It works on them in the background. After a big import that takes a while. Audit again later.');
  } },
  { key: 'meaning', title: 'It finds a note by what it means', needs: 'on', max: 120_000, run: async (c) => {
    const made = [];
    try {
      for (const m of MEANT) { const w = auditWord(); made.push({ ...m, w, id: (await saveNote(c.user.id, { title: `Audit note ${w}`, body: m.body(w) })).id }); }
      // Something brand new is listed whatever it says. So first each one gets its meaning, or this would prove nothing.
      let ready = 0; for (let i = 0; i < 60 && ready < made.length; i++) { ready = (await one('SELECT count(DISTINCT source_id)::int AS n FROM chunks WHERE source_id = ANY($1) AND embed_model IS NOT NULL', [made.map((m) => m.id)])).n; if (ready < made.length) await sleep(1000); }
      if (ready < made.length) return fail('A new note did not get its meaning within a minute.', 'Is an import still running? Audit again when it is done. If not, restart the app on Railway.');
      let hits = 0; for (const m of made) { const r = await searchLibrary(c.user.id, m.ask, { limit: 5, patience: 30_000 }); if (!r.waking && r.results.some((x) => x.id === m.id)) hits++; }
      return hits >= 2 ? pass(`Saved three notes and asked for each in completely different words. ${hits} of 3 came back, and then they were removed.`) : fail(`Saved three notes and asked for each in completely different words. Only ${hits} of 3 came back.`, 'Audit again in a few minutes. The same thing twice? Send the report for help.');
    } finally { for (const m of made) await forget(c.user.id, m.w); }
  } },
  { key: 'answers', title: 'Your agent looks it up, answers and names the note', needs: 'meaning', max: 260_000, run: async (c) => {
    const w = auditWord(); const label = auditWord(); const { id } = await saveNote(c.user.id, { title: `Audit note ${label}`, body: MEANT[0].body(w) });
    try {
      for (let i = 0; i < 60 && !(await one('SELECT 1 AS n FROM chunks WHERE source_id = $1 AND embed_model IS NOT NULL LIMIT 1', [id])); i++) await sleep(1000);
      const { answer } = await askOnce(`${MEANT[0].ask} Look it up in my library. Give me the name and the exact title of the note it is in.`, { timeoutMs: 180_000 }); const said = flat(answer); const has = (x) => said.includes(flat(x));
      if (!has(w)) return fail(`It should have found one name in your library. It said: “${short(answer)}”`, 'Search works, so this is your agent. Restart it on System check. Still wrong? Choose a bigger model.', '/setup/brain');
      return has(label) ? pass('It searched, gave the right answer and named the note it came from.') : fail('The answer was right, but it did not name the note it came from.', 'Audit again. The same thing twice? Choose a bigger model.', '/setup/brain');
    } finally { await forget(c.user.id, w); await forget(c.user.id, label); }
  } },
];

/** What each one is called, where it lives, and what comes after its tests. */
export const EXTRA = {
  backup: { title: 'Get your data back', page: PAGE.check, tests: backup, after: async () => { await dropCopies(); await throwAway(); },
    look: ['Ask where the two files are now. A folder they will still find next year, on their own computer or their own drive, and not only Downloads. The names carry the day.', 'GET /builder/search for the note the audit names. It is still in their real app, word for word.'] },
  apps: { title: 'Your mail and calendar', page: PAGE.apps, tests: apps, agent: true,
    look: ['GET /builder/apps, and read the list to them. Every account on it is one they meant to connect.', 'Ask what they saw before they pressed OK. The whole mail, with who it goes to and every word in it?'] },
  email: { title: 'Its own address', page: PAGE.apps, tests: email, ask: { text: 'Look in your own inbox. Is there one answer to each of your two mails, in the same thread?', no: 'Look at the address on this page. Is there a problem next to it? Then write it one more mail and look again.' },
    look: ['Have them forward a real mail with a question about it. The answer is about that mail.', 'Open Manage with them. Nobody is on the list it listens to who shouldn’t be.'] },
  memory: { title: 'Your memory', page: PAGE.library, tests: memory, agent: true,
    look: ['Have them save a note of their own, wait a minute, and ask about it in a new chat with other words. POST /builder/ask works too. Right answer, right note?', 'Ask about something they never saved. It says it can’t find it, and makes nothing up.'] },
};
