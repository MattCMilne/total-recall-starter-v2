// Your operator's computer: watch it work, take over to sign in somewhere, and give it back.
import { h, fill, api, doing, toast } from '../ui.js';
import { agentName } from '../app.js';

const KEYS = { Enter: 0xff0d, Backspace: 0xff08 };
const siteOf = (tab) => { try { return new URL(tab.url).host; } catch { return ''; } };

export async function show(main) {
  let s = await api('/api/computer'); let screen = null; let Screen = null; let gone = false; let again = null; let drawn = null;
  if (!s.on) {
    fill(main, h('div.wrap.narrow', h('h1', 'No computer yet'), h('p.lead', `New setups come with a computer for ${agentName()}: a real browser that you can watch and sign in to. Yours was made before that.`),
      h('p', 'The AI that helps you build can add it. Say: “Add the computer to my Total Recall. The steps are in docs/COMPUTER.md.”')));
    return {};
  }
  const bar = h('div.bar'); const box = h('div.monitor'); const keys = h('div.dock.keys');
  fill(main, bar, box, keys);

  function draw() {
    const now = JSON.stringify([s.owner, s.ready, siteOf(s.tab)]); if (now === drawn) return;
    const was = drawn && JSON.parse(drawn)[0]; drawn = now;
    fill(bar, h('h1', 'Computer'), h('small', s.owner ? 'You are in control' : s.ready ? `Watching${siteOf(s.tab) ? ` ${siteOf(s.tab)}` : ''}` : 'Starting'),
      s.owner ? doing('button.primary', 'Give it back', give, 'Giving it back…') : s.ready ? doing('button', 'Take over', take, 'Taking over…') : null);
    if (screen) screen.viewOnly = !s.owner;
    if (was === s.owner) return; // you may be in the middle of typing
    fill(keys, s.owner ? typing() : null);
  }
  /** On a phone there is no keyboard for a picture. What you type here is typed over there. */
  function typing() {
    const text = h('input', { 'aria-label': 'Type on its computer', placeholder: 'Tap a field up there, then type or paste here', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const key = (name) => h('button', { type: 'button', onclick: () => screen?.sendKey(KEYS[name]) }, name);
    return [h('form', { onsubmit: (e) => { e.preventDefault(); for (const c of text.value) { const n = c.codePointAt(0); screen?.sendKey(n < 0x100 ? n : 0x01000000 + n); } text.value = ''; } }, text, h('button.primary', { type: 'submit' }, 'Type it'), key('Enter'), key('Backspace')),
      h('p.note', 'Nothing goes over until you press Type it. This app doesn’t save what you type.')];
  }
  async function take() {
    const before = s; s = { ...s, owner: true }; draw(); // first the keys, so the screen knows how much room is left
    const k = Math.max(1, 520 / (box.clientWidth || 520));
    try { s = await api('/api/computer/control', { body: { owner: true, width: Math.round(Math.min(1440, box.clientWidth * k)), height: Math.round(box.clientHeight * k) } }); } catch (err) { s = before; throw err; } finally { draw(); }
    screen?.focus();
  }
  async function give() { s = await api('/api/computer/control', { body: { owner: false } }); draw(); toast(`${agentName(true)} has its computer back.`); }
  async function connect() {
    if (gone) return;
    try { Screen ||= (await import('/vendor/novnc/core/rfb.js')).default; } catch { fill(box, h('p.note', 'This browser can’t show the screen. Try another one.')); return; }
    if (gone) return;
    fill(box);
    screen = new Screen(box, `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/computer/screen`, { shared: true });
    Object.assign(screen, { scaleViewport: true, viewOnly: !s.owner, background: 'transparent', showDotCursor: true, qualityLevel: 6, compressionLevel: 2 });
    screen.addEventListener('disconnect', () => { screen = null; if (!gone) { fill(box, h('p.note', 'One moment, the screen is coming back.')); again = setTimeout(() => look().finally(connect), 2000); } });
  }
  const look = async () => { const now = await api('/api/computer', { quiet: true }).catch(() => ({ ...s, ready: false })); if (!gone) { s = now; draw(); } };
  draw(); connect();
  const often = setInterval(look, 5000);
  return { leave: () => { gone = true; clearInterval(often); clearTimeout(again); screen?.disconnect(); } };
}
