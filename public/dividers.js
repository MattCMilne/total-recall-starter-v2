import { h } from './ui.js';
import { readDevice, saveDevice } from './device.js';

export function dividers(side) {
  const controls = [];
  function divider(width) {
    const key = width ? 'menu-width' : 'menu-height';
    const name = width ? 'Menu width' : 'Menu height';
    let preferred = Number(readDevice(key)) || null;
    let value;
    const handle = h('div.divider', { role: 'separator', tabindex: '0', 'aria-label': name,
      'aria-orientation': width ? 'vertical' : 'horizontal', title: name + '. Drag or use arrow keys. Double-click to reset.' });
    function apply() {
      const min = width ? 210 : 84;
      const max = width ? Math.max(min, Math.min(460, innerWidth - 540)) : Math.max(min, Math.floor(innerHeight - 425));
      const normal = width ? 268 : Math.min(innerHeight * .36, (side.querySelector('nav')?.children.length || 1) * 42);
      value = Math.round(Math.min(max, Math.max(min, preferred ?? normal)));
      for (const [k, v] of Object.entries({ min, max, now: value })) handle.setAttribute('aria-value' + k, v);
      document.documentElement.style.setProperty('--' + key, value + 'px');
    }
    const set = (n) => { preferred = n; apply(); preferred = n == null ? null : value; saveDevice(key, preferred); };
    const point = (e) => width ? e.clientX : e.clientY;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const origin = point(e), start = value;
      const drag = (event) => {
        if (event.pointerId === e.pointerId) set(start + point(event) - origin);
      };
      const release = (event) => {
        if (event.pointerId !== e.pointerId) return;
        if (event.type === 'pointerup' && point(event) !== origin) drag(event);
        document.removeEventListener('pointermove', drag);
        document.removeEventListener('pointerup', release);
        document.removeEventListener('pointercancel', release);
      };
      // Some mice report only the two endpoints, with the release outside the handle.
      document.addEventListener('pointermove', drag);
      document.addEventListener('pointerup', release);
      document.addEventListener('pointercancel', release);
      handle.setPointerCapture?.(e.pointerId);
    });
    handle.addEventListener('dblclick', () => set(null));
    handle.addEventListener('keydown', (e) => {
      const minus = width ? 'ArrowLeft' : 'ArrowUp';
      const plus = width ? 'ArrowRight' : 'ArrowDown';
      if (![minus, plus, 'Home', 'End', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      set(e.key === 'Enter' ? null : e.key === 'Home' ? 0 : e.key === 'End' ? Infinity : value + (e.key === plus ? 12 : -12));
    });
    controls.push(apply);
    return handle;
  }
  const update = () => controls.forEach((fn) => fn());
  addEventListener('resize', update);
  return { width: divider(true), height: divider(false), update, remove: () => removeEventListener('resize', update) };
}
