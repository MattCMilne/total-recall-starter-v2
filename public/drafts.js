// The old app had no owner id in its draft keys. This single-owner app migrates
// each old slot once, after sign-in. Future drafts are scoped to the owner.
export function draft(owner, chat, warn) {
  const old = 'draft:' + (chat || 'new');
  const key = 'draft:' + owner + ':' + (chat || 'new');
  let warned = false;
  const problem = () => { if (!warned) warn('This browser could not save your draft. Copy it before leaving.'); warned = true; };
  function save(value) {
    try {
      if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);
      localStorage.removeItem(old);
    } catch { problem(); }
  }
  function read() {
    try {
      const current = localStorage.getItem(key);
      if (current != null) return current;
      const previous = localStorage.getItem(old);
      if (previous) { save(previous); return previous; }
    } catch { problem(); }
    return '';
  }
  return { save, read };
}

export function fitComposer(box, resize) {
  if (typeof ResizeObserver === 'undefined') return;
  let width, font;
  const observer = new ResizeObserver(() => {
    const size = getComputedStyle(box).fontSize;
    if (width === box.clientWidth && font === size) return;
    width = box.clientWidth; font = size; resize();
  });
  observer.observe(box);
  return () => observer.disconnect();
}
