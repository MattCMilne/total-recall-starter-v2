import { h, dialog } from './ui.js';
import { saveDevice } from './device.js';

export function sizeSelect() {
  const select = h('select', { class: 'text-size', 'aria-label': 'Text size' },
    ['Smaller', 'Normal', 'Larger', 'Largest'].map((label) => h('option', { value: label.toLowerCase() }, label)));
  select.value = document.documentElement.dataset.size || 'normal';
  select.addEventListener('change', () => {
    document.documentElement.dataset.size = select.value;
    saveDevice('text-size', select.value);
    for (const other of document.querySelectorAll('.text-size')) other.value = select.value;
  });
  return select;
}

export function sizeDialog() {
  const select = sizeSelect();
  const close = dialog('Text size', h('div', select, h('div.row.end', h('button.primary', { onclick: () => close() }, 'Done'))));
  select.focus();
}
