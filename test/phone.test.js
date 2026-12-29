// Putting it on your phone with Telegram: the quick code, and a bot of your own whose token never has to leave the phone.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts as needs, sleep, DB } from './kit.js';
import { screen, canShow } from './screen.js';

const opts = canShow ? needs : { skip: 'this one needs Node 22.15 or newer' };
const TOKEN = `1234567890:${'A'.repeat(35)}`;
let t; before(async () => { if (DB && canShow) { t = await startApp({ admin: true }); await t.api.login(); } }); after(() => t?.stop());
beforeEach(async () => { if (!t) return; t.phones = []; t.knocks = []; t.letIn = []; t.photon = {}; t.telegram = () => [200, { status: 'waiting' }]; await sleep(8100); }); // the app remembers its last look for eight seconds
const start = async (s) => { await s.until((x) => /ready in two minutes/.test(x), 'the choices'); s.all('button.choice')[0].click(); await s.until((x) => /Waiting for Telegram/.test(x), 'the code'); };

test('on a computer the second way opens this page on your phone, and the window closes when the phone is done', opts, async () => {
  const s = screen(t); await s.open('/setup/phone'); await start(s); s.press('Not working? Do it another way');
  await s.until((x) => /Do this part on your phone/.test(x)); const qr = decodeURIComponent(s.one('.dialog img.qr').getAttribute('src')); assert.ok(qr.endsWith(`${t.base}/setup/phone?bot=1`), qr);
  assert.doesNotMatch(s.text(), /Copy the long token/, 'the other way is folded away'); await t.api('POST', '/api/setup/phone/token', { token: TOKEN });
  await s.until((x) => /show it who you are/.test(x), 'the next step', 15000); assert.equal(s.all('.dialog').length, 0);
});
test('on the phone that link goes straight to the token, and closing everything loses nothing', opts, async () => {
  const s = screen(t, { phone: true }); await s.open('/setup/phone?bot=1'); await s.until((x) => /Copy the long token/.test(x), 'the steps'); assert.equal(s.all('.dialog img.qr').length, 0, 'nobody scans their own screen');
  s.type('Bot token', TOKEN); s.press('Connect'); await s.until((x) => /show it who you are/.test(x), 'the next step', 15000);
  await sleep(8100); const later = screen(t); await later.open('/setup/phone'); await later.until((x) => /Waiting for your message/.test(x), 'the same step, on another screen'); assert.ok(!later.has('Send me a test message')); assert.match(later.text(), /Now show it who you are/); assert.doesNotMatch(later.text(), /Send the test message/);
  await later.until((x) => /@ruby_test_bot/.test(x), 'the name of the right bot'); assert.equal(later.find('@ruby_test_bot').getAttribute('href'), 'https://t.me/ruby_test_bot');
  t.knocks = ['k0', 'k1'].map((request_id) => ({ request_id, platform: 'telegram', user_id: '7770001', user_name: 'Sam' })); await later.until((x) => /Is this you\?/.test(x), 'the question'); assert.equal(later.all('button').filter((b) => b.textContent === 'That’s me').length, 1, 'two messages, one person'); later.press('That’s me');
  await later.until((x) => /Send me a test message/.test(x), 'connected', 15000); assert.equal(t.env.TELEGRAM_HOME_CHANNEL, '7770001'); assert.equal(t.phones[0].env_vars[0].value, '7770001');
});
test('a hiccup does not kill a good code, and it never asks twice at once', opts, async () => {
  let asked = 0; let now = 0; let most = 0;
  t.telegram = async () => { asked++; most = Math.max(most, ++now); await sleep(asked === 2 ? 3500 : 5); now--; return asked === 1 ? [502, { detail: 'Telegram setup service returned an error.' }] : [200, { status: 'ready', bot_username: 'x_bot', owner_user_id: '7770001' }]; };
  const s = screen(t); await s.open('/setup/phone'); await start(s); await s.until((x) => /Send me a test message/.test(x), 'connected', 25000); assert.equal(most, 1); assert.equal(asked, 2);
});
test('a code that is really over says so', opts, async () => {
  t.telegram = () => [410, { detail: 'Telegram setup expired. Start a new setup.' }]; const s = screen(t); await s.open('/setup/phone'); await start(s);
  await s.until((x) => /Telegram setup expired/.test(x), 'the reason'); assert.ok(s.has('Get a new code')); assert.ok(s.has('Do it another way'));
});
test('a token Telegram does not know is refused, and nothing is saved', opts, async () => {
  t.noSuchBot = true; const r = await t.api('POST', '/api/setup/phone/token', { token: TOKEN }); t.noSuchBot = false;
  assert.equal(r.status, 400); assert.match(r.json.error, /doesn’t know that token/); assert.equal(t.phones.length, 0);
});

test('Photon is set up on the page: your number, their code, and you send the first text', opts, async () => {
  const s = screen(t); await s.open('/setup/phone'); await s.until((x) => /ready in two minutes/.test(x), 'the choices'); s.all('button.choice')[1].click();
  await s.until((x) => /Your mobile number/.test(x), 'the question'); s.type('Your mobile number', '(555) 555-0101'); s.press('Continue');
  await s.until((x) => /WXYZ-1234/.test(x), 'the code'); assert.equal(t.phones.length, 0, 'nothing is on before your OK'); t.photon.ok = true;
  await s.until((x) => /Now send it the first text/.test(x), 'the number', 30000); assert.match(s.text(), /\+15555550199/); assert.doesNotMatch(s.text(), /photon-secret|photon-sign-in/);
  assert.deepEqual(t.photon.keys, ['pr1'], 'another Hermes of yours keeps its key'); assert.notEqual(t.photon.made, 'Hermes Agent');
  assert.equal(t.photon.env.PHOTON_ALLOWED_USERS, '+15555550101'); assert.equal(t.env.PHOTON_HOME_CHANNEL, '+15555550101'); assert.equal(t.photon.user.phoneNumber, '+15555550101');
  t.photon.talked = true; await s.until((x) => /Send me a test message/.test(x), 'connected', 20000);
});
test('a No at Photon says so, and a wrong number never leaves the app', opts, async () => {
  const wrong = await t.api('POST', '/api/setup/phone/photon', { phone: '12345' }); assert.equal(wrong.status, 400); assert.match(wrong.json.error, /area code/);
  const r = await t.api('POST', '/api/setup/phone/photon', { phone: '+44 20 7946 0958' }); assert.equal(r.status, 200); assert.equal(r.json.device_code, undefined);
  t.photon.said = 'access_denied'; const no = await t.api('GET', `/api/setup/phone/photon/${r.json.id}`); assert.equal(no.status, 410); assert.match(no.json.error, /pressed No/); assert.equal(t.phones.length, 0);
});
