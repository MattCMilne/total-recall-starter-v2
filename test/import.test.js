// Bringing your history in. The rule: a chat is saved, or you hear which one is not. Never silence.
// This runs the import page's own code against the real app, the way your browser does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { startApp, opts as needs, DB, inside } from './kit.js';

const { registerHooks } = nodeModule; // newer than some Node 22
const opts = registerHooks ? needs : { skip: 'this one needs Node 22.15 or newer' };

// The page asks the app for its zip reader. Here it comes straight from the package.
registerHooks?.({ resolve: (what, context, next) => next(what === '/vendor/zip/index.js' ? '@zip.js/zip.js' : what, context) });
globalThis.document ||= { addEventListener() {}, querySelector: () => null, getElementById: () => null, documentElement: { dataset: {} } }; globalThis.addEventListener ||= () => {}; globalThis.location ||= { pathname: '/', search: '' };
const { bringIn } = registerHooks ? await import('../public/import/bring.js') : {};
const { nameOf, notHere, dropped } = await import('../public/import/parts.js');
const outside = globalThis.fetch;

let t; before(async () => { if (DB) { t = await startApp(); await t.api.login(); globalThis.fetch = (path, o = {}) => outside(String(path).startsWith('/') ? t.base + path : path, String(path).startsWith('/') ? { ...o, headers: { ...o.headers, origin: t.base, cookie: t.api.cookie() } } : o); } });
after(() => { globalThis.fetch = outside; return t?.stop(); });

const gpt = (id, text, content = { content_type: 'text', parts: [text] }, role = 'user') => ({ id, title: `Chat ${id}`, create_time: 1735689600, current_node: 'b', mapping: { a: { id: 'a', parent: null, message: { author: { role }, content, create_time: 1735689600 } }, b: { id: 'b', parent: 'a', message: { author: { role: role === 'user' ? 'assistant' : role }, content, create_time: 1735689610 } } } });
const file = (name, data) => new File([typeof data === 'string' ? data : JSON.stringify(data)], name);
const drop = (...files) => bringIn(files, () => {});
const clean = async () => { await t.sql('DELETE FROM imports'); await t.sql('DELETE FROM sources'); };
const count = async () => (await t.audit('history')).of('balance');

test('ten chats, nine in a form this app doesn’t know: it says nine, and the audit stays red until they are in', opts, async () => {
  await clean(); const strange = (i) => gpt(`c${i}`, '', { content_type: 'rich_v9', nodes: [{ t: 'p', c: 'Dana wants the quote' }] });
  const r = await drop(file('conversations.json', [gpt('c0', 'How long do cedar decks last?'), ...Array.from({ length: 9 }, (_, i) => strange(i + 1))]));
  const red = await count(); assert.equal(red.state, 'bad', red.seen); assert.match(red.seen, /^9 chats in your files are not in your library/);
  assert.equal(r.chats, 10, 'it saw all ten'); assert.equal(r.added, 1); assert.equal(r.odd, 9); assert.match(r.problems.join(' '), /rich_v9/, 'and it says what it did not understand');
  assert.equal((await t.api('GET', '/api/library')).json.imports.find((x) => x.odd)?.odd, 9, '“What you brought in” says it too');
  // The app learned the new form, and the same nine come in. Only now it is green.
  await drop(file('conversations.json', Array.from({ length: 10 }, (_, i) => gpt(`c${i}`, `Question ${i} about the cedar deck`))));
  const green = await count(); assert.equal(green.state, 'ok', green.seen);
});

test('a new form with readable words in it comes in, and you are asked to look at one', opts, async () => {
  await clean(); const r = await drop(file('conversations.json', [gpt('w0', 'Hello there, how are the decks?'), gpt('w1', '', { content_type: 'rich_v9', blocks: [{ type: 'p', text: 'Dana said yes to fourteen thousand two hundred' }] })]));
  assert.equal(r.added, 2); assert.equal(r.guessed, 1);
  assert.ok((await t.api('GET', '/api/library/search?q=fourteen%20thousand%20two%20hundred')).json.results.some((x) => x.title === 'Chat w1'));
  const a = await count(); assert.equal(a.state, 'warn', a.seen); assert.match(a.seen, /New to this app: “rich_v9”\. Open “Chat w1” in Library/);
});

test('two strange chats among hundreds are named, and don’t lock you out of the step', opts, async () => {
  await clean(); const many = Array.from({ length: 300 }, (_, i) => gpt(`m${i}`, `Question ${i} about the deck by the lake`)); const strange = (id) => gpt(id, '', { content_type: 'rich_v9', nodes: [] });
  const r = await drop(file('conversations.json', [...many, strange('s1'), strange('s2')])); assert.equal(r.odd, 2);
  const a = await count(); assert.equal(a.state, 'warn', a.seen); assert.match(a.seen, /^302 in your files, 300 saved\. Not in there: “Chat s1”, “Chat s2”/);
  // A newer, whole export without them settles it.
  await drop(file('conversations.json', [...many, gpt('m300', 'One more about the deck'), gpt('m301', 'And the last one')])); const b = await count(); assert.equal(b.state, 'ok', b.seen);
});

test('chats that go missing after the audit take the check mark away again', opts, async () => {
  await clean(); await drop(file('conversations.json', Array.from({ length: 6 }, (_, i) => gpt(`t${i}`, `Something about job number ${i}, the one with the cedar.`))));
  const step = async () => (await t.api('GET', '/api/setup?fresh=1')).json.steps.find((x) => x.key === 'history'); await t.audit('history'); assert.equal((await step()).works, true);
  await drop(file('conversations.json', Array.from({ length: 4 }, (_, i) => gpt(`u${i}`, '', { content_type: 'rich_v9', nodes: [] })))); const now = await step(); assert.equal(now.works, false); assert.equal(now.done, false); assert.match(now.now, /not everything in your files came in/);
});

test('one damaged file next to a good one is not “none lost”', opts, async () => {
  await clean(); const good = Array.from({ length: 6 }, (_, i) => gpt(`d${i}`, `Something about job number ${i}, the one with the cedar.`)); const text = JSON.stringify(good);
  for (const [what, second] of [['not readable at all', '{"nope'], ['stops in the middle', text.slice(0, Math.round(text.length * 0.6))], ['holds no list', '{"a":1}'], ['holds another list first', JSON.stringify({ meta: { tags: ['a', 'b'] }, conversations: good })]]) {
    await clean(); const r = await drop(file('conversations-000.json', good.slice(0, 2)), file('conversations-001.json', second));
    const a = await count(); assert.equal(a.state, 'bad', `${what}: ${a.seen}`); assert.match(a.seen, /could not be read to the end/);
    assert.equal(r.broken, 1, what); assert.match(r.problems.join(' '), /conversations-001\.json/, what);
  }
  await drop(file('conversations-001.json', good.slice(2)));
  const a = await count(); assert.equal(a.state, 'ok', `a whole download puts it right: ${a.seen}`);
});

test('somebody who never chatted has an empty list, and that is not damage', opts, async () => {
  await clean(); const r = await drop(file('conversations.json', '[]'), file('note.txt', 'The gate code changes every first of the month, ask Dana for the new one.')); assert.equal(r.broken, 0); assert.equal((await count()).state, 'ok');
});

test('a chat with nothing in it is counted as empty, not as lost', opts, async () => {
  await clean(); const r = await drop(file('conversations.json', [gpt('e0', 'A real question about the pergola roof'), { id: 'e1', title: 'New chat', mapping: { a: { id: 'a', parent: null, message: null } } }, { id: 'e2', title: 'x', mapping: {} }]));
  assert.deepEqual([r.chats, r.added, r.empty, r.odd], [3, 1, 2, 0]); const a = await count(); assert.equal(a.state, 'ok', a.seen); assert.match(a.seen, /2 had nothing in them/);
});

test('Claude exports get the same count', opts, async () => {
  await clean(); const said = (uuid, content, text = '') => ({ uuid, name: `Claude ${uuid}`, created_at: '2025-01-01T00:00:00Z', chat_messages: [{ uuid: `${uuid}-m`, sender: 'human', text, content, created_at: '2025-01-01T00:00:00Z' }] });
  const r = await drop(file('conversations.json', [said('u1', [{ type: 'text', text: 'What did we charge Dana for the pergola?' }]), said('u2', []), said('u3', [{ type: 'canvas', data: { x: 1 } }])]));
  assert.deepEqual([r.chats, r.added, r.empty, r.odd], [3, 1, 1, 1]); assert.equal((await count()).state, 'bad');
});

test('files and pictures inside a newer Claude export are read, not called something new', opts, async () => {
  await clean(); const said = (uuid, content) => ({ uuid, name: `Claude ${uuid}`, created_at: '2025-01-01T00:00:00Z', chat_messages: [{ uuid: `${uuid}-m`, sender: 'human', text: '', content, created_at: '2025-01-01T00:00:00Z' }] }); const talk = { type: 'text', text: 'What does this one say about the pergola?' };
  const r = await drop(file('conversations.json', [said('d1', [talk, { type: 'document', title: 'Permit.pdf', source: { type: 'text', media_type: 'text/plain', data: 'Setback is ten feet from the back fence' } }]), said('d2', [talk, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' }, title: 'Plan.pdf' }]), said('d3', [talk, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0=' }, file_name: 'fence.png' }]), said('d4', [{ type: 'image', source: { type: 'file', file_uuid: 'x' } }, talk])]));
  assert.deepEqual([r.chats, r.added, r.odd, r.guessed || 0], [4, 4, 0, 0], r.problems.join(' ')); assert.equal(r.problems.length, 0); assert.equal((await count()).state, 'ok');
  const bodies = (await t.sql('SELECT body FROM sources ORDER BY external_id')).map((x) => x.body); assert.match(bodies[0], /\[file Permit\.pdf\]\nSetback is ten feet/); assert.match(bodies[1], /\[sent: Plan\.pdf\]/); assert.match(bodies[2], /\[sent: fence\.png\]/); assert.ok(!bodies.join().includes('JVBERi0'), 'and no raw file ends up between your words');
  // One with nothing to go by is still named.
  await clean(); const odd = await drop(file('conversations.json', [said('d5', [talk, { type: 'document', payload: { q: 1 } }])])); assert.match(odd.problems.join(' ') + JSON.stringify(odd), /“document” without its words/);
});

test('the zip exactly as ChatGPT gives it: every list in it is read or named', { skip: opts.skip || (!registerHooks && 'needs Node 22.15') }, async () => {
  await clean(); const { ZipWriter, BlobWriter, TextReader } = await import('@zip.js/zip.js'); const zip = new ZipWriter(new BlobWriter('application/zip'));
  const many = (from, n) => JSON.stringify(Array.from({ length: n }, (_, i) => gpt(`z${from + i}`, `Zip question ${from + i} about the railing and the stairs`)));
  await zip.add('conversations-000.json', new TextReader(many(0, 3))); await zip.add('conversations-001.json', new TextReader(many(3, 3))); await zip.add('group_chats.json', new TextReader(many(6, 2))); await zip.add('user.json', new TextReader('{"id":"u"}')); await zip.add('chat.html', new TextReader('<html></html>'));
  const whole = await zip.close(); const r = await drop(new File([whole], 'export.zip')); assert.equal(r.chats, 8, 'also the list with a name it never saw'); assert.equal(r.added, 8); assert.equal((await count()).state, 'ok');
  await clean(); const bytes = await whole.arrayBuffer(); const half = await drop(new File([bytes.slice(0, bytes.byteLength / 2)], 'export.zip')); assert.equal(half.broken, 1); assert.match(half.problems.join(' '), /not a complete zip/); assert.equal((await count()).state, 'bad');
});

test('dropping the same file twice adds nothing, and keys stay out', opts, async () => {
  await clean(); const f = () => file('conversations.json', [gpt('k1', `Dana's cedar pergola is $14,200. My key is ghp_${'x9Y8z7'.repeat(6)}`)]);
  assert.equal((await drop(f())).added, 1); const again = await drop(f()); assert.equal(again.added, 0); assert.equal(again.skipped, 1);
  const [found] = (await t.api('GET', '/api/library/search?q=cedar%20pergola')).json.results; assert.ok(!JSON.stringify((await t.api('GET', `/api/library/${found.id}`)).json).includes('ghp_x9Y8'));
});

// ---------- big exports come in parts ----------
const cla = (uuid, content = [{ type: 'text', text: `What did we charge for job ${uuid}?` }]) => ({ uuid, name: `Claude ${uuid}`, created_at: '2025-01-01T00:00:00Z', chat_messages: [{ uuid: `${uuid}-m`, sender: 'human', text: '', content, created_at: '2025-01-01T00:00:00Z' }] });
const some = (n, make) => JSON.stringify(Array.from({ length: n }, (_, i) => make(i)));
const zipped = async (name, inside, share = 1) => { const { ZipWriter, BlobWriter, TextReader } = await import('@zip.js/zip.js'); const z = new ZipWriter(new BlobWriter('application/zip')); for (const [n, text] of Object.entries(inside)) await z.add(n, new TextReader(text)); const b = await (await z.close()).arrayBuffer(); return new File([b.slice(0, b.byteLength * share)], name); };
/** Part `nr` of a Claude export, with `n` chats in it. `share` below 1 is a download that stopped. */
const part = (nr, n = 4, share = 1) => zipped(`conversations-00${nr}.zip`, { 'conversations.json': some(n, (i) => cla(`p${nr}-${i}`)) }, share);
const gptZip = (name, n, share = 1) => zipped(name, { 'user.json': '{"id":"u"}', 'conversations-000.json': some(n, (i) => gpt(`h${i}`, `Zip question ${i} about the railing`)), 'chat.html': '<html></html>', 'export_manifest.json': JSON.stringify({ export_files: [{ path: 'conversations-000.json', size_bytes: 9 }] }) }, share);
const older = (days) => t.sql(`UPDATE imports SET created_at = created_at - interval '${days} days'`);
const zips = { skip: opts.skip || (!registerHooks && 'needs Node 22.15') };

test('one part of three is not here: it says which one, and the audit stays red until it is', zips, async () => {
  await clean(); const r = await drop(await part(0), await part(2)); assert.deepEqual(r.absent, ['conversations-001']); const red = await count(); assert.equal(red.state, 'bad', red.seen); assert.match(red.seen, /one is not here yet: “conversations-001”/);
  assert.deepEqual((await t.api('GET', '/api/library')).json.imports[0].absent, ['conversations-001'], '“What you brought in” says it too');
  const last = await drop(await part(1)); assert.deepEqual(last.absent, []); assert.equal(last.guessed, 0, 'part 0 came in before, so nobody asks for it'); const green = await count(); assert.equal(green.state, 'ok', green.seen);
});
test('the list that comes with the export names a part that is not here', zips, async () => {
  await clean(); const list = file('manifest.json', { files: ['conversations-000.zip', 'conversations-001.zip', 'projects-000.zip'] }); await drop(await part(0), list); const red = await count(); assert.equal(red.state, 'bad', red.seen); assert.match(red.seen, /“conversations-001”/);
  await clean(); await drop(await part(0), await part(1), list); assert.equal((await count()).state, 'ok', 'and nothing when they are all here');
});
test('parts dropped one by one are fine, and a part without its first is asked about', zips, async () => {
  await clean(); for (const nr of [0, 1, 2]) await drop(await part(nr)); const a = await count(); assert.equal(a.state, 'ok', a.seen);
  await clean(); await drop(await part(1)); const b = await count(); assert.equal(b.state, 'warn', b.seen); assert.match(b.seen, /The first part, “conversations-000”, was not in there/);
});
test('a torn part is not settled by the next part, only by itself', zips, async () => {
  await clean(); await drop(await part(1, 4, 0.5)); await drop(await part(0)); await drop(await part(2, 9)); const red = await count(); assert.equal(red.state, 'bad', red.seen); assert.match(red.seen, /^1 file could not be read to the end/);
  await drop(new File([await (await part(1)).arrayBuffer()], 'conversations-001 (1).zip')); const green = await count(); assert.equal(green.state, 'ok', green.seen);
});
test('chats that were not understood in one part are not settled by another part', zips, async () => {
  await clean(); await drop(await zipped('conversations-000.zip', { 'conversations.json': some(9, (i) => cla(`s${i}`, [{ type: 'canvas', data: {} }])) })); await drop(await part(1, 20)); const a = await count(); assert.equal(a.state, 'bad', a.seen); assert.match(a.seen, /^9 chats in your files are not in your library/);
});
test('half a ChatGPT zip is not settled by a whole Claude one', zips, async () => {
  await clean(); const half = await drop(await gptZip('a1b2c3-2026-12-24.zip', 30, 0.6)); assert.equal(half.broken, 1); await drop(await part(0, 40)); const red = await count(); assert.equal(red.state, 'bad', red.seen);
  await drop(await gptZip('d4e5f6-2026-12-25.zip', 30)); const green = await count(); assert.equal(green.state, 'ok', green.seen);
});
test('all the parts packed into one zip again', zips, async () => {
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js'); const z = new ZipWriter(new BlobWriter('application/zip')); for (const nr of [0, 2]) await z.add(`my export/conversations-00${nr}.zip`, new BlobReader(await part(nr)));
  await clean(); const r = await drop(new File([await z.close()], 'my export.zip')); assert.deepEqual([r.chats, r.added, r.absent], [8, 8, ['conversations-001']]);
});
test('what won’t open is not settled by the good file next to it, and a list left alone is named', zips, async () => {
  await clean(); const torn = await zipped('stuff.zip', { 'readme.txt': 'nothing here says whose this is' }, 0.5); await drop(torn, await gptZip('a1b2c3.zip', 30)); const red = await count(); assert.equal(red.state, 'bad', red.seen); assert.match(red.seen, /“stuff\.zip” is not a complete zip/);
  await drop(await gptZip('d4e5f6.zip', 30)); assert.equal((await count()).state, 'ok', 'a later, whole one does');
  await clean(); await drop(await zipped('g7h8.zip', { 'conversations-000.json': some(3, (i) => gpt(`h${i}`, `Zip question ${i} about the railing`)), 'threads.json': '[{"messages":[{"say":"hello"}]}]' })); const a = await count(); assert.equal(a.state, 'warn', a.seen); assert.match(a.seen, /“threads\.json” was left alone/);
});
test('next month the parts have the same names, and the old ones don’t count for the new', zips, async () => {
  await clean(); await drop(await part(0), await part(1), await part(2)); await older(40); await drop(await part(0, 9), await part(2, 9)); const red = await count(); assert.equal(red.state, 'bad', red.seen); assert.match(red.seen, /“conversations-001”/);
  // Two days later a whole new export, in one part now. That settles all of it.
  await older(2); await drop(await part(0, 60)); const green = await count(); assert.equal(green.state, 'ok', green.seen);
});
test('a tab that closed halfway, and the same file again: that settles it', zips, async () => {
  await clean(); const { json } = await t.api('POST', '/api/import/start', { kind: 'claude', label: 'conversations-000.zip' }); await t.api('POST', '/api/import/batch', { importId: json.id, items: [{ externalId: 'p0-0', title: 'x', body: 'Me: What did we charge for job p0-0?' }] });
  assert.match((await count()).seen, /stopped halfway/); await drop(await part(0)); const a = await count(); assert.equal(a.state, 'ok', a.seen);
  const [now, before] = (await t.api('GET', '/api/library')).json.imports; assert.equal(now.replaced, false); assert.equal(before.replaced, true, 'and the Library page says a newer file took its place');
});
test('Safari opens the zip by itself: the folder is as good as the zip', zips, async () => {
  const entry = (f) => ({ isFile: true, name: f.name, file: (ok) => ok(f) }); const folder = (name, ...inside) => ({ isDirectory: true, name, createReader: () => { let left = [...inside]; return { readEntries: (ok) => { const now = left.slice(0, 2); left = left.slice(2); ok(now); } }; } }); // a browser hands them out in small groups
  const hold = (...entries) => ({ files: [], items: entries.map((e) => ({ webkitGetAsEntry: () => e })) });
  await clean(); const got = await dropped(hold(folder('a1b2c3-2026-12-24', entry(file('conversations-000.json', some(3, (i) => gpt(`f${i}`, `Folder question ${i} about the railing`)))), entry(file('chat.html', '<html>everything again</html>')), entry(file('user.json', '{}')), folder('dalle-generations', entry(file('x.webp', 'x'))))));
  assert.equal(got.length, 4); const r = await bringIn(got, () => {}); assert.deepEqual([r.chats, r.added, r.docs], [3, 3, 0], 'the page that comes with it is not a document of yours'); assert.equal((await count()).state, 'ok');
  await drop(...await dropped(hold(folder('My papers', entry(file('price-list.txt', 'Cedar decking is 14 dollars a foot, railing is 60 a foot.')))))); assert.equal((await t.api('GET', '/api/library/search?q=cedar%20decking')).json.results[0]?.title, 'price-list', 'a folder with papers in it comes in as papers');
});
test('one project or one memory in a file of its own, and what Claude remembers as small files', opts, async () => {
  await clean(); const r = await drop(file('a1.json', { uuid: 'a1', name: 'Dana’s job', prompt_template: 'Always quote cedar first, then composite.', docs: [{ uuid: 'd1', filename: 'prices.md', content: 'Cedar is 14 dollars a foot this year.' }] }),
    file('memories.json', [{ account_uuid: 'me', memory_files: [{ path: '/profile.md', updated_at: '2026-12-01T00:00:00Z', content: 'Runs a deck company in Ocala with a crew of four.' }, { path: '/people/dana.md', content: 'Dana wants the railing in black, not white.' }] }]), file('conversations.json', [cla('one')]));
  assert.equal(r.added, 4); const find = async (q) => (await t.api('GET', `/api/library/search?q=${encodeURIComponent(q)}`)).json.results.map((x) => x.title); assert.ok((await find('railing in black')).includes('What Claude remembered about me')); assert.ok((await find('quote cedar first')).includes('Project: Dana’s job'));
  await clean(); const odd = await drop(file('memories.json', [{ account_uuid: 'me', packed: 'x'.repeat(400) }]), file('conversations.json', [cla('one')])); assert.equal(odd.guessed, 1); const a = await count(); assert.equal(a.state, 'warn', a.seen); assert.match(a.seen, /“memories\.json” was left alone/);
});
test('what can’t come in is named between quotes, so the report for help knows what to leave out', opts, async () => {
  await clean(); assert.deepEqual((await drop(file('Moms estate.txt', '   '))).problems, ['“Moms estate.txt”: There was no text in that file.']);
  const [{ id }] = await t.sql('SELECT id FROM users'); assert.equal(inside(t, `const { saveSources } = await import('./server/library/store.js'); console.log((await saveSources('${id}', [{ kind: 'No such kind', title: 'Fitzgerald', body: 'x' }])).problems[0])`).trim(), '“Fitzgerald”: unknown kind');
});
test('names of parts: what a computer adds to them, and what is not a part at all', () => {
  for (const [name, is] of [['conversations-001.zip', 'conversations-001'], ['Conversations-001 (1).zip', 'conversations-001'], ['conversations-001-2.zip', 'conversations-001'], ['conversations-001 copy.json', 'conversations-001'], ['data-2026-11-03-batch-0002.zip', 'data-2026-11-03-batch-0002'], ['report (2).zip', 'report.zip'], ['conversations.json', 'conversations.json']]) assert.equal(nameOf(name), is, name);
  assert.deepEqual(notHere(['conversations-000', 'conversations-003']), { absent: ['conversations-001', 'conversations-002'], first: '' });
  assert.deepEqual(notHere(['conversations-0', 'conversations-2']), { absent: ['conversations-1'], first: '' }, 'also without the zeros');
  assert.deepEqual(notHere(['conversations-2', 'conversations 2.json', 'conversations.json', 'conversations-2026.json'].map(nameOf)), { absent: [], first: '' }, 'a second download is not part two');
  assert.deepEqual(notHere(['conversations-000'], ['data-batch-0001']), { absent: [], first: '' }, 'a list about other files says nothing about these');
});
