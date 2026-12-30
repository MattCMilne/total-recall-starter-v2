// Your brand: a logo goes in, the app takes its colors, and an exact color code works too.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, opts } from './kit.js';
import { screen, canShow } from './screen.js';
import { colorsIn } from '../server/logo-colors.js';

const open = []; after(async () => { for (const t of open) await t.stop(); });
const start = async () => { const t = await startApp(); open.push(t); await t.api.login(); return t; };
const svg = (inside, w = 200, h = 200) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inside}</svg>`;
const send = (t, body, type = 'image/svg+xml', cookie = t.api.cookie()) => fetch(`${t.base}/api/logo`, { method: 'PUT', headers: { cookie, origin: t.base, 'content-type': type }, body });
const brandOf = async (t) => (await t.api('GET', '/api/me')).json.settings.brand;

test('white, black and gray are not brand colors', () => {
  const dots = (...list) => Uint8Array.from(list.flatMap(([n, ...c]) => Array.from({ length: n }, () => c).flat()));
  assert.deepEqual(colorsIn(dots([60, 255, 255, 255, 255], [20, 200, 30, 30, 255], [10, 20, 60, 160, 255], [30, 90, 90, 90, 255])).colors, ['#C81E1E', '#143CA0']);
  assert.deepEqual(colorsIn(dots([50, 0, 0, 0, 255], [50, 255, 255, 255, 255])).colors, []);
  assert.deepEqual(colorsIn(dots([100, 142, 224, 80, 255], [10, 71, 112, 40, 255])).colors, ['#8EE050'], 'the soft edge of a letter is not a color of its own');
  assert.deepEqual(colorsIn(dots([100, 143, 23, 19, 255], [60, 200, 32, 28, 255])).colors, ['#C8201C'], 'a logo with a shadow side gives its bright color');
});

test('a logo goes in, and the app, the icon and the page to sign in follow it', opts, async () => {
  const t = await start(); const letters = (await t.api('GET', '/icon.svg')).text;
  const r = await send(t, svg('<rect width="200" height="200" fill="#C8201C"/><circle cx="100" cy="100" r="50" fill="#14284B"/>')); assert.equal(r.status, 200);
  const b = await brandOf(t); assert.deepEqual([b.accent, b.second, b.ground], ['#C8201C', '#14284B', '']); assert.deepEqual(b.logoColors, ['#C8201C', '#14284B']); assert.match(b.logo, /^[0-9a-f]{12}$/); assert.equal(b.logoWide, false);
  const png = await fetch(`${t.base}/logo`); assert.equal(png.status, 200); assert.equal(png.headers.get('content-type'), 'image/png');
  assert.notEqual((await t.api('GET', '/icon.svg')).text, letters); assert.equal((await fetch(`${t.base}/icon-180.png`)).status, 200);
  const hello = await (await fetch(`${t.base}/api/hello`)).json(); assert.equal(hello.logo, b.logo); assert.equal(hello.second, '#14284B');
  // Nobody can put a logo's address in by hand, and taking it out gives the letters back while the colors stay.
  await t.api('PUT', '/api/settings', { brand: { logo: '../../x', logoColors: ['red'] } }); assert.equal((await brandOf(t)).logo, b.logo);
  await t.api('DELETE', '/api/logo'); const gone = await brandOf(t); assert.equal(gone.logo, ''); assert.equal(gone.accent, '#C8201C'); assert.equal((await fetch(`${t.base}/logo`)).status, 404);
});

test('a black logo keeps your colors, white letters get a dark plate, and other files are refused', opts, async () => {
  const t = await start(); await t.api('PUT', '/api/settings', { brand: { accent: '#0E8A6A', second: '#C2410C' } });
  assert.equal((await send(t, svg('<rect width="600" height="100" fill="#000"/>', 600, 100))).status, 200); let b = await brandOf(t); assert.deepEqual([b.accent, b.second, b.logoWide], ['#0E8A6A', '#C2410C', true]);
  await send(t, svg('<circle cx="100" cy="100" r="80" fill="#fff"/>')); b = await brandOf(t); assert.equal(b.logoPlate, 'dark');
  assert.equal((await send(t, 'hello', 'text/plain')).status, 400); assert.equal((await send(t, svg(''), 'image/svg+xml', '')).status, 401);
});

test('exact color codes in Settings, and a wrong one changes nothing', { ...opts, skip: opts.skip || (!canShow && 'this Node is too old') }, async () => {
  const t = await start(); const s = screen(t); await s.open('/settings'); await s.until((x) => /Your logo/.test(x));
  const code = (name) => s.all('input').find((x) => x.getAttribute('aria-label') === `${name} code`); const type = (name, v) => { const i = code(name); i.value = v; i.fire('change'); };
  type('Main color', 'c8201c'); await s.until(() => code('Main color').value === '#C8201C', 'the main color'); type('Second color', '#19f'); await s.until(() => code('Second color').value === '#1199FF', 'the second color');
  type('Background', 'navy'); assert.equal(code('Background').value, ''); let b = await brandOf(t); assert.deepEqual([b.accent, b.second, b.ground], ['#C8201C', '#1199FF', '']);
  type('Second color', ''); for (let i = 0; i < 50 && (b = await brandOf(t)).second; i++) await new Promise((r) => setTimeout(r, 60)); assert.equal(b.second, ''); assert.equal(code('Second color').value, '');
});

test('a new chat greets you by the time of day', { ...opts, skip: opts.skip || (!canShow && 'this Node is too old') }, async () => {
  const t = await start(); const s = screen(t); await s.open('/chat'); await s.until((x) => /morning|afternoon|evening|Welcome back|Hey|Working late|Still at it/i.test(x), 'a greeting'); assert.doesNotMatch(s.text(), /NAME|What do you need\?/);
});
