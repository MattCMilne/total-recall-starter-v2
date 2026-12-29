import { h } from './ui.js';

export function workSteps(message, working) {
  // Ten commands in a row are one line, not ten.
  const steps = (message.steps || []).filter((step, i, all) => step !== all[i - 1]);
  if (!steps.length) return null;
  const list = h('ol.work-list', { start: working ? Math.max(1, steps.length - 4) : 1 },
    (working ? steps.slice(-5) : steps).map((step) => h('li', step)));
  if (working) return list;
  const seconds = Math.max(1, Math.round((Date.parse(message.finished_at) - Date.parse(message.created_at)) / 1000));
  const elapsed = seconds >= 60 ? Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's' : seconds + 's';
  return h('details.work', h('summary', 'Worked for ' + elapsed + ', ' + steps.length + (steps.length === 1 ? ' step' : ' steps')), list);
}
