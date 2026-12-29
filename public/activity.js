import { readDevice, saveDevice } from './device.js';
import { h, fill, icon, when, api, dialog } from './ui.js';

let folded = readDevice('activity-folded') === 'yes';

export function activitySetting() {
  const box = h('input', { type: 'checkbox', onchange: () => fold(!box.checked) });
  box.checked = !folded;
  return h('label.tickrow', box, 'Show latest update');
}
function fold(value) {
  folded = value;
  saveDevice('activity-folded', value ? 'yes' : 'no');
  const bar = document.querySelector('.latest');
  if (bar) bar.hidden = value || !bar.firstChild || bar.dataset.chat === location.pathname;
  const box = document.querySelector('.activity-setting input');
  if (box) box.checked = !value;
}

function words(row) {
  return ({ queued: 'Next in line', waiting: 'Waiting for your OK', stopped: 'Stopped', failed: 'Could not finish',
    done: 'Answered' })[row.status] || row.said || row.progress || 'Working';
}

export function activityBar(update) {
  let rows = [], timer, version = 0;
  const strip = h('div.latest', { hidden: true });
  const open = () => {
    const close = dialog('Latest updates', h('div.rows', rows.map((r) =>
      h('a.item', { href: '/chat/' + r.chat, onclick: closeList },
        h('span.grow', h('strong', words(r)), h('small', r.title)), h('small', when(r.updated_at))))));
    function closeList() { close(); }
  };
  const label = h('span');
  const show = h('button.ghost', { onclick: open, title: 'Latest updates' }, icon('pulse'), label);
  const hide = h('button.ghost', { 'aria-label': 'Fold away until turned on in Settings', title: 'Fold away until turned on in Settings', onclick: () => fold(true) }, icon('x'));
  // In the chat it is about, you already see it happen.
  const place = () => { strip.hidden = folded || !rows.length || strip.dataset.chat === location.pathname; };
  function refresh() {
    const current = ++version;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const next = await api('/api/activity', { quiet: true }).catch(() => null);
      if (!next || current !== version || !strip.isConnected) return;
      rows = next;
      update(rows);
      strip.dataset.chat = rows.length ? '/chat/' + rows[0].chat : '';
      place();
      if (!rows.length) return fill(strip);
      if (!strip.firstChild) fill(strip, show, hide);
      label.textContent = words(rows[0]) + ' · ' + rows[0].title;
    }, 100);
  }
  refresh();
  return { strip, refresh, place };
}
