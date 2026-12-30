// When a version your agent made leaves the page empty, this is the way back. It stands on its own, so it works when nothing else does.
setTimeout(async () => {
  const app = document.getElementById('app'); if (!app || app.firstChild) return;
  const r = await fetch('/api/versions').then((x) => (x.ok ? x.json() : null)).catch(() => null); if (!r || !r.running || app.firstChild) return;
  const box = document.createElement('div'); box.style.cssText = 'max-width:420px;margin:18vh auto;padding:24px;font:17px/1.5 system-ui,sans-serif';
  const p = document.createElement('p'); p.textContent = 'This version of your app doesn’t open. Nothing you saved is lost.';
  const b = document.createElement('button'); b.textContent = 'Go back to the last one that worked'; b.style.cssText = 'font:inherit;padding:12px 18px';
  b.onclick = async () => { b.disabled = true; b.textContent = 'Going back…'; await fetch('/api/versions/back', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}); setTimeout(() => location.reload(), 9000); };
  box.append(p, b); app.append(box);
}, 10000);
