// Runs before the stylesheet, including on a cold start.
try {
  const size = localStorage.getItem('text-size');
  if (['smaller', 'normal', 'larger', 'largest'].includes(size)) document.documentElement.dataset.size = size;
} catch { /* use normal text in a private window */ }
