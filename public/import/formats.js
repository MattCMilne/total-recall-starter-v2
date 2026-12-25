// Understands the exports of ChatGPT, Claude, Claude Code and Codex. Turns every chat into:
//   { kind, externalId, title, occurredAt, project, url, body }
// Rules: exact words, original dates, only the path you actually saw, no hidden system text.
// These exports change now and then. So every reader also gets a list, `strange`, and writes down
// what it had not seen before. A chat is never dropped without a word.
const line = (who, text) => `${who}: ${text}`;
const join = (parts) => parts.filter(Boolean).join('\n\n');
const HOLDS_TEXT = ['text', 'parts', 'content', 'blocks', 'value', 'markdown', 'transcript', 'body'];
/** The words inside something this app has never seen, if it looks like words at all. */
function words(v, deep = 0) {
  if (typeof v === 'string') return v.trim();
  if (!v || typeof v !== 'object' || deep > 4) return '';
  return (Array.isArray(v) ? v.map((x) => words(x, deep + 1)) : HOLDS_TEXT.map((k) => words(v[k], deep + 1))).filter(Boolean).join('\n');
}

/** One chat from a ChatGPT or Claude export. Says { item } it can be saved, { empty } nobody said anything in it,
 *  or { odd } it is not understood, and why. `guessed` names the pieces it had not seen before but could read. */
export function readChat(c) {
  const kind = c?.mapping && typeof c.mapping === 'object' ? 'chatgpt' : Array.isArray(c?.chat_messages || c?.messages) ? 'claude' : null;
  const about = { kind, id: c?.conversation_id || c?.id || c?.uuid || null, title: String(c?.title || c?.name || 'Untitled').slice(0, 120) };
  if (!kind) return { ...about, odd: `no messages this app knows (it has ${Object.keys(c || {}).slice(0, 4).join(', ') || 'nothing'})` };
  const strange = new Set(); const item = kind === 'chatgpt' ? chatgptChat(c, strange) : claudeChat(c, strange);
  if (item) return { ...about, item, guessed: [...strange] };
  return strange.size ? { ...about, odd: [...strange].slice(0, 3).join(', ') } : { ...about, empty: true };
}

// ---------- ChatGPT ----------
const GPT_ROLES = new Set(['user', 'assistant', 'system', 'tool', 'developer']);
// Its thinking, its tools and your settings. Never part of what was said.
const GPT_QUIET = new Set(['thoughts', 'reasoning_recap', 'execution_output', 'tether_browsing_display', 'tether_quote', 'system_error', 'user_editable_context', 'model_editable_context', 'sonic_webpage', 'computer_output', 'citable_code_output', 'stderr', 'super_widget', 'app_pairing_content']);
const GPT_PARTS = { image_asset_pointer: '[picture]', audio_asset_pointer: '', real_time_user_audio_video_asset_pointer: '', video_container_asset_pointer: '' };
function gptText(m, strange) {
  const c = m.content || {}; const type = c.content_type || 'nothing'; const odd = (what, text) => { strange.add(what); return text; };
  if ((type === 'text' || type === 'multimodal_text') && Array.isArray(c.parts)) {
    return c.parts.map((p) => (typeof p === 'string' ? p : !p ? '' : p.content_type === 'audio_transcription' ? p.text : Object.hasOwn(GPT_PARTS, p.content_type) ? GPT_PARTS[p.content_type] : odd(`“${p.content_type || 'a piece without a name'}”`, words(p)))).filter((x) => x && x.trim()).join('\n').trim();
  }
  if (type === 'code') return m.author?.role === 'assistant' ? String(c.text || '').trim() : '';
  return GPT_QUIET.has(type) ? '' : odd(`“${type}”`, words(c));
}
export function chatgptChat(c, strange = new Set()) {
  const map = c.mapping || {};
  // Walk back from the last message you saw. Edited and regenerated side branches are left out.
  let at = c.current_node && map[c.current_node] ? c.current_node : Object.keys(map).filter((k) => !map[k].children?.length).pop();
  const path = [];
  const seen = new Set();
  while (at && map[at] && !seen.has(at)) { seen.add(at); path.push(map[at]); at = map[at].parent; }
  const out = [];
  let first = null;
  for (const n of path.reverse()) {
    const m = n.message; if (!m) continue;
    if (!GPT_ROLES.has(m.author?.role)) { strange.add(`a message from “${m.author?.role || 'nobody'}”`); continue; }
    if (!['user', 'assistant'].includes(m.author.role) || m.metadata?.is_visually_hidden_from_conversation || (m.recipient && m.recipient !== 'all')) continue;
    const t = gptText(m, strange);
    const files = (m.metadata?.attachments || []).map((a) => a.name).filter(Boolean);
    if (!t && !files.length) continue;
    first ??= m.create_time;
    out.push(line(m.author.role === 'user' ? 'Me' : 'ChatGPT', `${t}${files.length ? `${t ? '\n' : ''}[sent: ${files.join(', ')}]` : ''}`));
  }
  const id = c.conversation_id || c.id;
  if (!id && out.length) strange.add('a chat without a number');
  if (!id || !out.length) return null;
  return { kind: 'chatgpt', externalId: id, title: c.title || '', occurredAt: c.create_time || first || null, project: '', url: `https://chatgpt.com/c/${id}`, body: join(out) };
}

// ---------- Claude ----------
const SKIP = new Set(['thinking', 'redacted_thinking', 'tool_use', 'tool_result', 'token_budget', 'injected_prompt_block', 'flag', 'voice_note']);
/** A document or a picture inside a message. Its words come along, a file without words leaves its name. */
function claudeFile(b, strange) {
  const from = b.source || {}; const name = b.title || b.file_name || b.name || from.file_name || from.filename || '';
  const text = String(b.extracted_content || (from.type === 'text' && from.data) || words(b) || words(from) || '').trim();
  if (text) return `[file ${name}]\n${text}`;
  if (b.type === 'document' && !name && !['base64', 'file', 'url'].includes(from.type)) strange.add('“document” without its words');
  return name ? `[sent: ${name}]` : '';
}
function claudeText(m, strange) {
  if (!Array.isArray(m.content)) return words(m.content) || String(m.text || '').trim();
  let left = false; // a block this app does not know and found no words in
  const said = m.content.filter((b) => b && !SKIP.has(b.type)).map((b) => { if (b.type === 'text') return b.text; if (b.type === 'document' || b.type === 'image') return claudeFile(b, strange); strange.add(`“${b.type || 'a piece without a name'}”`); const t = words(b); if (!t) left = true; return t; }).filter((x) => x && x.trim()).join('\n\n').trim();
  return said || (m.content.length && !left ? '' : String(m.text || '').trim());
}
export function claudeChat(c, strange = new Set()) {
  const all = c.chat_messages || c.messages || [];
  const byId = new Map(all.map((m) => [m.uuid, m]));
  let path = all;
  if (all.some((m) => m.parent_message_uuid && byId.has(m.parent_message_uuid))) {
    const parents = new Set(all.map((m) => m.parent_message_uuid));
    const leaf = [...all].filter((m) => !parents.has(m.uuid)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).pop();
    path = []; const seen = new Set();
    for (let m = leaf; m && !seen.has(m.uuid); m = byId.get(m.parent_message_uuid)) { seen.add(m.uuid); path.unshift(m); }
  }
  const out = [];
  for (const m of path) {
    if (!['human', 'user', 'assistant', 'claude'].includes(m.sender || m.role)) strange.add(`a message from “${m.sender || m.role || 'nobody'}”`);
    const t = claudeText(m, strange);
    const docs = (m.attachments || []).filter((a) => a.extracted_content).map((a) => `[file ${a.file_name || ''}]\n${a.extracted_content}`);
    const names = [...(m.files || []), ...(m.attachments || []).filter((a) => !a.extracted_content)].map((f) => f.file_name).filter(Boolean);
    const body = join([t, ...docs, names.length ? `[sent: ${names.join(', ')}]` : '']);
    if (body) out.push(line(['human', 'user'].includes(m.sender || m.role) ? 'Me' : 'Claude', body));
  }
  if (!c.uuid && out.length) strange.add('a chat without a number');
  if (!c.uuid || !out.length) return null;
  return { kind: 'claude', externalId: c.uuid, title: c.name || '', occurredAt: c.created_at || null, project: c.project?.name || '', url: `https://claude.ai/chat/${c.uuid}`, body: join(out) };
}
export function claudeProject(p) {
  const out = [];
  if (p.prompt_template || p.description) out.push({ kind: 'claude', externalId: `project-${p.uuid}`, title: `Project: ${p.name}`, occurredAt: p.created_at, project: p.name || '', body: join([p.description, p.prompt_template]) });
  for (const d of p.docs || []) if (d.content) out.push({ kind: 'document', externalId: `claude-doc-${d.uuid}`, title: d.filename || 'Document', occurredAt: d.created_at || p.created_at, project: p.name || '', body: d.content });
  return out;
}
const NAMES = ['path', 'file_path', 'name', 'title'];
/** Every piece of text in there, with its name above it. */
function notes(v, name = '') {
  if (typeof v === 'string') return v.trim().length > 20 && /\s/.test(v.trim()) ? [name ? `${name}\n${v.trim()}` : v.trim()] : [];
  if (!v || typeof v !== 'object') return [];
  if (Array.isArray(v)) return v.flatMap((x) => notes(x, name));
  const own = NAMES.map((k) => v[k]).find((x) => typeof x === 'string') || name;
  return Object.entries(v).flatMap(([k, x]) => (NAMES.includes(k) ? [] : notes(x, /\.md$|^\//.test(k) ? k : own)));
}
/** What Claude remembers about you. Older exports hold one long text, newer ones a set of small files. Whatever has words in it comes along. */
export function claudeMemory(m) {
  const { conversations_memory: about, project_memories: projects, account_uuid: who, ...more } = typeof m === 'string' ? { conversations_memory: m } : m || {};
  const text = join([...notes(about), ...notes(projects), ...notes(more)]);
  return text ? { kind: 'claude', externalId: `memory-${who || 'mine'}`, title: 'What Claude remembered about me', occurredAt: new Date().toISOString(), body: text } : null;
}

// ---------- Claude Code and Codex: one file per session, one JSON object per line ----------
const plain = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => ['text', 'input_text', 'output_text'].includes(b?.type)).map((b) => b.text).join('\n') : '').trim();
const NOISE = /^<(environment_context|user_instructions|system-reminder|command-name|local-command|permissions|INSTRUCTIONS)|^# AGENTS\.md|^Caveat: The messages below/i;
export async function codingSession(lines, fileName) {
  const out = []; let read = 0; let bad = 0;
  let kind = null; let id = null; let at = null; let folder = ''; let title = '';
  for await (const l of lines) {
    if (!l.trim()) continue;
    let o; try { o = JSON.parse(l); read++; } catch { bad++; continue; }
    if (o.type === 'session_meta' && o.payload) { kind = 'codex'; id = o.payload.id; at = o.payload.timestamp || o.timestamp; folder = o.payload.cwd || ''; continue; }
    if (o.type === 'response_item' && o.payload?.type === 'message') { kind = 'codex'; at ||= o.timestamp; const t = plain(o.payload.content); if (['user', 'assistant'].includes(o.payload.role) && t && !NOISE.test(t)) out.push(line(o.payload.role === 'user' ? 'Me' : 'Codex', t)); continue; }
    if (o.type === 'summary' && o.summary) { title = o.summary; continue; }
    if (['user', 'assistant'].includes(o.type) && o.message && !o.isMeta && !o.isSidechain) { kind ||= 'claude-code'; id ||= o.sessionId; at ||= o.timestamp; folder ||= o.cwd || ''; const t = plain(o.message.content); if (t && !NOISE.test(t)) out.push(line(o.type === 'user' ? 'Me' : 'Claude Code', t)); }
  }
  if (!kind) return { odd: 'not a Claude Code or Codex session', id: null, title: fileName };
  // The last line can be half written while a session is still going on. More than that is damage.
  if (bad > 1) return out.length ? { kind, item: session(), guessed: [`${bad} broken lines`] } : { kind, odd: `${bad} of ${read + bad} lines are broken`, id: id || fileName, title: fileName };
  return out.length ? { kind, item: session(), guessed: [] } : { kind, empty: true };
  function session() { return { kind, externalId: id || fileName, title: title || out[0].slice(4, 84).replace(/\s+/g, ' '), occurredAt: at, project: folder.split(/[\\/]/).pop() || '', body: join(out) }; }
}
