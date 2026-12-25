// Lets your other AIs (Claude, ChatGPT, Claude Code, Codex ...) sign in to your memory the proper way:
// they send you here, you press Allow, and they get their own key. You can take it back any time.
import express from 'express';
import crypto from 'node:crypto';
import { one, q, audit } from './db.js';
import { sha, loadUser, sameOrigin, rateLimit, newAccessToken } from './auth.js';
import { getSettings } from './settings.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const goodRedirect = (u) => {
  try {
    const x = new URL(u);
    if (x.hash) return false;
    if (x.protocol === 'https:') return true;
    if (x.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname);
    return /^[a-z][a-z0-9.+-]*:$/.test(x.protocol) && !['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ws:', 'wss:', 'ftp:'].includes(x.protocol);
  } catch { return false; }
};
/** Apps on your own computer pick a new port each time, so for those the port may differ. */
function sameRedirect(registered, asked) {
  if (registered === asked) return true;
  try {
    const a = new URL(registered); const b = new URL(asked);
    const loop = ['localhost', '127.0.0.1', '[::1]'];
    return a.protocol === 'http:' && b.protocol === 'http:' && loop.includes(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname;
  } catch { return false; }
}

export function mountOauth(app, { publicUrl, wrap }) {
  const open = (_req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, MCP-Protocol-Version'); res.setHeader('Cache-Control', 'no-store'); next(); };
  const resource = (req, res) => { const b = publicUrl(req); res.json({ resource: `${b}/mcp`, authorization_servers: [b], scopes_supported: ['memory'], bearer_methods_supported: ['header'], resource_name: 'Total Recall' }); };
  app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], open, resource);
  app.get(['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp', '/.well-known/openid-configuration'], open, (req, res) => {
    const b = publicUrl(req);
    res.json({
      issuer: b, authorization_endpoint: `${b}/oauth/authorize`, token_endpoint: `${b}/oauth/token`, registration_endpoint: `${b}/oauth/register`, revocation_endpoint: `${b}/oauth/revoke`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['memory'],
    });
  });
  app.options(['/oauth/register', '/oauth/token', '/oauth/revoke'], open, (_req, res) => res.status(204).end());

  app.post('/oauth/register', open, rateLimit({ windowMs: 3600_000, max: 30 }), express.json({ limit: '32kb' }), wrap(async (req, res) => {
    const uris = Array.isArray(req.body?.redirect_uris) ? req.body.redirect_uris.map(String).slice(0, 10) : [];
    if (!uris.length || !uris.every(goodRedirect)) return res.status(400).json({ error: 'invalid_redirect_uri' });
    const id = `trc_${crypto.randomBytes(16).toString('hex')}`;
    const name = String(req.body?.client_name || new URL(uris[0]).hostname || 'An AI').replace(/[\u0000-\u001f<>]/g, '').slice(0, 60);
    await q('INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ($1, $2, $3)', [id, name, JSON.stringify(uris)]);
    await q(`DELETE FROM oauth_clients c WHERE c.created_at < now() - interval '2 days' AND NOT EXISTS (SELECT 1 FROM access_tokens t WHERE t.client_id = c.id)`);
    res.status(201).json({ client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_id_issued_at: Math.floor(Date.now() / 1000) });
  }));

  async function check(p) {
    const client = await one('SELECT * FROM oauth_clients WHERE id = $1', [String(p.client_id || '')]);
    if (!client) return { stop: 'This AI is not registered here any more. Remove the connection in that AI and add it again.' };
    const redirect = String(p.redirect_uri || client.redirect_uris[0]);
    if (!client.redirect_uris.some((u) => sameRedirect(u, redirect)) || !goodRedirect(redirect)) return { stop: 'The return address does not match. Nothing was shared.' };
    if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge || '')) return { stop: 'This AI did not ask in a safe way, so it was refused.' };
    return { client, redirect };
  }
  const shell = (res, title, body, status = 200) => {
    res.status(status).setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:* *; frame-ancestors 'none'; base-uri 'none'");
    res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 ui-sans-serif,-apple-system,"Segoe UI",Roboto,sans-serif;background:light-dark(#f7f7f8,#0b0c0e);color:light-dark(#111214,#ececee)}main{width:min(420px,calc(100vw - 32px));background:light-dark(#fff,#131417);border:1px solid light-dark(#e3e4e8,#24262b);border-radius:16px;padding:28px}h1{font-size:22px;margin:0 0 10px;letter-spacing:-.02em}p{margin:0 0 12px;color:light-dark(#55595f,#a3a7af)}ul{margin:0 0 18px;padding-left:20px;color:light-dark(#55595f,#a3a7af)}form{display:flex;gap:10px}button{flex:1;height:46px;border-radius:12px;font:inherit;font-weight:650;cursor:pointer;border:1px solid light-dark(#d5d7dc,#33363c);background:none;color:inherit}button.go{background:#1D9BF0;border-color:#1D9BF0;color:#fff}small{color:light-dark(#6b6f76,#8d9199)}</style><main>${body}</main></html>`);
  };

  app.get('/oauth/authorize', loadUser, wrap(async (req, res) => {
    const c = await check(req.query);
    if (c.stop) return shell(res, 'Not connected', `<h1>Not connected</h1><p>${esc(c.stop)}</p>`, 400);
    if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    const s = await getSettings(req.user.id);
    const hidden = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope'].map((k) => (req.query[k] === undefined ? '' : `<input type="hidden" name="${k}" value="${esc(req.query[k])}">`)).join('');
    shell(res, 'Connect', `<h1>Connect ${esc(c.client.name)}?</h1><p>It will be able to use ${esc(s.brand.appName)} as its memory:</p>
<ul><li>search and read everything in your library</li><li>add notes, facts, people and tasks</li></ul><p>It cannot delete anything, and it cannot see your keys.</p>
<form method="post" action="/oauth/authorize">${hidden}<button name="choice" value="no">Cancel</button><button class="go" name="choice" value="yes">Allow</button></form>
<p style="margin-top:16px"><small>Goes back to ${esc(new URL(c.redirect).host || c.redirect)}. You can switch it off any time under Connections.</small></p>`);
  }));

  app.post('/oauth/authorize', loadUser, sameOrigin, express.urlencoded({ extended: false, limit: '32kb' }), wrap(async (req, res) => {
    const c = await check(req.body);
    if (c.stop) return shell(res, 'Not connected', `<h1>Not connected</h1><p>${esc(c.stop)}</p>`, 400);
    if (!req.user) return res.redirect('/login');
    const to = new URL(c.redirect);
    if (req.body.state) to.searchParams.set('state', String(req.body.state));
    if (req.body.choice !== 'yes') { to.searchParams.set('error', 'access_denied'); return res.redirect(303, to.toString()); }
    const code = crypto.randomBytes(32).toString('base64url');
    await q(`INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, challenge, expires_at) VALUES ($1, $2, $3, $4, $5, now() + interval '5 minutes')`, [sha(code), c.client.id, req.user.id, c.redirect, req.body.code_challenge]);
    await q('DELETE FROM oauth_codes WHERE expires_at < now()');
    await audit(req.user.id, 'access.allow', c.client.name);
    to.searchParams.set('code', code);
    to.searchParams.set('iss', publicUrl(req));
    res.redirect(303, to.toString());
  }));

  app.post('/oauth/token', open, rateLimit({ windowMs: 60_000, max: 60 }), express.urlencoded({ extended: false, limit: '32kb' }), express.json({ limit: '32kb' }), wrap(async (req, res) => {
    const b = req.body || {};
    const give = async (userId, client) => {
      const access = await newAccessToken(userId, 'mcp', client.name, { days: 30, clientId: client.id });
      const refresh = await newAccessToken(userId, 'mcp_refresh', client.name, { clientId: client.id });
      res.json({ access_token: access.token, token_type: 'Bearer', expires_in: 30 * 86400, refresh_token: refresh.token, scope: 'memory' });
    };
    if (b.grant_type === 'authorization_code') {
      const row = await one('DELETE FROM oauth_codes WHERE code_hash = $1 AND expires_at > now() RETURNING *', [sha(String(b.code || ''))]);
      const proof = crypto.createHash('sha256').update(String(b.code_verifier || '')).digest('base64url');
      if (!row || row.client_id !== b.client_id || (b.redirect_uri && b.redirect_uri !== row.redirect_uri) || proof !== row.challenge) return res.status(400).json({ error: 'invalid_grant' });
      return give(row.user_id, await one('SELECT * FROM oauth_clients WHERE id = $1', [row.client_id]));
    }
    if (b.grant_type === 'refresh_token') {
      const hash = sha(String(b.refresh_token || ''));
      const row = await one(`UPDATE access_tokens SET revoked_at = now() + interval '2 minutes', last_used_at = now() WHERE token_hash = $1 AND kind = 'mcp_refresh' AND (revoked_at IS NULL OR revoked_at > now()) RETURNING user_id, client_id`, [hash]);
      if (!row || (b.client_id && b.client_id !== row.client_id)) return res.status(400).json({ error: 'invalid_grant' });
      return give(row.user_id, await one('SELECT * FROM oauth_clients WHERE id = $1', [row.client_id]));
    }
    res.status(400).json({ error: 'unsupported_grant_type' });
  }));
  app.post('/oauth/revoke', open, express.urlencoded({ extended: false, limit: '32kb' }), wrap(async (req, res) => {
    await q('UPDATE access_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha(String(req.body?.token || ''))]);
    res.json({});
  }));
}
