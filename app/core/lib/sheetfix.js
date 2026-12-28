// Oakbloom Core - workbooks a program of the model's saved (2.203). openpyxl writes formulas without what they come to, so a program
// that only shows the file has empty cells, and the model has not seen the numbers either. And a column or a total row it adds to
// the user's workbook has no look of its own beside headings that have one. Excel does both by itself when a person types there
// ("Extend data range formats and formulas"). Here: the results are written in, a new cell without a look gets its neighbour's,
// and the model is told the results. Nothing the program did set is changed, and what is not understood stays as it is.
'use strict';
const { unzip } = require('./docs'), { zip, valuesNote } = require('./office'), { calculator } = require('./formulas'), { unxml, attr } = require('./deck');
const MAX = 20 * 1024 * 1024, MAX_CELLS = 100000;
const colOf = ref => [.../^[A-Z]+/.exec(ref)[0]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, rowOf = ref => Number(/\d+$/.exec(ref)[0]) - 1;
const nameAt = (r, c) => { let s = ''; for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s + (r + 1); };
const CELL = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

// { zip, sheets: [{ name, path, xml, cells: Map(ref -> { ref, s, type, value, formula, noValue }) }] }
function read(buf) {
  const z = unzip(buf), text = n => z.text(n) || '', shared = [];
  for (const si of text('xl/sharedStrings.xml').matchAll(/<si\s*\/>|<si>([\s\S]*?)<\/si>/g)) shared.push([...(si[1] || '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => unxml(t[1])).join(''));
  const target = {}; for (const r of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) target[attr(r[0], 'Id')] = attr(r[0], 'Target');
  let count = 0; const sheets = [];
  for (const m of text('xl/workbook.xml').matchAll(/<sheet\b[^>]*\/?>/g)) {
    const t = target[attr(m[0], 'r:id')] || '', at = t.startsWith('/') ? t.slice(1) : `xl/${t.replace(/^\.\//, '')}`, xml = z.text(at), cells = new Map(); if (!xml) continue;
    for (const c of xml.matchAll(CELL)) {
      const tag = `<c${c[1]}>`, ref = attr(tag, 'r'), type = attr(tag, 't') || 'n', inner = c[2] || ''; if (!/^[A-Z]{1,3}\d{1,7}$/.test(ref || '')) continue;
      if (++count > MAX_CELLS) throw new Error('too many cells');
      const v = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1], f = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner);
      const value = type === 's' ? (v == null ? null : shared[+v]) : type === 'inlineStr' ? [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x => unxml(x[1])).join('') : v == null || v === '' ? null : type === 'n' ? Number(v) : unxml(v);
      if (value == null && !f) continue;
      cells.set(ref, { ref, s: Number(attr(tag, 's')) || 0, type, value, formula: f && f[2] && !/\bt="(shared|array|dataTable)"/.test(f[1]) ? unxml(f[2]) : null, hasFormula: !!f, noValue: !!f && (v == null || v === '') });
    }
    sheets.push({ name: attr(m[0], 'name') || 'Sheet', path: at, xml, cells });
  }
  return { zip: z, sheets };
}
// Which looks show a number as something else: a date, a time, a percentage, text.
function specialLooks(z) {
  const xml = z.text('xl/styles.xml') || '', own = {}; for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) own[attr(m[0], 'numFmtId')] = unxml(attr(m[0], 'formatCode') || '');
  const xfs = (/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml) || [, ''])[1];
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map(m => { const id = Number(attr(m[0], 'numFmtId')) || 0; return [9, 10, 49].includes(id) || (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (own[id] != null && /[ymdhs%@]/i.test(own[id].replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''))); });
}
const same = (a, b) => b && (a.formula != null && b.formula != null ? a.formula === b.formula : a.value === b.value);
// The sheet of the user's file this one was made from: nearly all of its cells are still where they were.
function madeFrom(sheet, origins) {
  for (const o of origins) for (const s of o.sheets) {
    if (s.cells.size < 4) continue;
    let n = 0; for (const [ref, c] of s.cells) if (same(c, sheet.cells.get(ref))) n++;
    if (n >= s.cells.size * 0.8) return s;
  }
  return null;
}
// ref -> the look a new cell gets: its left neighbour's in a row the user's sheet had, else the one above.
function looks(sheet, from, special) {
  const rows = new Set([...from.cells.keys()].map(rowOf)), out = new Map(), at = ref => { const c = sheet.cells.get(ref); return c && { ...c, s: out.get(ref) || c.s }; };
  for (const c of [...sheet.cells.values()].sort((a, b) => rowOf(a.ref) - rowOf(b.ref) || colOf(a.ref) - colOf(b.ref))) {
    if (c.s || from.cells.has(c.ref)) continue;
    const r = rowOf(c.ref), k = colOf(c.ref), text = typeof c.value === 'string'; let by = null;
    if (rows.has(r)) { for (let i = k - 1; i >= 0 && (!by || (!text && special[by.s])); i--) by = at(nameAt(r, i)); } else if (r > 0) by = at(nameAt(r - 1, k));   // a sum beside a date is not a date
    if (!by || !by.s || (!text && special[by.s])) continue;
    out.set(c.ref, by.s);
  }
  return out;
}

// buf: the saved workbook; origins: the user's attached workbooks. null: nothing to do; else { buffer, note } (buffer null: only a note).
function finish(buf, origins = []) {
  if (buf.length > MAX) return null;
  const book = read(buf), from = origins.map(b => { try { return read(b); } catch { return null; } }).filter(Boolean), special = specialLooks(book.zip);
  if (book.zip.names.some(n => /^_xmlsignatures\//.test(n))) return null;
  const at = calculator(book.sheets.map(s => { const rows = []; for (const c of s.cells.values()) { const r = rowOf(c.ref), row = rows[r] || (rows[r] = []); row[colOf(c.ref)] = c.formula != null ? { formula: c.formula } : c.hasFormula && c.value == null ? { formula: 'UNKNOWN()' } : c.value; } for (let i = 0; i < rows.length; i++) rows[i] = rows[i] || []; return { name: s.name, rows }; }), v => (typeof v === 'number' ? v : null));
  const found = [], swap = new Map(); let styled = 0;
  book.sheets.forEach((s, si) => {
    const orig = madeFrom(s, from), look = orig ? looks(s, orig, special) : new Map(), values = new Map();
    for (const c of s.cells.values()) {
      if (c.formula == null || !c.noValue) continue;
      const x = at(si, rowOf(c.ref), colOf(c.ref)); if (x === null) continue;
      if (typeof x === 'number') values.set(c.ref, x);
      if (!orig || !same(c, orig.cells.get(c.ref))) found.push({ cell: (book.sheets.length > 1 ? `${s.name}!` : '') + c.ref, ...(typeof x === 'number' ? { value: x } : x), total: /^\s*(SUM|SUBTOTAL)\(/i.test(c.formula) });
    }
    if (!values.size && !look.size) return;
    styled += look.size;
    swap.set(s.path, s.xml.replace(CELL, (all, attrs, inner) => {
      const ref = attr(`<c${attrs}>`, 'r'), s2 = look.get(ref), x = values.get(ref); let a = attrs, body = inner;
      if (s2) a = /\ss="[^"]*"/.test(a) ? a.replace(/\ss="[^"]*"/, ` s="${s2}"`) : `${a.trimEnd()} s="${s2}"`;
      if (x !== undefined && body != null) { body = body.replace(/<v\s*\/>|<v>\s*<\/v>/g, '').replace(/(<\/f>)/, `$1<v>${x}</v>`); a = a.replace(/\st="[^"]*"/, ''); }
      return body == null ? `<c${a}/>` : `<c${a}>${body}</c>`;
    }));
  });
  const note = [valuesNote(found, 'Mend that in the file.'), styled ? `New cells beside the user's got the same look as their neighbours (${styled}).` : ''].filter(Boolean).join(' ');
  return swap.size || note ? { buffer: swap.size ? zip(book.zip.names.map(n => [n, swap.get(n) || book.zip.bytes(n)])) : null, note } : null;
}
module.exports = { finish };
