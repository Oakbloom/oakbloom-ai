// The model's Markdown in a terminal (2.201), written while it comes: lines break between words and go on under their own
// text, tables stand in columns, links show their address, code keeps its colour and every character of it.
//   const text = makeText({ write, columns: () => 80, color: true, green: 32 }); text.add('**Hi**'); text.end();
'use strict';
const { formula } = require('../ui/markdown');

// How many places a text takes: Chinese, Japanese, Korean and emoji take two, accents of their own none.
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u, NONE = /\p{Mn}|[\u200d\ufe0f]/u;
function width(s) { let n = 0; for (const c of s) n += c < '\u0300' ? 1 : NONE.test(c) ? 0 : WIDE.test(c) ? 2 : 1; return n; }

const ROW = /^ {0,3}\|/, RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/, FENCE = /^( *)(`{3,}|~{3,})([^`]*)$/;
const MAYBE = /^ *(?:[-*+_]{1,3}|`{1,2}|~{1,2}|#{1,6}|\d{1,3}[.)]?|>)? *$/;          // the start of a line that may still become a sign

// The signs inside a line. Gives [length of the sign, what to do], or null when more must come first.
function sign(held, before, on, more) {
  const c = held[0];
  if (!on.code && (c === '$' || /^\\[([]/.test(held))) {
    const f = formula(held); if (f && !(more && f[0] === held.length)) return [f[0], 'text', f[1]];
    if (more && held.length < 160 && (f || !/^\$\s|^\$[^$\n]*[^\s$\\]\$[\w$]/.test(held)) && !held.includes('\n')) return null;
    if (c === '$') { const n = held.slice(1).search(/[\\`*[$]/); return n < 0 ? [held.length, 'text', held] : [n + 1, 'text', held.slice(0, n + 1)]; }
  }
  if (c === '\\') { if (held.length < 2 && more) return null; return /^\\[\\`*_[\]#|$~]/.test(held) ? [2, 'text', held[1]] : [1, 'text', c]; }
  if (c === '`' || on.code) {
    const run = /^`+/.exec(held); if (!run) { const n = held.indexOf('`'), t = n < 0 ? held : held.slice(0, n); return [t.length, 'text', t]; }
    if (run[0].length === held.length && more) return null;
    if (on.code) return run[0].length === on.code ? [on.code, 'code', 0] : [run[0].length, 'text', run[0]];
    return [run[0].length, 'code', run[0].length];
  }
  if (c === '*') {
    const run = /^\*+/.exec(held)[0].length, next = held[run]; if (next === undefined && more) return null;
    const opens = next !== undefined && !/\s/.test(next), closes = before !== '' && !/\s/.test(before);
    const letter = /[\p{L}\p{N}]/u, within = letter.test(before) && next !== undefined && letter.test(next);           // 2**3, a*b
    if (run >= 2 && (on.bold ? closes : opens && !within)) return [2, 'bold'];
    // 2.209: "*.png" is a file pattern, and a star that no other one closes is a star ("the 3 IMG_*.png files" lost it, with the rest in italics).
    if (run === 1 && next === '.' && held.length < 3 && more) return null;
    if (run % 2 && !(run === 1 && /^\*\.\w/.test(held)) && (on.italic ? closes : opens && !letter.test(before))) {
      if (on.italic || /[^\s*](?:\*|\*{3})(?!\*|\.\w)/.test(held.slice(run))) return [1, 'italic'];
      if (more && held.length < 200) return null;
    }
    return [run, 'text', '*'.repeat(run)];
  }
  if (c === '[') {
    const l = /^!?\[([^[\]\n]*)\]\((?:<([^>\n]*)>|((?:[^\s()]|\([^\s()]*\))*))(?: "[^"\n]*")?\)/.exec(held); if (l) return [l[0].length, 'link', l[1], l[2] || l[3]];
    if (more && held.length < 600 && /^\[[^[\]\n]*(?:\](?:\([^\n]*)?)?$/.test(held)) return null;
    return [1, 'text', c];
  }
  const n = held.slice(1).search(/[\\`*[$]/); return n < 0 ? [held.length, 'text', held] : [n + 1, 'text', held.slice(0, n + 1)];
}

function makeText({ write, columns = () => 80, color = true, green = 32, plain = false, wait = () => {} }) {
  const paint = (codes, s) => (color && codes && s ? `\x1b[${codes}m${s}\x1b[0m` : s);
  const wide = () => { const c = columns(); return c ? Math.max(20, Math.min(c, 110) - 1) : Infinity; };       // 0: a file or a pipe, nothing is broken there
  const DASH = plain ? '-' : '─', BAR = plain ? '|' : '│';
  let held = '', said = '', start = true, block = null, rows = [], blank = false, any = false;
  let on = { bold: 0, italic: 0, code: 0 }, head = false, lead = '', hang = 0, col = 0, word = [], gap = 0, before = '';
  const put = s => { said += s; };
  const open = () => { if (blank && any) put('\n'); blank = false; any = true; };
  const style = () => [on.bold || head ? 1 : '', on.italic ? 3 : '', head ? green : '', on.code ? 36 : ''].filter(Boolean).join(';');
  const fresh = () => { on = { bold: 0, italic: 0, code: 0 }; head = false; lead = ''; hang = col = gap = 0; word = []; before = ''; };

  let pen = ''; const ink = c => { c = color ? String(c) : ''; if (c !== pen) put((pen ? '\x1b[0m' : '') + (c ? `\x1b[${c}m` : '')); pen = c; };   // words in one colour stay one piece
  // One word is written when it is whole: only then is it known which line it stands on.
  function flush() {
    if (!word.length) return;
    const w = word.reduce((n, p) => n + width(p[1]), 0), from = width(lead) + hang;
    if (col + gap + w > wide() && col > from) { ink(''); put(`\n${paint(2, lead)}${' '.repeat(hang)}`); col = from; gap = 0; }
    if (gap) { if (pen !== String(word[0][0])) ink(''); put(' '.repeat(gap)); }
    for (const [c, t] of word) { ink(c); put(t); } col += gap + w; gap = 0; word = [];
    if (col > wide()) col = columns() ? col % columns() : col;                              // a long address: the terminal breaks it, so it can still be copied whole
  }
  function text(t, codes) {
    for (const p of t.split(/( +)/)) { if (!p) continue; if (p[0] === ' ') { flush(); gap += p.length; } else word.push([codes, p]); }
  }
  // What stands inside a line; with `more`, it stops where the next piece can change what a sign means.
  function inside(more) {
    while (held && held[0] !== '\n') {
      const nl = held.indexOf('\n'), part = nl < 0 ? held : held.slice(0, nl), s = sign(part, before, on, more && nl < 0);
      if (!s) return false;
      const [n, what, a, b] = s;
      if (what === 'text') text(a, style()); else if (what === 'link') { text(a, style()); if (b && b !== a && b !== `mailto:${a}`) text(` (${b})`, 2); }
      else if (what === 'code') on.code = a; else on[what] = on[what] ? 0 : 1;
      before = part[n - 1]; held = held.slice(n);
    }
    return true;
  }

  // ---- tables: all rows first, then the columns; cells too long for the window go on under themselves
  function cell(src) {                                                                    // the words of a cell, each [painted, width]
    const words = [[]], now = { bold: 0, italic: 0, code: 0 }; let rest = src.replace(/<br ?\/?>/gi, ' ').trim(), b = '';
    const add = (t, codes) => t.split(/( +)/).forEach(p => { if (p[0] === ' ') words.push([]); else if (p) words[words.length - 1].push([codes, p]); });
    while (rest) {
      const [n, what, a, u] = sign(rest, b, now, false), codes = [now.bold ? 1 : '', now.italic ? 3 : '', now.code ? 36 : ''].filter(Boolean).join(';');
      if (what === 'text') add(a, codes); else if (what === 'link') { add(a, codes); if (u && u !== a) add(` (${u})`, 2); } else if (what === 'code') now.code = a; else now[what] = now[what] ? 0 : 1;
      b = rest[n - 1]; rest = rest.slice(n);
    }
    return words.filter(w => w.length);
  }
  const long = w => w.reduce((n, p) => n + width(p[1]), 0);
  function fit(words, w, bold) {                                                            // rows of [painted, width]
    const lines = [['', 0]];
    for (let x of words) {
      while (x) {
        let l = lines[lines.length - 1], n = long(x), rest = null;
        if (l[1] && l[1] + 1 + n > w) { lines.push(['', 0]); l = lines[lines.length - 1]; }
        if (n > w) {                                                                     // wider than its column: cut, so the columns stay in line
          const cut = []; rest = []; n = 0;
          for (const [c, t] of x) for (const ch of t) { const k = width(ch); if (!rest.length && n + k <= w) { cut.push([c, ch]); n += k; } else rest.push([c, ch]); }
          if (!cut.length) { cut.push(rest.shift()); n = long(cut); }
          x = cut;
        }
        l[0] += (l[1] ? ' ' : '') + join(x).map(p => paint(bold ? [1, p[0]].filter(Boolean).join(';') : p[0], p[1])).join(''); l[1] += (l[1] ? 1 : 0) + n;
        x = rest && rest.length ? rest : null;
      }
    }
    return lines;
  }
  const join = ps => ps.reduce((a, p) => { const l = a[a.length - 1]; if (l && l[0] === p[0]) l[1] += p[1]; else a.push([...p]); return a; }, []);
  function table() {
    const src = rows; rows = [];
    const cut = r => r.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|')), lined = r => /^[\s|:-]+$/.test(r) && r.includes('-');
    open();
    if (src.length < 2 || !lined(src[1]) || !columns()) { put(src.join('\n') + '\n'); return; }
    const right = cut(src[1]).map(c => /-:\s*$/.test(c) && !/^\s*:/.test(c)), body = [src[0], ...src.slice(2)].map(r => cut(r).map(cell)), n = Math.max(...body.map(r => r.length));
    const most = [...Array(n)].map((_, i) => Math.max(1, ...body.map(r => (r[i] || []).reduce((s, w) => s + long(w) + 1, -1)))), room = wide() - 3 * (n - 1);
    let w = [...most];
    if (w.reduce((a, b) => a + b, 0) > room) {                                             // the widest columns give way first
      let top = Math.max(...w); while (top > 4 && w.reduce((a, b) => a + Math.min(b, top), 0) > room) top--;
      w = w.map(x => Math.min(x, top));
    }
    const bar = paint(2, ` ${BAR} `);
    body.forEach((r, y) => {
      const cells = w.map((k, i) => fit(r[i] || [], k, !y)), high = Math.max(...cells.map(c => c.length));
      for (let l = 0; l < high; l++) put(cells.map((c, i) => { const [t, k] = c[l] || ['', 0], pad = ' '.repeat(Math.max(0, w[i] - k)); return right[i] ? pad + t : i === n - 1 ? t : t + pad; }).join(bar) + '\n');
      if (!y) put(paint(2, w.map(k => DASH.repeat(k)).join(DASH + (plain ? '+' : '┼') + DASH)) + '\n');
    });
  }

  function run(more) {
    while (held || (!more && rows.length)) {
      const nl = held.indexOf('\n'), l = nl < 0 ? held : held.slice(0, nl), whole = nl >= 0 || !more, next = () => { held = nl < 0 ? '' : held.slice(nl + 1); };
      if (block) {
        // A code block: as it stands, until a line with the same marks closes it.
        if (block.fresh) {
          const m = FENCE.exec(l); if (m && m[2][0] === block.mark[0] && m[2].length >= block.mark.length && !m[3].trim()) { if (!whole) return; block = null; next(); continue; }
          if (!whole && /^ *(?:`*|~*)$/.test(l)) return;
          let k = 0; while (k < block.pad && held[k] === ' ') k++; held = held.slice(k); block.fresh = false; continue;
        }
        put(paint(36, l)); if (nl >= 0) { put('\n'); block.fresh = true; } next(); continue;
      }
      if (start) {
        if (!lead) {
          if (ROW.test(l)) { if (!whole) return void wait('Writing a table…'); rows.push(l); next(); continue; }
          if (!whole && MAYBE.test(l)) return;
          if (rows.length) { table(); continue; }
          const f = FENCE.exec(l); if (f) { if (!whole) return; open(); block = { mark: f[2], pad: f[1].length, fresh: true }; next(); continue; }
          if (RULE.test(l)) { if (!whole) return; open(); put(paint(2, DASH.repeat(Math.min(wide(), 40))) + '\n'); next(); continue; }
          if (!l.trim()) { blank = true; next(); continue; }
          const q = /^ {0,3}(?:> ?)+/.exec(l); if (q) { open(); lead = `${BAR} `; put(paint(2, lead)); col = 2; held = held.slice(q[0].length); continue; }
          open();
        } else if (!whole && MAYBE.test(l)) return;
        start = false;
        const h = /^ {0,3}#{1,6} +/.exec(l), p = /^( *)([-*+]|\d{1,3}[.)]) +(?=\S)/.exec(l), s = /^ */.exec(l)[0];
        if (h) { head = true; held = held.slice(h[0].length); }
        else if (p) { const m = /\d/.test(p[2]) ? p[2] : '•', i = Math.min(p[1].length, 20); put(' '.repeat(i) + paint(/\d/.test(m) ? '' : green, m) + ' '); hang = i + width(m) + 1; col += hang; held = held.slice(p[0].length); }
        else if (s) { hang = Math.min(s.length, 20); put(' '.repeat(hang)); col += hang; held = held.slice(s.length); }
      }
      if (!inside(more)) return;
      if (held[0] === '\n') { flush(); ink(''); put('\n'); fresh(); start = true; held = held.slice(1); }
    }
  }
  const out = () => { if (said) { const s = said; said = ''; write(s); } };
  return {
    add(t) { held += t; run(true); out(); },
    end() { run(false); flush(); ink(''); out(); held = ''; block = null; start = true; blank = any = false; fresh(); },
  };
}
module.exports = { makeText, width };
