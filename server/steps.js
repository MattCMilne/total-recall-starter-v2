import { redact } from './library/redact.js';

/** What your agent says between two tools, as one short line in its own words. Code, keys and passwords stay out. */
export function narration(text) {
  const line = redact(String(text || '').replace(/```[\s\S]*?(?:```|$)/g, ' ')).text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`#]+/g, '').replace(/\s+/g, ' ').trim();
  if (line.length <= 180) return line ? [line] : [];
  const cut = line.slice(0, 180);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return [end > 60 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : 180)}…`];
}
