// Turns the agent's Markdown into safe HTML. Everything is escaped first, so text can never become code.
// Used by the app in the browser and by the server for email.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const okLink = (u) => /^(https?:\/\/|mailto:|tel:|\/files\/|\/chat\/|\/setup|\/library|\/people)/i.test(u);
// A picture loads by itself, before anybody presses anything, and an address can carry something of yours away.
// So only your own files show as pictures. A picture from outside is a link that waits for you.
const okImage = (u) => /^\/files\//i.test(u);
const outside = (u, words) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${words}</a>`;

function inline(raw) {
  const kept = [];
  const keep = (html) => `\u0001${kept.push(html) - 1}\u0001`;
  let s = String(raw).replace(/\u0001/g, '');
  s = s.replace(/`([^`\n]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
  s = s.replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, (m, alt, url) => (okImage(url) ? keep(`<img src="${esc(url)}" alt="${esc(alt)}" loading="lazy">`) : /^https?:\/\//i.test(url) ? keep(outside(url, esc(alt) || 'Picture')) : m));
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, text, url) => (okLink(url) ? keep(`<a href="${esc(url)}"${/^https?:/i.test(url) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${format(esc(text))}</a>`) : m));
  s = s.replace(/\bhttps?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g, (url) => keep(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url.replace(/^https?:\/\/(www\.)?/, ''))}</a>`));
  s = format(esc(s));
  return s.replace(/\u0001(\d+)\u0001/g, (_, i) => kept[Number(i)]);
}
function format(s) {
  return s
    .replace(/\*\*([^*\n]+(?:\*[^*\n]+\*[^*\n]*)*)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])__([^_\n]+)__(?=[\s).,!?:;]|$)/g, '$1<strong>$2</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[\s(])_([^_\s][^_\n]*?)_(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
const ITEM = /^(\s*)([-*•+]|\d{1,3}[.)])\s+(.*)$/;

function list(lines) {
  // A small stack, so lists inside lists come out right.
  let html = '';
  const stack = [];
  for (const { indent, ordered, start, text } of lines) {
    while (stack.length && indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
    let top = stack[stack.length - 1];
    if (top && indent <= top.indent + 1 && top.tag !== (ordered ? 'ol' : 'ul')) { html += `</li></${stack.pop().tag}>`; top = stack[stack.length - 1]; }
    if (!top || indent > top.indent + 1) {
      const tag = ordered ? 'ol' : 'ul';
      stack.push({ indent, tag });
      html += `<${tag}${ordered && start > 1 ? ` start="${start}"` : ''}><li>${text}`;
    } else html += `</li><li>${text}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return html;
}

export function renderMarkdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
      i++;
      out.push(`<pre><button class="copy" type="button" data-copy>Copy</button><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const head = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/);
    if (head) { out.push(`<h${Math.min(head[1].length + 2, 6)}>${inline(head[2])}</h${Math.min(head[1].length + 2, 6)}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
      const headRow = cells(line);
      const side = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : ''));
      const td = (tag, row) => `<tr>${headRow.map((_, k) => `<${tag}${side[k] ? ` style="text-align:${side[k]}"` : ''}>${inline(row[k] ?? '')}</${tag}>`).join('')}</tr>`;
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(`<div class="table"><table><thead>${td('th', headRow)}</thead><tbody>${rows.map((r) => td('td', r)).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
      continue;
    }
    if (ITEM.test(line)) {
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (m) {
          const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
          items.push({ indent: m[1].replace(/\t/g, '  ').length, ordered: /\d/.test(m[2]), start: parseInt(m[2], 10) || 1, text: box ? `<input type="checkbox" disabled${box[1] === ' ' ? '' : ' checked'}> ${inline(box[2])}` : inline(m[3]) });
          i++;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i])) { items[items.length - 1].text += `<br>${inline(lines[i].trim())}`; i++; } else if (!lines[i].trim() && ITEM.test(lines[i + 1] || '')) i++;
        else break;
      }
      out.push(list(items));
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~|>|#{1,6}\s)/.test(lines[i]) && !ITEM.test(lines[i])) {
      if (lines[i].includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) break;
      para.push(lines[i++]);
    }
    if (!para.length) { para.push(lines[i++]); }
    out.push(`<p>${para.map((l) => inline(l.trimEnd())).join('<br>')}</p>`);
  }
  return out.join('\n');
}
export const escapeHtml = esc;
