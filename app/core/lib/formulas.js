// Oakbloom Core - what the formulas in a new workbook come to (2.203). Excel counts them when the file is opened, but the model
// that wrote "=B2*C2" had only its own head for the answer in the chat (seen: 21,047.50 for 21,037.50, over a file that was right).
// Only plain arithmetic, SUM, AVERAGE, MIN, MAX, COUNT, PRODUCT, ROUND, ABS and the loan functions (PMT and its kin), on cells and ranges of any sheet in the file.
// Everything else is null: not known here, Excel knows.
'use strict';
const col = s => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?[A-Za-z]{1,3}\$?\d{1,7})(?::(\$?[A-Za-z]{1,3}\$?\d{1,7}))?(?![\p{L}\p{N}_(])|([A-Za-z]+)\s*\(|([-+*/^%(),;]))/uy;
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

// sheets: [{ name, rows }], numberOf(v): the number a typed cell holds, or null. Returns at(sheetIndex, row, column):
// a number, null (unknown) or { error: "…" }.
function calculator(sheets, numberOf) {
  const known = new Map(), busy = new Set(), byName = new Map(sheets.map((s, i) => [String(s.name || `Sheet${i + 1}`).toLowerCase(), i])); let work = 0;
  const formulaOf = v => (v && typeof v === 'object' && v.formula ? String(v.formula).replace(/^=/, '') : typeof v === 'string' && /^=./.test(v) ? v.slice(1) : null);
  const raw = (s, r, c) => ((sheets[s].rows[r] || [])[c]);
  function at(s, r, c) {
    const v = raw(s, r, c), f = formulaOf(v); if (f == null) return numberOf(v);
    const key = `${s}/${r}/${c}`; if (known.has(key)) return known.get(key);
    if (busy.has(key)) return { error: 'it refers to itself' };
    if (busy.size > 500 || ++work > 20000) return null;
    busy.add(key); let out; try { out = run(f, s); } catch (e) { out = e.cell ? { error: e.message } : null; }
    busy.delete(key); known.set(key, out); return out;
  }
  const fail = m => { throw Object.assign(new Error(m), { cell: true }); }, unknown = () => { throw new Error('unknown'); };
  const need = x => { if (x && x.error) fail(x.error); if (x === null || !Number.isFinite(x)) unknown(); return x; };
  function run(text, sheet) {
    const toks = []; TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.trimEnd().length) { const m = TOKEN.exec(text); if (!m) unknown(); toks.push(m[1] ? { n: Number(m[1]) } : m[3] ? { ref: m[3], to: m[4], s: m[2] } : m[5] ? { fn: m[5].toUpperCase() } : { op: m[6] }); }
    let i = 0; const is = o => toks[i] && toks[i].op === o, eat = o => { if (!is(o)) unknown(); i++; };
    const where = t => { let s = sheet; if (t.s) { s = byName.get(t.s.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'").toLowerCase()); if (s === undefined) unknown(); } const p = x => { const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(x); return [m[2] - 1, col(m[1])]; }; return [s, p(t.ref), p(t.to || t.ref)]; };
    const cellsOf = t => { const [s, a, b] = where(t), out = []; const r1 = Math.min(b[0], sheets[s].rows.length - 1);
      for (let r = a[0]; r <= r1; r++) for (let c = a[1]; c <= b[1]; c++) { if ((work += 0.01) > CAP) unknown(); const x = at(s, r, c); if (x && x.error) fail(x.error); if (x === null && formulaOf(raw(s, r, c)) != null) unknown(); if (x !== null) out.push(x); } return out; };
    function call(fn) {
      const args = [], all = [];
      while (!is(')')) { const t = toks[i]; if (t && t.ref && toks[i + 1] && /^[,;)]$/.test(toks[i + 1].op || '')) { i++; const l = cellsOf(t); all.push(...l); args.push(l.length ? l[0] : 0); } else { const x = sum(); all.push(x); args.push(x); } if (!is(')')) { if (!is(',') && !is(';')) unknown(); i++; } }
      i++;
      if (fn === 'SUM') return all.reduce((a, b) => a + b, 0);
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
  return at;
}
module.exports = { calculator };
