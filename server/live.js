// One live line from the app to every open tab and phone. It carries new words as they are written,
// approvals, and the news that a new version is out. The browser reconnects by itself.
const tabs = new Map(); // userId -> Set<res>

// Changes on every deploy, so an open app knows when it is out of date.
export const BUILD = (process.env.RAILWAY_DEPLOYMENT_ID || process.env.RENDER_GIT_COMMIT || process.env.APP_BUILD || String(Date.now())) + (process.env.APP_VERSION ? `-v${process.env.APP_VERSION}` : '');

export function openLive(req, res) {
  const uid = req.user.id;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 2000\ndata: ${JSON.stringify({ type: 'hello', build: BUILD })}\n\n`);
  if (!tabs.has(uid)) tabs.set(uid, new Set());
  tabs.get(uid).add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => { clearInterval(ping); tabs.get(uid)?.delete(res); });
}

export function publish(userId, event) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of tabs.get(userId) || []) { try { res.write(line); } catch { /* tab closed */ } }
}
export const closeLive = () => { for (const set of tabs.values()) for (const res of set) res.end(); };
