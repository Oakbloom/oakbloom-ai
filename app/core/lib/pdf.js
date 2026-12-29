// Oakbloom Core - making a PDF from Markdown (2.177), in plain Node: no packages, no browser, no office program. It looks like the
// Word file made from the same text (office.js): A4, headings, lists, tables, quotes, code, links, page numbers.
// The letters are the ones every PDF reader has built in (Helvetica and Courier), which are the letters of Western Europe. Text in
// other letters is refused with a way out, never written as question marks.
'use strict';
const zlib = require('node:zlib');
const { spans, blocks } = require('./markdown'), docpics = require('./docpics');

const widths = s => s.split(' ').map(Number);          // of the characters 32-255, in thousandths of the letter size (Adobe's font metrics)
const REGULAR = widths('278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 ' +
  '667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 ' +
  '222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 350 556 350 222 556 333 1000 556 556 333 1000 667 333 1000 350 611 ' +
  '350 350 222 222 333 333 350 556 1000 333 1000 500 333 944 350 500 667 278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 333 400 584 333 333 ' +
  '333 556 537 278 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 ' +
  '722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 584 611 556 556 556 556 500 ' +
  '556 500');
const BOLD = widths('278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 ' +
  '667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 ' +
  '278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 350 556 350 278 556 500 1000 556 556 333 1000 667 333 1000 350 611 ' +
  '350 350 278 278 500 500 350 556 1000 333 1000 556 333 944 350 500 667 278 333 556 556 556 556 280 556 333 737 370 556 584 333 737 333 400 584 333 333 ' +
  '333 611 556 278 333 333 365 556 834 834 834 611 722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 ' +
  '722 722 722 722 667 667 611 556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 584 611 611 611 611 611 556 ' +
  '611 556');
const EXTRA = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';     // 128-159 in Windows-1252
const CODE = new Map([...EXTRA].map((c, i) => [c, 128 + i]));
// Signs that models like to use and these fonts do not have.
const SIGNS = { '☐': '[ ]', '☑': '[x]', '☒': '[x]', '✓': 'v', '✔': 'v', '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '≥': '>=', '≤': '<=', '≠': '!=', '≈': '~', '−': '-', '‑': '-', '‐': '-', '′': "'", '″': '"',
  '●': '•', '▪': '•', '◦': '•', '○': '•', '★': '*', '☆': '*', '√': 'v', '✗': 'x', '✘': 'x' };
const FONTS = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique', 'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'];
const PAGE = { w: 595.28, h: 841.89, m: 70.9 }, WIDTH = PAGE.w - 2 * PAGE.m;
const GREEN = '2F6B4F', DARK = '1F3B2D', LINK = '1F6E9C';

// Text -> the bytes of the font's own encoding. missing: the letters it does not have.
function encode(text, missing) {
  let s = '';
  const t = String(text).normalize('NFC').replace(/[^\x00-\xff]/g, c => SIGNS[c] || c).replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200b-\u200f\u2060\ufeff\ufe0e\ufe0f]/gu, c => (c.charCodeAt(0) < 256 || CODE.has(c) ? c : ''));
  for (const c of t) {
    const n = c.codePointAt(0);
    if (n === 10 || (n >= 32 && n < 127) || (n >= 160 && n < 256)) s += c;
    else if (CODE.has(c)) s += String.fromCharCode(CODE.get(c));
    else if (n > 159) missing.add(c);
  }
  return s;
}
const measure = (s, f, size) => {
  if (f >= 4) return s.length * 0.6 * size;
  const w = f & 1 ? BOLD : REGULAR; let n = 0;
  for (let i = 0; i < s.length; i++) n += w[s.charCodeAt(i) - 32] || 0;
  return n * size / 1000;
};
const num = n => String(Math.round(n * 100) / 100);
const rgb = c => [0, 2, 4].map(i => num(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ');
const str = s => `(${s.replace(/[\\()]/g, '\\$&').replace(/[\x80-\xff]/g, c => `\\${c.charCodeAt(0).toString(8)}`)})`;

function makePdf(markdown, { title = '', pics = new Map() } = {}) {
  if (/^\s*#\s+\S/.test(String(markdown))) title = '';           // one title is enough (as in Word)
  const missing = new Set(), pages = [];
  let page, y;                                                   // y: how far down the page is written, from its top
  const newPage = () => { page = { ops: [], links: [], pics: new Set() }; pages.push(page); y = PAGE.m; };
  const bottom = PAGE.h - PAGE.m;
  const need = h => { if (y + h > bottom && y > PAGE.m) newPage(); };
  newPage();

  // Words -> lines that fit the width. A line: { words: [{ s, f, size, color, link, strike, shade, w }], w }.
  function wrap(text, width, { size = 11, color = '000000', base = {} } = {}) {
    const lines = []; let cur = [], w = 0;
    const end = () => { while (cur.length && cur[cur.length - 1].s === ' ') w -= cur.pop().w; lines.push({ words: cur, w }); cur = []; w = 0; };
    // A word may be made of several pieces (half of it bold): they stay together.
    let word = [], ww = 0;
    const put = () => {
      if (!word.length) return;
      if (w + ww > width && cur.length) end();
      for (const p of word) {
        if (ww <= width) { cur.push(p); w += p.w; continue; }
        for (const c of p.s) { const cw = measure(c, p.f, p.size); if (w + cw > width && cur.length) end(); cur.push({ ...p, s: c, w: cw }); w += cw; }   // longer than the line
      }
      word = []; ww = 0;
    };
    for (const r of spans(text, base)) {
      const f = (r.code ? 4 : 0) + (r.i ? 2 : 0) + (r.b ? 1 : 0), sz = r.code ? size * 0.92 : size;
      const look = { f, size: sz, color: r.link ? LINK : color, link: r.link ? r.link.url : null, strike: !!r.s, shade: !!r.code };
      for (const p of encode(r.text, missing).split(/(\n| +)/)) {
        if (!p) continue;
        if (p === '\n') { put(); end(); continue; }
        if (p[0] === ' ') { put(); if (cur.length) { const s = r.code ? p : ' ', sw = measure(s, f, sz); cur.push({ ...look, s, w: sw }); w += sw; } continue; }
        const pw = measure(p, f, sz); word.push({ ...look, s: p, w: pw }); ww += pw;
      }
    }
    put(); if (cur.length || !lines.length) end();
    return lines;
  }
  const rect = (x, top, w, h, c) => page.ops.push(`${rgb(c)} rg ${num(x)} ${num(PAGE.h - top - h)} ${num(w)} ${num(h)} re f`);
  // One line of text; top: the upper edge of the line, high: its height.
  function draw(line, x, top, high) {
    const size = Math.max(...line.words.map(p => p.size), 0), at = top + (high + size * 0.7) / 2;
    const runs = [];
    for (const p of line.words) {
      const l = runs[runs.length - 1];
      if (l && l.f === p.f && l.size === p.size && l.color === p.color && l.link === p.link && l.strike === p.strike) { l.s += p.s; l.w += p.w; } else runs.push({ ...p });
    }
    for (const r of runs) {
      if (r.shade) rect(x - 1, at - r.size * 0.8, r.w + 2, r.size * 1.1, 'F2F2F2');
      page.ops.push(`BT /F${r.f} ${num(r.size)} Tf ${rgb(r.color)} rg ${num(x)} ${num(PAGE.h - at)} Td ${str(r.s)} Tj ET`);
      if (r.strike) rect(x, at - r.size * 0.27, r.w, 0.6, r.color);
      if (r.link) { rect(x, at + 1.4, r.w, 0.5, r.color); page.links.push({ url: r.link, box: [x, PAGE.h - at - 3, x + r.w, PAGE.h - at + r.size * 0.8].map(num).join(' ') }); }
      x += r.w;
    }
  }
  function para(text, { size = 11, color, base, left = 0, after = 7, before = 0, lead = 1.32, mark = '', bar = '', keep = 0 } = {}) {
    const lines = wrap(text, WIDTH - left, { size, color, base }), high = size * lead;
    if (y > PAGE.m) y += before;
    need(Math.min(lines.length, 2) * high + keep);
    lines.forEach((l, i) => {
      need(high);
      if (bar) rect(PAGE.m + left - 9, y, 2.2, high, bar);
      if (mark && !i) { const m = wrap(mark, 60)[0]; draw(m, PAGE.m + left - m.w - 6, y, high); }
      draw(l, PAGE.m + left, y, high); y += high;
    });
    y += after;
  }

  function table(rows) {
    const cols = Math.max(...rows.map(r => r.cells.length)), size = 10, high = size * 1.25, pad = 5;
    // Columns share the width by how much text they hold, and none is narrower than its longest word where there is room.
    const plain = t => spans(t || '').map(p => encode(p.text, new Set())).join('');
    const most = [], least = [];
    for (let c = 0; c < cols; c++) {
      const texts = rows.map(r => plain(r.cells[c]));
      most[c] = Math.min(WIDTH, Math.max(12, ...texts.flatMap(t => t.split('\n')).map(t => measure(t, 1, size)))) + 2 * pad + 1;
      least[c] = Math.min(WIDTH / 2, Math.max(12, ...texts.flatMap(t => t.split(/\s+/)).map(t => measure(t, 1, size)))) + 2 * pad + 1;
    }
    const sum = a => a.reduce((x, n) => x + n, 0), low = sum(least), all = sum(most);
    const ws = low >= WIDTH ? least.map(n => n * WIDTH / low) : all <= WIDTH ? most.map(n => n * WIDTH / all) : least.map((n, c) => n + (WIDTH - low) * (most[c] - n) / (all - low));
    const laid = rows.map(r => ({ ...r, lines: ws.map((w, c) => wrap(r.cells[c] == null ? '' : r.cells[c], Math.max(8, w - 2 * pad), { size, base: r.head ? { b: true } : {} })) }));
    const line = (x1, y1, x2, y2) => page.ops.push(`${rgb('BFC8C2')} RG 0.5 w ${num(x1)} ${num(PAGE.h - y1)} m ${num(x2)} ${num(PAGE.h - y2)} l S`);
    const row = (r, from, count) => {
      const h = count * high + 2 * pad * 0.8, top = y; let x = PAGE.m;
      if (r.head) rect(PAGE.m, top, WIDTH, h, 'E8F1EC');
      ws.forEach((w, c) => {
        r.lines[c].slice(from, from + count).forEach((l, i) => {
          const a = r.align && r.align[c], free = w - 2 * pad - l.w;
          draw(l, x + pad + (a === 'right' ? free : a === 'center' ? free / 2 : 0), top + pad * 0.8 + i * high, high);
        });
        line(x, top, x, top + h); x += w;
      });
      line(x, top, x, top + h); line(PAGE.m, top, x, top); line(PAGE.m, top + h, x, top + h); y += h;
    };
    const tall = r => Math.max(...r.lines.map(l => l.length)), head = laid[0].head ? laid[0] : null;
    laid.forEach((r, i) => {
      const n = tall(r), room = () => Math.floor((bottom - y - 2 * pad * 0.8) / high), full = Math.floor((bottom - PAGE.m) / high) - (head ? tall(head) : 0) - 3;
      const next = () => { newPage(); if (head && i) row(head, 0, Math.min(tall(head), 20)); };       // the head comes again on each page
      if (room() < Math.min(n, full) + (r === head && laid[1] ? Math.min(tall(laid[1]), 3) + 1 : 0)) next();
      for (let from = 0; from < n;) { const count = Math.max(1, Math.min(n - from, room())); row(r, from, count); from += count; if (from < n) next(); }   // a row longer than a page
    });
    y += 11;
  }

  // 2.204: a picture, as wide as the text at most, and whole on one page. The numbers place it, and turn it the way the camera held it.
  const used = [];
  function picture(p) {
    const { w, h } = docpics.size(p, WIDTH, bottom - PAGE.m); need(h);
    if (!used.includes(p)) used.push(p);
    const x = PAGE.m, low = PAGE.h - y - h, place = { 0: [w, 0, 0, h, x, low], 90: [0, -h, w, 0, x, low + h], 180: [-w, 0, 0, -h, x + w, low + h], 270: [0, h, -w, 0, x + w, low] }[p.turn];
    page.ops.push(`q ${place.map(num).join(' ')} cm /P${used.indexOf(p)} Do Q`); page.pics.add(used.indexOf(p)); y += h + 10;
  }

  if (title) para(title, { size: 24, color: DARK, after: 12, lead: 1.2 });
  let hadTitle = !!title; const at = new Map(), list = blocks(markdown);
  const HEAD = [[16, GREEN, 18, 6], [13, GREEN, 14, 5], [11.5, DARK, 11, 4], [11, '404040', 10, 3]];
  list.forEach((b, i) => {
    const last = !list[i + 1] || list[i + 1].type !== b.type;
    if (b.type === 'break') { if (y > PAGE.m) newPage(); }
    else if (b.type === 'heading') {
      if (b.level === 1 && !hadTitle) { hadTitle = true; para(b.text, { size: 24, color: DARK, after: 12, lead: 1.2 }); return; }
      const [size, color, before, after] = HEAD[Math.min(b.level, 4) - 1];
      para(b.text, { size, color, before, after, lead: 1.2, base: { b: true }, keep: 32 });
    }
    else if (b.type === 'rule') { need(14); y += 4; rect(PAGE.m, y, WIDTH, 0.75, 'BFBFBF'); y += 10; }
    else if (b.type === 'table') table(b.rows);
    else if (b.type === 'image') { const p = pics.get(b.src); if (p) picture(p); else para(b.alt || b.src); }
    else if (b.type === 'code') {
      const size = 9, high = size * 1.3;
      for (const l of b.lines) for (const w of cut(encode(l, missing), Math.floor((WIDTH - 14) / (size * 0.6)))) {
        need(high); rect(PAGE.m, y, WIDTH, high + 0.3, 'F5F5F2'); draw({ words: [{ s: w, f: 4, size, color: '000000', link: null, w: w.length * 0.6 * size }] }, PAGE.m + 7, y, high); y += high;
      }
      y += 8;
    }
    else if (b.type === 'item') {
      const n = at.has(b.list) ? at.get(b.list) + 1 : b.list.start; at.set(b.list, n);
      const mark = !b.list.ordered ? '•' : b.level === 1 ? `${String.fromCharCode(97 + (n - 1) % 26)}.` : `${n}.`;
      para(b.text, { left: 24 + b.level * 18, mark, after: last ? 8 : 3 });
    }
    else if (b.type === 'quote') para(b.text, { left: 14, color: '404040', base: { i: true }, bar: 'A9C9B6' });
    else para(b.text);
  });
  if (pages.length > 1 && !page.ops.length) pages.pop();
  const name = encode(title || (/^\s*#\s+(.+)$/m.exec(markdown) || [])[1] || '', new Set()).replace(/[*_`#]/g, '').slice(0, 200);
  const letters = [...missing].filter(c => /[\p{L}\p{N}]/u.test(c));
  if (letters.length) throw new Error(`a PDF made here can only hold Western European letters, and this text has ${letters.slice(0, 6).join(' ')}. Make a .docx instead; Word or LibreOffice can save it as a PDF`);

  // ---------- the file ----------
  const objects = [], add = body => objects.push(body);                                  // object n is objects[n - 1]
  const stamp = new Date().toISOString().replace(/[-:T]|\.\d+Z$/g, '');
  add('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>'); add('');
  add(`<< /Producer (Oakbloom AI) /CreationDate (D:${stamp}Z)${name ? ` /Title ${str(name)}` : ''} >>`);
  FONTS.forEach(f => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  const shown = used.map(p => docpics.toPdf(p, add)), kids = [];
  pages.forEach((p, i) => {
    if (pages.length > 1) { const t = `${i + 1} / ${pages.length}`; p.ops.push(`BT /F0 9 Tf ${rgb('808080')} rg ${num((PAGE.w - measure(t, 0, 9)) / 2)} ${num(PAGE.m / 2)} Td ${str(t)} Tj ET`); }
    const data = zlib.deflateSync(Buffer.from(p.ops.join('\n'), 'latin1'));
    add([`<< /Length ${data.length} /Filter /FlateDecode >>`, data]);
    const text = objects.length, links = p.links.map(l => { add(`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${l.box}] /A << /S /URI /URI ${str(encodeURI(decode(l.url)))} >> >>`); return `${objects.length} 0 R`; });
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Contents ${text} 0 R /Resources << /Font << ${FONTS.map((f, k) => `/F${k} ${k + 4} 0 R`).join(' ')} >>${p.pics.size ? ` /XObject << ${[...p.pics].map(k => `/P${k} ${shown[k]} 0 R`).join(' ')} >>` : ''} >>${links.length ? ` /Annots [${links.join(' ')}]` : ''} >>`);
    kids.push(`${objects.length} 0 R`);
  });
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')], offsets = []; let size = parts[0].length;
  const push = s => { const b = Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1'); parts.push(b); size += b.length; };
  objects.forEach((o, i) => {
    offsets.push(size); push(`${i + 1} 0 obj\n`);
    if (Array.isArray(o)) { push(`${o[0]}\nstream\n`); push(o[1]); push('\nendstream'); } else push(o);
    push('\nendobj\n');
  });
  const from = size;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${from}\n%%EOF\n`);
  return { buffer: Buffer.concat(parts), pages: pages.length };
}
const cut = (s, n) => (s.length <= n ? [s] : Array.from({ length: Math.ceil(s.length / n) }, (_, i) => s.slice(i * n, (i + 1) * n)));
const decode = u => { try { return decodeURI(u); } catch { return u; } };                 // an address that is written with %20 already stays so

module.exports = { makePdf };
