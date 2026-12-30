import { h } from './ui.js';
import { saveDevice } from './device.js';

export const SIZES = ['smaller', 'normal', 'larger', 'largest'];
export const sizeNow = () => document.documentElement.dataset.size || 'normal';
export function setSize(size) {
  document.documentElement.dataset.size = size;
  saveDevice('text-size', size);
  for (const select of document.querySelectorAll('.text-size')) select.value = size;
}

export function sizeSelect() {
  const select = h('select', { class: 'text-size', 'aria-label': 'Text size' },
    SIZES.map((size) => h('option', { value: size }, size[0].toUpperCase() + size.slice(1))));
  select.value = sizeNow();
  select.addEventListener('change', () => setSize(select.value));
  return select;
}
