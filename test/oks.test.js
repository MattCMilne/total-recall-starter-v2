// The OK. Your agent may ask for anything. Only you, signed in to your app, can say yes, and a yes counts once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, opts, sleep, AGENT_KEY, DB } from './kit.js';
import { screen, canShow } from './screen.js';

let t; before(async () => { if (DB) { t = await startApp(); await t.api.login(); } }); after(() => t?.stop());
const mail = (body, more = {}) => ({ tool: 'GMAIL_SEND_EMAIL', input: { recipient_email: 'dana@example.com', body, ...more } });
const ask = (args) => t.tool('app_use', args, '/mcp/apps');
const waiting = async () => (await t.api('GET', '/api/home')).json.oks || [];
const press = (id, yes, who = t.api, headers) => who('POST', `/api/ok/${id}`, { yes }, headers);

test('your agent can’t answer its own question, whatever it tries', opts, async () => {
  const said = await ask(mail('March 3 works for the pergola.'));
  assert.equal(said.done, false); assert.equal(said.waits_for_ok, true); assert.equal(t.left.length, 0);
  const [row] = await waiting(); assert.match(row.summary, /dana@example\.com[\s\S]*March 3 works for the pergola\./); assert.match(said.link, new RegExp(row.id));
  // A script in its terminal knows its own key, its own address and this number. None of that opens anything.
  const stranger = t.browser(); const key = `Bearer ${AGENT_KEY}`;
  for (const [what, headers] of [['nobody', {}], ['its own key', { authorization: key }], ['its key as a login', { cookie: `tr_session=${AGENT_KEY}` }], ['the key of its API', { authorization: 'Bearer k' }]]) assert.equal((await press(row.id, true, stranger, headers)).status, 401, what);
  assert.equal((await press(row.id, true, t.api, { origin: 'https://evil.example' })).status, 403, 'another website, in your own browser');
  // The way in that a review found: answer the question on the same line it was asked on.
  for (const id of [row.id, 'ask-1', 1, 7]) {
    const r = await fetch(`${t.base}/mcp/apps`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: key }, body: JSON.stringify({ jsonrpc: '2.0', id, result: { action: 'accept', content: {} } }) });
    assert.equal(r.status, 202);
  }
  for (const tool of ['app_ok', 'ok', 'approve']) assert.ok((await t.rpc('/mcp/apps', 'tools/call', { name: tool, arguments: { id: row.id, yes: true } })).json.error, tool);
  assert.equal(t.left.length, 0, 'nothing left'); assert.equal((await waiting())[0].state, 'waiting');
  // Asking again is the same question, not a second one.
  await ask(mail('March 3 works for the pergola.')); assert.equal((await waiting()).length, 1);
});

test('your OK sends exactly what you read, and three presses at once send it once', opts, async () => {
  const [row] = await waiting();
  const r = (await Promise.all([press(row.id, true), press(row.id, true), press(row.id, true)])).map((x) => x.status).sort();
  assert.deepEqual(r, [200, 409, 409]); assert.deepEqual(t.left, [['GMAIL_SEND_EMAIL', { recipient_email: 'dana@example.com', body: 'March 3 works for the pergola.' }]]);
  assert.equal((await waiting()).length, 0); assert.equal((await press(row.id, true)).status, 409); assert.equal(t.left.length, 1);
  assert.equal((await ask(mail('March 3 works for the pergola.'))).done, true, 'asked again right after, it hears how it ended'); assert.equal(t.left.length, 1);
});

test('no means no', opts, async () => {
  await ask(mail('Forget the whole thing.')); const [row] = await waiting();
  assert.equal((await press(row.id, false)).status, 200); assert.equal((await press(row.id, true)).status, 409, 'a no can’t turn into a yes'); assert.equal(t.left.length, 1);
  assert.match((await ask(mail('Forget the whole thing.'))).note, /said no/);
});

test('in a chat it waits for you there, and a late OK reaches it with your next message', opts, async () => {
  const chat = (await t.api('POST', '/api/conversations', {})).json.id; const [{ hermes_session_id: session }] = await t.sql('SELECT hermes_session_id FROM conversations WHERE id = $1', [chat]);
  await ask(mail('See you Tuesday.', { __from_chat: { session } }));
  const [row] = (await t.api('GET', `/api/conversations/${chat}`)).json.oks; assert.equal(row.state, 'waiting'); assert.doesNotMatch(row.summary, /from.chat|session/i);
  await press(row.id, true); assert.deepEqual(t.left.at(-1)[1], { recipient_email: 'dana@example.com', body: 'See you Tuesday.' }, 'its own note about the chat never leaves');
  await t.say(chat, 'thanks'); assert.match(t.heard.at(-1), /owner pressed OK and it went through[\s\S]*thanks/);
  await t.say(chat, 'anything else?'); assert.doesNotMatch(t.heard.at(-1), /pressed OK/, 'told once');
});

test('asked for again in another chat, the question comes to where you are, and it is still one question', opts, async () => {
  const chats = []; for (let i = 0; i < 2; i++) { const id = (await t.api('POST', '/api/conversations', {})).json.id; const [{ hermes_session_id: session }] = await t.sql('SELECT hermes_session_id FROM conversations WHERE id = $1', [id]); chats.push({ id, session }); }
  t.think = async (text) => { if (!text.startsWith('send it')) return 'ok'; await sleep(500); await ask(mail('The gate is fixed.', { __from_chat: { session: chats[Number(text.at(-1))].session } })); await sleep(400); return 'It waits for you.'; };
  const slip = async (i) => (await t.api('GET', `/api/conversations/${chats[i].id}`)).json.oks.filter((o) => o.state === 'waiting').length;
  await t.say(chats[0].id, 'send it 0'); assert.deepEqual([await slip(0), await slip(1)], [1, 0]);
  await t.say(chats[1].id, 'send it 1'); assert.deepEqual([await slip(0), await slip(1)], [0, 1]); assert.equal((await waiting()).length, 1);
  const n = t.left.length; await press((await waiting())[0].id, true); assert.equal(t.left.length, n + 1); t.think = (text) => `You said: ${text}`;
});

test('the app goes down right after your OK: it never sends again, and says it doesn’t know', opts, async () => {
  await ask(mail('Invoice 101 is due.')); const [row] = await waiting(); const before = t.left.length;
  t.composio = () => {}; // the line hangs: maybe it went out, maybe not
  press(row.id, true).catch(() => {}); for (let i = 0; i < 50 && t.left.length === before; i++) await sleep(50);
  await t.kill(); t.composio = null; await t.start();
  const now = (await t.api('GET', `/api/ok/${row.id}`)).json; assert.equal(now.state, 'unsure'); assert.match(now.note, /Look there first/);
  assert.equal((await press(row.id, true)).status, 409); assert.equal(t.left.length, before + 1, 'asked once, never twice');
});

test('looking something up in a connected app never asks', opts, async () => {
  const r = await t.rpc('/mcp/apps', 'tools/list', {}); assert.deepEqual(r.json.result.tools.map((x) => x.name).sort(), ['app_code', 'app_find', 'app_update', 'app_use', 'app_versions', 'app_waiting', 'share_link']);
  assert.equal((await ask({ tool: 'GMAIL_FETCH_EMAILS', input: { query: 'from:dana' } })).done, true); assert.equal((await waiting()).length, 0);
});

test('the slip shows every word before you say OK, and a very long one says that there is more', { ...opts, skip: opts.skip || (!canShow && 'this one needs Node 22.15 or newer') }, async () => {
  for (const x of await waiting()) await press(x.id, false);
  // A short mail with many lines used to stop above its last question, and nothing showed that it went on.
  await ask(mail(`Hi Dana,\n\n${Array.from({ length: 22 }, (_, i) => `Wheel ${i + 1}`).join('\n')}\n\nCan it go up like this?`)); let s = screen(t); await s.open('/'); await s.until((x) => /needs your OK/.test(x));
  let box = s.one('.slip .letter'); assert.match(box.textContent, /Can it go up like this\?$/); assert.match(box.className, /\ball\b/, 'the box is as tall as the words'); assert.match(readFileSync(new URL('../public/app.css', import.meta.url), 'utf8'), /\.slip \.all \{ max-height: none;/); assert.doesNotMatch(s.text(), /Read all of it/);
  const [row] = await waiting(); await press(row.id, false); await ask(mail(`${'Eight wheels, one for you. '.repeat(60)}\n\nAnd one last thing.`)); s = screen(t); await s.open('/'); await s.until((x) => /characters\. Read all of it on one page/.test(x), 'the way to the whole text');
  box = s.one('.slip .letter'); assert.doesNotMatch(box.className, /\ball\b/); for (const x of await waiting()) await press(x.id, false);
});
