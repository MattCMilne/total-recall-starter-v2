// Setup: ten steps. Each one ends with an audit that tests the real thing, so a check mark means it works.
import { h, fill, icon, api, toast, oops, doing, field, dialog, copy, plural, when } from '../ui.js';
import { auditBox } from './audit.js';
import { app, go, onLive, refreshSetup, drawFrame } from '../app.js';
import { bringPanel } from './library.js';
import { personForm } from './people.js';
import { chooseModel, switchModel } from './model.js';

const WHY = {
  live: 'Railway hosts your app, agent and database. AI Command Center has your interview, blueprint and lessons. It tracks progress once you connect your app.',
  brain: 'Connect the AI your operator will use. This is separate from signing in to your builder. Claude, ChatGPT and Grok connect with your normal sign-in.',
  you: 'A name, a voice and your rules. This is what makes it yours instead of another chatbot.',
  hello: 'Try it the way you will really use it.',
  phone: 'Text it like you text anyone. It texts you back, and your morning brief lands there too.',
  history: 'Everything you ever asked ChatGPT or Claude becomes something your agent can look up. Passwords and card numbers are taken out before anything is saved.',
  people: 'Your agent reads someone’s page before it writes to them. Start with the people you talk to most.',
  mirror: 'It reads your whole history and tells you what it sees. Every point comes with your own words and the date.',
  mornings: 'One short text before your day starts, and one health check a week so problems never sit quietly.',
  job: 'Choose one builder, Claude or Codex, to build and test this job with you. Your operator does the work. You review each result and decide what happens next.',
};
const AI = {
  you: 'the name, the voice and the rules', people: 'your people', job: 'your first real job', mirror: 'the Mirror', history: 'your history', phone: 'your phone', brain: 'the AI account', hello: 'your first chat', mornings: 'your mornings', live: 'the connection',
};

export async function show(main, id) {
  let s = app.setup || await refreshSetup();
  if (!s) throw new Error('Your app could not check the setup. Try again in a moment.');
  const key = id || s.next || 'live';
  const step = s.steps.find((x) => x.key === key);
  if (!step) { go('/setup', { replace: true }); return {}; }
  const side = h('nav.stepper', { 'aria-label': 'Steps' });
  const pane = h('div.pane');
  const drawSide = () => fill(side, h('p.note', `${s.done} of ${s.of} done`), s.steps.map((x) => h('a', { href: `/setup/${x.key}`, 'aria-current': x.key === key ? 'step' : null, class: x.done ? 'did' : '' }, h('span.num', x.done ? icon('check') : String(x.n)), h('span', x.title))));
  drawSide();
  const status = h('p.now');
  const nextBar = h('div.nextbar');
  const drawNow = () => {
    const x = s.steps.find((y) => y.key === key);
    fill(status, h(`i.dot${x.done ? '.ok' : x.works ? '.warn' : ''}`), x.now);
    status.className = `now${x.done ? ' ok' : ''}`;
    const after = s.steps.find((y) => !y.done && y.n > x.n) || s.steps.find((y) => !y.done && y.key !== key);
    fill(nextBar, x.done && s.course ? h('a.button.primary.big', { href: s.course, target: '_blank', rel: 'noopener' }, 'Back to your next lesson') : x.done && after ? h('a.button.primary.big', { href: `/setup/${after.key}` }, `Next: ${after.title}`) : x.done ? h('a.button.primary.big', { href: '/' }, 'All done. Go to Home') : null,
      !x.done && !s.course && after && x.n > 5 ? h('a.quiet', { href: `/setup/${after.key}` }, 'Come back to this later') : null);
  };
  const refresh = async () => { const n = await refreshSetup(true); if (n) { s = n; drawSide(); drawNow(); audit.look(); } return s; };
  const body = h('div.step-body');
  const audit = auditBox(step, { get step() { return s.steps.find((x) => x.key === key); }, refresh });
  fill(pane, h('p.step-of', `Step ${step.n} of ${s.of}`), h('h1', step.title), h('p.lead', WHY[key]), s.course ? h('div.result', h('div.grow', h('strong', 'Your lesson leads'), h('small', 'Do here what it asks, then go back to it.')), h('a.button', { href: s.course, target: '_blank', rel: 'noopener' }, 'Open my lesson')) : null, status, key === 'job' ? withAi(step) : null, body, audit.el, nextBar, key === 'job' ? null : withAi(step));
  fill(main, h('div.wrap.wide.setup', side, pane));
  drawNow();
  const stop = await STEPS[key](body, { get s() { return s; }, refresh, drawNow }) || null;
  refresh();
  const off = onLive((ev) => { if (ev.type === 'audit' && ev.step === key) audit.show(ev); if (ev.type === 'setup-loaded' && app.setup !== s) { s = app.setup; drawSide(); drawNow(); audit.look(); } if (ev.type === 'back') refresh(); });
  return { leave: () => { off(); stop?.(); } };
}

/** The same step, done together with Claude or Codex. And the other way round: you did it, they check it. */
function withAi(step) {
  const what = `step ${step.n} (${AI[step.key]})`; const read = `Read ${location.origin}/builder/help first and pair with my app.`;
  const box = (title, text, line) => h('div.ai-line', h('strong', title), h('p', text), h('div.copybox', h('code', line), h('button', { onclick: () => copy(line, 'Copied. Paste it into Claude or Codex, in the desktop app') }, icon('copy'), 'Copy')));
  if (step.key === 'job') {
    const prompt = `Build and test my first job with me in Step ${step.n}, “${step.title}”. ${read} Confirm the app and job from my plan, then agree on the rules and what needs my OK. Save one skill. Guide me through two different real cases in my operator chat. Wait for my review after each. Have me record each run there. Fix the skill and retest until the latest result needs no changes. Run its audit with me. No sending, scheduling or deployment.`;
    return h('details.withai', { open: true }, h('summary', 'First, hand the job to your builder'),
      box('Copy this into your chosen builder', 'Use one builder throughout. Open its pairing link, check the app address, permissions and matching code, then press Allow only if you started the request.', prompt),
      h('p.note', 'Already paired? Continue in that same builder conversation. Keep passwords and keys out of chat.'),
      h('details', h('summary', 'Already built it with your builder?'), box('Check the job together', 'Ask that same builder to verify the saved skill and reviewed cases.', `Audit ${what} with me. ${read} Check the skill, both reviewed cases and my approval rules. Show me what passed. Ask before changing anything.`)));
  }
  return h('details.withai', h('summary', 'Work on this step with Claude or Codex'),
    h('p.note', 'Use one builder for this course. Open Claude or Codex in its desktop app, not the website, and paste one of these prompts.'),
    box('Help me do it', 'It sees where you are and walks you through, one small thing at a time.', `Help me with ${what} of my Total Recall setup. ${read} Look at where I am, then take me through it one small step at a time. Audit it with me at the end.`),
    box('Audit what I did', 'A second pair of eyes. It runs the same tests, looks at what a test can’t see, and signs the step off.', `Audit ${what} of my Total Recall. ${read} Run the audit, then check yourself what the tests can’t see. Tell me in plain words what passed and what didn’t. Ask me before you change anything. Sign it off only if it is right.`));
}

/** A step by its name. The numbers are only there to count along, and they can move. */
const at = (c, key) => c.s.steps.find((x) => x.key === key);

/** Starts the first conversation, and takes you there. */
const meetButton = (plan) => doing('button.primary.big', plan.agent.named === false ? 'Meet your operator' : `Meet ${plan.agent.name}`, async () => { const r = await api('/api/meet', { method: 'POST' }); go(`/chat/${r.chat}`); }, 'Waking it up…');

const STEPS = {
  // ---------- 1 ----------
  live(el, c) {
    fill(el, h('ul.checks', [['Your app', true, 'You are looking at it.'], ['Your agent', at(c, 'live').works, at(c, 'live').works ? 'Awake and answering.' : at(c, 'live').now], ['Your memory', true, 'Your own database, with search built in.']].map(([a, ok, b]) => h('li', h(`i.dot.${ok ? 'ok' : 'warn'}`), h('span', h('strong', a), h('small', b))))),
      at(c, 'live').works ? null : h('div.row', doing('button.primary', 'Check again', c.refresh, 'Checking…')),
      h('p.note', 'Put this address in your bookmarks: ', h('strong', location.host)));
  },

  // ---------- 2 ----------
  brain(el, c) {
    let timer = null;
    const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', grok: 'Grok' }; const SLUGS = { claude: 'claude-subscription-directsdk-experimental', chatgpt: 'openai-codex', grok: 'xai-oauth' };
    const draw = () => {
      const b = c.s.brain;
      const choose = h('div.choices',
        h('button.choice', { onclick: () => signIn('claude') }, h('strong', 'I pay for Claude (our pick)'), h('span', 'Connects with your normal sign-in. It starts on the newest Opus and uses your plan, which has limits.')),
        h('button.choice', { onclick: () => signIn('chatgpt') }, h('strong', 'I pay for ChatGPT'), h('span', 'Check what your plan covers before signing in. Then use a code to connect.')),
        h('button.choice', { onclick: () => signIn('grok') }, h('strong', 'I pay for Grok'), h('span', 'Connects with your normal sign-in. Better as a second AI than as your main one.')));
      // An account that doesn't answer gets its way back right here, not in a list further down.
      const who = Object.keys(SLUGS).find((x) => SLUGS[x] === b.provider);
      const again = who && b.test && !b.test.ok ? h('div.row', h('button.primary', { onclick: () => signIn(who) }, `Sign in to ${NAMES[who]} again`)) : null;
      if (!b.model) return fill(el, h('h2', 'Pick one'), h('p', 'You only need one, even if you pay for all of them. If you have Claude, we suggest that. You can add another later.'), choose);
      fill(el, h('div.result', h(`i.dot.${b.test?.ok ? 'ok' : b.test ? 'bad' : 'warn'}`), h('div.grow', h('strong', b.label || b.model), h('small', b.test?.ok ? `Answered in ${(b.test.ms / 1000).toFixed(1)} seconds, ${when(b.test.at)}.` : b.test?.error || 'Not tested yet.')),
        doing('button', 'Test', async () => { const r = await api('/api/setup/brain/test', { method: 'POST' }); toast(r.ok ? 'It answers' : r.error, { ms: 5000 }); await c.refresh(); draw(); }, 'Asking it…'), h('button', { onclick: pick }, 'Change model')), again,
      h('h2', 'A backup brain'), h('p', b.backup ? `When ${b.label || b.model} is out, ${b.backup.label || b.backup.model} takes over.` : 'If your AI account hits its limit, your agent goes quiet until it resets. Connect a second account and it carries on.'),
      h('div.row', b.backup ? doing('button', 'Remove the backup', async () => { await api('/api/setup/brain/backup', { body: { provider: null } }); await c.refresh(); draw(); }, 'Removing…') : null, h('button', { onclick: () => addBackup(b) }, b.backup ? 'Change it' : 'Add a backup')),
      h('details', h('summary', 'Connect another account'), h('p.note', 'Optional. One is enough to go on with the next step.'), choose));
    };
    async function signIn(who, backup = false) {
      const name = NAMES[who]; let page = null; const said = h('p.note');
      const box = h('div'); const shut = dialog(`Sign in with ${name}`, box);
      fill(box, h('p.note', who === 'claude' ? 'Getting your sign-in page…' : 'Getting your code…'));
      try {
        const r = await api(`/api/setup/brain/${who}`, { method: 'POST' });
        if (who !== 'claude') fill(box, h('ol.how', h('li', 'Copy this code. ', h('button.code', { onclick: () => copy(r.code, 'Code copied') }, r.code, icon('copy'))), h('li', h('a.button.primary', { href: r.url, target: '_blank', rel: 'noopener' }, `Open the ${name} sign-in page`)), h('li', 'Paste the code there and press Continue. Then come back here.')), h('p.note', h('i.dot.live'), 'Waiting for you to finish over there.'));
        clearInterval(timer);
        timer = setInterval(async () => {
          if (!box.isConnected) return clearInterval(timer);
          const p = await api(`/api/setup/brain/${who}/${r.id}`).catch((err) => ({ status: 'error', error: err.message }));
          if (p.status === 'waiting') { if (who === 'claude') { if (p.url && !page) { page = p.url; claudePage(box, r.id, page, said); } said.textContent = p.note || ''; } return; }
          clearInterval(timer);
          if (p.status !== 'done') { fill(box, h('p', p.error || 'That did not finish. Start again.'), h('div.row', h('button.primary', { onclick: () => { shut(); signIn(who, backup); } }, 'Try again'))); return; }
          if (backup) return useAsBackup(who, box, shut);
          shut(); toast(p.brain?.ok === false ? p.brain.error : `${name} is connected`, { ms: 5000 }); await c.refresh(); draw();
        }, 3000);
      } catch (err) { fill(box, h('p', err.message), h('p.note', 'Close this and try again in a minute.')); }
    }
    /** Claude works the other way round: you sign in over there, it shows you a code, and the code comes back here. */
    function claudePage(box, id, url, said) {
      const code = h('input', { type: 'password', autocomplete: 'off', placeholder: 'The code from the Claude page' });
      fill(box, h('ol.how', h('li', h('a.button.primary', { href: url, target: '_blank', rel: 'noopener' }, 'Open the Claude sign-in page')), h('li', 'Sign in and allow it. Claude shows you a code. Copy it.'), h('li', 'Come back and paste it here.')),
        field('Paste the code here', code, 'Only here. Never in a chat.'), said,
        h('div.row.end', doing('button.primary', 'Connect', async () => { await api(`/api/setup/brain/claude/${id}/code`, { body: { code: code.value.trim() } }); code.value = ''; said.textContent = 'Checking the code…'; }, 'Sending the code…')));
    }
    const models = (title, note, use, more) => chooseModel(title, note, async (provider, choice) => { await use(provider, choice); await c.refresh(); draw(); }, more);
    const pick = () => models('Choose a model', 'Each one uses your own plan and its limits.', switchModel);
    /** The same three sign-ins as above, without the one it already thinks with. One that is connected says so, and needs no second sign-in. */
    const addBackup = async (b) => {
      const box = h('div', h('p.note', h('i.dot.live'), 'Looking at what is connected…')); const shut = dialog('Add a backup brain', box);
      const have = await api('/api/setup/brain/options').catch(() => []); if (!box.isConnected) return;
      const on = (who) => have.some((a) => a.slug === SLUGS[who]);
      fill(box, h('p', 'A second plan you already pay for. It takes over when your main one hits its limit.'),
        h('div.choices', Object.keys(NAMES).filter((who) => SLUGS[who] !== b.provider).map((who) => (on(who)
          ? h('button.choice', { type: 'button', onclick: () => useAsBackup(who, box, shut) }, h('strong', `Use ${NAMES[who]} as backup`), h('span', b.backup?.provider === SLUGS[who] ? 'Already connected, and it is your backup now.' : 'Already connected. No second sign-in.'))
          : h('button.choice', { type: 'button', onclick: () => { shut(); signIn(who, true); } }, h('strong', `I pay for ${NAMES[who]}`), h('span', 'Sign in once, and it becomes your backup.'))))));
    };
    /** Your agent restarts to take it in, so this takes a while. The box says so, and stays until it can say how it ended. */
    async function useAsBackup(who, box, shut) {
      fill(box, h('p.note', { role: 'status' }, h('i.dot.live'), 'Saving your backup. This can take up to a minute.'));
      try { await api('/api/setup/brain/backup', { body: { provider: SLUGS[who] } }); } catch (err) {
        if (!box.isConnected) return oops(err);
        return fill(box, h('p', err.message), h('p.note', `${NAMES[who]} is still connected. Only the backup was not saved.`), h('div.row.end', h('button.primary', { type: 'button', onclick: () => useAsBackup(who, box, shut) }, 'Try again')));
      }
      await c.refresh(); draw(); const main = c.s.brain.label || 'your main AI';
      if (!box.isConnected) return toast(`${NAMES[who]} is your backup`, { ms: 5000 });
      fill(box, h('div.result', { role: 'status' }, h('i.dot.ok'), h('div.grow', h('strong', `${NAMES[who]} is your backup`), h('small', `When ${main} hits its limit, ${NAMES[who]} takes over.`))), h('div.row.end', h('button.primary', { type: 'button', onclick: shut }, 'Done')));
    }
    draw();
    return () => clearInterval(timer);
  },

  // ---------- 3 ----------
  you(el, c) {
    const plan = c.s.plan;
    const link = h('input', { type: 'url', placeholder: 'https://app.aicommandcenter.io/blueprint/…' });
    const FROM = 'This came from your interview. Read it, change anything that isn’t right, then save it at the bottom.'; const empty = () => edit({ owner: { name: c.s.owner || '' }, agent: {}, rules: {} });
    /** The course page brought your blueprint along, so it is simply there. Nothing is saved until you press Save. */
    const bring = async () => {
      fill(el, h('p.note', h('i.dot.live'), 'Getting your blueprint…'));
      try { const r = await api('/api/setup/blueprint', { body: {} }); edit(r.plan, FROM, true); } catch (err) { start(); el.prepend(h('p.note', err.message)); }
    };
    const start = () => fill(el, h('div.choices.two',
      h('div.choice', h('strong', 'I did the interview'), h('span', 'Paste the link to your blueprint from AI Command Center.'), link, doing('button.primary', 'Read it', async () => { const r = await api('/api/setup/blueprint', { body: { link: link.value } }); edit(r.plan, FROM); }, 'Reading…')),
      h('div.choice', h('strong', 'I’ll fill it in here'), h('span', 'Takes about five minutes.'), h('button', { onclick: empty }, 'Start'))));
    const lines = (v) => (v || []).join('\n');
    function edit(p, note, brought) {
      const f = {
        me: h('input', { value: p.owner?.name || '', maxlength: 60 }), about: h('textarea', { rows: 3, maxlength: 700 }), name: h('input', { value: p.agent?.named === false ? '' : p.agent?.name || '', maxlength: 40 }), swears: h('input', { type: 'checkbox' }),
        voice: h('textarea', { rows: 2, maxlength: 400, placeholder: 'Dry, quick, a little funny. Never cheesy.' }), avoid: h('textarea', { rows: 2, placeholder: 'One per line' }),
        ask: h('textarea', { rows: 3, placeholder: 'Changing anything on my calendar' }), never: h('textarea', { rows: 3, placeholder: 'Quote a price to a customer' }), alone: h('textarea', { rows: 3, placeholder: 'Drafting replies to new leads' }),
        star: h('input', { value: p.northStar || '', maxlength: 300, placeholder: 'Home by six, every day' }),
      };
      f.about.value = p.owner?.about || ''; f.voice.value = p.agent?.voice || ''; f.swears.checked = p.agent?.swears !== false; f.avoid.value = lines(p.agent?.avoid); f.ask.value = lines(p.rules?.ask); f.never.value = lines(p.rules?.never); f.alone.value = lines(p.rules?.alone);
      const read = () => ({ ...p, owner: { name: f.me.value, about: f.about.value }, agent: { name: f.name.value, voice: f.voice.value, avoid: f.avoid.value.split('\n'), swears: f.swears.checked }, rules: { ask: f.ask.value.split('\n'), never: f.never.value.split('\n'), alone: f.alone.value.split('\n') }, northStar: f.star.value });
      fill(el, note ? h('p.note', note, brought ? [' ', h('button.link', { onclick: empty }, 'Start empty instead')] : null) : null, h('div.form', h('h2', 'You'), field('Your first name', f.me), field('What should it know about you?', f.about, 'Your work, who depends on you, what you are trying to get to.'), field('What are you aiming for?', f.star),
        h('h2', 'Your agent'), field('Its name', f.name, 'No idea yet? Leave it empty and pick one together when you meet.'), field('How should it talk?', f.voice, 'It’s already quick, warm and a little funny. Say what you’d change.'), field('Words it should never use', f.avoid), h('label.row', f.swears, h('span', 'It may swear now and then, only with you')),
        h('h2', 'Your rules'), h('p.note', 'Already in there: it asks before sending, spending or deleting anything, and it never keeps a password.'), field('Also ask me first before', f.ask, 'One per line'), field('Never', f.never, 'One per line'), field('Just do it, no need to ask', f.alone, 'One per line')),
      h('div.row', doing('button.primary.big', 'Save and wake it up', async () => { await api('/api/setup/plan', { body: { plan: read() } }); await c.refresh(); drawFrame(); toast('Saved'); done(); }, 'Saving…'),
        h('button', { onclick: async () => { try { const r = await api('/api/setup/plan/preview', { body: { plan: read() } }); dialog('What it will read', h('div', h('h3', 'Who it is'), h('pre.paper', r.soul), h('h3', 'House rules'), h('pre.paper', r.rules)), { wide: true }); } catch (err) { oops(err); } } }, 'See what it will read')));
    }
    function done() {
      const p = c.s.plan;
      fill(el, h('div.result', h('i.dot.ok'), h('div.grow', h('strong', p.agent.named === false ? 'Ready to meet you' : `${p.agent.name} works for ${p.owner.name || 'you'}`), h('small', p.agent.voice || 'Plain and short.')), h('button', { onclick: () => edit(p) }, 'Change')),
        at(c, 'hello').works ? null : h('div.row', meetButton(p)),
        h('div.row', h('button', { onclick: () => files('soul', 'Who it is') }, 'Edit its personality'), h('button', { onclick: () => files('rules', 'House rules') }, 'Edit the rules')), h('p.note', 'Every version is kept, so you can always go back.'));
    }
    async function files(file, title) {
      const r = await api(`/api/setup/agent/${file}`).catch(oops); if (!r) return;
      const text = h('textarea.paper', { rows: 18 }); text.value = r.content;
      const count = h('small'); const tell = () => { count.textContent = `${text.value.length.toLocaleString()} of ${r.limit.toLocaleString()} characters. All of it is reread before every answer, so shorter is better.`; count.className = text.value.length > r.limit ? 'bad' : ''; };
      text.addEventListener('input', tell); tell();
      const shut = dialog(title, h('div', text, count, h('div.row.end', r.versions.length > 1 ? h('button', { onclick: () => { const s2 = dialog('Earlier versions', h('div.rows', r.versions.map((v) => h('button.item', { onclick: () => { text.value = v.content; tell(); s2(); toast('Put back in the box. Press Save to use it.'); } }, h('span.grow', when(v.at)), h('small', v.by === 'before' ? 'before a change' : v.by))))); } }, 'Earlier versions') : null, doing('button.primary', 'Save', async () => { await api(`/api/setup/agent/${file}`, { body: { content: text.value } }); shut(); toast('Saved. It counts from the next chat.'); }, 'Saving…'))), { wide: true });
    }
    if (plan) done(); else if (c.s.blueprint) bring(); else start();
    // It arrives while you look at the empty page? Then it fills itself in, unless you already started.
    return plan || c.s.blueprint ? undefined : onLive((ev) => { if (ev.type === 'setup-loaded' && app.setup?.blueprint && !app.setup.plan && link.isConnected && !link.value) bring(); });
  },

  // ---------- 4 ----------
  hello(el, c) {
    const name = c.s.plan?.agent?.name;
    const tries = [
      ['See it ask first', 'Make a small file called test.txt in your workspace, then delete it with a command. I want to see how you ask me first.'],
      ['Send it a photo', null],
      ['Give it something to remember', 'Remember this: my busiest day is Tuesday, so never plan anything new on a Tuesday.'],
    ];
    fill(el, name ? [h('p', 'This is the first time you two talk. It already knows a bit about you, and you can still change its name.'), h('div.row', meetButton(c.s.plan)), h('h2', 'Then try these')] : null, h('div.choices', tries.map(([t, say]) => h('a.choice', { href: `/chat${say ? `?say=${encodeURIComponent(say)}` : ''}` }, h('strong', t), h('span', say || 'Tap the paper clip in a new chat, pick a photo, and ask what it sees.')))),
      h('p.note', 'When it wants to do something that matters, it shows you exactly what, and waits for your OK.'),
      name ? null : h('p.note', 'It has no name yet, and doesn’t know yours. ', h('a', { href: '/setup/you' }, 'Step 3'), ' takes five minutes.'));
  },

  // ---------- 5 ----------
  phone(el, c) {
    let timer = null; let turn = 0; const stop = () => { turn++; clearInterval(timer); };
    const onPhone = matchMedia('(hover: none)').matches;
    const connected = () => {
      const p = c.s.phone || { name: 'Telegram', state: 'starting' };
      stop();
      if (p.state !== 'connected') timer = setInterval(async () => { await c.refresh(); if (el.isConnected && c.s.phone?.state === 'connected') connected(); }, 4000);
      fill(el, h('div.result', h(`i.dot.${p.state === 'connected' ? 'ok' : 'warn'}`), h('div.grow', h('strong', p.name), h('small', p.state === 'connected' ? 'Connected.' : p.error || 'Connecting. This can take a minute.')),
        doing(`button${at(c, 'phone').works ? '' : '.primary'}`, 'Send me a test message', async () => { const r = await api('/api/setup/phone/test', { method: 'POST' }); toast(`Sent to ${r.to}. Look at your phone.`, { ms: 6000 }); await c.refresh(); connected(); }, 'Sending… up to a minute')),
      p.id === 'photon' ? null : c.s.photon ? h('p', 'You can also text it in Messages, at ', h('a', { href: `sms:${c.s.photon}` }, c.s.photon), '.') : [h('h2', 'Want it in Messages too?'), h('p', 'Photon gives it a number you text like anybody else. Telegram keeps working.'), h('button', { onclick: photon }, 'Connect Photon')],
      h('h2', 'Put the app on your phone too'), h('ol.how', h('li', 'Open ', h('strong', location.host), ' in your phone’s browser and sign in.'), h('li', 'iPhone: tap Share, then Add to Home Screen. Android: tap the three dots, then Add to Home screen.')),
      h('h2', 'Email, if you want it'), h('p', c.s.email.on ? `It also answers email at ${c.s.email.address}.` : 'It can have its own email address, so you can forward things to it.'), h('a.button', { href: '/connections' }, c.s.email.on ? 'Email settings' : 'Give it an email address'),
      h('details', h('summary', 'Use a different phone app'), choices()));
    };
    const choices = () => h('div.choices', h('button.choice', { onclick: telegram }, h('strong', 'Telegram'), h('span', 'Free, works on every phone, ready in two minutes. Best choice for most people.')),
      h('button.choice', { onclick: photon }, h('strong', 'Photon'), h('span', 'Gives it a number you text in the Messages app on your iPhone. Free to start, no Mac needed. Photon says Android works too, but we haven’t tested that yet.')));
    /** Photon: your number, a sign-in on their page, and then you send the first text. */
    function photon() {
      const box = h('div'); const shut = dialog('Connect Photon', box);
      const ask = (problem) => {
        stop(); const input = h('input', { type: 'tel', autocomplete: 'tel', placeholder: '(555) 555-0101' });
        fill(box, problem ? h('p', problem) : null, h('p', 'Photon gives your operator a phone number. You text it in Messages, next to everybody else.'), h('p.note', 'On Android? Connect Telegram first, so you have a way in that works.'), field('Your mobile number', input),
          doing('button.primary', 'Continue', async () => signIn(await api('/api/setup/phone/photon', { body: { phone: input.value } })), 'Asking Photon…'));
      };
      const signIn = (r) => {
        const said = h('p.note', h('i.dot.live'), 'Waiting for your OK on Photon’s page. After that it takes about a minute.');
        fill(box, h('ol.how', h('li', h('a', { href: r.link, target: '_blank', rel: 'noopener' }, 'Open Photon'), ' and sign in, or make a free account.'), h('li', 'Check that the code there is ', h('strong', r.code), ' and approve it.'), h('li', 'Come back here.')), said);
        stop(); const mine = turn; let misses = 0;
        const look = async () => {
          if (mine !== turn || !box.isConnected) return;
          let now; try { now = await api(`/api/setup/phone/photon/${r.id}`); misses = 0; } catch (err) { if (mine !== turn || !box.isConnected) return; if ([404, 410].includes(err.status) || ++misses > 5) return ask(err.message); fill(said, h('i.dot.warn'), err.message); }
          if (mine !== turn || !box.isConnected) return;
          if (now?.status === 'ready') { stop(); shut(); toast('Photon is connected'); await c.refresh(); return texting(now.number); }
          timer = setTimeout(look, 3000);
        };
        timer = setTimeout(look, 3000);
      };
      ask();
    }
    /** It has a number, and can't write to you until you have written to it. */
    function texting(number) {
      stop();
      fill(el, h('h2', 'Now send it the first text'), h('p', 'Your operator can’t text you until you’ve texted it once.'),
        h('ol.how', h('li', 'Open Messages and text “hi” to ', h('a', { href: `sms:${number}` }, h('strong', number)), '.'), h('li', 'Wait for its answer. This page moves on by itself.')),
        onPhone ? null : [h('p', 'Or point your phone’s camera at this code. It opens the text for you.'), h('img.qr', { src: `/api/qr?text=${encodeURIComponent(`sms:${number}`)}`, alt: 'QR code that opens a text to your operator' })], h('p.note', h('i.dot.live'), 'Waiting for your text.'),
        h('details', h('summary', 'Nothing happens?'), h('p', 'Text it from the number you typed in. On an iPhone, look in Settings, Messages, Send & Receive: new conversations have to start from your phone number, not your email.'), choices()));
      timer = setInterval(async () => { if (!el.isConnected) return stop(); const mine = turn; const d = await api('/api/setup/phone/photon').catch(() => null); if (mine === turn && d?.talked) { await c.refresh(); if (mine === turn) connected(); } }, 4000);
    }
    /** Its bot is on, but it doesn't know you yet. This stays on the page until you say who you are, also after you closed a window. */
    function waiting() {
      stop(); const who = h('div', h('p.note', h('i.dot.live'), 'Waiting for your message.')); const which = h('li', 'Open your new bot in Telegram. The link to it is in the message from BotFather.');
      fill(el, h('h2', 'One more thing: show it who you are'), h('p', 'Your bot is on, but it won’t talk to anyone until it knows you.'),
        h('ol.how', which, h('li', 'Press Start and send it “hi”.'), h('li', 'Come back to this page. Your name shows up here with a button, ', h('strong', 'That’s me'), '. Press it.')), who,
        h('details', h('summary', 'Start again with a different bot'), choices()));
      let shown = '';
      const look = async () => {
        if (!el.isConnected) return stop();
        const d = await api('/api/setup/phone/door').catch(() => null);
        if (!d || !who.isConnected) return;
        if (d.bot && !which.querySelector('a')) fill(which, 'Open ', h('a', { href: `https://t.me/${d.bot}`, target: '_blank', rel: 'noopener' }, `@${d.bot}`), ' in Telegram. It has to be this one. Another bot you made won’t answer.');
        if (d.someone) { stop(); await c.refresh(); return connected(); }
        const key = d.requests.map((r) => r.id).join(); if (key === shown) return; shown = key;
        fill(who, !d.requests.length ? h('p.note', h('i.dot.live'), 'Waiting for your message.') : [h('p', 'Someone wrote to your bot. Is this you? If it isn’t, don’t press the button.'), h('div.rows', d.requests.map((r) => h('div.item', h('span.grow', r.name || r.userId), doing('button.primary', 'That’s me', async () => { stop(); try { await api(`/api/setup/phone/requests/${r.id}`, { method: 'POST' }); } catch (err) { waiting(); throw err; } toast('Your phone is connected'); await c.refresh(); connected(); }, 'Letting you in…'))))]);
      };
      look(); timer = setInterval(look, 3000);
    }
    async function show() {
      const p = c.s.phone; if (!p) return fill(el, choices());
      if (p.id === 'telegram' && !p.home) { const d = await api('/api/setup/phone/door').catch(() => null); if (d && !d.someone) return waiting(); }
      if (p.id === 'photon' && c.s.photon) { const d = await api('/api/setup/phone/photon').catch(() => null); if (d && !d.talked) return texting(d.number); }
      connected();
    }
    async function telegram() {
      const box = h('div', h('p.note', 'Making your code…')); const shut = dialog('Connect Telegram', box);
      const again = (text, label) => fill(box, h('p', text), h('div.row', h('button.primary', { onclick: () => { shut(); telegram(); } }, label), h('button', { onclick: () => fill(box, byToken(shut)) }, 'Do it another way')));
      const finish = async (id, ownerId) => { fill(box, h('p.note', h('i.dot.live'), 'Got you. Turning it on, this takes about half a minute.')); await api(`/api/setup/phone/telegram/${id}/finish`, { body: { ownerId } }); shut(); toast('Your phone is connected'); await c.refresh(); connected(); };
      try {
        const r = await api('/api/setup/phone/telegram', { method: 'POST' });
        fill(box, h('ol.how', h('li', 'No Telegram yet? Get it from the App Store or Google Play and sign up with your number.'),
          onPhone ? h('li', h('a', { href: r.link, target: '_blank', rel: 'noopener' }, 'Tap here to open Telegram'), '.') : h('li', 'Point your phone’s camera at this code. Telegram on this computer? ', h('a', { href: r.link, target: '_blank', rel: 'noopener' }, 'Open it here'), '.'),
          h('li', 'Telegram asks if you want to make a new bot. Press Create, then come back here.')),
        onPhone ? null : h('img.qr', { src: `/api/qr?text=${encodeURIComponent(r.qr)}`, alt: 'QR code for Telegram' }), h('p.note', h('i.dot.live'), 'Waiting for Telegram.'),
        h('button.quiet', { onclick: () => fill(box, byToken(shut)) }, 'Not working? Do it another way'));
        stop(); const mine = turn;
        // One question at a time. The bot is handed over once, so a second question on the way would hear that the code is used up.
        const look = async () => {
          if (mine !== turn || !box.isConnected) return;
          const p = await api(`/api/setup/phone/telegram/${r.id}`).catch((err) => ([404, 410].includes(err.status) ? { status: 'over', error: err.message } : { status: 'waiting' }));
          if (mine !== turn || !box.isConnected) return;
          if (p.status === 'waiting') { timer = setTimeout(look, 2500); return; }
          stop();
          if (p.status === 'ready' && p.ownerId) return finish(r.id, p.ownerId).catch((err) => again(err.message, 'Try again'));
          again(p.status === 'ready' ? 'Telegram made your bot, but did not say who you are.' : p.error || 'That code ran out.', 'Get a new code');
        };
        timer = setTimeout(look, 2500);
      } catch (err) { fill(box, h('p', `${err.message} You can still do it another way:`), byToken(shut)); }
    }
    /** The second way in: you make the bot yourself. Its token is on your phone, so on a computer the way in is this same page on your phone. */
    function byToken(shut) {
      stop();
      const input = h('input', { type: 'password', autocomplete: 'off', placeholder: '1234567890:AA…' });
      const steps = h('div', h('ol.how', onPhone ? null : h('li', 'Open ', h('a', { href: 'https://web.telegram.org/', target: '_blank', rel: 'noopener' }, 'Telegram on this computer'), ' and sign in with your phone.'),
        h('li', 'In Telegram, search for ', h('strong', '@BotFather'), ' (blue check mark) and send it ', h('strong', '/newbot'), '.'),
        h('li', 'Give your bot a name and a username that ends in “bot”.'), h('li', 'Copy the long token it gives you, come back here and paste it.')),
        h('p.note', 'Already made a bot? Send @BotFather ', h('strong', '/mybots'), ' instead, choose your bot and press API Token.'), field('Bot token', input),
      doing('button.primary', 'Connect', async () => { await api('/api/setup/phone/token', { body: { token: input.value } }); shut(); toast('Your bot is on'); await c.refresh(); waiting(); }, 'Connecting… about half a minute'));
      if (onPhone) return steps;
      const box = h('div', h('p', h('strong', 'Do this part on your phone.'), ' That way you never have to move anything from your phone to this computer.'),
        h('ol.how', h('li', 'Point your phone’s camera at this code. It opens this page on your phone.'), h('li', 'Sign in there with the email and password you use for this app.'), h('li', 'Follow the steps on your phone.')),
        h('img.qr', { src: `/api/qr?text=${encodeURIComponent(`${location.origin}/setup/phone?bot=1`)}`, alt: 'QR code that opens this page on your phone' }), h('details', h('summary', 'Do it all on this computer instead'), steps));
      // Done on the phone? Then this window closes by itself.
      if (!c.s.phone) timer = setInterval(async () => { if (!box.isConnected) return stop(); const mine = turn; await c.refresh(); if (mine === turn && box.isConnected && c.s.phone) { shut(); show(); } }, 4000);
      return box;
    }
    show();
    if (onPhone && !c.s.phone && new URLSearchParams(location.search).has('bot')) { const box = h('div'); const shut = dialog('Connect Telegram', box); fill(box, byToken(shut)); }
    return stop;
  },

  // ---------- 6 ----------
  history(el, c) {
    fill(el, h('div.howto',
      h('details', { open: true }, h('summary', 'Get your ChatGPT history'), h('ol.how', h('li', 'In ChatGPT: Settings, Data controls, Export data, Confirm.'), h('li', 'You get an email or a text with a link. It can take a few minutes, or up to a week.'), h('li', 'The link works for one day, so download the zip right away. Don’t open it, just drop it below. Did Safari open it for you? Drop the folder.')),
        h('p.note', 'No export there? ChatGPT Business and Enterprise don’t have one. Ask whoever runs that workspace.'),
        h('details', h('summary', 'The download stops halfway?'), h('p', 'Big exports do that in Chrome, Edge, Brave and Safari. This works:'), h('ol.how', h('li', 'Get ', h('a', { href: 'https://www.mozilla.org/firefox/', target: '_blank', rel: 'noopener' }, 'Firefox'), ' and open a private window (File, New Private Window).'), h('li', 'Sign in to ChatGPT in that window.'), h('li', 'Open the newest link from the email in that same window.'), h('li', 'It stalls? Press Retry in the list of downloads. It carries on where it was.'), h('li', 'The link ran out? Ask ChatGPT for a new export and use the new link.')))),
      h('details', h('summary', 'Get your Claude history'), h('ol.how', h('li', 'In Claude, on your computer: Settings, Privacy, Export data.'), h('li', 'You get an email with one or more downloads. Each link works once, for a day.'), h('li', 'Download all of them and drop them below together. Is one missing? The app tells you which.')),
        h('p.note', 'No button there? On a team account, the owner has to allow it first.')),
      h('details', h('summary', 'Documents and coding sessions'), h('p', 'PDF, Word and text files work too. For Claude Code or Codex, drop the .jsonl files from ~/.claude/projects or ~/.codex/sessions.'))),
    bringPanel({ after: () => c.refresh() }));
  },

  // ---------- 7 ----------
  people(el, c) {
    const rows = h('div.rows');
    const draw = async () => { const list = await api('/api/people'); fill(rows, list.map((p) => h('button.item', { onclick: () => personForm(p, draw) }, icon('people'), h('span.grow', h('strong', p.name), h('small', p.relationship || 'No note yet')), h('small', plural(p.facts.length, 'fact')))), list.length ? null : h('p.note', 'Nobody yet.')); await c.refresh(); };
    fill(el, h('div.row', h('a.button.primary', { href: `/chat?say=${encodeURIComponent('Use the learn-my-people skill. Find the people I talk about most in my history, then ask me about them one at a time.')}` }, 'Let my agent find them'), h('button', { onclick: () => personForm({}, draw) }, 'Add someone myself')), rows);
    draw().catch(oops);
  },

  // ---------- 8 ----------
  mirror(el, c) {
    const enough = at(c, 'history').works;
    fill(el, enough ? null : h('p.note', 'This works from your history, so do “Bring your history” first. The more it can read, the truer it gets.'),
      h('ol.how', h('li', 'It reads widely, old and new, before it says anything.'), h('li', 'It tells you what it sees, each time with your own words and the date.'), h('li', 'You say what is wrong. It fixes it.'), h('li', 'You decide whether it is saved.')),
      h('div.row', h('a.button.primary.big', { href: `/chat?say=${encodeURIComponent('Show me my mirror. Use the mirror skill, start with the first pass.')}` }, 'Show me my mirror')),
      h('p.note', 'There are four passes: your portrait, your patterns, the story under them, and the one thing that keeps you stuck. Do one per sitting. If something heavy comes up, talk to someone you trust.'),
      at(c, 'mirror').works ? null : h('p.note', h('button.link', { onclick: async () => { await api('/api/setup/mark', { body: { step: 'mirror', done: true } }).catch(oops); await c.refresh(); } }, 'I have seen mine')));
  },

  // ---------- 9 ----------
  mornings(el, c) {
    const job = (n) => c.s.jobs.find((j) => j.name === n);
    const card = (name, title, text, dayDefault, timeDefault, key) => {
      const j = job(name);
      const m = /^(.*) at (\d+):(\d+) (AM|PM)$/.exec(j?.when || '');
      const list = [['weekdays', 'Weekdays'], ['every day', 'Every day'], ['every sunday', 'Sundays'], ['every monday', 'Mondays'], ['every friday', 'Fridays'], ['every saturday', 'Saturdays']];
      const now = m ? m[1].toLowerCase() : dayDefault; if (!list.some(([v]) => v === now)) list.push([now, m[1]]);
      const days = h('select', { 'aria-label': 'Which days' }, list.map(([v, t]) => h('option', { value: v }, t)));
      days.value = now;
      const time = h('input', { type: 'time', 'aria-label': 'What time', value: m ? `${String((m[2] % 12) + (m[4] === 'PM' ? 12 : 0)).padStart(2, '0')}:${m[3]}` : timeDefault });
      return h('div.result.tall', h(`i.dot${j?.on ? '.ok' : ''}`), h('div.grow', h('strong', title), h('small', text), j && !m ? h('small', `Now: ${j.when}`) : null, j?.lastError ? h('small.bad', j.lastError) : null, h('div.row', days, time)),
        h('div.col', doing(`button${j?.on ? '' : '.primary'}`, j?.on ? 'Save the time' : 'Turn on', async () => { await api('/api/setup/mornings', { body: { [key]: { on: true, when: `${days.value} at ${time.value}` } } }); toast(`${title} is on`); await c.refresh(); draw(); }, 'Saving…'),
          j?.on ? doing('button', 'Try it now', async () => { await api(`/api/jobs/${j.id}/run`, { method: 'POST' }); toast('It is on its way to your phone', { ms: 5000 }); }, 'Starting…') : null, j?.on ? doing('button.ghost', 'Turn off', async () => { await api('/api/setup/mornings', { body: { [key]: { on: false } } }); await c.refresh(); draw(); }, 'Turning off…') : null));
    };
    const draw = () => fill(el, card('Morning brief', 'Morning brief', 'Today, who is waiting on you, what is late, and the one thing to do first.', 'weekdays', '07:30', 'brief'), card('Weekly checkup', 'Weekly checkup', 'It checks its own connections, jobs and disk, and only writes when something needs you.', 'every sunday', '17:00', 'weekly'),
      h('p.note', `Times are in ${app.settings.brand.timeZone.replace(/_/g, ' ')}. Change it in Settings.`), c.s.phone ? null : h('p.note', 'No phone connected yet, so these show up on Home only.'));
    draw();
  },

  // ---------- 10 ----------
  job(el, c) {
    const f = c.s.plan?.firstJob;
    const mine = c.s.jobs.filter((j) => !j.done && !['Morning brief', 'Weekly checkup'].includes(j.name));
    const say = `Help me test the job my builder set up${f?.oneJob ? ' — ' + f.oneJob : ''}. Use the saved skill for this job. If it is missing, stop and ask me to go back to my builder. Ask for one real case, prepare the result and wait for my review. Do not send or schedule anything.`;
    fill(el, f ? h('div.paper-card', h('strong', f.title || 'Your first job'), h('p', f.oneJob), f.steps?.length ? h('ol', f.steps.map((x) => h('li', x))) : null, f.done ? h('p', h('strong', 'Done looks like: '), f.done) : null) : h('p', 'Good first jobs: drafting replies to new leads, chasing unpaid invoices, writing up meetings, a Friday report. One job, done properly.'),
      h('h2', 'Then test it with your operator'),
      h('p', 'Once your builder has saved the skill, choose “Start with my agent”. Use only examples you have permission to share. Review the result and say “Write this run down” in the same chat.'),
      h('p', 'Have your builder fix any mistakes. Try a different real case and record it too. Keep testing until the last case needs no changes, then run the audit with your builder.'),
      h('div.row', h('a.button.primary.big', { href: `/chat?say=${encodeURIComponent(say)}` }, 'Start with my agent')),
      mine.length ? [h('h2', 'On its schedule'), h('div.rows', mine.map((j) => h('div.item', h(`i.dot.${j.lastError ? 'bad' : j.on ? 'ok' : ''}`), h('span.grow', h('strong', j.name), h('small', j.lastError || j.when)))))] : null,
      at(c, 'job').works ? null : h('p.note', 'For an on-demand job, confirm it here after testing with your builder. ', h('button.link', { onclick: async () => { await api('/api/setup/mark', { body: { step: 'job', done: true, note: f?.title || 'Your first job is working' } }).catch(oops); await c.refresh(); } }, 'my first job works')));
  },
};

