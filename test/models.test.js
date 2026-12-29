// Choosing a model: the good ones by the names people know, never the whole catalog.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { choices, modelName, newestOpus, startEffort } from '../server/models.js';
import { startApp, opts as needs, DB } from './kit.js';
import { screen, canShow } from './screen.js';

const PLAN = 'claude-subscription-directsdk-experimental';
// What three real accounts offered on December 28, 2026.
const REAL = [
  { slug: 'anthropic', name: 'Claude', models: ['claude-fable-5-2', 'claude-fable-5-1', 'claude-fable-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-4-8', 'claude-opus-4-5-20251101', 'claude-sonnet-4-5-20250929', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001', 'claude-opus-5-6', 'claude-sonnet-5-6'] },
  { slug: 'openai-codex', name: 'ChatGPT', models: ['gpt-6.3-astra', 'gpt-6.3-astra-900k', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.2-sol-900k', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra-900k', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-luna-900k'] },
  { slug: PLAN, name: 'Claude', models: ['claude-sonnet-5-6[1m]', 'claude-sonnet-5-5[1m]', 'claude-haiku-4-5-20251001', 'claude-opus-5-6[1m]', 'claude-opus-5-5[1m]', 'claude-opus-4-8[1m]', 'claude-fable-5-2[1m]', 'claude-fable-5', 'claude-opus-4-6'] },
];
const labels = (list) => list.map((a) => [a.name, a.choices.map((c) => c.label)]);

test('forty-odd models become a short list with names you can read', () => {
  const list = choices(REAL, { provider: PLAN, model: 'claude-opus-5-6[1m]', effort: 'high' });
  assert.deepEqual(labels(list), [['ChatGPT', ['Astra 6.3 · High', 'Astra 6.3 · Max', 'Sol 6.2 · High']], ['Claude', ['Opus 5.6 · High', 'Opus 5.6 · Max', 'Fable 5.2 · High', 'Fable 5.2 · Max', 'Sonnet 5.6 · High']]]);
  assert.deepEqual(list.flatMap((a) => a.choices.filter((c) => c.now).map((c) => c.label)), ['Opus 5.6 · High']);
  assert.ok(list.every((a) => a.choices.every((c) => c.about && c.pays && !/claude-|gpt-|\[1m\]/.test(c.label + c.about + c.pays))));
});
test('next month’s model gets on the list by itself, and the old one goes', () => {
  const later = [{ slug: PLAN, name: 'Claude', models: ['claude-opus-5-6[1m]', 'claude-opus-5-10[1m]', 'claude-opus-6[1m]'] }];
  assert.deepEqual(labels(choices(later)), [['Claude', ['Opus 6 · High', 'Opus 6 · Max']]]); assert.equal(newestOpus(['claude-opus-5-6', 'claude-opus-5-10']), 'claude-opus-5-10');
});
test('what it uses now stays on the list, also when it is old or was never given a strength', () => {
  const now = (model, effort) => choices(REAL, { provider: PLAN, model, effort })[1].choices.find((c) => c.now);
  assert.equal(now('claude-opus-4-6').label, 'Opus 4.6'); assert.equal(now('claude-opus-5-6[1m]').label, 'Opus 5.6'); assert.equal(now('claude-opus-5-6[1m]', 'max').label, 'Opus 5.6 · Max');
});
test('a Claude key without a plan keeps its place, and so does an account with models nobody here knows', () => {
  const key = choices(REAL.slice(0, 1))[0]; assert.equal(key.choices[0].label, 'Opus 5.6 · High'); assert.match(key.choices[0].pays, /Billed by use on your Claude key/);
  assert.ok(choices(REAL, { provider: 'anthropic', model: 'claude-opus-5-6' }).some((a) => a.slug === 'anthropic'));
  assert.deepEqual(labels(choices([{ slug: 'custom', name: 'Mine', models: ['llama-9'] }])), [['Mine', ['llama-9']]]);
  assert.equal(modelName('gpt-6-astra-900k'), 'Astra 6'); assert.equal(modelName('claude-haiku-4-5-20251001'), 'Haiku 4.5'); assert.equal(modelName(null), ''); assert.equal(startEffort('claude-opus-5-6[1m]'), 'high'); assert.equal(startEffort('llama-9'), null);
});

const opts = canShow ? needs : { skip: 'this one needs Node 22.15 or newer' };
let t;
before(async () => { if (DB && canShow) { t = await startApp({ admin: true }); await t.api.login(); t.offers = REAL.map((p) => ({ ...p })); } });
after(() => t?.stop());
test('the picker: one dropdown, and choosing sets the model and how hard it thinks', opts, async () => {
  t.chosen = { provider: PLAN, model: 'claude-opus-5-6[1m]' }; t.config.agent = { reasoning_overrides: { 'claude-opus-5-6[1m]': 'high' } };
  await fetch(`${t.base}/api/setup?fresh=1`, { headers: { cookie: t.api.cookie() } });
  const s = screen(t); await s.open('/chat'); await s.until((x) => /Opus 5\.6 · High/.test(x), 'the readable name under the box');
  s.all('button.model')[0].click(); await s.until((x) => /Compare models/.test(x), 'the picker');
  assert.doesNotMatch(s.text(), /claude-|gpt-|900k|2025/); assert.equal(s.all('.models select').length, 1);
  const pick = s.all('.models option').find((o) => o.textContent === 'Astra 6.3 · Max'); assert.ok(pick);
  const select = s.all('.models select')[0]; select.value = pick.value ?? pick.getAttribute('value'); select.fire('change');
  await s.until((x) => /Now thinking with Astra 6\.3 · Max/.test(x), 'the switch');
  assert.equal(t.chosen.provider, 'openai-codex'); assert.equal(t.chosen.model, 'gpt-6.3-astra'); assert.equal(t.config.agent.reasoning_overrides['gpt-6.3-astra'], 'max');
  const r = await t.api('POST', '/api/setup/brain/model', { provider: PLAN, model: 'claude-opus-5-6[1m]', effort: 'everything' }); assert.equal(r.status, 400); assert.equal(t.chosen.model, 'gpt-6.3-astra', 'and nothing changed');
});
