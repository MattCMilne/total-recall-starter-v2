// Takes passwords, keys, card numbers and sign-in links out of text BEFORE it is saved.
// Your library is there to remember what happened, not to hold the keys to it.
const GONE = (what) => `[removed: ${what}]`;

const KEY_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-(?:ant-|proj-|or-|live-|test-)?[A-Za-z0-9_-]{20,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/g,
  /\bglpat-[A-Za-z0-9_-]{18,}/g,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bya29\.[0-9A-Za-z_-]{20,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}/g,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, // Telegram bot token
  /\btr_[bmr]_[A-Za-z0-9_-]{30,}/g,
];
// "password: hunter2", "pwd = x". A plain word after "is" stays, so "the password is broken" is left alone.
const LABELLED = /\b(pass(?:word|code|phrase)?|pwd|pin(?: code)?|api[ _-]?key|secret(?: key)?|access[ _-]?token|auth[ _-]?token|client[ _-]?secret)\b(\s*(?:[:=]|->|=>)\s*|\s+is:?\s+)(["'`]?)([^\s"'`,;<>]{4,200})\3/gi;
const LOOKS_SECRET = (v) => /\d/.test(v) || /[^A-Za-z0-9.]/.test(v.slice(0, -1)) || (/[a-z]/.test(v) && /[A-Z]/.test(v.slice(1)));
const PLAIN = /^(required|optional|none|null|undefined|true|false|yes|no|here|below|above|incorrect|wrong|reset|changed|the|your|this|that|string|text|hidden|empty|missing|set|not|removed|\*+|\.{3,}|x{3,}|<.*|\$\{?.*|process\.env.*|os\.environ.*)$/i;
const CODES = /\b((?:verification|security|log-?in|sign-?in|one[- ]time|access|authentication|confirmation|2fa|otp|passcode)\s*(?:code|pin|password)?\s*(?:is|:|=|-)?\s*)(\d{3}[- ]?\d{3}|\d{4,8})\b/gi;
const LINK_SECRETS = /([?&#](?:access_token|refresh_token|id_token|token|auth|auth_token|code|key|api_key|apikey|secret|sig|signature|otp|ticket|magic|reset|password|pwd|confirmation_token|login_token|invite)=)([^&\s"'<>)\]]{10,})/gi;
const LINK_PATHS = /(https?:\/\/[^\s"'<>)\]]*\/(?:reset[-_]?password|password[-_]?reset|magic[-_]?link|verify[-_]?email|confirm|login|signin|activate|invite)\/)([A-Za-z0-9._~=-]{20,})/gi;
const URL_LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]{3,})(@)/gi;
const SSN = /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const CARD = /\b(?:\d[ -]?){13,19}\b/g;

function luhn(d) {
  let sum = 0; let dbl = false;
  for (let i = d.length - 1; i >= 0; i--) { let n = Number(d[i]); if (dbl) { n *= 2; if (n > 9) n -= 9; } sum += n; dbl = !dbl; }
  return sum % 10 === 0;
}

export function redact(input) {
  let text = String(input ?? '').replace(/\u0000/g, '');
  let removed = 0;
  const swap = (what) => { removed++; return GONE(what); };
  for (const re of KEY_SHAPES) text = text.replace(re, () => swap('key'));
  text = text.replace(URL_LOGIN, (_m, a, _pw, c) => a + swap('password') + c);
  text = text.replace(LABELLED, (m, label, sep, quote, value) => {
    const v = value.replace(/[.)\]]+$/, '');
    if (v.startsWith('[removed') || PLAIN.test(v)) return m;
    if (/\bis:?\s*$/i.test(sep) ? !(v.length >= 6 && LOOKS_SECRET(v)) : !(LOOKS_SECRET(v) || v.length >= 8)) return m;
    return `${label}${sep}${quote}${swap('password')}${quote}${value.slice(v.length)}`;
  });
  text = text.replace(CODES, (_m, before) => before + swap('one-time code'));
  text = text.replace(LINK_SECRETS, (_m, before) => before + swap('sign-in link'));
  text = text.replace(LINK_PATHS, (_m, before) => before + swap('sign-in link'));
  text = text.replace(SSN, () => swap('ID number'));
  text = text.replace(CARD, (m) => {
    const d = m.replace(/\D/g, '');
    return d.length >= 13 && d.length <= 19 && /^[3-6]/.test(d) && !/^(\d)\1+$/.test(d) && luhn(d) ? swap('card number') + (/\s$/.test(m) ? ' ' : '') : m;
  });
  return { text, removed };
}
