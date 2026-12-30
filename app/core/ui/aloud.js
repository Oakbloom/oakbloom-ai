// Oakbloom chat window: which words of an answer the voice reads, and in which pieces. No page in here, so node can test it.
'use strict';
// For the natural voice: leave out what does not read well (code, tables, pictures, links) and end list items
// and headings with a full stop so the voice pauses.
function speakableText(md) {
  return md.replace(/```[\s\S]*?```/g, '\n').replace(/^\s*\|.*\|\s*$/gm, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/`([^`]*)`/g, '$1')
    .replace(/^[ \t]*(#+|[-*+]|\d+\.)[ \t]+(.*?)[.:!?]?[ \t]*$/gm, (m, a, t) => t ? `${t}.` : '')
    .replace(/[*_~>|#]/g, '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').replace(/\.\s*\./g, '.').trim();
}
// Pieces of at most ~220 characters, cut after a sentence (or else after a comma or a space).
// The voice makes speech about 1.5x faster than it is spoken (i9-9900K test PC), so the pieces grow (100, 150, then
// 220 characters): the voice starts talking sooner, and each next piece is ready before the one playing ends.
function speechPieces(text, maxRest = 220, first = [100, 150]) {
  const out = []; let cur = '';
  for (let sent of text.split(/(?<=[.!?…])\s+/)) {
    const max = first[out.length] || maxRest;
    while (sent.length > max) {
      let cut = sent.lastIndexOf(', ', max); if (cut < 60) cut = sent.lastIndexOf(' ', max); if (cut < 60) cut = max;
      if (cur) { out.push(cur); cur = ''; }
      out.push(sent.slice(0, cut + 1).trim()); sent = sent.slice(cut + 1).trim();
    }
    if (cur && (cur + ' ' + sent).length > max) { out.push(cur); cur = sent; } else cur = cur ? cur + ' ' + sent : sent;
  }
  if (cur) out.push(cur);
  return out.filter(p => /[\p{L}\p{N}]/u.test(p));
}
// 2.210: talk mode starts to speak while the answer is still being written (it waited for the whole answer: 16 to 97 s on a laptop).
// What of an unfinished answer will not change any more: up to its last whole sentence or line. A list item, heading, table row, link
// or code block counts when it is complete.
function settled(md) {
  const whole = t => { const f = [...t.matchAll(/```/g)]; return f.length % 2 ? t.slice(0, f.pop().index) : t; };
  md = whole(md);
  const line = md.lastIndexOf('\n') + 1, last = md.slice(line);
  if (/^\s*(?:[|#>]|[-*+](?:\s|$)|\d+(?:[.)]|$))/.test(last)) return whole(md.slice(0, line));
  const open = t => /\[[^\]]*$|\]\([^)]*$/.test(t) || (t.match(/`/g) || []).length % 2;
  let end = 0; for (const m of last.matchAll(/(?<!\d)[.!?…]["”’)*_]*(?=\s)/g)) if (!open(last.slice(0, m.index + 1))) end = m.index + m[0].length;
  return whole(md.slice(0, line + end));
}
// The next piece to say: { piece, said }, or null when there is none (yet). said: all that was said before; count: how many pieces.
// idle: nothing plays now, so a short piece is better than silence.
function nextAloud(md, done, said, count, idle) {
  const text = speakableText(done ? md : settled(md));
  if (!text.startsWith(said)) {
    if (said.startsWith(text)) return null;                       // the answer is being written again: wait until it is past what was said
    let k = 0; while (k < text.length && text[k] === said[k]) k++;
    said = text.slice(0, Math.max(...['. ', '! ', '? ', '… '].map(e => text.lastIndexOf(e, k - 2) + 1), 0));
  }
  const rest = text.slice(said.length), pieces = speechPieces(rest.trim(), 220, count ? (count === 1 ? [150] : []) : [100]);
  if (!pieces.length || (!done && !idle && pieces.length === 1 && pieces[0].length < 60)) return null;
  return { piece: pieces[0], said: text.slice(0, said.length + rest.indexOf(pieces[0]) + pieces[0].length) };
}
if (typeof module !== 'undefined') module.exports = { speakableText, speechPieces, settled, nextAloud };
