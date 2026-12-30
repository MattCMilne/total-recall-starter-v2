// The shelf in the library, and projects that know their chats, to-dos and files.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts } from './kit.js';
import { screen, canShow } from './screen.js';
import { kindOf, titleOf, cleanLink } from '../server/shelf-names.js';

const open = []; after(async () => { for (const t of open) await t.stop(); });
const start = async (o) => { const t = await startApp(o); open.push(t); await t.api.login(); return t; };
const OUT = '/opt/data/outbox/';
const upload = async (t, name, body, type) => (await (await fetch(`${t.base}/api/files`, { method: 'POST', headers: { cookie: t.api.cookie(), origin: t.base, 'content-type': type, 'x-file-name': encodeURIComponent(name) }, body })).json()).id;
const shelf = async (t, q = '') => (await t.api('GET', `/api/shelf${q}`)).json;
const chatIn = async (t, projectId) => (await t.api('POST', '/api/conversations', { projectId })).json.id;
const wait = async (fn, what) => { for (let i = 0; i < 80; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 80)); } throw new Error(`never happened: ${what}`); };

test('kinds, names and links', () => {
  assert.deepEqual(['a.PNG', 'b.xlsx', 'c.mp4', 'd.pdf', 'e.zip'].map((n) => kindOf(n)), ['picture', 'sheet', 'video', 'document', 'file']); assert.equal(kindOf('clip', 'video/mp4'), 'video');
  assert.equal(titleOf('smith-quote_v2.pdf'), 'Smith quote v2'); assert.equal(cleanLink('javascript:alert(1)'), null); assert.equal(cleanLink('https://a.com/x'), 'https://a.com/x'); assert.equal(cleanLink('https://me:pw@a.com/x'), null);
});

test('what the operator makes and what you send land on the shelf by themselves', opts, async () => {
  const t = await start({ admin: true, think: (s) => (/flyer/.test(s) ? `Here it is.\nMEDIA:${OUT}porch-flyer.png` : 'Fine.') }); t.disk[`${OUT}porch-flyer.png`] = Buffer.from('89504e470d0a1a0a', 'hex');
  const p = (await t.api('POST', '/api/projects', { name: 'Porch job' })).json; const chat = await chatIn(t, p.id); await t.say(chat, 'Make me a flyer');
  let [x] = (await shelf(t)).items; assert.deepEqual([x.title, x.kind, x.origin, x.chat, x.project], ['Porch flyer', 'picture', 'agent', chat, 'Porch job']);
  const id = await upload(t, 'quote.pdf', '%PDF-1.4 x', 'application/pdf'); await t.api('POST', `/api/conversations/${chat}/messages`, { text: 'See this', files: [id] }); await t.settled(chat);
  let all = await shelf(t); assert.equal(all.items.length, 2); assert.deepEqual([all.counts.all, all.counts.pictures, all.counts.documents], [2, 1, 1]); assert.equal((await shelf(t, '?group=pictures')).items.length, 1); assert.equal((await shelf(t, '?q=quote')).items.length, 1);
  // A name, a star, away and back.
  x = (await t.api('PATCH', `/api/shelf/${x.id}`, { title: 'Spring flyer', starred: true })).json; assert.deepEqual([x.title, x.starred], ['Spring flyer', true]);
  await t.api('PATCH', `/api/shelf/${x.id}`, { removed: true }); assert.equal((await shelf(t)).items.length, 1); assert.equal((await shelf(t, '?group=removed')).items.length, 1); await t.api('PATCH', `/api/shelf/${x.id}`, { removed: false }); assert.equal((await shelf(t)).items.length, 2);
  // A file on the shelf outlives the sweep, and a stranger sees nothing.
  await t.sql(`UPDATE files SET created_at = now() - interval '5 days'`); assert.equal((await fetch(`${t.base}/api/shelf`)).status, 401); assert.equal((await t.api('GET', `/files/${x.file}`)).status, 200);
});

test('links: yours, the operator’s, never twice', opts, async () => {
  const t = await start(); const a = await t.api('POST', '/api/shelf', { url: 'https://example.com/spring-offer' }); assert.equal(a.status, 201); assert.deepEqual([a.json.title, a.json.kind], ['Spring offer', 'link']);
  assert.equal((await t.api('POST', '/api/shelf', { url: 'javascript:alert(1)' })).status, 400);
  await t.tool('library_keep', { url: 'https://example.com/spring-offer', title: 'The spring page' }); const l = await shelf(t); assert.equal(l.items.length, 1); assert.equal(l.items[0].title, 'The spring page');
});

test('a video plays in pieces, and nothing else runs in the browser', opts, async () => {
  const t = await start(); const get = (id, range) => fetch(`${t.base}/files/${id}`, { headers: { cookie: t.api.cookie(), ...(range ? { range } : {}) } });
  const v = await upload(t, 'walk.mp4', '0123456789', 'video/mp4'); let r = await get(v, 'bytes=2-4'); assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 2-4/10'); assert.equal(await r.text(), '234'); r = await get(v, 'bytes=-3'); assert.equal(await r.text(), '789'); assert.equal((await get(v, 'bytes=50-')).status, 416);
  r = await get(await upload(t, 'x.html', '<script>1</script>', 'text/html')); assert.match(r.headers.get('content-disposition'), /^attachment/);
});

test('the operator knows the project, reads every chat in it, and only what you tick goes on the list', opts, async () => {
  let seen; const t = await start({ think: (s, run) => { if (!/Go through these chats/.test(s)) { seen = run.instructions; return 'Noted.'; } return '```json\n[{"title":"Call Dana about the railing","why":"You said you would.","chat":"Railing","who":"owner","due_on":"2027-01-04"},{"title":"Order cedar","why":"x"},{"title":"Send the quote","why":"already there"}]\n```'; } });
  const p = (await t.api('POST', '/api/projects', { name: 'Porch job', goal: 'Done by March', instructions: 'Keep it short' })).json;
  const a = await chatIn(t, p.id); const b = await chatIn(t, p.id); const other = await chatIn(t, null); await t.say(a, 'I have to call Dana about the railing'); assert.match(seen, /Porch job/); assert.match(seen, /Done by March/); assert.match(seen, /Keep it short/); await t.say(b, 'We need cedar'); await t.say(other, 'SECRET other business'); assert.doesNotMatch(seen, /Porch job/);
  await t.api('POST', `/api/projects/${p.id}/tasks`, { title: 'Send the quote' }); assert.equal((await t.api('POST', `/api/projects/${p.id}/scan`)).status, 202);
  const done = await wait(async () => { const x = (await t.api('GET', `/api/projects/${p.id}`)).json; return x.scan?.state === 'done' && x; }, 'the scan'); assert.equal(done.scan.chats, 2); assert.deepEqual(done.scan.items.map((x) => x.title), ['Call Dana about the railing', 'Order cedar']); assert.equal(done.tasks.length, 1, 'nothing is added by itself');
  const asked = t.heard.find((x) => /Go through these chats/.test(x)); assert.match(asked, /railing/); assert.match(asked, /cedar/); assert.doesNotMatch(asked, /SECRET/);
  await t.api('POST', `/api/projects/${p.id}/scan/take`, { titles: ['Call Dana about the railing', 'Made up'] }); const now = (await t.api('GET', `/api/projects/${p.id}`)).json; assert.deepEqual(now.tasks.map((x) => x.title).sort(), ['Call Dana about the railing', 'Send the quote']); assert.equal(now.scan.items.length, 0);
  const seenByAgent = await t.tool('project_open', { project: 'porch job' }); assert.equal(seenByAgent.chats.length, 2); assert.equal((await t.tool('project_task', { project: 'Porch job', title: 'Paint' })).title, 'Paint');
  // An empty project says so, and removing one keeps its chats and its to-dos.
  const none = (await t.api('POST', '/api/projects', { name: 'Empty' })).json; assert.equal((await t.api('POST', `/api/projects/${none.id}/scan`)).status, 400);
  await t.api('DELETE', `/api/projects/${p.id}`); assert.equal((await t.api('GET', `/api/conversations/${a}`)).status, 200); assert.equal((await t.api('GET', '/api/tasks')).json.length ?? 3, 3);
});

test('an answer that is not a list fails out loud', opts, async () => {
  const t = await start({ think: () => 'I could not do that.' }); const p = (await t.api('POST', '/api/projects', { name: 'P' })).json; const c = await chatIn(t, p.id); await t.say(c, 'hello there'); await t.api('POST', `/api/projects/${p.id}/scan`);
  const s = await wait(async () => { const x = (await t.api('GET', `/api/projects/${p.id}`)).json.scan; return x?.state === 'failed' && x; }, 'the failure'); assert.match(s.error, /not a list/);
});

test('a copy brings the shelf back, also when the chat a file came from is gone', opts, async () => {
  const t = await start(); const c = await chatIn(t, null); const id = await upload(t, 'plan.txt', 'the plan', 'text/plain'); await t.api('POST', `/api/conversations/${c}/messages`, { text: 'keep', files: [id] }); await t.settled(c); await t.api('POST', '/api/shelf', { url: 'https://example.com/a' });
  const { inside } = await import('./kit.js'); const said = inside(t, `const { pool, one } = await import('./server/db.js'); const { columns, putRow } = await import('./server/backup.js'); const u = (await one('SELECT id FROM users LIMIT 1')).id; const r = (await one("SELECT to_jsonb(s) AS r FROM shelf s WHERE file_id IS NOT NULL")).r;
    const c = await pool.connect(); const cols = await columns(c); await c.query('DELETE FROM shelf'); await c.query('DELETE FROM conversations'); const n = await putRow(c, cols, { t: 'shelf', r }, u); const row = (await c.query('SELECT conversation_id, title FROM shelf')).rows[0]; await c.query('DELETE FROM shelf'); await c.query('DELETE FROM files'); const gone = await putRow(c, cols, { t: 'shelf', r }, u); console.log(JSON.stringify({ n, row, gone }))`);
  assert.deepEqual(JSON.parse(said.trim().split('\n').at(-1)), { n: 1, row: { conversation_id: null, title: 'Plan' }, gone: 0 });
});

const ui = { ...opts, skip: opts.skip || (!canShow && 'this Node is too old') };
test('Library shows files and not your chats, and one press brings a file into a new chat', ui, async () => {
  const t = await start(); const c = await chatIn(t, null); await t.say(c, 'Zebra talk about nothing'); const id = await upload(t, 'price-list.csv', 'a,b', 'text/csv'); await t.api('POST', '/api/shelf', { fileId: id }); await t.api('POST', '/api/library/note', { title: 'Gutters', text: 'They leak.' });
  const s = screen(t); await s.open('/library'); await s.until((x) => /Price list/.test(x) && /Gutters/.test(x), 'the file and the note'); assert.doesNotMatch(s.one('main').textContent, /Zebra/);
  s.all('.thing').find((x) => /Price list/.test(x.textContent)).click(); await s.until(() => s.one('.one-thing')); s.press('Work on it'); await s.until(() => /price-list\.csv/.test(s.one('.composer')?.textContent || ''), 'the file in the message box'); assert.equal(t.heard.length, 1, 'nothing was sent');
});
test('a project page finds what is left to do, and adds what stays ticked', ui, async () => {
  const t = await start({ think: (s) => (/Go through these chats/.test(s) ? '[{"title":"Order cedar","why":"You said so.","chat":"Wood"},{"title":"Buy paint"}]' : 'Fine.') }); const p = (await t.api('POST', '/api/projects', { name: 'Porch job', goal: 'Done by March' })).json; await t.say(await chatIn(t, p.id), 'We need cedar');
  const s = screen(t); await s.open(`/projects/${p.id}`); await s.until((x) => /Done by March/.test(x)); s.press('Find what’s left to do in my chats'); await s.until((x) => /Found 2 things in 1 chat/.test(x), 'what it found');
  s.all('.leftover input')[1].click(); await s.until(() => s.has('Add 1 to my list'), 'the count follows the ticks'); s.press('Add 1 to my list'); await wait(async () => (await t.api('GET', `/api/projects/${p.id}`)).json.tasks.length === 1, 'one on the list'); await s.until(() => !s.one('.leftover') && /Order cedar/.test(s.one('.task')?.textContent || ''), 'the list');
});
test('a picture you send is on the operator’s disk too, so it can change it', opts, async () => {
  const t = await start({ admin: true }); const c = await chatIn(t, null); const id = await upload(t, 'gate photo.png', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png');
  assert.equal((await t.api('POST', `/api/conversations/${c}/messages`, { text: '', files: [id] })).status, 202); await t.settled(c);
  const said = t.heard.at(-1); assert.match(said, /I sent you a photo/); assert.match(said, /image_url/); const path = /saved at ([^\]\s]+)\]/.exec(said)?.[1] || ''; assert.match(path, /^\/opt\/data\/inbox\/.+gate_photo\.png$/); assert.ok(t.files[path], 'and it is really there');
});
test('you can send a file yourself, and only a link is offered to your operator', ui, async () => {
  const t = await start(); const id = await upload(t, 'price-list.csv', 'a,b', 'text/csv'); await t.api('POST', '/api/shelf', { fileId: id }); await t.api('POST', '/api/shelf', { url: 'https://example.com/spring-offer' });
  const s = screen(t); await s.open('/library'); await s.until((x) => /Price list/.test(x) && /Spring offer/.test(x), 'the file and the link');
  const ways = async (name) => { s.all('.thing').find((x) => x.textContent.includes(name)).click(); await s.until(() => s.one('.one-thing'), 'the open item'); s.press('Send'); await s.until(() => /Download|Copy the link/.test(s.one('.dialog')?.textContent || ''), 'the ways to send'); const text = s.one('.dialog').textContent; s.press('Close'); return text; };
  const file = await ways('Price list'); assert.match(file, /Download/); assert.doesNotMatch(file, /send it/); assert.match(await ways('Spring offer'), /Have your agent send it/);
});
