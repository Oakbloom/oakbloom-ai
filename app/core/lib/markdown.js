// Oakbloom Core - Markdown taken apart, for the files made from it: Word (office.js) and PDF (pdf.js).
'use strict';

// Inline Markdown -> pieces of text with their look: **bold**, *italic* / _italic_, ***both***, `code`, ~~strike~~,
// [text](url), <br> (as a line break in the text). Pieces of the same link hold the same link object.
function spans(text, base = {}) {
  const out = [];
  const run = (t, f) => { if (t) out.push({ ...f, text: t }); };
  const walk = (s, f) => {
    const re = /(\*\*\*|___)(.+?)\1|(\*\*|__)(.+?)\3|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])|`([^`]+)`|~~(.+?)~~|\[([^\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"]*")?\)|<br\s*\/?>/g;
    let last = 0, m;
    while ((m = re.exec(s))) {
      run(s.slice(last, m.index), f);
      if (m[2] != null) walk(m[2], { ...f, b: true, i: true });
      else if (m[4] != null) walk(m[4], { ...f, b: true });
      else if (m[5] != null) walk(m[5], { ...f, i: true });
      else if (m[6] != null) walk(m[6], { ...f, i: true });
      else if (m[7] != null) run(m[7], { ...f, code: true });
      else if (m[8] != null) walk(m[8], { ...f, s: true });
      else if (m[9] != null) walk(m[9], /^(https?:|mailto:)/i.test(m[10]) ? { ...f, link: { url: m[10] } } : f);
      else run('\n', f);
      last = re.lastIndex;
    }
    run(s.slice(last), f);
  };
  walk(String(text), base);
  return out;
}

// The line under a table's head: |---|:-:|--:|
const RULE = /^\s*\|?\s*(:?-{2,}:?|:-+:?|-+:)\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const splitRow = line => {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = []; let cur = '', code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '`') code = !code;
    if (ch === '|' && !code) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
};

// Markdown -> a list of blocks: { type: 'code', lines }, 'break' (a new page), { type: 'heading', level, text }, 'rule',
// { type: 'table', rows: [{ cells, head, align }] }, { type: 'item', level, list, text } (items of one list hold the same
// list object: { ordered, start }), { type: 'quote', text }, { type: 'para', text }.
// Pictures alone on a line (2.204): ![what it shows](chart.png), also several, or as a list item.
const PIC = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\n"]|\([^()\n]*\))+?))(?:\s+"[^"\n]*")?\s*\)/g;
const ONLY_PICS = new RegExp(`^\\s*(?:[-*+•]\\s+)?(?:${PIC.source}[\\s|]*)+$`);
// The pictures of such a line: [{ alt, src }], or null when it is another line.
const picsOn = line => (ONLY_PICS.test(line) ? [...line.matchAll(PIC)].map(m => ({ alt: m[1].trim(), src: (m[2] || m[3]).trim() })) : null);
function blocks(md) {
  const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let list = null;   // the lists being written, per level
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { list = null; i++; continue; }
    // code block
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      list = null;
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
      i++;
      out.push({ type: 'code', lines: (code.length ? code : ['']).map(c => c.replace(/\t/g, '    ')) });
      continue;
    }
    if (/^\s*(\\pagebreak|\\newpage|<!--\s*page\s*break\s*-->|<div[^>]*page-break[^>]*>\s*<\/div>)\s*$/i.test(line)) { list = null; out.push({ type: 'break' }); i++; continue; }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) { list = null; out.push({ type: 'heading', level: h[1].length, text: h[2] }); i++; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { list = null; out.push({ type: 'rule' }); i++; continue; }
    const pics = picsOn(line); if (pics) { list = null; out.push(...pics.map(p => ({ type: 'image', ...p }))); i++; continue; }
    // table: a row of cells followed by a |---| line
    if (line.includes('|') && i + 1 < lines.length && RULE.test(lines[i + 1])) {
      list = null;
      const align = splitRow(lines[i + 1]).map(c => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : 'left'));
      const rows = [{ cells: splitRow(line), head: true, align }];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push({ cells: splitRow(lines[i++]), align });
      out.push({ type: 'table', rows });
      continue;
    }
    // list item (three levels by indentation)
    const li = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (li) {
      const ind = li[1].replace(/\t/g, '    ').length;
      const level = ind < 2 ? 0 : ind < 6 ? 1 : 2;
      const ordered = /\d/.test(li[2]);
      let text = li[3];
      const task = /^\[( |x|X)\]\s+(.*)$/.exec(text);
      if (task) text = (task[1] === ' ' ? '☐ ' : '☒ ') + task[2];
      if (!list) list = {};
      if (!list[level] || list[level].ordered !== ordered) {
        list[level] = { ordered, start: ordered ? parseInt(li[2], 10) || 1 : 1 };
        for (const k of Object.keys(list)) if (+k > level) delete list[k];
      }
      i++;
      // continuation lines of the same item (indented, not a new item)
      while (i < lines.length && lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+•]|\d{1,3}[.)])\s+/.test(lines[i])) text += ' ' + lines[i++].trim();
      out.push({ type: 'item', level, list: list[level], text });
      continue;
    }
    if (/^\s*>/.test(line)) {
      list = null;
      const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      for (const p of q.join('\n').split(/\n\s*\n/)) out.push({ type: 'quote', text: p.replace(/\n/g, ' ') });
      continue;
    }
    // paragraph: lines until a blank line or another block
    list = null;
    const p = [line.trimStart()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|```|~~~|>|([-*+•]|\d{1,3}[.)])\s+)/.test(lines[i]) && !ONLY_PICS.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && RULE.test(lines[i + 1]))) {
      const prev = p[p.length - 1];
      p[p.length - 1] = prev.endsWith('  ') || prev.endsWith('\\') ? prev.replace(/(\s\s|\\)$/, '') + '<br>' : prev;
      p.push(lines[i++].trimStart());
    }
    p[p.length - 1] = p[p.length - 1].trimEnd();
    // 2.204: lines that are meant to stand under each other: an address, a greeting and a name, "To: … / From: …". Text broken at a
    // fixed width has longer lines and flows together, as Markdown says.
    const words = p.map(x => x.replace(/<br>$|[*_`]/g, '').trim()), label = x => /^[\p{L}][^:.!?\n]{0,28}:\s+\S/u.test(x);
    if (p.length > 1) { const short = words.slice(0, -1).every(x => x.length <= 45) && words[words.length - 1].length <= 60; for (let k = 0; k < p.length - 1; k++) if (!p[k].endsWith('<br>') && (short || (label(words[k]) && label(words[k + 1])))) p[k] = `${p[k].trimEnd()}<br>`; }
    out.push({ type: 'para', text: p.map(x => (x.endsWith('<br>') ? x : x.trimEnd())).join(' ').replace(/<br> /g, '<br>') });
  }
  return out;
}

// The picture files a text asks for.
const pictures = md => [...new Set(blocks(md).filter(b => b.type === 'image').map(b => b.src))];

module.exports = { spans, blocks, splitRow, pictures, picsOn };
