// Runs in every page on your operator's computer, in a room of its own that the page can't get into.
// Your operator may look around, follow links and fill things in. A button that sends, spends, deletes or gives somebody access
// stays put. This keeps hold of it and tells the gate, and your app asks you. After your OK that one button is pressed, once, and
// only when what you saw in the question is still what stands there. While you are in control yourself, nothing is held.
// It goes by what a button is called, so a page that gives a button another name can still fool it.
(() => {
  if (globalThis.computer) return;
  const KEY = '__KEY__'; // made up by the gate at every start. Without it nothing in here opens
  const me = {}; let open = false;
  globalThis.computer = (key, what, ...rest) => (key === KEY && me[what] ? me[what](...rest) : null);
  let held = null, may = null, passing = false, formOk = null, last = null, count = 0;
  const say = (what) => globalThis.computerTell?.(JSON.stringify(what));

  // ---------- words ----------
  const DOES = new RegExp([ // anywhere in a short name
    String.raw`\b(?:send|submit|publish|tweet|repost|pay|buy|purchase|donate|withdraw|transfer|subscribe|unsubscribe|upgrade|renew|delete|erase|deactivate|terminate|revoke|authori[sz]e|order now|sign up|empty trash|make public)\b`,
    String.raw`\bcreate (?:an? |my |your )?account\b`, String.raw`\bstart (?:an? |my |your )?(?:free )?trial\b`,
    String.raw`\b(?:place|complete|confirm|submit)\b.{0,14}\border\b`,
    String.raw`\bcancel (?:my |your |the |this )?(?:order|subscription|plan|booking|reservation|membership|account|event|meeting)\b`,
  ].join('|'), 'i');
  const STARTS = /^(?:yes,? |ok,? |i )?(?:confirm|approve|accept|agree|allow|grant|invite|connect|follow|unfollow|like|upvote|merge|deploy|enroll|register|rsvp|sign(?! ?(?:in|on|out)\b)|reset (?:my |your |the |all )?(?:password|account|keys?|tokens?|data|everything)|remove(?!.{0,20}\b(?:filters?|cart|items?|tags?|bookmarks?)\b)|easy apply|apply (?:now|for|to))\b/i;
  // These count when something is written on the page. Without that they only open a form.
  const WITH_TEXT = /^(?:post|reply|comment|share|forward|book|reserve|schedule|request|respond|answer|ask|message|done|finish|leave|add (?:a )?(?:comment|reply|review)|save (?:and|&))\b/i;
  const LINK_DOES = /\b(?:delete|unsubscribe|confirm|approve|revoke|deactivate)\b/i; // an ordinary link only opens a page
  const LOOKS = /\b(?:search|find|filter|sort|calculate|show|look ?up|check (?:availability|prices?)|update results)\b/i;
  const NEXT = /^(?:next|continue|sign ?in|log ?in)\b/i;
  const TALK = /message|reply|comment|chat|answer|\bask\b|say something|what.s (?:on your mind|happening)|write (?:a|to|something)|\bsend\b/i;

  // ---------- reading the page ----------
  const TEXT = 'textarea,input:not([type]),input[type=text],input[type=email],input[type=tel],input[type=url],input[type=number],input[type=date],input[type=datetime-local],[contenteditable]:not([contenteditable=false])';
  const CARD = '[autocomplete^=cc-],[name*=cardnumber i],[name*=card_number i],[id*=card-number i],[name=cvc],[name=cvv]';
  const tidy = (s) => String(s ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (el.checkVisibility?.({ visibilityProperty: true }) ?? true); };
  const find = (box, selector) => { const out = []; for (const el of box.querySelectorAll('*')) { if (el.matches(selector)) out.push(el); if (el.shadowRoot) out.push(...find(el.shadowRoot, selector)); } return out; };
  const valueOf = (f) => (f.isContentEditable ? f.innerText : f.value) || '';
  const isSearch = (f) => f.matches('[type=search],[role=searchbox],[role=search] *,[name=q],[name=query],[name=search],[aria-label*=search i],[placeholder*=search i]');
  const written = (box) => find(box, TEXT).filter((f) => !isSearch(f) && valueOf(f).trim() && shown(f));
  const fieldName = (f) => tidy(f.getAttribute('aria-label') || f.labels?.[0]?.innerText || f.getAttribute('placeholder') || f.getAttribute('data-placeholder') || f.getAttribute('name') || f.id).replace(/[\s:*]+$/, '').slice(0, 60);
  const secret = (f) => f.type === 'password' || f.matches(CARD) || /one-time-code|password/.test(f.getAttribute('autocomplete') || '') || /card.?number|cvv|cvc|security.?code|passw/i.test(`${f.getAttribute('name')} ${f.id} ${fieldName(f)}`);

  function namesOf(el) {
    const by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.textContent || '').join(' ');
    const inside = el.querySelector('[aria-label],[title],img[alt]');
    const all = [el.innerText, el.matches('input') ? el.value : '', by, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-tooltip'),
      inside?.getAttribute('aria-label') || inside?.getAttribute('title') || inside?.getAttribute('alt')].map(tidy).filter(Boolean);
    // An icon without a name: what the builder of the page called it says enough.
    return all.length ? [...new Set(all)] : [tidy(`${el.getAttribute('data-testid') || ''} ${el.id} ${el.getAttribute('name') || ''}`.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'))].filter(Boolean);
  }
  function aboutCookies(el) {
    for (let up = el, i = 0; up && i < 8; up = up.parentElement || up.getRootNode().host, i++) {
      const text = up.innerText || '';
      if (text.length > 4000) return false;
      if (/cookie|consent|gdpr/i.test(`${up.id} ${up.getAttribute('class')} ${text}`)) return true;
    }
    return false;
  }
  /** A form that hands something over: a text, an address, or more than one thing. Not a search, and not the first step of signing in. */
  function hands(form, name = '') {
    if (LOOKS.test(name) || form.querySelector('[type=password]')) return false;
    const filled = written(form);
    if (filled.length === 1 && NEXT.test(name)) return false;
    return filled.length > 1 || filled.some((f) => f.isContentEditable || f.matches('textarea,[type=email],[type=tel]'));
  }

  // ---------- does this one wait for you? ----------
  const BUTTONS = 'button,input,a,summary,select,textarea,label,[role=button],[role=menuitem],[role=link],[role=tab],[role=option],[role=switch],[role=checkbox],[onclick]';
  const pressed = (e) => { const path = e.composedPath().filter((n) => n.nodeType === 1); return path.find((n) => n.matches(BUTTONS)) || path[0]; };
  function judge(el) {
    if (el.matches('input:not([type=submit],[type=button],[type=image]),select,option,textarea,label,[role=checkbox],[role=switch]')) return false;
    if (!el.matches(BUTTONS) && (el.matches('form,body,html') || el.querySelector(BUTTONS))) return false; // the space around the buttons
    const names = namesOf(el).filter((n) => n.length <= 80);
    if (el.matches('a[href]') && /^https?:/.test(el.href) && el.href.split('#')[0] !== location.href.split('#')[0]) return names.some((n) => LINK_DOES.test(n));
    if (names.some((n) => DOES.test(n) || (STARTS.test(n) && !aboutCookies(el)))) return true;
    if (names.some((n) => WITH_TEXT.test(n)) && written(document).length) return true;
    if (el.matches('button,input') && el.type === 'submit' && el.form && hands(el.form, names[0])) return true;
    // With a card number on the page, every button may be the one that pays.
    return el.matches('button,input,[role=button]') && !names.some((n) => /^(?:back|close|cancel|edit|change|show|hide|help)\b/i.test(n)) && find(document, CARD).some((f) => f.value && shown(f));
  }
  const holds = (el) => { if (last?.el !== el || Date.now() - last.at > 400) last = { el, at: Date.now(), yes: judge(el) }; return last.yes; }; // one press is five events
  const goes = (el) => open || passing || Boolean(may && Date.now() < may.until && (may.el === el || may.el.contains(el) || el.contains(may.el)));
  /** The press you said OK to is happening. What the page does because of it goes along, and then the OK is used up. */
  const uses = (ms) => { if (!may) return; const form = may.el.form || may.el.closest('form'); formOk = form && { form, until: Date.now() + 10_000 }; may = null; passing = true; setTimeout(() => { passing = false; }, ms); };
  const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

  // ---------- what you see in the question ----------
  function line(f) {
    if (f.matches('[type=checkbox],[type=radio]')) return f.checked ? `${fieldName(f)}: yes` : '';
    const value = f.matches('select') ? f.selectedOptions[0]?.text : valueOf(f).trim();
    return value ? `${fieldName(f) || 'Text'}: ${secret(f) ? 'filled in' : value.slice(0, 4000)}` : '';
  }
  function around(el) {
    const own = el.closest('form,dialog,[role=dialog],[role=alertdialog],[aria-modal=true]');
    if (own) return own;
    let box = el;
    for (let up = el; up && up !== document.documentElement; up = up.parentElement || up.getRootNode().host) { box = up; if (written(up).length || (up.innerText || '').length > 300) break; }
    return box;
  }
  const nameOf = (el) => (el.matches('form') ? '' : el.matches(TEXT) ? fieldName(el) : namesOf(el)[0] || '').slice(0, 80);
  function whatOf(el) {
    const box = around(el);
    const text = (box.innerText || '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 3000);
    return {
      name: nameOf(el), site: location.host, page: tidy(document.title).slice(0, 120), url: location.origin + location.pathname, text,
      lines: find(box, `${TEXT},input[type=password],input[type=checkbox],input[type=radio],select`).filter(shown).map(line).filter(Boolean).slice(0, 40),
      marks: [...new Set(text.match(/[\w.+-]+@[\w.-]+\w|[$€£]\s?\d[\d.,]*/g) || [])], // who it goes to and what it costs, also when that isn't a field
    };
  }
  const same = (w) => JSON.stringify([w.name, w.url, w.lines, w.marks]);
  function hold(el, how, keys = 0) {
    const what = whatOf(el); const again = held?.el === el && same(held.what) === same(what);
    if (again && Date.now() - held.at < 1200) return;
    held = { n: again ? held.n : ++count, el, how, keys, what, at: Date.now() };
    say({ held: held.n, how, ...what });
  }

  // ---------- every way to press something ----------
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click', 'dblclick']) {
    addEventListener(type, (e) => { const el = pressed(e); if (!el) return; if (goes(el)) { if (type === 'click') uses(0); return; } if (!holds(el)) return; stop(e); hold(el, 'press'); }, { capture: true, passive: false });
  }
  addEventListener('submit', (e) => {
    const by = e.submitter || e.target;
    if (formOk?.form === e.target && Date.now() < formOk.until) { formOk = null; return; } // some pages check a few things first, and send a moment later
    if (goes(by) || goes(e.target) || !(e.submitter ? holds(by) : hands(by))) return;
    stop(e); hold(by, 'press');
  }, { capture: true });
  addEventListener('computer:submit', (e) => { // a script sends the form without pressing anything. See SUBMIT in gate.mjs
    const form = e.target;
    if (formOk?.form === form && Date.now() < formOk.until) { formOk = null; return; }
    if (goes(form) || !hands(form)) return;
    stop(e); hold(form, 'submit');
  }, { capture: true });
  addEventListener('keydown', (e) => { // Enter in a chat box sends. In a letter or a document it starts a new line.
    if (e.key !== 'Enter' || e.isComposing) return;
    const at = e.composedPath()[0]; const el = at.closest?.('[contenteditable]:not([contenteditable=false])') || at;
    if (!el.matches?.(TEXT) || isSearch(el) || !valueOf(el).trim()) return;
    if (goes(el)) { uses(700); return; }
    const name = fieldName(el); const both = e.ctrlKey || e.metaKey;
    if (!both && (e.shiftKey || e.altKey || !TALK.test(name) || /\bbody\b|document|title|subject/i.test(name))) return;
    stop(e); hold(el, 'enter', (e.ctrlKey ? 2 : 0) + (e.metaKey ? 4 : 0));
  }, { capture: true });

  // ---------- after your OK. Only the gate can call these. ----------
  me.open = (yes) => { open = yes; };
  me.ready = (n) => {
    if (held?.n !== n || !held.el.isConnected) return { gone: true };
    const { el, how, keys } = held;
    if (same(whatOf(el)) !== same(held.what)) return { changed: true };
    held = null; may = { el, how, until: Date.now() + 1500 };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    if (how === 'enter') el.focus();
    const r = el.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const on = document.elementFromPoint(x, y);
    return { ok: true, how, keys, x, y, real: window === window.top && !el.matches('form') && Boolean(on) && (el.contains(on) || on.contains(el)) };
  };
  me.press = () => { // in a frame, with something on top of it, or a form that was sent without a button
    if (!may) return;
    const { el, how } = may;
    if (how === 'submit') { may = null; HTMLFormElement.prototype.submit.call(el); } // in this room it is still the browser's own
    else if (el.matches('form')) el.requestSubmit(); else el.click();
  };
  me.drop = (n) => { if (held?.n === n) held = null; };
  addEventListener('pageshow', (e) => { if (e.persisted) { held = null; say({ here: true }); } }); // you went back, and the browser had kept this page
  say({ here: true });
})();
