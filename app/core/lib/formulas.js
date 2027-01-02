// Oakbloom Core - what the formulas in a new workbook come to (2.203). Excel counts them when the file is opened, but the model
// that wrote "=B2*C2" had only its own head for the answer in the chat (seen: 21,047.50 for 21,037.50, over a file that was right).
// Only plain arithmetic, SUM, AVERAGE, MIN, MAX, COUNT, PRODUCT, ROUND, ABS and the loan functions (PMT and its kin), on cells and ranges of any sheet in the file.
// 2.224: SUMIF(S), COUNTIF(S), AVERAGEIF(S) and DATE, whole columns (A:A), and the sheet's name said twice (Budget!B6:Budget!B9).
// Everything else is null: not known here, Excel knows.
'use strict';
const col = s => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?[A-Za-z]{1,3}\$?\d{1,7})(?::(?:\2)?(\$?[A-Za-z]{1,3}\$?\d{1,7}))?(?![\p{L}\p{N}_(])|([A-Za-z]+)\s*\(|([-+*/^%(),;&])|"((?:[^"]|"")*)"|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![\p{L}\p{N}_(]))/uy;
const CAP = 200000;
// 2.209: loans and savings, as Excel counts them (seen: a loan plan with PMT, where nothing after it was known here: the debt was wrong in
// every row, and the model wrote that it ended at 0). r: the rate of one period; type 1: paid at the start of the period.
const grow = (r, n) => (r === 0 ? n : ((1 + r) ** n - 1) / r);
const LOAN = {
  PMT: (r, n, pv, fv = 0, type = 0) => -(pv * (1 + r) ** n + fv) / ((1 + r * type) * grow(r, n)),
  FV: (r, n, pmt, pv = 0, type = 0) => -(pv * (1 + r) ** n + pmt * (1 + r * type) * grow(r, n)),
  PV: (r, n, pmt, fv = 0, type = 0) => -(fv + pmt * (1 + r * type) * grow(r, n)) / (1 + r) ** n,
  NPER: (r, pmt, pv, fv = 0, type = 0) => (r === 0 ? -(pv + fv) / pmt : Math.log((pmt * (1 + r * type) - fv * r) / (pmt * (1 + r * type) + pv * r)) / Math.log(1 + r)),
  IPMT: (r, k, n, pv, fv = 0, type = 0) => { if (k < 1 || k > n) return NaN; const p = LOAN.PMT(r, n, pv, fv, type); return type && k === 1 ? 0 : LOAN.FV(r, k - 1, p, pv, type) * r / (type ? 1 + r : 1); },
  PPMT: (r, k, n, pv, fv = 0, type = 0) => LOAN.PMT(r, n, pv, fv, type) - LOAN.IPMT(r, k, n, pv, fv, type),
};

// 2.224: which cells a condition of SUMIF and its kin takes, as Excel does (seen: SUMIFS(D:D,A:A,"2026-01-*") over real dates: 0 in every month, and
// the answer promised sums by month). Text with * or ? never fits a number or a date. null: not known here.
function fits(want) {
  if (typeof want === 'number') want = String(want);
  const [, op, v] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(want), day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v), pct = /^-?\d+(?:\.\d+)?%$/.test(v), n = day ? Date.UTC(+day[1], day[2] - 1, +day[3]) / 86400000 + 25569 : /^-?\d+(?:\.\d+)?%?$/.test(v) ? parseFloat(v) / (pct ? 100 : 1) : null;
  if (n !== null) { const is = { '<': x => x < n, '>': x => x > n, '<=': x => x <= n, '>=': x => x >= n }[op]; return is ? c => c.n !== null && is(c.n) : c => (c.n === n || (c.t !== null && c.t.trim() === v)) === (op !== '<>'); }
  if (!v || (op && !/^(?:=|<>)$/.test(op)) || (/\d/.test(v) && !/[*?~]/.test(v) && /^[\d\s/.:-]+$|^\d.*\p{L}{3}|\p{L}{3}.*\d{4}$/u.test(v)) || /^(?:true|false)$/i.test(v)) return null;
  const like = new RegExp(`^${v.replace(/~([*?~])|([*?])|[.+^${}()|[\]\\]/g, (m, own, any) => (own ? `\\${own}` : any ? (any === '*' ? '[\\s\\S]*' : '[\\s\\S]') : `\\${m}`))}$`, 'iu');
  return Object.assign(c => (c.t !== null && like.test(c.t)) === (op !== '<>'), { like: op !== '<>' && /\d/.test(v) && /[*?]/.test(v) ? v : '' });
}

// sheets: [{ name, rows }], numberOf(v): the number a typed cell holds, or null. Returns at(sheetIndex, row, column):
// a number, null (unknown) or { error: "…" }. at.missed: "sheet/row/column" -> the condition there that can fit no cell.
function calculator(sheets, numberOf) {
  const known = new Map(), missed = new Map(), busy = new Set(), byName = new Map(sheets.map((s, i) => [String(s.name || `Sheet${i + 1}`).toLowerCase(), i])); let work = 0;
  const formulaOf = v => (v && typeof v === 'object' && v.formula ? String(v.formula).replace(/^=/, '') : typeof v === 'string' && /^=./.test(v) ? v.slice(1) : null);
  const raw = (s, r, c) => ((sheets[s].rows[r] || [])[c]);
  function at(s, r, c) {
    const v = raw(s, r, c), f = formulaOf(v); if (f == null) return numberOf(v);
    const key = `${s}/${r}/${c}`; if (known.has(key)) return known.get(key);
    if (busy.has(key)) return { error: 'it refers to itself' };
    if (busy.size > 500 || ++work > 20000) return null;
    busy.add(key); let out; try { out = run(f, s, key); } catch (e) { out = e.cell ? { error: e.message } : null; }
    busy.delete(key); known.set(key, out); return out;
  }
  const fail = m => { throw Object.assign(new Error(m), { cell: true }); }, unknown = () => { throw new Error('unknown'); };
  const need = x => { if (x && x.error) fail(x.error); if (x === null || !Number.isFinite(x)) unknown(); return x; };
  function run(text, sheet, key) {
    const toks = []; TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.trimEnd().length) { const m = TOKEN.exec(text); if (!m) unknown(); toks.push(m[1] ? { n: Number(m[1]) } : m[3] ? { ref: m[3], to: m[4], s: m[2] } : m[5] ? { fn: m[5].toUpperCase() } : m[7] !== undefined ? { str: m[7].replace(/""/g, '"') } : m[9] ? { ref: `${m[9]}1`, to: `${m[10]}1048576`, s: m[8], all: true } : { op: m[6] }); }
    let i = 0; const is = o => toks[i] && toks[i].op === o, eat = o => { if (!is(o)) unknown(); i++; };
    const where = t => { let s = sheet; if (t.s) { s = byName.get(t.s.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'").toLowerCase()); if (s === undefined) unknown(); } const p = x => { const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(x); return [m[2] - 1, col(m[1])]; }; return [s, p(t.ref), p(t.to || t.ref)]; };
    const cellsOf = t => { const [s, a, b] = where(t), out = []; const r1 = Math.min(b[0], sheets[s].rows.length - 1);
      for (let r = a[0]; r <= r1; r++) for (let c = a[1]; c <= b[1]; c++) { if ((work += 0.01) > CAP) unknown(); const x = at(s, r, c); if (x && x.error) fail(x.error); if (x === null && formulaOf(raw(s, r, c)) != null) unknown(); if (x !== null) out.push(x); } return out; };
    const cellAt = (s, r, c) => { const v = raw(s, r, c), f = formulaOf(v) != null, n = at(s, r, c); if (n && n.error) fail(n.error); if (n === null && f) unknown(); const t = v && typeof v === 'object' ? v.value : v; if ((work += 0.01) > CAP) unknown(); return { n, t: n === null && t != null && t !== '' ? String(t) : null }; };
    // a condition: "text", a number, a cell, or parts of it with & between them
    function condition() {
      const part = () => { const t = toks[i]; if (t && t.str !== undefined) { i++; return t.str; } if (t && t.ref && !t.to) { i++; const [s, a] = where(t), c = cellAt(s, ...a); return c.n ?? c.t ?? unknown(); } return sum(); };
      let v = part(); while (is('&')) { i++; v = `${v}${part()}`; } return v;
    }
    function conditional(fn) {
      const range = () => { const t = toks[i++]; if (!t || !t.ref) unknown(); return where(t); }, next = () => { if (!is(',') && !is(';')) unknown(); i++; }, many = /S$/.test(fn), ifs = []; let of = null;
      if (many && fn !== 'COUNTIFS') { of = range(); next(); }
      do { if (ifs.length) next(); const at = range(); next(); ifs.push([at, condition()]); } while (many && !is(')'));
      if (!many && !is(')')) { if (fn === 'COUNTIF') unknown(); next(); of = range(); }
      eat(')'); const base = ifs[0][0]; of = of || base; const wide = ([, a, b]) => b[1] - a[1], tall = ([, a, b]) => b[0] - a[0];
      if (ifs.some(([x]) => wide(x) !== wide(base) || tall(x) !== tall(base)) || (many && (wide(of) !== wide(base) || tall(of) !== tall(base)))) fail('its ranges are not of the same size');
      const tests = ifs.map(([x, v]) => [x, fits(v) || unknown()]), rows = Math.min(tall(base), Math.max(...[of, ...ifs.map(x => x[0])].map(([s, a]) => sheets[s].rows.length - 1 - a[0]))), got = []; let count = 0; const seen = tests.map(() => [0, 0]);
      for (let r = 0; r <= rows; r++) for (let c = 0; c <= wide(base); c++) { let all = true; tests.forEach(([[s, a], f], k) => { const x = cellAt(s, a[0] + r, a[1] + c); if (x.n !== null) seen[k][0]++; if (f(x)) seen[k][1]++; else all = false; }); if (!all) continue; count++; const x = cellAt(of[0], of[1][0] + r, of[1][1] + c); if (x.n !== null) got.push(x.n); }
      if (rows < tall(base) && tests.some(([, f]) => f({ n: null, t: null }))) { if (/^COUNT/.test(fn)) unknown(); }
      tests.forEach(([, f], k) => { if (f.like && seen[k][0] && !seen[k][1]) missed.set(key, f.like); });
      const total = got.reduce((a, b) => a + b, 0); if (/^COUNT/.test(fn)) return count; if (/^SUM/.test(fn)) return total; return got.length ? total / got.length : missed.has(key) ? unknown() : fail('it divides by zero');
    }
    function call(fn) {
      if (/^(?:SUM|COUNT|AVERAGE)IFS?$/.test(fn)) return conditional(fn);
      const args = [], all = [];
      while (!is(')')) { const t = toks[i]; if (t && t.ref && toks[i + 1] && /^[,;)]$/.test(toks[i + 1].op || '')) { i++; const l = cellsOf(t); all.push(...l); args.push(l.length ? l[0] : 0); } else { const x = sum(); all.push(x); args.push(x); } if (!is(')')) { if (!is(',') && !is(';')) unknown(); i++; } }
      i++;
      if (fn === 'SUM') return all.reduce((a, b) => a + b, 0);
      if (fn === 'DATE' && args.length === 3) return Date.UTC(args[0], args[1] - 1, args[2]) / 86400000 + 25569;
      if (fn === 'PRODUCT') return all.reduce((a, b) => a * b, 1);
      if (fn === 'COUNT') return all.length;
      if (fn === 'MIN' || fn === 'MAX') return all.length ? all.reduce((a, b) => (fn === 'MIN' ? Math.min(a, b) : Math.max(a, b))) : 0;
      if (fn === 'AVERAGE') return all.length ? all.reduce((a, b) => a + b, 0) / all.length : fail('it divides by zero');
      if (fn === 'ABS' && args.length === 1) return Math.abs(args[0]);
      if (fn === 'ROUND' && args.length === 2) { const p = 10 ** args[1], x = Math.abs(args[0]) * p; return Math.sign(args[0]) * Math.floor(x + 0.5 + x * 1e-15) / p; }
      if (LOAN[fn] && args.length >= LOAN[fn].length && args.length <= 5 + (fn === 'IPMT' || fn === 'PPMT')) return LOAN[fn](...args);
      return unknown();
    }
    function one() {
      const t = toks[i++]; if (!t) unknown();
      if (t.n !== undefined) return t.n;
      if (t.fn) return call(t.fn);
      if (t.ref) { if (t.to) unknown(); const [s, a] = where(t), v = raw(s, ...a); if (v == null || v === '') return 0; if (formulaOf(v) == null && numberOf(v) === null) fail(`${t.ref.replace(/\$/g, '')} is text, not a number`); return need(at(s, ...a)); }
      if (t.op === '(') { const x = sum(); eat(')'); return x; }
      if (t.op === '-') return -percent(); if (t.op === '+') return percent();
      return unknown();
    }
    function percent() { let x = one(); while (is('%')) { i++; x /= 100; } return x; }
    function power() { let x = percent(); while (is('^')) { i++; x = x ** percent(); } return x; }
    function times() { let x = power(); while (is('*') || is('/')) { const d = toks[i++].op === '/', y = power(); if (d && y === 0) fail('it divides by zero'); x = d ? x / y : x * y; } return x; }
    function sum() { let x = times(); while (is('+') || is('-')) { const m = toks[i++].op === '-', y = times(); x = m ? x - y : x + y; } return x; }
    const x = sum(); if (i < toks.length) unknown();
    return need(+x.toPrecision(14));
  }
  return Object.assign(at, { missed });
}
module.exports = { calculator };
