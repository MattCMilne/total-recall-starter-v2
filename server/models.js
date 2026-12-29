// The models worth choosing, by the names people know. An account can offer twenty, half of them old.
// From each family you get the newest your account has, so this list keeps itself up to date.
const VERSION = String.raw`(\d+)(?:[.-](\d{1,2}))?`;
const claude = (family) => new RegExp(`^claude-${family}-${VERSION}(?:-\\d{8})?$`);
const FAMILIES = [
  { name: 'Opus', is: claude('opus'), high: 'Careful planning, writing and complex work. The one to start with.', max: 'Thinks as hard as it can, for big decisions. Slower, and uses up your limit faster.' },
  { name: 'Fable', is: claude('fable'), high: 'Advice, writing and technical work on long or complex requests.', max: 'For long documents and difficult questions. Slower, and uses up your limit faster.' },
  { name: 'Sonnet', is: claude('sonnet'), high: 'Quick, everyday work. Easier on your limit than Opus.' },
  { name: 'Astra', is: new RegExp(`^gpt-${VERSION}-astra$`), high: 'ChatGPT’s strongest, for complex work.', max: 'Thinks as hard as it can. Slower, and uses up your limit faster.' },
  { name: 'Sol', is: new RegExp(`^gpt-${VERSION}-sol$`), high: 'A strong everyday choice for getting things done.' },
  { name: 'Grok', is: new RegExp(`^grok-${VERSION}$`), high: 'Good as a second AI. We wouldn’t make it your main one.' },
];
const OLDER = [[new RegExp(`^claude-([a-z]+)-${VERSION}(?:-\\d{8})?$`), 1, 2, 3], [new RegExp(`^gpt-${VERSION}-([a-z]+)(?:-\\d+k)?$`), 3, 1, 2], [new RegExp(`^(grok)-${VERSION}$`), 1, 2, 3]];
const CLAUDE_PLAN = 'claude-subscription-directsdk-experimental';
const PAYS = { [CLAUDE_PLAN]: 'Uses your Claude plan and its limits.', 'openai-codex': 'Uses your ChatGPT plan and its limits.', 'xai-oauth': 'Uses your Grok plan and its limits.' };
const ORDER = ['Claude', 'ChatGPT', 'Grok']; // our pick on top, like on the page where you connect one
const place = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const bare = (id) => String(id || '').replace(/^.*\//, '').replace(/\[1m\]$/, '');
const big = (word) => word[0].toUpperCase() + word.slice(1);

/** "claude-opus-5-6[1m]" with effort "high" is "Opus 5.6 · High". A name it doesn't know stays as it is. */
export function modelName(id, effort) {
  let name = String(id || '');
  for (const [is, family, major, minor] of OLDER) { const m = is.exec(bare(id)); if (m) { name = `${big(m[family])} ${m[major]}${m[minor] ? `.${m[minor]}` : ''}`; break; } }
  return name && effort ? `${name} · ${big(effort)}` : name;
}

/** The newest of one family. The same model with the long memory goes first. */
function newest(models, { is }) {
  return models.map((id) => ({ id, v: is.exec(bare(id)) })).filter((x) => x.v)
    .sort((a, b) => b.v[1] - a.v[1] || (b.v[2] || 0) - (a.v[2] || 0) || b.id.endsWith('[1m]') - a.id.endsWith('[1m]'))[0]?.id || '';
}
export const newestOpus = (models) => newest(models, FAMILIES[0]);
/** How hard a model starts out thinking: High, for every model on the short list. */
export const startEffort = (id) => (FAMILIES.some((f) => f.is.test(bare(id))) ? 'high' : null);

/** One short list per connected account. `now` is what your agent uses, and it is always on the list, also when it is an old one. */
export function choices(accounts, now = {}) {
  // Signing in to Claude shows up as two accounts: your plan, and the same sign-in as if it were a key. You only want the first.
  const plan = accounts.some((a) => a.slug === CLAUDE_PLAN);
  return accounts.filter((a) => !(plan && a.slug === 'anthropic' && now.provider !== 'anthropic')).sort((a, b) => place(a.name) - place(b.name)).map(({ slug, name, models }) => {
    const pays = PAYS[slug] || `Billed by use on your ${name} key.`;
    const list = FAMILIES.flatMap((f) => { const model = newest(models, f); return model ? ['high', 'max'].filter((e) => f[e]).map((effort) => ({ model, effort, label: modelName(model, effort), about: f[effort], pays })) : []; });
    if (!list.length) list.push(...models.slice(0, 8).map((model) => ({ model, effort: null, label: modelName(model), about: '', pays })));
    const mine = now.provider === slug && now.model;
    if (mine && !list.some((c) => c.model === now.model && c.effort === (now.effort || null))) list.unshift({ model: now.model, effort: now.effort || null, label: modelName(now.model, now.effort), about: 'What it uses now.', pays });
    return { slug, name, choices: list.map((c) => ({ ...c, now: Boolean(mine && c.model === now.model && c.effort === (now.effort || null)) })) };
  });
}
