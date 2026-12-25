// Cuts a long text into pieces the size of a few paragraphs, at natural breaks.
// Every piece starts with a line saying where it came from, so a piece makes sense on its own.
const TARGET = 1200;
const MAX = 1700;

const KIND_NAMES = { fact: 'Fact', chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', grok: 'Grok', note: 'Note', document: 'Document', email: 'Email', meeting: 'Meeting', chat: 'Chat with my agent', text: 'Text messages', web: 'Web page', codex: 'Codex', 'claude-code': 'Claude Code' };
export const kindName = (k) => KIND_NAMES[k] || String(k || 'Note').replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

function splitLong(s) {
  const out = [];
  let rest = s;
  while (rest.length > MAX) {
    const window = rest.slice(0, TARGET + 300);
    let cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('. ') + 1, window.lastIndexOf('? ') + 1, window.lastIndexOf('! ') + 1);
    if (cut < TARGET / 2) cut = window.lastIndexOf(' ');
    if (cut < TARGET / 2) cut = TARGET;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function chunkText({ kind, title, project, occurredAt, body }) {
  const day = occurredAt ? new Date(occurredAt).toISOString().slice(0, 10) : 'no date';
  const head = `[${[kindName(kind), project, title, day].filter(Boolean).join(' · ').slice(0, 220)}]`;
  const parts = String(body || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).flatMap(splitLong);
  const chunks = [];
  let cur = [];
  let size = 0;
  for (const p of parts) {
    if (size && size + p.length > TARGET) {
      chunks.push(cur.join('\n\n'));
      const last = cur[cur.length - 1];
      cur = last.length < 260 ? [last] : []; // carry a short last line over, so a question stays with its answer
      size = cur.length ? last.length : 0;
    }
    cur.push(p);
    size += p.length;
  }
  if (cur.length) chunks.push(cur.join('\n\n'));
  return chunks.map((c) => `${head}\n${c}`);
}
export const withoutHead = (content) => String(content || '').replace(/^\[[^\n]*\]\n/, '');
