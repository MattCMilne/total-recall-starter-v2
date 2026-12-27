// A call transcript comes as captions: a time, an arrow, another time, half a sentence. This makes it a conversation again:
//   0:28 Dana Whitfield: Two weeks. The seventeenth instead. Same plan, just later.
// Every word stays. The time is where that turn starts, so it can be found in the recording.
const START = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,]\d{1,3}\s*-->/;
const NAME = /^([\p{L}][\p{L}\p{N} .,'’()&@-]{0,58}?):\s+(?=\S)/u;

export function asTalk(text) {
  const turns = []; let left = 0;
  for (const block of String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
    const lines = block.split('\n'); const at = lines.findIndex((l) => START.test(l));
    if (at < 0) { if (!/^\s*(?:WEBVTT|NOTE|STYLE|REGION|Kind:|Language:|X-TIMESTAMP)/i.test(block)) left += block.trim().length; continue; }
    const [, h, m, s] = START.exec(lines[at]); const time = Number(h || 0) ? `${Number(h)}:${m.padStart(2, '0')}:${s}` : `${Number(m)}:${s}`;
    let said = lines.slice(at + 1).join(' ').replace(/<v(?:\.[^ >]*)?\s+([^>]+)>/g, (_, who) => `${who.trim()}: `).replace(/<\/?[a-z][^>]*>|<\d[\d:.]*>/gi, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    if (!said) continue;
    const who = NAME.exec(said)?.[1] || ''; if (who) said = said.slice(NAME.exec(said)[0].length);
    const last = turns.at(-1);
    // The same person goes on, or nobody is named and the sentence isn't finished: that is one turn, not two.
    if (last && last.said.length < 900 && (who ? who === last.who : !last.who && !/[.!?…]["”’)]?$/.test(last.said))) last.said += ` ${said}`; else turns.push({ time, who, said });
  }
  const kept = turns.reduce((n, t) => n + t.said.length, 0);
  return turns.length && left < kept ? turns.map((t) => `${t.time} ${t.who ? `${t.who}: ` : ''}${t.said}`).join('\n\n') : text; // not captions after all: then it stays as it is
}
