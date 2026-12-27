// Person files: who someone is, how you talk to them, and dated facts. Your agent reads the file before it writes to them.
import { many, one, q } from './db.js';
import { zoneOf } from './settings.js';
import { dayOf } from './day.js';

const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const list = (v, max = 12) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;\n]/)).map((x) => String(x).trim()).filter(Boolean))].slice(0, max);
const clean = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);

const COLUMNS = 'id, name, aliases, emails, phones, relationship, how_to_talk, facts, notes, last_contact_at, updated_at';

/** Finds a person by email, phone, name or nickname. Exact matches win. Two matches means: ask, never guess. */
export async function findPeople(userId, who) {
  const w = clean(who, 200);
  if (!w) return [];
  const rows = await many(`SELECT ${COLUMNS} FROM people WHERE user_id = $1 AND archived_at IS NULL`, [userId]);
  const low = w.toLowerCase();
  const email = (low.match(/[^\s<>,;]+@[^\s<>,;]+/) || [])[0];
  const phone = digits(w).length >= 7 ? digits(w) : null;
  const score = (p) => {
    if (email && p.emails.some((e) => e.toLowerCase() === email)) return 100;
    if (phone && p.phones.some((x) => digits(x) === phone || (digits(x).length >= 10 && digits(x).endsWith(phone)))) return 100;
    const names = [p.name, ...p.aliases].map((n) => n.toLowerCase());
    if (names.includes(low)) return 90;
    if (email || phone) return 0;
    const words = low.split(/\s+/);
    if (names.some((n) => words.every((x) => n.split(/\s+/).includes(x)))) return 70;
    if (low.length >= 3 && names.some((n) => n.split(/\s+/).some((x) => x.startsWith(low)))) return 40;
    return 0;
  };
  const scored = rows.map((p) => ({ p, s: score(p) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const top = scored[0]?.s || 0;
  return scored.filter((x) => x.s === top || (top < 90 && x.s >= 40)).slice(0, 8).map((x) => x.p);
}

/** Creates a person or adds to one. Facts are dated and added; nothing you wrote before is lost. */
export async function savePerson(userId, input, by = 'owner') {
  const today = dayOf(Date.now(), await zoneOf(userId));
  let p = input.id ? await one(`SELECT ${COLUMNS} FROM people WHERE id = $1 AND user_id = $2`, [input.id, userId]) : null;
  if (!p && !input.id) {
    for (const key of [...list(input.emails), ...list(input.phones)]) { const m = await findPeople(userId, key); if (m.length === 1) { p = m[0]; break; } }
    if (!p && input.name) { const m = (await findPeople(userId, input.name)).filter((x) => [x.name, ...x.aliases].some((n) => n.toLowerCase() === clean(input.name, 120).toLowerCase())); if (m.length === 1) p = m[0]; }
  }
  const name = clean(input.name, 120) || p?.name;
  if (!name) throw Object.assign(new Error('Give the person a name.'), { status: 400 });
  const facts = [...(p?.facts || [])];
  const same = (a, b) => a.toLowerCase().replace(/\W+/g, ' ').trim() === b.toLowerCase().replace(/\W+/g, ' ').trim();
  if (input.replaceFacts && Array.isArray(input.facts)) facts.length = 0;
  for (const f of Array.isArray(input.facts) ? input.facts.slice(0, 60) : []) {
    const text = clean(typeof f === 'string' ? f : f?.text, 500);
    const on = /^\d{4}-\d{2}-\d{2}$/.test(f?.date || '') ? f.date : today;
    if (text && !facts.some((x) => same(x.text, text))) facts.push({ text, date: on, by });
  }
  const v = {
    aliases: list([...(input.aliases === undefined ? p?.aliases || [] : p && by !== 'owner' ? p.aliases : []), ...list(input.aliases)]),
    emails: list([...(input.emails === undefined ? p?.emails || [] : p && by !== 'owner' ? p.emails : []), ...list(input.emails)]),
    phones: list([...(input.phones === undefined ? p?.phones || [] : p && by !== 'owner' ? p.phones : []), ...list(input.phones)]),
    relationship: input.relationship === undefined ? p?.relationship || '' : clean(input.relationship, 300),
    how: input.how_to_talk === undefined ? p?.how_to_talk || '' : clean(input.how_to_talk, 1500),
    notes: input.notes === undefined ? p?.notes || '' : clean(input.notes, 8000),
  };
  if (p) {
    return one(`UPDATE people SET name = $3, aliases = $4, emails = $5, phones = $6, relationship = $7, how_to_talk = $8, facts = $9, notes = $10, updated_at = now()
                WHERE id = $1 AND user_id = $2 RETURNING ${COLUMNS}`, [p.id, userId, name, v.aliases, v.emails, v.phones, v.relationship, v.how, JSON.stringify(facts), v.notes]);
  }
  return one(`INSERT INTO people (user_id, name, aliases, emails, phones, relationship, how_to_talk, facts, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${COLUMNS}`,
    [userId, name, v.aliases, v.emails, v.phones, v.relationship, v.how, JSON.stringify(facts), v.notes]);
}
export const listPeople = (userId) => many(`SELECT ${COLUMNS} FROM people WHERE user_id = $1 AND archived_at IS NULL ORDER BY lower(name)`, [userId]);
export const archivePerson = (userId, id) => one('UPDATE people SET archived_at = now() WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
export const markContact = (userId, id) => q('UPDATE people SET last_contact_at = now() WHERE id = $1 AND user_id = $2', [id, userId]);
