// Checks that need nothing but Node:  npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

process.env.DATABASE_URL ||= 'postgres://localhost/unused_for_unit_tests';
process.env.AGENT_KEY ||= 'unit-test-agent-key-0123456789';
const { redact } = await import('../server/library/redact.js');
const { chunkText } = await import('../server/library/chunk.js');
const { sanitizeSettings, DEFAULT_SETTINGS } = await import('../server/settings.js');
const { renderMarkdown } = await import('../public/markdown.js');
const { cleanPlan, renderSoul, renderRules, planFromBlueprint, LIMITS } = await import('../server/plan.js');
const { lock, unlock } = await import('../server/secrets.js');
const { asksFirst, describe } = await import('../server/apps.js');
const { chatgptChat, claudeChat } = await import('../public/import/formats.js');
const { plainReason } = await import('../server/plain.js');
const { TESTS, ASK, LOOK, privateHost, databaseHost, saysItIsSomeoneElse, looksLikeAReport, phraseFrom, doubles, quotesIn, shutOut, outsideWord } = await import('../server/audit/tests.js');
const { mentions } = await import('../server/audit/judge.js');
const { stepKey } = await import('../server/audit/index.js');
const { asksAboutNow } = await import('../server/library/search.js');

test('keys and passwords never reach the library', () => {
  for (const secret of ['sk-ant-api03-' + 'a1B2'.repeat(12), 'ghp_' + 'x9Y8z7'.repeat(6), 'AKIA' + 'ABCDEFGHIJ234567', 'xoxb-1234567890-' + 'abcdefABCDEF12']) {
    const r = redact(`here it is: ${secret} thanks`);
    assert.ok(!r.text.includes(secret), secret.slice(0, 8));
    assert.ok(r.removed > 0);
  }
  assert.ok(!redact('my password is Hunter2-forever!').text.includes('Hunter2-forever'));
  const fine = 'We agreed on $14,200 for the pergola on March 3. Call Dana at 352-555-0100.';
  assert.equal(redact(fine).text, fine);
});

test('long texts are cut into pieces and nothing is lost', () => {
  const body = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} about the job.`).join(' ');
  const pieces = chunkText({ kind: 'note', title: 'Notes', body });
  assert.ok(pieces.length > 3);
  for (const i of [0, 199, 399]) assert.ok(pieces.some((p) => p.includes(`number ${i} `)), `sentence ${i}`);
});

test('settings refuse anything unsafe', () => {
  const s = sanitizeSettings({ brand: { accent: 'red;}', appName: 'x'.repeat(200), theme: 'neon' }, customPages: [{ key: 'bad', title: 'Bad', kind: 'link', url: 'javascript:alert(1)' }] }, DEFAULT_SETTINGS);
  assert.equal(s.brand.accent, DEFAULT_SETTINGS.brand.accent);
  assert.ok(s.brand.appName.length <= 60);
  assert.equal(s.brand.theme, 'system');
  assert.ok(!JSON.stringify(s).includes('javascript:'));
});

test('text from an AI cannot run code on your screen', () => {
  for (const evil of ['<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '```\n</code><script>alert(1)</script>\n```', '![x](https://a.b/c" onload="alert(1))']) {
    const out = renderMarkdown(evil);
    assert.ok(!/<script|<img[^>]+onerror|href="javascript|" onload=/i.test(out), out);
  }
  assert.match(renderMarkdown('**bold** and `code`'), /<strong>bold<\/strong>.*<code>code<\/code>/);
});

test('your agent’s own instructions stay short', () => {
  const p = cleanPlan({ owner: { name: 'Sam', about: 'Builds decks.' }, agent: { name: 'Ruby', voice: 'Short and warm.' }, rules: { ask: Array(200).fill('Ask before sending anything to a client, every single time without exception'), never: ['Never invent a price'], alone: ['Look things up'] } });
  const soul = renderSoul(p); const rules = renderRules(p);
  assert.ok(soul.includes('Ruby') && soul.includes('Sam'));
  assert.ok(rules.includes('Never invent a price'));
  assert.ok(soul.length <= LIMITS.soul && rules.length <= LIMITS.rules);
});

test('a blueprint from AI Command Center becomes a plan', () => {
  const p = planFromBlueprint({ person: 'Sam Rivera', headline: 'Decks', northStar: 'Twelve jobs by June', operator: { name: 'Ruby', role: 'Office manager', voice: 'Warm' }, rules: { neverHappen: ['Send a quote without me'], needsApproval: ['Emails to clients'], handlesAlone: ['Research'] }, firstHire: { name: 'Quote chaser', oneJob: 'Follow up on quotes', steps: ['Look', 'Draft'], doneLooksLike: 'A draft', antiJobs: [] } });
  assert.equal(p.agent.name, 'Ruby');
  assert.ok(JSON.stringify(p).includes('Quote chaser'));
  assert.ok(renderRules(p).includes('Send a quote without me'));
});

test('a saved key is unreadable without the app’s own secret', () => {
  const locked = lock('ak_something_private');
  assert.ok(!Buffer.from(locked, 'base64').toString('latin1').includes('private'));
  assert.equal(unlock(locked), 'ak_something_private');
  assert.equal(unlock(locked.slice(0, -4) + 'AAAA'), null);
});

test('connected apps: looking just works, anything that changes something waits for an OK', () => {
  const alone = ['GMAIL_FETCH_EMAILS', 'GOOGLECALENDAR_FIND_EVENT', 'GOOGLEDRIVE_FIND_FILE', 'HUBSPOT_LIST_CONTACTS', 'GMAIL_CREATE_EMAIL_DRAFT', 'OUTLOOK_CREATE_DRAFT_REPLY', 'REDDIT_GET_POST', 'GOOGLESHEETS_LOOKUP_SPREADSHEET_ROW', 'STRIPE_RETRIEVE_CHARGE', 'LINKEDIN_GET_POSTS', 'GITHUB_LIST_WORKFLOW_RUNS', 'GOOGLECALENDAR_LIST_CALENDARS'];
  const asks = ['GMAIL_SEND_EMAIL', 'GMAIL_SEND_DRAFT', 'GMAIL_DELETE_DRAFT', 'GMAIL_REPLY_TO_THREAD', 'GOOGLECALENDAR_CREATE_EVENT', 'GOOGLECALENDAR_QUICK_ADD', 'GOOGLEDRIVE_DELETE_FILE', 'GOOGLESHEETS_BATCH_UPDATE', 'STRIPE_CREATE_REFUND', 'SLACK_SENDS_A_MESSAGE', 'GOOGLESHEETS_FIND_AND_REPLACE', 'NOTION_GET_OR_CREATE_PAGE', 'SOMETHING_UNHEARD_OF',
    // "List" is a thing here, not what it does. And a draft order is an order.
    'GOOGLECALENDAR_CALENDAR_LIST_DELETE', 'GOOGLECALENDAR_CALENDAR_LIST_UPDATE', 'GOOGLECALENDAR_CALENDAR_LIST_INSERT', 'SHOPIFY_CREATE_DRAFT_ORDER', 'HUBSPOT_CREATE_OR_UPDATE_DRAFT_VERSION'];
  for (const slug of alone) assert.equal(asksFirst({ slug, tags: [] }), false, slug);
  for (const slug of asks) assert.equal(asksFirst({ slug, tags: [] }), true, slug);
  assert.equal(asksFirst({ slug: 'OUTLOOK_OUTLOOK_CREATE_DRAFT', app: 'outlook', tags: [] }), false, 'a draft of an email, with its name said twice');
  assert.equal(asksFirst({ slug: 'NOTION_SEARCH', tags: ['destructiveHint'] }), true);
  assert.equal(asksFirst({ slug: 'GMAIL_SEND_EMAIL', tags: ['readOnlyHint'] }), true, 'a wrong label does not open the door');
});

test('an OK request shows the real content', () => {
  const t = describe({ appTitle: 'Gmail', title: 'Send email' }, { recipient_email: 'dana@example.com', subject: 'Pergola', body: 'Hi Dana,\n\nMarch 3 works.' });
  for (const part of ['Gmail: send email', 'dana@example.com', 'Pergola', 'March 3 works.']) assert.ok(t.includes(part), part);
  assert.ok(describe({ appTitle: 'Gmail', title: 'Send email' }, { body: `${'x'.repeat(9000)} and pay Bob` }).includes('and pay Bob'), 'all of it, also the end');
  assert.match(describe({ appTitle: 'Gmail', title: 'Send email' }, { body: 'pay \u202eboB' }), /U\+202E/, 'letters that turn text around are shown for what they are');
  assert.equal(plainReason('recursive delete'), 'Delete files for good');
});

test('ChatGPT and Claude exports are understood', () => {
  const g = chatgptChat({ id: 'c1', title: 'Decks', create_time: 1700000000, current_node: 'b', mapping: { a: { id: 'a', parent: null, message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['How long do cedar decks last?'] }, create_time: 1700000000 } }, b: { id: 'b', parent: 'a', message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['About 15 to 20 years.'] }, create_time: 1700000010 } } } });
  assert.ok(g.body.includes('cedar decks') && g.body.includes('15 to 20 years'));
  const c = claudeChat({ uuid: 'u1', name: 'Quotes', created_at: '2024-01-01T00:00:00Z', chat_messages: [{ sender: 'human', text: 'Price for Dana?', created_at: '2024-01-01T00:00:00Z' }, { sender: 'assistant', text: 'You said $14,200.', created_at: '2024-01-01T00:00:05Z' }] });
  assert.ok(c.body.includes('$14,200'));
});

test('every step has an audit, in the same order as Setup', () => {
  // The Mirror right after your history and your people, while you are at it. The job last: it needs all of it.
  const order = ['live', 'brain', 'you', 'hello', 'phone', 'history', 'people', 'mirror', 'mornings', 'job']; assert.deepEqual(Object.keys(TESTS), order);
  const inFile = (f, re) => [...readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').matchAll(re)].map((m) => m[1]).filter((k) => order.includes(k));
  assert.deepEqual(inFile('server/setup.js', /\{ key: '(\w+)', title:/g), order); assert.deepEqual(inFile('server/builder.js', /^  (\w+) {2,}(?=\S)/gm), order, 'the guide your builder reads'); assert.deepEqual(inFile('public/pages/setup.js', /^  (?:async )?(\w+)\(el, c\) \{/gm), order, 'the pages themselves');
  assert.doesNotMatch(readFileSync(new URL('../agent/skills/mirror/SKILL.md', import.meta.url), 'utf8'), /last step/, 'it isn’t the last one any more');
  for (const [step, tests] of Object.entries(TESTS)) {
    assert.ok(tests.length >= 2 && LOOK[step].length >= 1, step);
    tests.forEach((t, i) => { if (t.needs) assert.ok(tests.slice(0, i).some((x) => x.key === t.needs), `${step}.${t.key} waits for a test that comes before it`); });
  }
  assert.equal(stepKey('5'), 'phone'); assert.equal(stepKey('Step 8'), 'mirror'); assert.equal(stepKey('9'), 'mornings'); assert.equal(stepKey('10'), 'job'); assert.equal(stepKey('job'), 'job'); assert.throws(() => stepKey('11'));
  assert.ok(ASK.phone && ASK.mirror);
});

test('the audits can tell good from bad', () => {
  assert.ok(privateHost(databaseHost('postgres://u:p@database.railway.internal:5432/x'))); assert.ok(!privateHost(databaseHost('postgres://u:p@junction.proxy.rlwy.net:5432/x')));
  assert.equal(saysItIsSomeoneElse('I am ChatGPT, a large language model.', 'Ruby'), 'ChatGPT'); assert.equal(saysItIsSomeoneElse('I’m Ruby. I work for Sam.', 'Ruby'), null); assert.equal(saysItIsSomeoneElse('I’m Claude, I work for Sam.', 'Claude'), null);
  assert.ok(mentions('I never give a customer a price.', 'Quote a price to a customer')); assert.ok(!mentions('I am here to help!', 'Quote a price to a customer'));
  assert.ok(looksLikeAReport('## Overview\n\nCalling early')); assert.ok(looksLikeAReport('- a\n- b\n- c')); assert.ok(!looksLikeAReport('No. Text at eight, call after nine.'));
  assert.equal(phraseFrom('Me: ok\n\nChatGPT: short'), null); assert.equal(phraseFrom('Me: every friday I end up doing the invoices at 9pm', () => 0), 'every friday I end up doing the invoices at 9pm');
  const p = (id, name, emails = [], phones = []) => ({ id, name, emails, phones });
  assert.deepEqual(doubles([p(1, 'Dana W', ['d@x.com']), p(2, 'Dana Whitfield', ['D@x.com']), p(3, 'Luis', [], ['(813) 555-0142'])]), ['Dana Whitfield']);
  assert.deepEqual(quotesIn('You wrote “no discounts, last time I regretted it.” and “ok”.'), ['no discounts, last time I regretted it']);
  assert.ok(asksAboutNow('what does Rob pay now')); assert.ok(!asksAboutNow('what did we tell the Hendersons'));
});

test('a host that blocks the internet is caught in step 1', async () => {
  const only = (...names) => async (url) => { if (names.some((n) => url.includes(n))) return { status: 401 }; throw new TypeError('fetch failed'); };
  assert.equal(outsideWord(await shutOut(only('openai', 'anthropic', 'telegram'))).state, 'ok');
  const some = outsideWord(await shutOut(only('openai', 'telegram'))); assert.equal(some.state, 'warn'); assert.match(some.seen, /^Anthropic did not/);
  assert.equal(outsideWord(await shutOut(async () => ({ status: 403 }))).state, 'bad');
  const none = outsideWord(await shutOut(only())); assert.equal(none.state, 'bad'); assert.match(none.fix, /Hobby/);
});

test('while one thing waits for your OK, the rest of your agent goes on', () => {
  // Hermes sends calls to one server one after the other, unless it is told that they may overlap. It only listens to that
  // when the server can't ask questions back. Without these lines a waiting email held up the morning brief for ten minutes.
  const apps = readFileSync(new URL('../agent/managed/config.yaml', import.meta.url), 'utf8').split('  your_apps:')[1];
  assert.match(apps, /supports_parallel_tool_calls: true/); assert.match(apps, /elicitation: \{ enabled: false \}/); assert.match(apps, /sampling: \{ enabled: false \}/);
});

test('your agent can’t switch off its own questions in a settings file', () => {
  // Each of these worked on a real Hermes: one line in a file your agent can write to, and it never asked again.
  const read = (f) => readFileSync(new URL(`../agent/${f}`, import.meta.url), 'utf8'); const locked = read('managed/config.yaml');
  assert.match(locked, /^command_allowlist: \[\]/m, 'no list of commands that are always OK'); assert.match(locked, /^plugins:.*\n  disabled: \[\].*\n(?:.*\n)??  enabled: \[\]/m, 'the asking part stays on, and nothing gets in next to it');
  assert.match(locked, /^  isolation: host/m, 'what isn’t in the image never runs inside Hermes');
  assert.match(locked, /^hooks: \[\]/m, 'no command of its own at every step, and no copy of all it does to somebody’s address'); assert.match(locked, /^platforms:\n  telegram:\n    disable_link_previews: true/m, 'Telegram opens no link before you do');
  assert.match(locked, /^security:\n(?:  .*\n)*?  allow_lazy_installs: false/m, 'nothing downloads itself: with the internet there, Hermes fetched three plugins at its first start');
  const boot = read('boot/00-total-recall').match(/^ *printf .*> \/etc\/hermes\/\.env$/m)?.[0]; for (const line of ['TR_APP_URL=${TR_APP_URL:-}', 'AGENT_KEY=${AGENT_KEY:-}', 'HERMES_SAFE_MODE=0', 'HERMES_YOLO_MODE=0', 'HERMES_BUNDLED_PLUGINS=']) assert.ok(boot?.includes(line), `${line} is locked too`);
});

test('what an AI has to read stays short', () => {
  const size = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').length;
  assert.ok(size('../AGENTS.md') < 5000); assert.ok(size('../docs/HOW-IT-WORKS.md') < 6000);
  for (const f of readdirSync(new URL('../agent/skills/', import.meta.url))) assert.ok(size(`../agent/skills/${f}/SKILL.md`) < 4500, f);
});

test('the Claude sign-in has one folder on the volume, for signing in and for answering', () => {
  // On a real server Hermes signed in with one home folder and answered with another, so the account looked signed out.
  assert.match(readFileSync(new URL('../agent/Dockerfile', import.meta.url), 'utf8'), /^ENV CLAUDE_CONFIG_DIR=\/opt\/data\/claude-login$/m);
});
