// Reads huge export files piece by piece, so a 3 GB export never has to fit in memory.

/** Yields each item of a big JSON list, no matter how large the file is. chunks: an async iterable of text.
 *  A file that stops in the middle, or holds no list at all, is an error. It never just ends early. */
export async function* jsonItems(chunks) {
  let buf = '';
  let depth = 0; let inString = false; let escaped = false; let start = -1; let i = 0;
  let base = null; // the depth at which the list we want lives
  for await (const piece of chunks) {
    buf += piece;
    for (; i < buf.length; i++) {
      const c = buf.charCodeAt(i);
      if (inString) { if (escaped) escaped = false; else if (c === 92) escaped = true; else if (c === 34) inString = false; continue; }
      if (c === 34) { inString = true; continue; }
      if (c === 91 || c === 123) { // [ or {
        if (base === null) { if (c === 91) { base = depth + 1; } depth++; continue; }
        if (depth === base && start < 0) start = i;
        depth++;
      } else if (c === 93 || c === 125) { // ] or }
        depth--;
        if (base !== null && depth === base && start >= 0) { yield JSON.parse(buf.slice(start, i + 1)); buf = buf.slice(i + 1); i = -1; start = -1; }
        else if (base !== null && depth < base) return;
      }
    }
    if (start < 0) { buf = ''; i = 0; } else if (start > 0) { buf = buf.slice(start); i -= start; start = 0; }
  }
  throw new Error(base === null ? 'there is no list of chats in it' : 'it stops in the middle, so the download was not complete');
}
/** Yields each line of a big text file. */
export async function* textLines(chunks) {
  let rest = '';
  for await (const piece of chunks) { const lines = (rest + piece).split('\n'); rest = lines.pop(); yield* lines; }
  if (rest) yield rest;
}
/** Turns a File, Blob or zip entry stream into text pieces. */
export async function* streamText(stream, onBytes) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onBytes?.(value.byteLength);
      yield dec.decode(value, { stream: true });
    }
    yield dec.decode();
  } finally { reader.cancel().catch(() => {}); }
}
