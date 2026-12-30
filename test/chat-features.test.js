import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, opts, sleep } from './kit.js';
import { screen, canShow } from './screen.js';
import { narration } from '../server/steps.js';

let t;
const ui = { skip: opts.skip || !canShow };
before(async () => { if (!opts.skip) { t = await startApp(); await t.api.login(); } });
after(async () => { await t?.stop(); });
const create = async () => (await t.api('POST', '/api/conversations', {})).json.id;
const read = async (path) => (await t.api('GET', path)).json;
const chat = (id) => read('/api/conversations/' + id);
const change = (id, body) => t.api('PATCH', '/api/conversations/' + id, body);
const settings = (body) => t.api('PUT', '/api/settings', body);
async function eventually(fn) {
  for (let i = 0; i < 100; i++) { if (await fn()) return; await sleep(60); }
  assert.fail('The expected change did not arrive');
}

test('steps survive a restart during work, without replay or private tool data', opts, async () => {
  const id = await create();
  let release;
  const pause = new Promise((done) => { release = done; });
  let resumed;
  t.events = async function* (out, last) {
    resumed = last;
    yield { event: 'message.delta', delta: 'Let me check ' };
    yield { event: 'message.delta', delta: 'your notes first.' };
    yield { event: 'tool.started', tool: 'memory', args: { q: 'hidden-args' } };
    await pause;
    yield { event: 'tool.completed', result: 'hidden-result' };
    yield { event: 'message.delta', delta: 'The lease is not in there. Trying the shared folder with password: hunter2pass next.' };
    yield { event: 'tool.started', tool: 'terminal', command: 'cat hidden-command' };
    yield { event: 'message.delta', delta: 'Finished.' };
    yield { event: 'run.completed', output: 'Finished.' };
  };
  try {
    await t.api('POST', '/api/conversations/' + id + '/messages', { text: 'Find my notes' });
    await eventually(async () => (await chat(id)).messages.at(-1).steps?.length === 2);
    const row = (await chat(id)).messages.at(-1);
    assert.deepEqual(row.steps, ['Let me check your notes first.', 'Checking its notes']);
    assert.equal(row.content, '');
    const now = (await read('/api/activity'))[0];
    assert.equal(now.progress, 'Checking its notes');
    assert.equal(now.said, 'Let me check your notes first.', 'the strip shows its own words, not the name of a tool');
    await t.kill(); await t.start(); await eventually(() => resumed === '3');
    release();
    const final = await t.settled(id);
    assert.equal(final.content, 'Finished.');
    assert.equal(final.steps.length, 4);
    assert.equal(final.steps.at(-1), 'Running a command');
    assert.match(final.steps[2], /^The lease is not in there\. Trying the shared folder/, 'its own words, not a stock phrase');
    assert.doesNotMatch(JSON.stringify(final), /hidden-|hunter2/);
    await t.kill(); await t.start();
    assert.deepEqual((await chat(id)).messages.at(-1).steps, final.steps);
  } finally { release(); delete t.events; }
});

test('a step is short, in its own words, and holds no code or key', () => {
  assert.deepEqual(narration('  '), []);
  assert.deepEqual(narration('**Two** drafts so far. [See it](https://x.test/a)'), ['Two drafts so far. See it']);
  assert.doesNotMatch(narration('Running this:\n```\nrm -rf build\n```').join(' '), /rm -rf/);
  assert.doesNotMatch(narration('Using sk-ant-abcdefghijklmnopqrstuvwx now').join(' '), /abcdefghijkl/);
  const long = narration('First I read the whole lease from May, page by page. ' + 'Then more words follow here. '.repeat(20))[0];
  assert.ok(long.length <= 181 && /[.…]$/.test(long), long);
});

test('words show up while they are being written, and turn into a step when a tool follows', ui, async () => {
  const id = await create(); const s = screen(t); await s.open('/chat/' + id);
  try {
    const m = { role: 'assistant', created_at: new Date().toISOString(), content: '', id: 'typing', status: 'running' };
    s.hear({ type: 'message', chat: id, message: m });
    s.hear({ type: 'delta', chat: id, id: m.id, delta: 'Looking at May.', length: 15 });
    await s.until(() => s.one('.msg.them .md')?.textContent.includes('Looking at May.'));
    s.hear({ type: 'status', chat: id, id: m.id, status: 'running', progress: 'Reading files', steps: ['Looking at May.', 'Reading files', 'Reading files'] });
    assert.equal(s.one('.msg.them .md').textContent.trim(), '', 'the words moved into the list');
    assert.deepEqual(s.all('ol.work-list li').map((x) => x.textContent), ['Looking at May.', 'Reading files'], 'the same step twice in a row is one line');
    s.hear({ type: 'message', chat: id, message: { ...m, status: 'done', content: 'It is due Friday.', steps: ['Looking at May.', 'Reading files'], finished_at: new Date().toISOString() } });
    assert.match(s.one('.msg.them .md').textContent, /It is due Friday/); assert.equal(s.one('.work').open, false);
  } finally { s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('a locked phone catches up with the folded steps and can revisit activity', ui, async () => {
  const id = await create();
  await change(id, { title: 'Find my notes' });
  t.events = () => [
    { event: 'message.delta', delta: 'Let me check your notes first.' },
    { event: 'tool.started', tool: 'memory' },
    { event: 'tool.started', tool: 'library_search' },
    { event: 'tool.started', tool: 'read_file' },
    { event: 'run.completed', output: 'Ready.' },
  ];
  try { await t.say(id, 'What did I write?'); } finally { delete t.events; }
  const s = screen(t, { phone: true });
  await s.open('/chat/' + id);
  try {
    await s.until(() => s.one('.work summary'));
    assert.equal(s.one('.work').open, false);
    assert.match(s.one('.work summary').textContent, /Worked for .*4 steps/);
    assert.equal(s.all('.work-list li').length, 4);
    await s.until(() => s.one('.latest button'));
    assert.equal(s.one('.latest').hidden, true, 'not in the chat it is about');
    s.press('Settings'); await s.until(() => s.one('.menu-settings'));
    assert.equal(s.one('.latest').hidden, false, 'but everywhere else');
    s.one('.latest button').click();
    assert.equal(s.one('.dialog a').href, '/chat/' + id);
    assert.match(s.one('.dialog').textContent, /Answered.*Find my notes/);
    s.press('Close'); s.all('.latest button')[1].click();
    assert.equal(s.one('.latest').hidden, true);
    assert.equal(localStorage.getItem('activity-folded'), 'yes');
    s.one('.side-chats a').click(); await s.until(() => s.one('.log')?.textContent.includes('Ready.'));
    document.hidden = true;
    await t.say(id, 'While locked');
    assert.doesNotMatch(s.one('.log').textContent, /While locked/);
    document.hidden = false;
    for (const fn of document.heard.visibilitychange) fn();
    await s.until(() => s.one('.log').textContent.includes('While locked'));
    await eventually(async () => !(await chat(id)).conversation.unread_message_id);
  } finally { s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('naming is bounded, handles a stale title and never wins a race with an owner', opts, async () => {
  const id = await create();
  const session = (await t.sql('SELECT hermes_session_id FROM conversations WHERE id=$1', [id]))[0].hermes_session_id;
  let calls = 0;
  t.sessionTitle = (path) => { if (path.endsWith(session)) calls++; return 'Garden planning #2'; };
  await t.say(id, 'Can you help plan the garden?');
  await eventually(async () => (await chat(id)).conversation.title === 'Garden planning');
  await t.say(id, 'Planting dates'); await t.say(id, 'Frost dates');
  assert.equal(calls, 1);
  await t.say(id, 'Now switch to summer travel plans');
  await eventually(async () => /Summer travel plans/.test((await chat(id)).conversation.title));
  for (let i = 5; i <= 12; i++) await t.say(id, 'Different topic again');
  await change(id, { title: 'Mine' });
  await sleep(2700);
  assert.equal(calls, 3);
  assert.equal((await chat(id)).conversation.title, 'Mine');
  delete t.sessionTitle;
});

test('both dividers use keys, remember limits and reset on double click', ui, async () => {
  const s = screen(t); await s.open('/settings');
  for (const [dir, key, name] of [['vertical', 'ArrowRight', 'menu-width'], ['horizontal', 'ArrowUp', 'menu-height']]) {
    const bar = s.one('[aria-orientation="' + dir + '"]');
    const at = () => Number(bar.getAttribute('aria-valuenow'));
    const normal = at();
    bar.fire('pointerdown', { pointerId: 7, button: 0, clientX: 100, clientY: 100 });
    bar.fire('pointermove', { pointerId: 7, clientX: 138, clientY: 76 });
    assert.equal(at(), normal + (dir === 'vertical' ? 38 : -24));
    s.body.fire('pointerup', { pointerId: 7, clientX: 148, clientY: 66 });
    assert.equal(at(), normal + (dir === 'vertical' ? 48 : -34));
    bar.fire('dblclick');
    bar.fire('keydown', { key }); assert.notEqual(at(), normal);
    assert.equal(Number(localStorage.getItem(name)), at());
    bar.fire('keydown', { key: 'End' }); assert.equal(at(), Number(bar.getAttribute('aria-valuemax')));
    bar.fire('dblclick'); assert.equal(at(), normal); assert.equal(localStorage.getItem(name), null);
  }
});

test('old hidden pages move to Archived, stars persist and only confirmed archived custom pages can go', ui, async () => {
  const page = { key: 'memo', title: 'Memo', kind: 'note', body: 'Keep me' };
  await settings({ customPages: [page], menu: [{ key: 'memo', hidden: true }, { key: 'dashboard', title: 'Dashboard' }] });
  const s = screen(t); await s.open('/settings');
  assert.match(s.one('.menu-settings').textContent, /Archived.*Memo/);
  assert.equal((await settings({ customPages: [] })).status, 409);
  s.all('.menu-settings .rows')[1].querySelector('button').click();
  await s.until(() => s.has('Options for Memo'));
  assert.equal((await settings({ customPages: [], deleteArchivedPage: 'memo' })).status, 409);
  s.press('Options for Memo'); s.one('.menu button').click();
  await s.until(() => s.one('.side nav .pinned') && s.one('.side nav a').textContent === 'Memo');
  assert.equal((await read('/api/me')).settings.menu.find((m) => m.key === 'memo').starred, true);
  s.one('.side nav .item-row').fire('contextmenu'); s.all('.menu button')[1].click();
  await s.until(() => s.has('Delete'));
  s.press('Delete'); s.press('Cancel'); assert.equal((await read('/api/me')).settings.customPages[0].body, 'Keep me');
  s.press('Delete'); s.press('Delete page');
  await eventually(async () => !(await read('/api/me')).settings.customPages.length);
});

test('side chat actions work without opening a different chat', ui, async () => {
  const id = await create();
  await change(id, { title: 'Weekly outline' });
  await create();
  const s = screen(t); await s.open('/settings');
  await s.until(() => s.has('Options for Weekly outline'));
  s.press('Options for Weekly outline'); s.one('.menu button').click();
  await s.until(() => s.one('.side-chats a').href.endsWith(id));
  s.one('.side-chats .item-row').fire('contextmenu'); s.press('Rename');
  const input = s.one('.dialog input'); input.value = 'Weekly notes'; input.closest('form').fire('submit');
  await s.until(() => s.has('Options for Weekly notes'));
  s.press('Options for Weekly notes'); s.all('.menu button').at(-1).click();
  await s.until(() => !s.has('Options for Weekly notes'));
  assert.equal(s.place.pathname, '/settings');
  assert.equal(s.one('.archived-link').href, '/chat?archived=1');
  assert.equal((await read('/api/conversations?archived=1'))[0].title, 'Weekly notes');
});

test('create, move and remove a project in an open chat, with the same menu on its row', ui, async () => {
  const id = await create(); await change(id, { title: 'Project chat' });
  await t.api('POST', '/api/projects', { name: 'Old project' });
  const s = screen(t); await s.open('/chat/' + id);
  try {
    s.one('.project-chip').click(); await s.until(() => s.has('New project')); s.press('New project');
    const input = s.one('.dialog input'); input.value = 'Fresh project'; input.closest('form').fire('submit');
    await s.until(() => s.one('.project-chip').textContent === 'Fresh project');
    assert.equal((await chat(id)).conversation.project_name, 'Fresh project');
    s.press('Options for Project chat'); s.press('Move or remove from project');
    await s.until(() => s.has('Old project')); s.press('Old project');
    await s.until(() => s.one('.project-chip').textContent === 'Old project');
    s.one('.project-chip').click(); await s.until(() => s.has('Remove from project')); s.press('Remove from project');
    await s.until(() => s.one('.project-chip').textContent === 'Add to project');
    assert.equal((await chat(id)).conversation.project_id, null);
  } finally { s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('four sizes in settings and at the top of every page, restored before style loads', ui, async () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /early-size\.js[\s\S]*rel="stylesheet"/);
  const s = screen(t); await s.open('/settings');
  assert.equal(s.field('Text size').children.length, 4);
  s.type('Text size', 'largest');
  assert.equal(localStorage.getItem('text-size'), 'largest');
  delete document.documentElement.dataset.size;
  await import('../public/early-size.js');
  assert.equal(document.documentElement.dataset.size, 'largest');
  s.one('.topbar .aa').click(); assert.equal(s.one('.size-box output').textContent, 'Largest'); assert.ok(s.find('Larger text').disabled);
  for (let i = 0; i < 3; i++) s.press('Smaller text');
  assert.ok(s.find('Smaller text').disabled); assert.equal(localStorage.getItem('text-size'), 'smaller');
  assert.equal(s.field('Text size').value, 'smaller', 'Settings follows');
  s.press('Reset'); assert.equal(document.documentElement.dataset.size, 'normal'); s.one('.topbar .aa').click(); assert.equal(s.one('.size-box'), null);
  for (const [label, theme] of [['Dark', 'dark'], ['Light', 'light'], ['Like my device', undefined]]) { s.press('Light or dark'); s.press(label); await s.until(() => document.documentElement.dataset.theme === theme, label); }
  assert.equal((await read('/api/me')).settings.brand.theme, 'system', 'kept for your other devices too');
});

test('search matches titles and indexed words, unread clears only for the displayed reply', ui, async () => {
  const id = await create(); await change(id, { title: 'Room ideas' });
  const first = await t.say(id, 'The cushions will be aquamarine');
  const second = await t.say(id, 'Round chairs');
  await eventually(async () => (await read('/api/conversations?q=aquamarine')).some((r) => r.id === id));
  const hits = await read('/api/conversations?q=ROOM%20ide');
  assert.equal(hits[0].id, id); assert.equal(hits[0].unread, true); assert.equal(hits[0].content, undefined);
  const stale = await t.api('POST', '/api/conversations/' + id + '/read', { message: first.id });
  assert.equal(stale.json.read, false);
  const s = screen(t, { phone: true }); await s.open('/chat');
  const search = s.one('main .chat-search'); search.value = 'aquamarine'; search.fire('input');
  await s.until(() => s.all('main .item-row').length === 1 && s.one('main .unread'));
  assert.equal((await chat(id)).conversation.unread_message_id, second.id);
  s.one('main .item-row a').click();
  try {
    await s.until(() => s.one('.log'));
    await eventually(async () => !(await chat(id)).conversation.unread_message_id);
  } finally { s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('a project row can start a separate conversation in the same project', ui, async () => {
  const project = (await t.api('POST', '/api/projects', { name: 'Field notes' })).json;
  const id = await create();
  await change(id, { projectId: project.id, title: 'Notes from May' });
  const s = screen(t);
  await s.open('/projects/' + project.id);
  await s.until(() => s.one('main .item-dots'));
  s.one('main .item-dots').click();
  s.press('New chat in this project');
  try {
    await s.until(() => s.one('.project-chip'));
    assert.notEqual(s.place.pathname, '/chat/' + id);
    assert.equal(s.one('.project-chip').textContent, project.name);
    assert.equal(s.one('.composer textarea').value, '');
  } finally { s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('the menu folds, Home has recent chats, and a chat menu is only about that chat', ui, async () => {
  const s = screen(t); await s.open('/home');
  await s.until(() => s.one('.recent a'));
  assert.ok(s.all('.recent a').length <= 3);
  s.press('Fold menu');
  assert.equal(localStorage.getItem('menu-folded'), 'yes');
  assert.ok(s.one('.frame.collapsed'));
  s.press('Open menu');
  s.one('.side-chats .item-dots').click();
  const items = s.all('.menu button').map((b) => b.textContent);
  for (const w of ['Rename', 'Archive']) assert.ok(items.includes(w), w);
  assert.ok(!items.includes('Text size'), 'that is not about one chat');
  assert.ok(items.length <= 7, items.join(', '));
  assert.equal(items.at(-1), 'Archive', 'the one that puts it away comes last');
});

test('using a question again keeps history, find visits matches and scrolling reveals Latest', ui, async () => {
  const id = await create();
  await t.say(id, 'Where is the orchard?');
  const s = screen(t); await s.open('/chat/' + id);
  try {
    s.press('Use again');
    assert.equal(s.one('.composer textarea').value, 'Where is the orchard?');
    assert.equal((await chat(id)).messages.length, 2);
    s.one('.bar button[aria-label="More"]').click();
    s.press('Find in chat');
    const q = s.one('.chat-find input'); q.value = 'Orchard'; q.fire('input');
    assert.equal(s.one('.chat-find small').textContent, '1 of 2');
    assert.ok(s.one('.bubble.found'));
    s.press('Next match'); assert.ok(s.one('.md.found'));
    s.press('Close search'); assert.equal(s.one('.found'), null);
    const scroll = s.one('.scroll');
    Object.assign(scroll, { scrollTop: 0, scrollHeight: 900, clientHeight: 400 });
    scroll.fire('scroll'); assert.equal(s.one('.jump').hidden, false);
    scroll.scrollTop = 500; scroll.fire('scroll'); assert.equal(s.one('.jump').hidden, true);
  } finally { s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('drafts migrate once, stay with their owner, warn on write failure and resize after reflow', ui, async () => {
  const { draft, fitComposer } = await import('../public/drafts.js');
  const s = screen(t);
  const warnings = [];
  localStorage.setItem('draft:new', 'a draft from before');
  const first = draft('first', null, (message) => warnings.push(message));
  assert.equal(first.read(), 'a draft from before');
  assert.equal(localStorage.getItem('draft:new'), null);
  assert.equal(draft('second', null, assert.fail).read(), '');
  assert.equal(first.read(), 'a draft from before');
  const put = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('Full'); };
  first.save('changed'); first.save('again');
  assert.equal(warnings.length, 1); localStorage.setItem = put;
  let observe, resized = 0, font = '16px';
  globalThis.ResizeObserver = class { constructor(fn) { observe = fn; } observe() {} disconnect() {} };
  globalThis.getComputedStyle = () => ({ fontSize: font });
  try {
    const box = { clientWidth: 260 };
    const off = fitComposer(box, () => resized++);
    observe(); observe(); box.clientWidth = 210; observe(); font = '20px'; observe();
    assert.equal(resized, 3); off();
  } finally { delete globalThis.ResizeObserver; delete globalThis.getComputedStyle; s.close(); }
});

test('waiting count, live steps, stop feedback and approval receipt are distinct', ui, async () => {
  const id = await create();
  const s = screen(t); await s.open('/chat/' + id);
  const previous = globalThis.fetch;
  let finishStop;
  globalThis.fetch = (path, options) => {
    if (path.endsWith('/stop')) return new Promise((resolve) => { finishStop = () => resolve(Response.json({ ok: true })); });
    if (path === '/api/approvals/example') return Promise.resolve(Response.json({ approval: { decision: 'deny' } }));
    return previous(path, options);
  };
  try {
    const msg = { role: 'assistant', created_at: new Date().toISOString(), content: '', id: 'first', status: 'running' };
    const hear = (message) => s.hear({ type: 'message', chat: id, message });
    hear(msg);
    s.hear({ type: 'status', chat: id, id: msg.id, status: 'running', progress: 'Reading files', steps: ['Opening its instructions', 'Reading files'] });
    assert.equal(s.all('ol.work-list li').at(-1).textContent, 'Reading files');
    hear({ ...msg, id: 'second', status: 'queued' });
    assert.match(s.one('.queue-note').textContent, /1 waiting/);
    assert.match(s.one('.queued').textContent, /Next in line/);
    s.hear({ type: 'approval', chat: id, approval: { message_id: msg.id, id: 'example', summary: 'Test question', choices: ['once', 'deny'] } });
    s.press('No');
    await s.until(() => s.one('.toast')?.textContent.includes('received your answer'));
    s.one('.doing button').click(); finishStop(); await sleep(20);
    assert.match(s.one('.doing').textContent, /Stopping/);
    hear({ ...msg, status: 'stopped' });
    assert.match(s.one('.log').textContent, /Anything already done stays done/);
  } finally { globalThis.fetch = previous; s.press('Settings'); await s.until(() => s.one('.menu-settings')); s.close(); }
});

test('starter suggestions, attachment limits and model scope give specific guidance', ui, async () => {
  const s = screen(t); await s.open('/chat');
  s.hear({ type: 'setup-loaded' });
  const { capabilities } = await import('../public/chat-tools.js');
  assert.equal(capabilities([{ key: 'history', works: true }, { key: 'job', works: false }]), 'Ready to search your library.');
  s.find('Add a photo or file').fire('focus');
  assert.match(s.text(), /10 files, 25 MB each/);
  const source = readFileSync(new URL('../public/pages/model.js', import.meta.url), 'utf8');
  assert.match(source, /AI for all chats and jobs/);
  s.close();
});

test('an unhelpful automatic name leaves the first message title alone', opts, async () => {
  const id = await create();
  let asked = false;
  t.sessionTitle = () => { asked = true; return 'Untitled #27'; };
  try {
    await t.say(id, 'Review the spring workshop');
    await eventually(() => asked);
    await sleep(150);
    assert.equal((await chat(id)).conversation.title, 'Review the spring workshop');
  } finally { delete t.sessionTitle; }
});

test('a phone hold opens page and chat options, while a scroll cancels the hold', ui, async () => {
  const id = await create(); await change(id, { title: 'Phone notes' });
  const s = screen(t, { phone: true }); await s.open('/chat');
  await s.until(() => s.one('main .item-row'));
  const hold = { pointerType: 'touch', clientX: 20, clientY: 50 };
  const link = s.one('.tabs a');
  link.fire('pointerdown', hold);
  link.fire('pointermove', { ...hold, clientY: 70 });
  await sleep(600);
  assert.equal(s.one('.menu'), null);
  const page = s.one('.tabs a');
  page.fire('pointerdown', hold); page.fire('pointermove', { ...hold, clientX: 21 });
  await s.until(() => s.one('.menu'));
  assert.match(s.one('.menu').textContent, /Star.*Archive/);
  await sleep(20);
  for (const fn of [...document.heard.keydown]) fn({ key: 'Escape' });
  const row = s.one('main .item-row');
  row.fire('pointerdown', hold);
  await s.until(() => s.one('.menu'));
  assert.match(s.one('.menu').textContent, /Rename.*Add to project.*Archive/);
  assert.equal(s.place.pathname, '/chat');
  s.close();
});

test('with no AI connected, the answer says what to do in plain words', async () => {
  const before = t.events;
  t.events = () => [{ event: 'run.failed', error: 'Hermes is not connected to any AI provider yet. Run `hermes model` to pick one, type `/login` in chat, or add a key with `hermes auth add <provider>`.' }];
  try {
    const id = await create(); let m;
    await t.api('POST', `/api/conversations/${id}/messages`, { text: 'Hello' });
    for (let i = 0; i < 60; i++) { m = (await read(`/api/conversations/${id}`)).messages.find((x) => x.role === 'assistant'); if (m?.status === 'failed') break; await new Promise((r) => setTimeout(r, 100)); }
    assert.equal(m?.status, 'failed');
    assert.match(m.error, /No AI account is connected yet\. Open Setup, step 2/);
    assert.doesNotMatch(m.error, /hermes|`|provider/i);
  } finally { t.events = before; }
});
